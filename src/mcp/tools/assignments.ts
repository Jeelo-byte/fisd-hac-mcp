import { z } from "zod";
import type { HacService } from "../../hac/client.js";
import { isMissingOrZero } from "../../hac/fisd.js";
import type { Assignment, Course } from "../../hac/types.js";
import {
  FISD_POLICY_FOOTER,
  formatCourseLabel,
  formatScoreValue,
  formatTextWithLimit,
  resolveCourseOrError,
  type ToolHandlerResult,
} from "../format.js";

export const assignmentsInputShape = {
  course: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "Course name, abbreviation, or catalog code (e.g., 'AP Biology', 'bio', 'apush', 'MATH'). Omit to query across all classes.",
    ),
  quarter: z
    .number()
    .int()
    .min(1)
    .max(4)
    .optional()
    .describe("Marking period / quarter (1-4). Omit to use HAC's active current quarter."),
  status: z
    .enum(["all", "missing", "ungraded", "graded", "below_threshold"])
    .default("all")
    .describe(
      "Filter by assignment status: 'missing' (M/Z/0/INC), 'ungraded', 'graded', 'below_threshold' (under threshold or missing), or 'all'.",
    ),
  category: z
    .enum(["all", "aol", "pcl"])
    .default("all")
    .describe("Filter by FISD category: 'aol' (Assessment of Learning), 'pcl' (Progress Check for Learning), or 'all'."),
  threshold: z
    .number()
    .min(0)
    .max(100)
    .default(80)
    .describe("Percentage threshold used when status='below_threshold' (default 80)."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(30)
    .describe("Maximum number of assignment rows to return (1-100, default 30)."),
  force_refresh: z
    .boolean()
    .default(false)
    .describe("Bypass short cache and fetch fresh HAC data."),
};

export const assignmentsInputSchema = z.object(assignmentsInputShape);
export type AssignmentsInput = z.infer<typeof assignmentsInputSchema>;

const assignmentRowSchema = z.object({
  courseId: z.string(),
  courseTitle: z.string(),
  courseCode: z.string().nullable(),
  courseGrade: z.string().nullable(),
  name: z.string(),
  category: z.string().nullable(),
  categoryKind: z.enum(["aol", "pcl", "other"]),
  dateAssigned: z.string().nullable(),
  dateDue: z.string().nullable(),
  score: z.string().nullable(),
  totalPoints: z.string().nullable(),
  percent: z.number().nullable(),
  status: z.enum(["graded", "missing", "zero", "incomplete", "excused", "late", "ungraded", "other"]),
});

export const assignmentsOutputShape = {
  school_year: z.string().nullable(),
  selected_period: z.number().nullable(),
  matched_course: z
    .object({
      id: z.string(),
      title: z.string(),
      code: z.string().nullable(),
      grade: z.string().nullable(),
      lastUpdated: z.string().nullable(),
    })
    .nullable(),
  filters: z.object({
    status: z.enum(["all", "missing", "ungraded", "graded", "below_threshold"]),
    category: z.enum(["all", "aol", "pcl"]),
    threshold: z.number(),
    limit: z.number(),
  }),
  total_matching: z.number(),
  returned_count: z.number(),
  truncated: z.boolean(),
  assignments: z.array(assignmentRowSchema),
};

function matchesStatus(
  a: Assignment,
  status: AssignmentsInput["status"],
  threshold: number,
): boolean {
  if (status === "all") return true;
  if (status === "missing") return isMissingOrZero(a.status);
  if (status === "ungraded") return a.status === "ungraded";
  if (status === "graded") {
    return a.numericScore !== null || a.status === "graded" || a.status === "late";
  }
  // below_threshold
  if (isMissingOrZero(a.status)) return true;
  if (a.percent !== null) return a.percent < threshold;
  return false;
}

function matchesCategory(
  a: Assignment,
  category: AssignmentsInput["category"],
): boolean {
  if (category === "all") return true;
  return a.categoryKind === category;
}

