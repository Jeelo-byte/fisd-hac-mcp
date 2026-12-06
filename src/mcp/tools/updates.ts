import { z } from "zod";
import type { HacService } from "../../hac/client.js";
import { computeGradeUpdates } from "../../hac/diff.js";
import { todayCentralIso } from "../../hac/fisd.js";
import { loadBaseline, saveBaseline } from "../../store/baseline.js";
import {
  FISD_POLICY_FOOTER,
  formatScoreValue,
  formatTextWithLimit,
  type ToolHandlerResult,
} from "../format.js";

export const updatesInputShape = {
  mark_as_seen: z
    .boolean()
    .default(true)
    .describe(
      "Save the fetched grades as the new encrypted local baseline (default true). Set false to preview diffs without advancing the baseline.",
    ),
  upcoming_days: z
    .number()
    .int()
    .min(1)
    .max(30)
    .default(7)
    .describe("Number of days ahead (1-30, default 7) to include upcoming ungraded due dates."),
  force_refresh: z
    .boolean()
    .default(false)
    .describe("Bypass the short in-memory cache and fetch fresh data from HAC."),
};

export const updatesInputSchema = z.object(updatesInputShape);
export type UpdatesInput = z.infer<typeof updatesInputSchema>;

const gradeChangeItemSchema = z.object({
  courseId: z.string(),
  courseTitle: z.string(),
  courseCode: z.string().nullable(),
  assignmentName: z.string(),
  category: z.string().nullable(),
  categoryKind: z.enum(["aol", "pcl", "other"]),
  dateDue: z.string().nullable(),
  score: z.string(),
  totalPoints: z.string().nullable(),
  percent: z.number().nullable(),
  previousScore: z.string().nullable(),
  previousTotalPoints: z.string().nullable(),
});

export const updatesOutputShape = {
  is_initial_baseline: z.boolean(),
  quarter_rolled_over: z.boolean(),
  baseline_updated: z.boolean(),
  school_year: z.string().nullable(),
  current_period: z.number().nullable(),
  previous_fetched_at: z.string().nullable(),
  fetched_at: z.string(),
  course_grade_changes: z.array(
    z.object({
      courseId: z.string(),
      courseTitle: z.string(),
      courseCode: z.string().nullable(),
      previousGrade: z.string().nullable(),
      currentGrade: z.string().nullable(),
    }),
  ),
  new_grades: z.array(gradeChangeItemSchema),
  changed_grades: z.array(gradeChangeItemSchema),
  new_assignments: z.array(
    z.object({
      courseId: z.string(),
      courseTitle: z.string(),
      courseCode: z.string().nullable(),
      assignmentName: z.string(),
      category: z.string().nullable(),
      categoryKind: z.enum(["aol", "pcl", "other"]),
      dateAssigned: z.string().nullable(),
      dateDue: z.string().nullable(),
      totalPoints: z.string().nullable(),
    }),
  ),
  missing_alerts: z.array(
    z.object({
      courseId: z.string(),
      courseTitle: z.string(),
      courseCode: z.string().nullable(),
      assignmentName: z.string(),
      category: z.string().nullable(),
      categoryKind: z.enum(["aol", "pcl", "other"]),
      dateDue: z.string().nullable(),
      score: z.string().nullable(),
      totalPoints: z.string().nullable(),
      status: z.string(),
    }),
  ),
  upcoming_due: z.array(
    z.object({
      courseId: z.string(),
      courseTitle: z.string(),
      courseCode: z.string().nullable(),
      assignmentName: z.string(),
      category: z.string().nullable(),
      categoryKind: z.enum(["aol", "pcl", "other"]),
      dateDueIso: z.string(),
      dateDueRaw: z.string(),
      totalPoints: z.string().nullable(),
    }),
  ),
};

