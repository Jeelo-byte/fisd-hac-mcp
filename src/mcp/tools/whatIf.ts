import { z } from "zod";
import type { HacService } from "../../hac/client.js";
import { simulateGrade } from "../../hac/fisd.js";
import {
  FISD_POLICY_FOOTER,
  formatPercent,
  formatTextWithLimit,
  resolveCourseOrError,
  type ToolHandlerResult,
} from "../format.js";

const hypotheticalItemSchema = z.object({
  name: z.string().optional().describe("Label for the hypothetical AOL assignment."),
  score: z.number().min(0).describe("Hypothetical points earned (>= 0)."),
  total_points: z.number().positive().describe("Total points possible (> 0)."),
  replace_existing: z
    .string()
    .optional()
    .describe("Existing AOL assignment name to replace (e.g., modeling a retake or correction)."),
});

export const whatIfInputShape = {
  course: z
    .string()
    .trim()
    .min(1)
    .describe("Course name, abbreviation, or catalog code (e.g., 'AP Biology', 'chem', 'calc')."),
  quarter: z
    .number()
    .int()
    .min(1)
    .max(4)
    .optional()
    .describe("Marking period / quarter (1-4). Omit for current active quarter."),
  target_grade: z
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe("Target AOL percentage (0-100) for target-score mode. Must pair with next_assignment_points."),
  next_assignment_points: z
    .number()
    .positive()
    .optional()
    .describe("Point value of the upcoming AOL assessment (> 0). Must pair with target_grade."),
  hypothetical_assignments: z
    .array(hypotheticalItemSchema)
    .optional()
    .describe("One or more hypothetical new AOL scores or existing AOL replacements (retakes)."),
  force_refresh: z
    .boolean()
    .default(false)
    .describe("Bypass short cache and fetch fresh HAC data."),
};

export const whatIfInputSchema = z.object(whatIfInputShape);
export type WhatIfInput = z.infer<typeof whatIfInputSchema>;

export const whatIfOutputShape = {
  mode: z.enum(["target", "hypothetical"]),
  course_title: z.string(),
  course_code: z.string().nullable(),
  official_course_grade: z.number().nullable(),
  current_aol_average: z.number().nullable(),
  projected_aol_average: z.number().nullable(),
  delta: z.number().nullable(),
  earned_points: z.number(),
  possible_points: z.number(),
  counted_aol: z.number(),
  missing_totals_excluded: z.number(),
  target_grade: z.number().nullable(),
  next_assignment_points: z.number().nullable(),
  required_score: z.number().nullable(),
  required_percent: z.number().nullable(),
  max_possible_grade: z.number().nullable(),
  reachable: z.boolean().nullable(),
  achieved_with_zero: z.boolean().nullable(),
  applied_changes: z.array(
    z.object({
      name: z.string(),
      action: z.enum(["added", "replaced"]),
      score: z.number(),
      totalPoints: z.number(),
      percent: z.number(),
    }),
  ),
};

