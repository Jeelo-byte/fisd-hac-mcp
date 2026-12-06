import * as cheerio from "cheerio";
import type { ReportCardCourse } from "../types.js";

function periodNumber(header: string): number | null {
  const text = header.replace(/\s+/g, " ").trim().toLowerCase();
  if (!text) return null;
  if (
    /\b(exam|sem|final|credit|absen|tard|comment|conduct|citizen|teacher|room|period|course|desc|building|days)\b/.test(
      text,
    )
  ) {
    return null;
  }
  const prefixed = text.match(/^(?:mp|q|m|rc|r)\s*([1-4])\b/);
  if (prefixed) return Number(prefixed[1]);
  const ordinal = text.match(/^([1-4])(?:st|nd|rd|th)\b/);
  if (ordinal) return Number(ordinal[1]);
  if (/^(?:first|second|third|fourth)\b/.test(text) && /nine|week|quarter|mark/.test(text)) {
    return {
      first: 1,
      second: 2,
      third: 3,
      fourth: 4,
    }[text.split(/\s+/)[0] as "first" | "second" | "third" | "fourth"];
  }
  if (/^[1-4]$/.test(text)) return Number(text);
  return null;
}

export function parseReportCard(html: string): ReportCardCourse[] {
  const $ = cheerio.load(html);
  let best: ReportCardCourse[] = [];

  $("table").each((_, table) => {
    const rows = $(table).find("tr").toArray();
    if (rows.length < 2) return;
    const headerRow = rows.find((row) => $(row).is(".sg-asp-table-header-row")) ?? rows[0];
    const headers = $(headerRow)
      .find("th, td")
      .toArray()
      .map((cellNode) => $(cellNode).text().replace(/\s+/g, " ").trim());
    const periods = headers.map(periodNumber);
    if (!periods.some((period) => period !== null)) return;

    const description = headers.findIndex((header) => /description/i.test(header));
    const course = headers.findIndex((header) => /course/i.test(header) && !/code/i.test(header));
    const nameIndex = description >= 0 ? description : course;

    const dataRows = $(table).find("tr.sg-asp-table-data-row").toArray();
    const source = dataRows.length > 0 ? dataRows : rows.filter((row) => row !== headerRow);
    const courses = new Map<string, ReportCardCourse>();

    for (const row of source) {
      const cells = $(row)
        .find("td")
        .toArray()
        .map((cellNode) => $(cellNode).text().replace(/\s+/g, " ").trim());
      const courseName =
        (nameIndex >= 0 ? cells[nameIndex] : cells.find((value) => /[a-z]/i.test(value))) ?? "";
      if (!courseName) continue;

      const existing = courses.get(courseName) ?? {
        courseName,
        periods: [null, null, null, null] as ReportCardCourse["periods"],
      };
      periods.forEach((period, index) => {
        if (!period || !cells[index]) return;
        existing.periods[period - 1] = cells[index];
      });
      if (existing.periods.some(Boolean)) {
        courses.set(courseName, existing);
      }
    }

    if (courses.size > best.length) {
      best = [...courses.values()];
    }
  });

  return best;
}
