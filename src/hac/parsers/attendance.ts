import * as cheerio from "cheerio";
import type { AttendanceDay, AttendanceEvent, AttendanceEventStatus, AttendanceMonth } from "../types.js";
import { clean } from "./utils.js";

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function monthNumberFromName(name: string): number | null {
  const index = MONTH_NAMES.findIndex((m) => m.toLowerCase() === name.trim().toLowerCase());
  return index >= 0 ? index + 1 : null;
}

function classifyAttendanceStatus(rawText: string): AttendanceEventStatus {
  const lower = rawText.toLowerCase();
  if (lower.includes("present")) return "Present";
  if (lower.includes("unexcused")) return "Unexcused";
  if (lower.includes("excused")) return "Excused";
  if (lower.includes("tardy") || lower.includes("late")) return "Tardy";
  if (lower.includes("absent") || lower.includes("truancy")) return "Unexcused";
  return "Other";
}

export function parseAttendanceEvents(titleAttr: string | undefined): AttendanceEvent[] {
  if (!titleAttr) return [];
  const lines = titleAttr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const events: AttendanceEvent[] = [];

  let i = 0;
  while (i < lines.length) {
    if (/^\d+$/.test(lines[i])) {
      const period = Number(lines[i]);
      i += 1;
      let detail = "Recorded";
      if (i < lines.length && !/^\d+$/.test(lines[i])) {
        detail = lines[i];
        i += 1;
      }
      events.push({
        period,
        status: classifyAttendanceStatus(detail),
        detail,
      });
    } else {
      i += 1;
    }
  }

  return events;
}

export function parseAttendance(html: string): AttendanceMonth {
  const $ = cheerio.load(html);
  const headerText = clean($(".sg-asp-calendar-header td[align='center']").first().text()) ?? "";
  const headerMatch = headerText.match(
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})\b/i,
  );

  if (!headerMatch) {
    return { month: null, monthNumber: null, year: null, days: [] };
  }

  const month =
    MONTH_NAMES.find((m) => m.toLowerCase() === headerMatch[1].toLowerCase()) ?? headerMatch[1];
  const monthNumber = monthNumberFromName(month);
  const year = Number(headerMatch[2]);
  if (!monthNumber || !Number.isFinite(year)) {
    return { month: null, monthNumber: null, year: null, days: [] };
  }

  const days: AttendanceDay[] = [];
  $("td[align='center']").each((_, td) => {
    const cellEl = $(td);
    if (cellEl.closest(".sg-asp-calendar-header").length > 0) return;
    if (cellEl.hasClass("sg-asp-calendar-other-month")) return;
    const dayText = cellEl.text().trim();
    if (!/^\d{1,2}$/.test(dayText)) return;
    const day = Number(dayText);
    if (day < 1 || day > 31) return;

    const events = parseAttendanceEvents(cellEl.attr("title"));
    const isoDate = `${year}-${String(monthNumber).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    days.push({ date: isoDate, events });
  });

  days.sort((a, b) => a.date.localeCompare(b.date));
  return { month, monthNumber, year, days };
}

export type AttendanceNavTarget = {
  target: string;
  argument: string;
};

export function parseAttendanceNavLinks(html: string): {
  prev: AttendanceNavTarget | null;
  next: AttendanceNavTarget | null;
} {
  const $ = cheerio.load(html);
  let prev: AttendanceNavTarget | null = null;
  let next: AttendanceNavTarget | null = null;

  $(".sg-asp-calendar-header a[href*='__doPostBack']").each((index, el) => {
    const anchor = $(el);
    const href = anchor.attr("href") ?? "";
    const match = href.match(/__doPostBack\('([^']+)','([^']*)'\)/);
    if (!match) return;
    const navTarget = { target: match[1], argument: match[2] };
    const label = `${anchor.text()} ${anchor.attr("title") ?? ""}`.toLowerCase();

    if (label.includes("prev") || label.includes("<") || index === 0) {
      if (!prev) prev = navTarget;
    } else if (label.includes("next") || label.includes(">") || index >= 1) {
      next = navTarget;
    }
  });

  return { prev, next };
}
