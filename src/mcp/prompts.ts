import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

export function registerHacPrompts(server: McpServer): void {
  server.registerPrompt(
    "daily_grade_briefing",
    {
      title: "Daily Frisco ISD Briefing",
      description:
        "Morning or evening student briefing covering newly posted grades, missing assignments, A/B day schedule, and upcoming due dates.",
    },
    () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              "Run a daily Frisco ISD HAC briefing for me:",
              "1. Call `hac_get_updates` (with `mark_as_seen: true`) to get new grades, score changes, missing/zero alerts, and upcoming assignments.",
              "2. Call `hac_get_week_schedule` to check today's and tomorrow's A/B day cycle, class periods, teacher notes, and weekly due dates.",
              "3. Present a scannable briefing separated into: (a) What changed since last check, (b) Urgent missing/zero AOL items first, (c) Today & tomorrow A/B schedule + due dates.",
              "Keep Assessment of Learning (AOL) items clearly distinguished from Progress Checks for Learning (PCL).",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "grade_recovery_plan",
    {
      title: "Grade Recovery & Target Plan",
      description:
        "Audit classes below a target grade, surface missing or low AOL work, and calculate concrete score targets.",
      argsSchema: {
        target_grade: z
          .string()
          .optional()
          .describe("Target numeric percentage grade to aim for across classes (default '90')."),
      },
    },
    ({ target_grade }) => {
      const target = target_grade?.trim() || "90";
      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: [
                `Build a grade recovery plan aiming for **${target}%** in my Frisco ISD classes:`,
                "1. Call `hac_get_overview` to inspect current averages and missing counts across all classes.",
                `2. For any class below ${target}% or with missing assignments, call \`hac_get_assignments\` (filter \`status: "below_threshold"\`, \`threshold: ${target}\`).`,
                `3. For each class below ${target}%, call \`hac_what_if_grade\` using \`target_grade: ${target}\` with \`next_assignment_points: 100\` (and model retakes with \`hypothetical_assignments\` if there are low/missing AOL grades).`,
                "4. Present a prioritized action plan ranked by highest AOL impact first.",
              ].join("\n"),
            },
          },
        ],
      };
    },
  );
}