export async function handleGetUpdates(
  service: HacService,
  input: UpdatesInput,
  storageDir?: string,
  now = new Date(),
): Promise<ToolHandlerResult<z.infer<z.ZodObject<typeof updatesOutputShape>>>> {
  const previous = loadBaseline(service.username, storageDir);
  const page = await service.getAssignmentsPage(undefined, input.force_refresh);
  const fetchedAt = now.toISOString();
  const todayIso = todayCentralIso(now);

  const report = computeGradeUpdates(
    previous,
    {
      schoolYear: page.schoolYear,
      currentPeriod: page.currentPeriod,
      classes: page.classes,
      fetchedAt,
    },
    {
      todayIso,
      upcomingDays: input.upcoming_days,
    },
  );

  if (input.mark_as_seen) {
    saveBaseline(
      service.username,
      {
        version: 1,
        schoolYear: page.schoolYear,
        currentPeriod: page.currentPeriod,
        fetchedAt,
        classes: page.classes,
      },
      storageDir,
    );
  }

  const lines: string[] = [];
  const quarterLabel = page.currentPeriod ? `Q${page.currentPeriod}` : "Current Quarter";
  const yearLabel = page.schoolYear ?? "Current Year";
  lines.push(`## HAC Assignment & Grade Updates (${yearLabel} · ${quarterLabel})`);

  if (report.isInitialBaseline) {
    lines.push(
      `> Baseline initialized for **${service.username}**. Future runs of \`hac_get_updates\` will diff against this snapshot to highlight newly posted grades, score changes, and added assignments.`,
    );
  } else if (report.quarterRolledOver) {
    lines.push(
      `> HAC moved to **${quarterLabel}** since your last check (${previous?.fetchedAt ?? "prior run"}). Prior-quarter items were not flagged as new.`,
    );
  } else if (report.previousFetchedAt) {
    lines.push(`Comparing against baseline from \`${report.previousFetchedAt}\`.`);
  }

  if (report.courseGradeChanges.length > 0) {
    lines.push("", "### Course Average Changes");
    for (const c of report.courseGradeChanges) {
      lines.push(
        `- **${c.courseTitle}**: ${c.previousGrade ?? "—"}% → **${c.currentGrade ?? "—"}%**`,
      );
    }
  }

  if (report.newGrades.length > 0) {
    lines.push("", `### New Posted Grades (${report.newGrades.length})`);
    for (const item of report.newGrades) {
      const catTag = item.categoryKind === "aol" ? "AOL" : item.categoryKind === "pcl" ? "PCL" : item.category ?? "Other";
      lines.push(
        `- **${item.courseTitle}** · ${item.assignmentName} [${catTag}]: **${formatScoreValue(item.score, item.totalPoints, item.percent)}**`,
      );
    }
  }

  if (report.changedGrades.length > 0) {
    lines.push("", `### Updated Scores (${report.changedGrades.length})`);
    for (const item of report.changedGrades) {
      const prev = item.previousScore?.trim()
        ? item.previousTotalPoints
          ? `${item.previousScore}/${item.previousTotalPoints}`
          : item.previousScore
        : "Ungraded";
      const catTag = item.categoryKind === "aol" ? "AOL" : item.categoryKind === "pcl" ? "PCL" : item.category ?? "Other";
      lines.push(
        `- **${item.courseTitle}** · ${item.assignmentName} [${catTag}]: ${prev} → **${formatScoreValue(item.score, item.totalPoints, item.percent)}**`,
      );
    }
  }

  if (report.newAssignments.length > 0) {
    lines.push("", `### Newly Listed Assignments (${report.newAssignments.length})`);
    for (const item of report.newAssignments) {
      const catTag = item.categoryKind === "aol" ? "AOL" : item.categoryKind === "pcl" ? "PCL" : item.category ?? "Other";
      const due = item.dateDue ? ` (due ${item.dateDue})` : "";
      const pts = item.totalPoints ? ` · ${item.totalPoints} pts` : "";
      lines.push(`- **${item.courseTitle}** · ${item.assignmentName} [${catTag}]${due}${pts}`);
    }
  }

  if (
    !report.isInitialBaseline &&
    !report.quarterRolledOver &&
    report.courseGradeChanges.length === 0 &&
    report.newGrades.length === 0 &&
    report.changedGrades.length === 0 &&
    report.newAssignments.length === 0
  ) {
    lines.push("", "No new grades, score changes, or newly listed assignments since your last check.");
  }

  const aolMissingCount = report.missingAlerts.filter((a) => a.categoryKind === "aol").length;
  const pclMissingCount = report.missingAlerts.filter((a) => a.categoryKind === "pcl").length;
  const missingHeading =
    report.missingAlerts.length > 0
      ? `### Missing / Zero / Incomplete Alerts (${report.missingAlerts.length} total: ${aolMissingCount} AOL, ${pclMissingCount} PCL)`
      : "### Missing / Zero / Incomplete Alerts (0)";

  lines.push("", missingHeading);
  if (report.missingAlerts.length === 0) {
    lines.push("- None right now.");
  } else {
    for (const alert of report.missingAlerts) {
      const catTag = alert.categoryKind === "aol" ? "AOL" : alert.categoryKind === "pcl" ? "PCL" : alert.category ?? "Other";
      const due = alert.dateDue ? ` (due ${alert.dateDue})` : "";
      const pts = alert.totalPoints ? `/${alert.totalPoints}` : "";
      lines.push(
        `- **${alert.courseTitle}** · ${alert.assignmentName} [${catTag}]: \`${alert.score ?? alert.status}\`${pts}${due}`,
      );
    }
  }

  lines.push("", `### Upcoming Ungraded Due Dates (Next ${input.upcoming_days} Days: ${report.upcomingDue.length})`);
  if (report.upcomingDue.length === 0) {
    lines.push(`- No ungraded assignments due between ${todayIso} and the next ${input.upcoming_days} days in Assignments view.`);
  } else {
    for (const up of report.upcomingDue) {
      const catTag = up.categoryKind === "aol" ? "AOL" : up.categoryKind === "pcl" ? "PCL" : up.category ?? "Other";
      const pts = up.totalPoints ? ` · ${up.totalPoints} pts` : "";
      lines.push(`- **${up.dateDueIso}** — **${up.courseTitle}**: ${up.assignmentName} [${catTag}]${pts}`);
    }
  }

  const nextHints: string[] = [];
  if (report.missingAlerts.length > 0) {
    nextHints.push(
      `Use \`hac_get_assignments(course="${report.missingAlerts[0].courseTitle}", status="missing")\` to inspect missing details`,
    );
  }
  if (report.newGrades.some((g) => g.categoryKind === "aol") || report.changedGrades.some((g) => g.categoryKind === "aol")) {
    nextHints.push("use `hac_what_if_grade` to simulate target scores or retakes");
  }
  nextHints.push("use `hac_get_week_schedule` for A/B day cycle and teacher notes");

  lines.push("", FISD_POLICY_FOOTER, `**Next:** ${nextHints.join("; ")}.`);

  const structuredContent: z.infer<z.ZodObject<typeof updatesOutputShape>> = {
    is_initial_baseline: report.isInitialBaseline,
    quarter_rolled_over: report.quarterRolledOver,
    baseline_updated: input.mark_as_seen,
    school_year: report.schoolYear,
    current_period: report.currentPeriod,
    previous_fetched_at: report.previousFetchedAt,
    fetched_at: report.fetchedAt,
    course_grade_changes: report.courseGradeChanges,
    new_grades: report.newGrades,
    changed_grades: report.changedGrades,
    new_assignments: report.newAssignments,
    missing_alerts: report.missingAlerts,
    upcoming_due: report.upcomingDue,
  };

  return {
    text: formatTextWithLimit(lines, "Reduce `upcoming_days` or query a specific course with `hac_get_assignments`."),
    structuredContent,
  };
}