export async function handleWhatIfGrade(
  service: HacService,
  input: WhatIfInput,
): Promise<ToolHandlerResult<z.infer<z.ZodObject<typeof whatIfOutputShape>>>> {
  const hasTargetMode =
    input.target_grade !== undefined && input.next_assignment_points !== undefined;
  const hasScenarioMode =
    Array.isArray(input.hypothetical_assignments) && input.hypothetical_assignments.length > 0;

  if (!hasTargetMode && !hasScenarioMode) {
    return {
      isError: true,
      text: [
        "Missing simulation parameters for `hac_what_if_grade`.",
        "",
        "Choose one of two modes:",
        "1. **Target mode**: pass both `target_grade` (0-100) and `next_assignment_points` (> 0).",
        "2. **Hypothetical / retake mode**: pass `hypothetical_assignments` with `{ score, total_points, replace_existing? }`.",
      ].join("\n"),
    };
  }

  const page = await service.getAssignmentsPage(
    input.quarter as 1 | 2 | 3 | 4 | undefined,
    input.force_refresh,
  );

  const resolved = resolveCourseOrError(input.course, page.classes);
  if (!resolved.ok) {
    return resolved.result as ToolHandlerResult<z.infer<z.ZodObject<typeof whatIfOutputShape>>>;
  }

  const sim = simulateGrade(resolved.course, {
    targetGrade: input.target_grade,
    nextAssignmentPoints: input.next_assignment_points,
    hypotheticalAssignments: input.hypothetical_assignments,
  });

  if (sim.mode === "error") {
    return {
      isError: true,
      text: sim.message,
    };
  }

  const lines: string[] = [];
  const label = sim.courseCode ? `${sim.courseTitle} (${sim.courseCode})` : sim.courseTitle;

  if (sim.mode === "target") {
    lines.push(`## What-If Target Grade: ${label}`);
    lines.push(
      `- **Current official HAC average:** ${sim.officialCourseGrade !== null ? `${sim.officialCourseGrade.toFixed(2)}%` : "—"}`,
    );
    lines.push(
      `- **Current AOL point basis:** ${sim.earned} / ${sim.possible} pts (${formatPercent(sim.currentAolAverage)}, across ${sim.countedAol} graded AOL item(s))`,
    );
    lines.push(
      `- **Target:** **${sim.targetGrade.toFixed(1)}%** on a **${sim.nextAssignmentPoints}-point** AOL assessment`,
    );
    lines.push("");

    if (sim.achievedWithZero) {
      lines.push(
        `You already clear **${sim.targetGrade.toFixed(1)}%** even with **0 / ${sim.nextAssignmentPoints} (0.0%)** on this assessment (maximum possible: **${sim.maxPossibleGrade.toFixed(1)}%**).`,
      );
    } else if (sim.reachable) {
      lines.push(
        `You need at least **${sim.requiredScore.toFixed(1)} / ${sim.nextAssignmentPoints} (${sim.requiredPercent.toFixed(1)}%)** to reach **${sim.targetGrade.toFixed(1)}%** (maximum possible: **${sim.maxPossibleGrade.toFixed(1)}%**).`,
      );
    } else {
      lines.push(
        `A **${sim.targetGrade.toFixed(1)}%** is **not reachable** with a single ${sim.nextAssignmentPoints}-point AOL assessment alone (even a 100% yields **${sim.maxPossibleGrade.toFixed(1)}%**).`,
      );
    }

    if (sim.missingTotals > 0) {
      lines.push(
        "",
        `> Note: ${sim.missingTotals} graded AOL item(s) lacked \`totalPoints\` in HAC and were excluded from the point sum.`,
      );
    }

    lines.push(
      "",
      FISD_POLICY_FOOTER,
      "**Next:** Try `hypothetical_assignments` with `replace_existing` to check how retaking an earlier AOL test affects the average.",
    );

    return {
      text: formatTextWithLimit(lines),
      structuredContent: {
        mode: "target",
        course_title: sim.courseTitle,
        course_code: sim.courseCode,
        official_course_grade: sim.officialCourseGrade,
        current_aol_average: sim.currentAolAverage,
        projected_aol_average: sim.reachable ? sim.targetGrade : sim.maxPossibleGrade,
        delta:
          sim.currentAolAverage !== null
            ? (sim.reachable ? sim.targetGrade : sim.maxPossibleGrade) - sim.currentAolAverage
            : null,
        earned_points: sim.earned,
        possible_points: sim.possible,
        counted_aol: sim.countedAol,
        missing_totals_excluded: sim.missingTotals,
        target_grade: sim.targetGrade,
        next_assignment_points: sim.nextAssignmentPoints,
        required_score: sim.requiredScore,
        required_percent: sim.requiredPercent,
        max_possible_grade: sim.maxPossibleGrade,
        reachable: sim.reachable,
        achieved_with_zero: sim.achievedWithZero,
        applied_changes: [],
      },
    };
  }

  // Scenario / hypothetical mode
  lines.push(`## What-If Grade Simulation: ${label}`);
  lines.push(
    `- **Before (AOL point sum):** ${sim.beforeEarned} / ${sim.beforePossible} pts (**${formatPercent(sim.beforeAverage)}**) · Official HAC grade: ${sim.officialCourseGrade !== null ? `${sim.officialCourseGrade.toFixed(2)}%` : "—"}`,
  );
  lines.push(
    `- **Projected after changes:** ${sim.afterEarned} / ${sim.afterPossible} pts (**${formatPercent(sim.afterAverage)}**)${sim.delta !== null ? ` (${sim.delta >= 0 ? "+" : ""}${sim.delta.toFixed(2)} pts)` : ""}`,
  );
  lines.push("", "### Simulated Changes");
  for (const ch of sim.appliedChanges) {
    lines.push(
      `- [${ch.action}] **${ch.name}**: ${ch.score}/${ch.totalPoints} (${ch.percent.toFixed(1)}%)`,
    );
  }

  if (sim.missingTotals > 0) {
    lines.push(
      "",
      `> Note: ${sim.missingTotals} graded AOL item(s) lacked \`totalPoints\` in HAC and were excluded from the point sum.`,
    );
  }

  lines.push("", FISD_POLICY_FOOTER);

  return {
    text: formatTextWithLimit(lines),
    structuredContent: {
      mode: "hypothetical",
      course_title: sim.courseTitle,
      course_code: sim.courseCode,
      official_course_grade: sim.officialCourseGrade,
      current_aol_average: sim.beforeAverage,
      projected_aol_average: sim.afterAverage,
      delta: sim.delta,
      earned_points: sim.afterEarned,
      possible_points: sim.afterPossible,
      counted_aol: sim.countedAol,
      missing_totals_excluded: sim.missingTotals,
      target_grade: null,
      next_assignment_points: null,
      required_score: null,
      required_percent: null,
      max_possible_grade: null,
      reachable: null,
      achieved_with_zero: null,
      applied_changes: sim.appliedChanges,
    },
  };
}
