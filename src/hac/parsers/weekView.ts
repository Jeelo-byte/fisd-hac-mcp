import * as cheerio from "cheerio";
import { classifyCategory, toIsoDate } from "../fisd.js";
import type { WeekViewCourse, WeekViewData, WeekViewDay, WeekViewItem } from "../types.js";
import { clean } from "./utils.js";

function extractLinesFromCellHtml(cellHtml: string): string[] {
  const withNewlines = cellHtml.replace(/<br\s*\/?>/gi, "\n");
  const $ = cheerio.load(`<div>${withNewlines}</div>`);
  return $("div")
    .text()
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function parseAssignmentTitleAttr(titleAttr: string | undefined): {
  dueDate: string | null;
  maxScore: number | null;
  category: string | null;
  type: string | null;
  canBeDropped: boolean | null;
  extraCredit: boolean | null;
  hasAttachments: boolean | null;
} {
  const meta = {
    dueDate: null as string | null,
    maxScore: null as number | null,
    category: null as string | null,
    type: null as string | null,
    canBeDropped: null as boolean | null,
    extraCredit: null as boolean | null,
    hasAttachments: null as boolean | null,
  };
  if (!titleAttr) return meta;

  for (const line of titleAttr.split(/\r?\n/)) {
    const colonIndex = line.indexOf(":");
    if (colonIndex < 0) continue;
    const key = line.slice(0, colonIndex).trim().toLowerCase();
    const value = line.slice(colonIndex + 1).trim();
    if (!value) continue;

    if (key === "due date") {
      meta.dueDate = toIsoDate(value);
    } else if (key === "max points") {
      const n = Number(value);
      meta.maxScore = Number.isFinite(n) ? n : null;
    } else if (key === "category") {
      meta.category = value;
    } else if (key === "type") {
      meta.type = value;
    } else if (key === "can be dropped") {
      meta.canBeDropped = value.toUpperCase() === "Y";
    } else if (key === "extra credit") {
      meta.extraCredit = value.toUpperCase() === "Y";
    } else if (key === "has attachments") {
      meta.hasAttachments = value.toUpperCase() === "Y";
    }
  }
  return meta;
}

function parseWeekGrade(raw: string): {
  score: number | null;
  maxScore: number | null;
  status: string | null;
  gradeText: string | null;
} {
  const t = raw.replace(/\s+/g, " ").trim();
  if (!t) {
    return { score: null, maxScore: null, status: null, gradeText: null };
  }
  if (/^[A-Za-z]+$/.test(t)) {
    return { score: null, maxScore: null, status: t, gradeText: t };
  }
  const fraction = t.match(/([0-9]+(?:\.[0-9]+)?)\s*\/\s*([0-9]+(?:\.[0-9]+)?)/);
  if (fraction) {
    return {
      score: Number(fraction[1]),
      maxScore: Number(fraction[2]),
      status: null,
      gradeText: t,
    };
  }
  const single = t.match(/^([0-9]+(?:\.[0-9]+)?)/);
  if (single) {
    return {
      score: Number(single[1]),
      maxScore: null,
      status: null,
      gradeText: t,
    };
  }
  return { score: null, maxScore: null, status: null, gradeText: t };
}

export function parseWeekView(html: string): WeekViewData {
  const $ = cheerio.load(html);
  const table = $(".sg-homeview-table").first();
  if (table.length === 0) {
    return { startDate: null, endDate: null, days: [] };
  }

  const days: WeekViewDay[] = [];
  table.find("thead td.sg-cell-width").each((_, td) => {
    const cellEl = $(td);
    const lines = extractLinesFromCellHtml(cellEl.html() ?? "");

    let weekday: string | null = null;
    let cycleDay: "A" | "B" | null = null;
    let fullDate: string | null = null;

    for (const line of lines) {
      if (/^(Monday|Tuesday|Wednesday|Thursday|Friday)$/i.test(line)) {
        weekday = line;
      } else if (/Day:/i.test(line)) {
        const rawCycle = line.replace(/.*Day:\s*/i, "").trim().toUpperCase();
        if (rawCycle.startsWith("A")) cycleDay = "A";
        else if (rawCycle.startsWith("B")) cycleDay = "B";
      } else if (!fullDate) {
        const dateInLine = line.match(/(\d{1,2}\/\d{1,2}\/\d{4})/);
        if (dateInLine) fullDate = toIsoDate(dateInLine[1]);
      }
    }

    const link = cellEl.find("a[href]").first();
    const href = link.attr("href") ?? "";
    const hrefDate = href.match(/'(\d{1,2}\/\d{1,2}\/\d{4})'/) ?? href.match(/(\d{1,2}\/\d{1,2}\/\d{4})/);
    if (hrefDate) {
      fullDate = toIsoDate(hrefDate[1]) ?? fullDate;
    }

    if (fullDate) {
      days.push({
        date: fullDate,
        weekday,
        cycleDay,
        classes: [],
      });
    }
  });

  if (days.length === 0) {
    return { startDate: null, endDate: null, days: [] };
  }

  table.find("tbody > tr").each((_, row) => {
    const tds = $(row).children("td").toArray();
    if (tds.length === 0) return;

    const courseTd = $(tds[0]);
    const nameEl = courseTd.find("a.sg-font-larger").first();
    const courseName = clean(nameEl.text());
    if (!courseName) return;

    const teacher = clean(
      courseTd.find("#staffName").first().text() ||
        courseTd.find('[id*="staffName"]').first().text(),
    );
    const courseLines = extractLinesFromCellHtml(courseTd.html() ?? "");
    const periodLine = courseLines.find((line) => /Per:/i.test(line));
    const period = periodLine ? clean(periodLine.replace(/.*Per:\s*/i, "")) : null;

    days.forEach((day, index) => {
      const cellEl = tds[index + 1] ? $(tds[index + 1]) : null;
      if (!cellEl || cellEl.hasClass("sg-home-table-cell-disabled")) return;

      const items: WeekViewItem[] = [];

      cellEl.find("span[style]").each((__, span) => {
        if ($(span).closest("span.sg-assignment-description").length > 0) return;
        const text = clean($(span).text());
        if (text) items.push({ kind: "note", text });
      });

      cellEl.find("span.sg-assignment-description").each((__, span) => {
        const spanEl = $(span);
        const titleEl = spanEl.find("a").first();
        const title = clean(titleEl.text());
        if (!title) return;

        const meta = parseAssignmentTitleAttr(spanEl.attr("title"));
        const gradeRaw = spanEl.find(".sg-right").first().text();
        const gradeParsed = parseWeekGrade(gradeRaw);

        items.push({
          kind: "assignment",
          title,
          dueDate: meta.dueDate ?? day.date,
          category: meta.category,
          categoryKind: classifyCategory(meta.category),
          type: meta.type,
          maxScore: meta.maxScore ?? gradeParsed.maxScore,
          score: gradeParsed.score,
          status: gradeParsed.status,
          gradeText: gradeParsed.gradeText,
          canBeDropped: meta.canBeDropped,
          extraCredit: meta.extraCredit,
          hasAttachments: meta.hasAttachments,
        });
      });

      const courseEntry: WeekViewCourse = {
        name: courseName,
        period,
        teacher,
        items,
      };
      day.classes.push(courseEntry);
    });
  });

  return {
    startDate: days[0]?.date ?? null,
    endDate: days[days.length - 1]?.date ?? null,
    days,
  };
}
