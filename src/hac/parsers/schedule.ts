import * as cheerio from "cheerio";
import type { CourseRequest, ScheduleEntry } from "../types.js";
import { cell, textById } from "./utils.js";

export function parseSchedule(html: string): ScheduleEntry[] {
  const $ = cheerio.load(html);
  const entries: ScheduleEntry[] = [];
  $("#plnMain_dgSchedule tr.sg-asp-table-data-row").each((_, row) => {
    const cells = $(row)
      .find("td")
      .toArray()
      .map((cellNode) => $(cellNode).text().replace(/\s+/g, " ").trim());
    entries.push({
      courseCode: cell(cells, 0),
      courseName: cell(cells, 1),
      periods: cell(cells, 2),
      teacher: cell(cells, 3),
      room: cell(cells, 4),
      days: cell(cells, 5),
      markingPeriods: cell(cells, 6),
      building: cell(cells, 7),
      status: cell(cells, 8),
    });
  });
  return entries;
}

export function parseCourseRequests(html: string): {
  year: string | null;
  requests: CourseRequest[];
} {
  const $ = cheerio.load(html);
  const label = textById($, "plnMain_lblCourseRequests");
  const yearMatch = label.match(/(\d{4})\s*-\s*(\d{4})/);
  const requests: CourseRequest[] = [];
  $("#plnMain_dgCourseRequests tr.sg-asp-table-data-row").each((_, row) => {
    const cells = $(row)
      .find("td")
      .toArray()
      .map((cellNode) => $(cellNode).text().replace(/\s+/g, " ").trim());
    const courseCode = cell(cells, 0) ?? "";
    const courseName = cell(cells, 1) ?? "";
    if (!courseCode && !courseName) return;
    requests.push({
      courseCode,
      courseName,
      requestType: cell(cells, 2) ?? "",
    });
  });
  return {
    year: yearMatch ? `${yearMatch[1]}-${yearMatch[2]}` : null,
    requests,
  };
}
