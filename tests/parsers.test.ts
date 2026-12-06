import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  parseAssignments,
  parsePeriodOptions,
  periodPostback,
} from "../src/hac/parsers/assignments.js";
import {
  parseAttendance,
  parseAttendanceNavLinks,
} from "../src/hac/parsers/attendance.js";
import { parseStudentInfo } from "../src/hac/parsers/registration.js";
import { parseReportCard } from "../src/hac/parsers/reportCard.js";
import { parseCourseRequests, parseSchedule } from "../src/hac/parsers/schedule.js";
import { parseTranscript } from "../src/hac/parsers/transcript.js";
import { parseWeekView } from "../src/hac/parsers/weekView.js";

function fixture(name: string): string {
  return fs.readFileSync(path.join(process.cwd(), "tests", "fixtures", name), "utf8");
}

describe("HAC HTML parsers", () => {
  it("parses assignments, skips summary rows, and guards 0.00 ungraded quarters", () => {
    const html = fixture("assignments.html");
    const courses = parseAssignments(html);
    assert.equal(courses.length, 4);

    const bio = courses[0];
    assert.equal(bio.code, "SCI34200");
    assert.equal(bio.title, "AP Biology");
    assert.equal(bio.grade, "88.50");
    assert.equal(bio.numericGrade, 88.5);
    assert.equal(bio.lastUpdated, "12/04/2026");
    // Row 1 without <a> must be skipped -> 5 real assignments
    assert.equal(bio.assignments.length, 5);
    assert.equal(bio.assignments[0].name, "Unit 3 Exam");
    assert.equal(bio.assignments[0].categoryKind, "aol");
    assert.equal(bio.assignments[0].percent, 85);
    assert.equal(bio.assignments[1].status, "missing");
    assert.equal(bio.assignments[2].categoryKind, "pcl");
    assert.equal(bio.assignments[2].percent, 90);
    assert.equal(bio.assignments[3].status, "excused");
    assert.equal(bio.assignments[4].status, "ungraded");

    const cs = courses[3];
    assert.equal(cs.title, "Computer Science III Adv");
    // 0.00% with zero graded scores must normalize to null
    assert.equal(cs.grade, null);
    assert.equal(cs.numericGrade, null);
  });

  it("parses report-card run dropdown and builds dynamic ASP.NET period postback", () => {
    const html = fixture("assignments.html");
    const options = parsePeriodOptions(html);
    assert.deepEqual(options, [
      { period: 1, value: "1-2027", selected: false },
      { period: 2, value: "2-2027", selected: true },
      { period: 3, value: "3-2027", selected: false },
      { period: 4, value: "4-2027", selected: false },
    ]);

    const payload = periodPostback(html, "1-2027");
    assert.equal(payload.get("__VIEWSTATE"), "MOCK_VIEWSTATE_123");
    assert.equal(payload.get("__EVENTTARGET"), "ctl00$plnMain$btnRefreshView");
    assert.equal(payload.get("ctl00$plnMain$ddlReportCardRuns"), "1-2027");
    assert.equal(payload.get("ctl00$plnMain$ddlClasses"), "ALL");
  });

  it("parses schedule and course requests", () => {
    const html = fixture("schedule.html");
    const schedule = parseSchedule(html);
    assert.equal(schedule.length, 4);
    assert.equal(schedule[0].courseCode, "SCI34200");
    assert.equal(schedule[0].teacher, "Dr. Ada Lovelace");
    assert.equal(schedule[0].days, "A");

    const reqs = parseCourseRequests(html);
    assert.equal(reqs.year, "2027-2028");
    assert.equal(reqs.requests.length, 2);
    assert.equal(reqs.requests[0].courseName, "Multivariable Calculus");
  });

  it("parses transcript, GPA, and rank", () => {
    const html = fixture("transcript.html");
    const { transcript, gpa } = parseTranscript(html);
    assert.equal(gpa.weighted, "4.8250");
    assert.equal(gpa.unweighted, "3.9500");
    assert.equal(gpa.rank, "24 / 540");
    assert.equal(transcript.length, 1);
    assert.equal(transcript[0].yearsAttended, "2025-2026");
    assert.equal(transcript[0].totalCredits, "2.00");
    assert.equal(transcript[0].courses.length, 2);
  });

  it("parses report card table", () => {
    const rows = parseReportCard(fixture("report-card.html"));
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0], {
      courseName: "AP Biology",
      periods: ["91", "89", null, null],
    });
  });

  it("parses student registration details and ignores empty Label suffix siblings", () => {
    const info = parseStudentInfo(fixture("registration.html"));
    assert.equal(info.id, "123456");
    assert.equal(info.name, "Student, Alex");
    assert.equal(info.campus, "Liberty High School");
    assert.equal(info.grade, "11");
    assert.equal(info.homeroomTeacher, "Lovelace, Ada");

    const emptyTeacherHtml = `
      <span id="plnMain_lblRegStudentName">Student, Alex</span>
      <span id="plnMain_lblBuildingName">Liberty High School</span>
      <span id="plnMain_lblGrade">10</span>
      <span id="plnMain_lblHomeroomTeacherLabel">Homeroom Teacher:</span>
      <span id="plnMain_lblHomeroomTeacher"></span>
    `;
    const emptyTeacher = parseStudentInfo(emptyTeacherHtml);
    assert.equal(emptyTeacher.homeroomTeacher, null);
  });

  it("parses WeekView A/B days, notes, and assignment metadata", () => {
    const week = parseWeekView(fixture("week-view.html"));
    assert.equal(week.startDate, "2026-12-07");
    assert.equal(week.endDate, "2026-12-08");
    assert.equal(week.days.length, 2);

    const monday = week.days[0];
    assert.equal(monday.weekday, "Monday");
    assert.equal(monday.cycleDay, "A");
    assert.equal(monday.classes.length, 1);
    assert.equal(monday.classes[0].period, "1");
    assert.equal(monday.classes[0].items.length, 2);
    assert.deepEqual(monday.classes[0].items[0], {
      kind: "note",
      text: "Bring lab notebook",
    });

    const exam = monday.classes[0].items[1];
    assert.equal(exam.kind, "assignment");
    if (exam.kind === "assignment") {
      assert.equal(exam.title, "Cellular Respiration Exam");
      assert.equal(exam.dueDate, "2026-12-07");
      assert.equal(exam.categoryKind, "aol");
      assert.equal(exam.score, 92);
      assert.equal(exam.maxScore, 100);
      assert.equal(exam.hasAttachments, true);
      assert.equal(exam.extraCredit, false);
    }

    const tuesday = week.days[1];
    assert.equal(tuesday.cycleDay, "B");
    assert.equal(tuesday.classes.length, 1);
    const quiz = tuesday.classes[0].items[0];
    assert.equal(quiz.kind, "assignment");
    if (quiz.kind === "assignment") {
      assert.equal(quiz.status, "CNS");
      assert.equal(quiz.extraCredit, true);
      assert.equal(quiz.canBeDropped, true);
    }
  });

  it("parses attendance month, ignores other-month cells, and extracts nav postbacks", () => {
    const html = fixture("attendance.html");
    const att = parseAttendance(html);
    assert.equal(att.month, "December");
    assert.equal(att.monthNumber, 12);
    assert.equal(att.year, 2026);
    // 4 real December cells (other-month cells ignored)
    assert.equal(att.days.length, 4);
    assert.equal(att.days[0].date, "2026-12-01");
    assert.equal(att.days[1].events[0].status, "Excused");
    assert.equal(att.days[2].events[0].status, "Tardy");
    assert.equal(att.days[2].events[1].status, "Unexcused");
    assert.equal(att.days[3].events[0].status, "Other");

    const nav = parseAttendanceNavLinks(html);
    assert.deepEqual(nav.prev, {
      target: "ctl00$plnMain$cldAttendance",
      argument: "V9466",
    });
    assert.deepEqual(nav.next, {
      target: "ctl00$plnMain$cldAttendance",
      argument: "V9527",
    });
  });
});
