import { z } from "zod";
import type { HacService } from "../../hac/client.js";
import { isMissingOrZero, joinCourseWithSchedule } from "../../hac/fisd.js";
import {
  FISD_POLICY_FOOTER,
  formatTextWithLimit,
  type ToolHandlerResult,
} from "../format.js";

export const overviewInputShape = {
  quarter: z
    .number()
    .int()
    .min(1)
    .max(4)
    .optional()
    .describe("Marking period / quarter (1-4). Omit to use HAC's active current quarter."),
  force_refresh: z
    .boolean()
    .default(false)
    .describe("Bypass short cache and fetch fresh HAC data."),
};

export const overviewInputSchema = z.object(overviewInputShape);
export type OverviewInput = z.infer<typeof overviewInputSchema>;

export const overviewOutputShape = {
  student: z
    .object({
      name: z.string(),
      campus: z.string(),
      grade: z.string(),
      id: z.string().nullable(),
    })
    .nullable(),
  school_year: z.string().nullable(),
  current_period: z.number().nullable(),
  selected_period: z.number().nullable(),
  gpa: z.object({
    weighted: z.string().nullable(),
    unweighted: z.string().nullable(),
    rank: z.string().nullable(),
  }),
  classes: z.array(
    z.object({
      id: z.string(),
      code: z.string().nullable(),
      title: z.string(),
      grade: z.string().nullable(),
      numeric_grade: z.number().nullable(),
      teacher: z.string().nullable(),
      periods: z.array(z.string()),
      days: z.array(z.string()),
      last_updated: z.string().nullable(),
      total_assignments: z.number(),
      aol_count: z.number(),
      pcl_count: z.number(),
      missing_or_zero_count: z.number(),
    }),
  ),
};

export async function handleGetOverview(
  service: HacService,
  input: OverviewInput,
): Promise<ToolHandlerResult<z.infer<z.ZodObject<typeof overviewOutputShape>>>> {
  const bundle = await service.getOverviewBundle(
    input.quarter as 1 | 2 | 3 | 4 | undefined,
    input.force_refresh,
  );

  const classes = bundle.assignments.classes.map((course) => {
    const meta = joinCourseWithSchedule(course, bundle.schedule);
    const aolCount = course.assignments.filter((a) => a.categoryKind === "aol").length;
    const pclCount = course.assignments.filter((a) => a.categoryKind === "pcl").length;
    const missingCount = course.assignments.filter((a) => isMissingOrZero(a.status)).length;
    return {
      id: course.id,
      code: meta.code,
      title: meta.title,
      grade: course.grade,
      numeric_grade: course.numericGrade,
      teacher: meta.teacher,
      periods: meta.periods,
      days: meta.days,
      last_updated: course.lastUpdated,
      total_assignments: course.assignments.length,
      aol_count: aolCount,
      pcl_count: pclCount,
      missing_or_zero_count: missingCount,
    };
  });

  const periodTag = bundle.assignments.selectedPeriod
    ? `Q${bundle.assignments.selectedPeriod}`
    : "Current Quarter";
  const yearTag = bundle.assignments.schoolYear ?? "Current Year";

  const lines: string[] = [`## Frisco ISD Academic Overview (${yearTag} · ${periodTag})`];

  if (bundle.student?.name) {
    const idBit = bundle.student.id ? ` (ID: ${bundle.student.id})` : "";
    lines.push(
      `**Student:** ${bundle.student.name}${idBit} · Grade ${bundle.student.grade || "—"} · ${bundle.student.campus || "FISD"}`,
    );
  }

  const gpaParts: string[] = [];
  if (bundle.gpa.weighted) gpaParts.push(`Weighted GPA: **${bundle.gpa.weighted}**`);
  if (bundle.gpa.unweighted) gpaParts.push(`Unweighted GPA: **${bundle.gpa.unweighted}**`);
  if (bundle.gpa.rank) gpaParts.push(`Rank: **${bundle.gpa.rank}**`);
  if (gpaParts.length > 0) {
    lines.push(gpaParts.join(" · "));
  }

  lines.push("");
  if (classes.length === 0) {
    lines.push("No classes found for this marking period.");
  } else {
    lines.push("| Course | Grade | Teacher | Per / Days | AOL / PCL | Missing | Updated |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- |");
    for (const c of classes) {
      const courseLabel = c.code ? `${c.title} (${c.code})` : c.title;
      const gradeLabel = c.grade ? `**${c.grade}%**` : "—";
      const teacher = c.teacher ?? "—";
      const perDays =
        [c.periods.join("/"), c.days.join("/")].filter(Boolean).join(" · ") || "—";
      const counts = `${c.aol_count} / ${c.pcl_count}`;
      const missing = c.missing_or_zero_count > 0 ? `**${c.missing_or_zero_count}**` : "0";
      const updated = c.last_updated ?? "—";
      lines.push(
        `| ${courseLabel} | ${gradeLabel} | ${teacher} | ${perDays} | ${counts} | ${missing} | ${updated} |`,
      );
    }
  }

  const classesWithMissing = classes.filter((c) => c.missing_or_zero_count > 0);
  const lowClasses = classes.filter((c) => c.numeric_grade !== null && c.numeric_grade < 80);

  const hints: string[] = [];
  if (classesWithMissing.length > 0) {
    hints.push(
      `Call \`hac_get_assignments(course="${classesWithMissing[0].title}", status="missing")\` to inspect missing work`,
    );
  } else if (lowClasses.length > 0) {
    hints.push(
      `Call \`hac_get_assignments(course="${lowClasses[0].title}")\` or \`hac_what_if_grade(course="${lowClasses[0].title}", target_grade=85, next_assignment_points=100)\``,
    );
  } else {
    hints.push(
      "Call `hac_get_assignments(course=...)` to inspect assignment scores in any class, or `hac_get_updates` to track changes since last check",
    );
  }

  lines.push("", FISD_POLICY_FOOTER, `**Next:** ${hints.join("; ")}.`);

  const structuredContent: z.infer<z.ZodObject<typeof overviewOutputShape>> = {
    student: bundle.student
      ? {
          name: bundle.student.name,
          campus: bundle.student.campus,
          grade: bundle.student.grade,
          id: bundle.student.id,
        }
      : null,
    school_year: bundle.assignments.schoolYear,
    current_period: bundle.assignments.currentPeriod,
    selected_period: bundle.assignments.selectedPeriod,
    gpa: bundle.gpa,
    classes,
  };

  return {
    text: formatTextWithLimit(lines),
    structuredContent,
  };
}
