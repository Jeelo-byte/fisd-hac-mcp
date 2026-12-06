import { z } from "zod";
import type { HacService } from "../../hac/client.js";
import { formatTextWithLimit, type ToolHandlerResult } from "../format.js";

export const attendanceInputShape = {
  month: z
    .number()
    .int()
    .min(1)
    .max(12)
    .optional()
    .describe("Month number (1-12). Omit to use HAC's currently displayed month."),
  year: z
    .number()
    .int()
    .min(2000)
    .max(2100)
    .optional()
    .describe("Four-digit year (e.g., 2026). Omit to use HAC's currently displayed year."),
  include_present_days: z
    .boolean()
    .default(false)
    .describe("Include days where every period was marked Present (default false to keep output concise)."),
  force_refresh: z
    .boolean()
    .default(false)
    .describe("Bypass short cache and fetch fresh HAC data."),
};

export const attendanceInputSchema = z.object(attendanceInputShape);
export type AttendanceInput = z.infer<typeof attendanceInputSchema>;

export const attendanceOutputShape = {
  month: z.string().nullable(),
  month_number: z.number().nullable(),
  year: z.number().nullable(),
  summary: z.object({
    total_days_recorded: z.number(),
    excused_events: z.number(),
    unexcused_events: z.number(),
    tardy_events: z.number(),
    other_events: z.number(),
    present_events: z.number(),
  }),
  days: z.array(
    z.object({
      date: z.string(),
      events: z.array(
        z.object({
          period: z.number(),
          status: z.enum(["Present", "Excused", "Unexcused", "Tardy", "Other"]),
          detail: z.string(),
        }),
      ),
    }),
  ),
};

export async function handleGetAttendance(
  service: HacService,
  input: AttendanceInput,
): Promise<ToolHandlerResult<z.infer<z.ZodObject<typeof attendanceOutputShape>>>> {
  const attendance = await service.getAttendance(
    input.month,
    input.year,
    input.force_refresh,
  );

  let excused = 0;
  let unexcused = 0;
  let tardy = 0;
  let other = 0;
  let present = 0;

  for (const day of attendance.days) {
    for (const event of day.events) {
      if (event.status === "Excused") excused += 1;
      else if (event.status === "Unexcused") unexcused += 1;
      else if (event.status === "Tardy") tardy += 1;
      else if (event.status === "Present") present += 1;
      else other += 1;
    }
  }

  const filteredDays = attendance.days
    .map((day) => {
      const visibleEvents = input.include_present_days
        ? day.events
        : day.events.filter((e) => e.status !== "Present");
      return {
        date: day.date,
        events: visibleEvents,
      };
    })
    .filter((day) => day.events.length > 0);

  const monthLabel =
    attendance.month && attendance.year
      ? `${attendance.month} ${attendance.year}`
      : "Attendance";

  const lines: string[] = [
    `## Attendance Summary (${monthLabel})`,
    `- **Unexcused / Absent events:** ${unexcused}`,
    `- **Excused events:** ${excused}`,
    `- **Tardy events:** ${tardy}`,
    `- **Other notes:** ${other}`,
  ];

  if (input.include_present_days) {
    lines.push(`- **Present events:** ${present}`);
  }

  lines.push("");
  if (filteredDays.length === 0) {
    lines.push(
      input.include_present_days
        ? "No attendance events were recorded in HAC for this month."
        : "No absences, tardies, or other non-present events found for this month.",
    );
  } else {
    lines.push(
      input.include_present_days
        ? "### Daily Attendance Events"
        : "### Absences, Tardies & Non-Present Events",
    );
    for (const day of filteredDays) {
      const details = day.events
        .map((e) => `Per ${e.period}: **${e.status}** (${e.detail})`)
        .join("; ");
      lines.push(`- **${day.date}**: ${details}`);
    }
  }

  if (input.month || input.year) {
    const requestedLabel = `${input.month ?? attendance.monthNumber ?? "?"}/${input.year ?? attendance.year ?? "?"}`;
    const gotLabel = `${attendance.monthNumber ?? "?"}/${attendance.year ?? "?"}`;
    if (requestedLabel !== gotLabel && attendance.monthNumber !== null) {
      lines.push(
        "",
        `> Note: HAC displayed **${monthLabel}** (closest reachable calendar month to requested ${requestedLabel}).`,
      );
    }
  }

  return {
    text: formatTextWithLimit(lines),
    structuredContent: {
      month: attendance.month,
      month_number: attendance.monthNumber,
      year: attendance.year,
      summary: {
        total_days_recorded: attendance.days.filter((d) => d.events.length > 0).length,
        excused_events: excused,
        unexcused_events: unexcused,
        tardy_events: tardy,
        other_events: other,
        present_events: present,
      },
      days: filteredDays,
    },
  };
}
