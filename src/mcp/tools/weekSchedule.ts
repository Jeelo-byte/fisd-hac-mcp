import { z } from "zod";
import type { HacService } from "../../hac/client.js";
import { blockForPeriod, inferPlace, joinCourseWithSchedule } from "../../hac/fisd.js";
import { formatTextWithLimit, type ToolHandlerResult } from "../format.js";

export const weekScheduleInputShape = {
  start_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format")
    .optional()
    .describe("Optional Monday/anchor date in YYYY-MM-DD format. Omit for HAC's current week."),
  force_refresh: z
    .boolean()
    .default(false)
    .describe("Bypass short cache and fetch fresh HAC data."),
};

export const weekScheduleInputSchema = z.object(weekScheduleInputShape);
export type WeekScheduleInput = z.infer<typeof weekScheduleInputSchema>;

const weekItemSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("note"),
    text: z.string(),
  }),
  z.object({
    kind: z.literal("assignment"),
    title: z.string(),
    dueDate: z.string().nullable(),
    category: z.string().nullable(),
    categoryKind: z.enum(["aol", "pcl", "other"]),
    type: z.string().nullable(),
    maxScore: z.number().nullable(),
    score: z.number().nullable(),
    status: z.string().nullable(),
    gradeText: z.string().nullable(),
    canBeDropped: z.boolean().nullable(),
    extraCredit: z.boolean().nullable(),
    hasAttachments: z.boolean().nullable(),
  }),
]);

export const weekScheduleOutputShape = {
  start_date: z.string().nullable(),
  end_date: z.string().nullable(),
  days: z.array(
    z.object({
      date: z.string(),
      weekday: z.string().nullable(),
      cycle_day: z.enum(["A", "B"]).nullable(),
      classes: z.array(
        z.object({
          name: z.string(),
          code: z.string().nullable(),
          title: z.string(),
          period: z.string().nullable(),
          days: z.array(z.string()),
          meets_today: z.boolean(),
          teacher: z.string().nullable(),
          room: z.string().nullable(),
          place: z.enum(["campus", "ctec", "dual"]),
          block_time: z.string().nullable(),
          items: z.array(weekItemSchema),
        }),
      ),
    }),
  ),
};

function parseExplicitAbDays(daysList: string[]): Set<"A" | "B"> {
  const ab = new Set<"A" | "B">();
  for (const raw of daysList) {
    for (const token of raw.toUpperCase().split(/[^A-Z]+/).filter(Boolean)) {
      if (token === "A" || token === "B") {
        ab.add(token);
      } else if (token === "AB" || token === "BA") {
        ab.add("A");
        ab.add("B");
      }
    }
  }
  return ab;
}

function periodRank(period: string | null): number {
  const match = (period ?? "").match(/\d+/);
  return match ? Number(match[0]) : 99;
}

export async function handleGetWeekSchedule(
  service: HacService,
  input: WeekScheduleInput,
): Promise<ToolHandlerResult<z.infer<z.ZodObject<typeof weekScheduleOutputShape>>>> {
  const [weekView, scheduleData, student] = await Promise.all([
    service.getWeekView(input.start_date, input.force_refresh),
    service.getScheduleAndRequests(input.force_refresh),
    service.getStudentInfo(input.force_refresh).catch(() => null),
  ]);

  const enrichedDays = weekView.days.map((day) => {
    const mapped = day.classes.map((cls) => {
      const meta = joinCourseWithSchedule(
        { name: cls.name, code: null, title: cls.name },
        scheduleData.schedule,
      );
      const period = cls.period || meta.periods[0] || null;
      const room = meta.rooms[0] ?? null;
      const matchingEntry = scheduleData.schedule.find(
        (e) =>
          (meta.code && e.courseCode?.toUpperCase().includes(meta.code)) ||
          (e.courseName && e.courseName.toLowerCase().includes(meta.title.toLowerCase())),
      );
      const place = matchingEntry ? inferPlace(matchingEntry) : "campus";
      const block = place === "campus" ? blockForPeriod(period, student?.grade) : null;
      const blockTime = block ? `${block.start}-${block.end}` : null;

      const explicitAb = parseExplicitAbDays(meta.days);
      const meetsToday =
        day.cycleDay && explicitAb.size > 0 ? explicitAb.has(day.cycleDay) : true;

      return {
        name: cls.name,
        code: meta.code,
        title: meta.title,
        period,
        days: meta.days,
        meets_today: meetsToday,
        teacher: cls.teacher ?? meta.teacher,
        room,
        place,
        block_time: blockTime,
        items: cls.items,
      };
    });

    const visibleClasses = mapped
      .filter((cls) => cls.meets_today || cls.items.length > 0)
      .sort(
        (a, b) =>
          Number(b.meets_today) - Number(a.meets_today) ||
          periodRank(a.period) - periodRank(b.period) ||
          a.title.localeCompare(b.title),
      );

    return {
      date: day.date,
      weekday: day.weekday,
      cycle_day: day.cycleDay,
      classes: visibleClasses,
    };
  });

  const rangeLabel =
    weekView.startDate && weekView.endDate
      ? `${weekView.startDate} to ${weekView.endDate}`
      : "Current Week";

  const lines: string[] = [`## Weekly Schedule & Assignments (${rangeLabel})`];
  if (enrichedDays.length === 0) {
    lines.push("", "No weekly schedule rows were returned by HAC for this date range.");
  } else {
    for (const day of enrichedDays) {
      const cycleTag = day.cycle_day ? ` — **${day.cycle_day} Day**` : "";
      lines.push("", `### ${day.weekday ?? "Day"} (${day.date})${cycleTag}`);
      if (day.classes.length === 0) {
        lines.push("- No classes scheduled.");
        continue;
      }
      for (const cls of day.classes) {
        const metaBits = [
          cls.period ? `Per ${cls.period}` : null,
          cls.block_time,
          cls.room ? `Rm ${cls.room}` : null,
          cls.place !== "campus" ? cls.place.toUpperCase() : null,
          cls.teacher,
        ].filter(Boolean);
        const offDayTag = cls.meets_today ? "" : " _(off-day due/note)_";
        lines.push(
          `- **${cls.title}**${metaBits.length > 0 ? ` (${metaBits.join(" · ")})` : ""}${offDayTag}`,
        );

        for (const item of cls.items) {
          if (item.kind === "note") {
            lines.push(`  - _Note:_ ${item.text}`);
          } else {
            const cat =
              item.categoryKind === "aol"
                ? "AOL"
                : item.categoryKind === "pcl"
                  ? "PCL"
                  : item.category ?? "Task";
            const flags = [
              item.extraCredit ? "Extra Credit" : null,
              item.canBeDropped ? "Droppable" : null,
              item.hasAttachments ? "Attachment" : null,
            ].filter(Boolean);
            const scoreStr = item.gradeText
              ? ` — \`${item.gradeText}\``
              : item.maxScore !== null
                ? ` — ${item.maxScore} pts`
                : "";
            lines.push(
              `  - [${cat}] ${item.title}${scoreStr}${flags.length > 0 ? ` _(${flags.join(", ")})_` : ""}`,
            );
          }
        }
      }
    }
  }

  lines.push(
    "",
    "**Next:** Call `hac_get_assignments(course=...)` for full quarter assignment lists, or `hac_get_updates` to see newly posted scores.",
  );

  return {
    text: formatTextWithLimit(lines),
    structuredContent: {
      start_date: weekView.startDate,
      end_date: weekView.endDate,
      days: enrichedDays,
    },
  };
}
