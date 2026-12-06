import * as cheerio from "cheerio";
import {
  assignmentPercent,
  catalogCode,
  classifyAssignmentStatus,
  classifyCategory,
  courseTitle,
  numericScore,
} from "../fisd.js";
import type { Assignment, Course, MarkingPeriodOption } from "../types.js";
import { cell, clean, extractFormPostback, lastUpdated, slug } from "./utils.js";

export function parseAssignments(html: string): Course[] {
  const $ = cheerio.load(html);
  const rawCourses: Array<Omit<Course, "id">> = [];

  $(".AssignmentClass").each((_, element) => {
    const courseEl = $(element);
    const header = courseEl.find(".sg-header.sg-header-square").first();
    const rawName = clean(header.find("a.sg-header-heading").first().text());
    if (!rawName) return;

    const gradeText = header
      .find("span.sg-header-heading.sg-right")
      .first()
      .text()
      .replace("Student Grades", "")
      .replace("%", "")
      .trim();

    const assignments: Assignment[] = [];
    courseEl.find("tr.sg-asp-table-data-row").each((__, row) => {
      const link = $(row).find("a").first();
      const assignmentName = clean(link.text());
      if (!assignmentName) return;

      const cells = $(row)
        .find("td")
        .toArray()
        .map((cellNode) => $(cellNode).text().replace(/\s+/g, " ").trim());

      const dateDue = cell(cells, 0);
      const dateAssigned = cell(cells, 1);
      const category = cell(cells, 3);
      const score = cell(cells, 4);
      const totalPoints = cell(cells, 5);

      assignments.push({
        name: assignmentName,
        category,
        categoryKind: classifyCategory(category),
        dateAssigned,
        dateDue,
        score,
        totalPoints,
        numericScore: numericScore(score),
        numericTotalPoints: numericScore(totalPoints),
        percent: assignmentPercent(score, totalPoints),
        status: classifyAssignmentStatus(score, totalPoints),
      });
    });

    // HAC renders 0.00 for a new quarter even when no score has been posted.
    const ungradedZeroQuarter =
      gradeText !== "" &&
      Number(gradeText) === 0 &&
      !assignments.some((a) => a.percent !== null);

    const normalizedGrade = ungradedZeroQuarter ? null : gradeText || null;

    rawCourses.push({
      name: rawName,
      code: catalogCode(rawName),
      title: courseTitle(rawName) || rawName,
      grade: normalizedGrade,
      numericGrade: numericScore(normalizedGrade),
      lastUpdated: lastUpdated(
        clean(header.find("span.sg-header-sub-heading").first().text()),
      ),
      assignments,
    });
  });

  const slugs = rawCourses.map((c) => slug(c.name));
  return rawCourses.map((course, index) => {
    const base = slugs[index];
    const duplicates = slugs.filter((s) => s === base).length;
    return {
      ...course,
      id: duplicates > 1 ? `${base}-${index}` : base,
    };
  });
}

export function parsePeriodOptions(html: string): MarkingPeriodOption[] {
  const $ = cheerio.load(html);
  return $("#plnMain_ddlReportCardRuns option")
    .toArray()
    .flatMap((option) => {
      const period = Number($(option).text().trim());
      const value = $(option).attr("value");
      if (!value || ![1, 2, 3, 4].includes(period)) return [];
      return [
        {
          period: period as 1 | 2 | 3 | 4,
          value,
          selected: $(option).is(":selected"),
        },
      ];
    });
}

export function periodPostback(html: string, value: string): URLSearchParams {
  return extractFormPostback(html, "ctl00$plnMain$btnRefreshView", "", {
    "ctl00$plnMain$ddlReportCardRuns": value,
    "ctl00$plnMain$ddlClasses": "ALL",
  });
}