export async function handleGetAssignments(
  service: HacService,
  input: AssignmentsInput,
): Promise<ToolHandlerResult<z.infer<z.ZodObject<typeof assignmentsOutputShape>>>> {
  const page = await service.getAssignmentsPage(
    input.quarter as 1 | 2 | 3 | 4 | undefined,
    input.force_refresh,
  );

  let targetCourses: Course[] = page.classes;
  let matchedCourse: Course | null = null;

  if (input.course) {
    const resolved = resolveCourseOrError(input.course, page.classes);
    if (!resolved.ok) {
      return resolved.result as ToolHandlerResult<z.infer<z.ZodObject<typeof assignmentsOutputShape>>>;
    }
    matchedCourse = resolved.course;
    targetCourses = [resolved.course];
  }

  const allRows: Array<z.infer<typeof assignmentRowSchema>> = [];
  for (const course of targetCourses) {
    for (const a of course.assignments) {
      if (!matchesCategory(a, input.category)) continue;
      if (!matchesStatus(a, input.status, input.threshold)) continue;
      allRows.push({
        courseId: course.id,
        courseTitle: course.title,
        courseCode: course.code,
        courseGrade: course.grade,
        name: a.name,
        category: a.category,
        categoryKind: a.categoryKind,
        dateAssigned: a.dateAssigned,
        dateDue: a.dateDue,
        score: a.score,
        totalPoints: a.totalPoints,
        percent: a.percent,
        status: a.status,
      });
    }
  }

  const totalMatching = allRows.length;
  const sliced = allRows.slice(0, input.limit);
  const truncated = totalMatching > sliced.length;

  const periodTag = page.selectedPeriod ? `Q${page.selectedPeriod}` : "Current Quarter";
  const scopeLabel = matchedCourse
    ? `${formatCourseLabel(matchedCourse)}${matchedCourse.grade ? ` — ${matchedCourse.grade}%` : ""}`
    : `All Classes (${targetCourses.length})`;

  const lines: string[] = [`## Assignments: ${scopeLabel} (${periodTag})`];
  lines.push(
    `Filters: status=\`${input.status}\`${input.status === "below_threshold" ? ` (<${input.threshold}%)` : ""}, category=\`${input.category}\` · Showing **${sliced.length}** of **${totalMatching}** matching item(s).`,
  );

  if (sliced.length === 0) {
    lines.push("", "No assignments matched these filters.");
  } else if (matchedCourse) {
    lines.push("", "| Assignment | Category | Due | Score | Status |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const row of sliced) {
      const cat =
        row.categoryKind === "aol"
          ? "AOL"
          : row.categoryKind === "pcl"
            ? "PCL"
            : row.category ?? "—";
      lines.push(
        `| ${row.name} | ${cat} | ${row.dateDue ?? "—"} | ${formatScoreValue(row.score, row.totalPoints, row.percent)} | ${row.status} |`,
      );
    }
  } else {
    lines.push("", "| Course | Assignment | Category | Due | Score |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const row of sliced) {
      const cat =
        row.categoryKind === "aol"
          ? "AOL"
          : row.categoryKind === "pcl"
            ? "PCL"
            : row.category ?? "—";
      lines.push(
        `| ${row.courseTitle} | ${row.name} | ${cat} | ${row.dateDue ?? "—"} | ${formatScoreValue(row.score, row.totalPoints, row.percent)} |`,
      );
    }
  }

  if (truncated) {
    lines.push(
      "",
      `> Showing first ${sliced.length} of ${totalMatching}. Narrow with \`course\`, \`status\`, \`category\`, or raise \`limit\` (up to 100).`,
    );
  }

  const nextHint = matchedCourse
    ? `Use \`hac_what_if_grade(course="${matchedCourse.title}", ...)\` to model retakes or upcoming AOL tests.`
    : "Pass `course` for a specific class breakdown or `hac_what_if_grade` to simulate grade impacts.";

  lines.push("", FISD_POLICY_FOOTER, `**Next:** ${nextHint}`);

  return {
    text: formatTextWithLimit(lines, "Narrow results using `course`, `status`, `category`, or a smaller `limit`."),
    structuredContent: {
      school_year: page.schoolYear,
      selected_period: page.selectedPeriod,
      matched_course: matchedCourse
        ? {
            id: matchedCourse.id,
            title: matchedCourse.title,
            code: matchedCourse.code,
            grade: matchedCourse.grade,
            lastUpdated: matchedCourse.lastUpdated,
          }
        : null,
      filters: {
        status: input.status,
        category: input.category,
        threshold: input.threshold,
        limit: input.limit,
      },
      total_matching: totalMatching,
      returned_count: sliced.length,
      truncated,
      assignments: sliced,
    },
  };
}
