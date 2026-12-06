import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { computeGradeUpdates } from "../src/hac/diff.js";
import {
  classifyCategory,
  matchCourse,
  simulateGrade,
} from "../src/hac/fisd.js";
import { parseAssignments } from "../src/hac/parsers/assignments.js";
import type { Course } from "../src/hac/types.js";
import type { GradeBaseline } from "../src/store/baseline.js";

function loadFixtureCourses(): Course[] {
  const html = fs.readFileSync(
    path.join(process.cwd(), "tests", "fixtures", "assignments.html"),
    "utf8",
  );
  return parseAssignments(html);
}

describe("FISD domain logic, fuzzy matching, grade simulation, and diffing", () => {
  it("distinguishes AOL from PCL accurately", () => {
    assert.equal(classifyCategory("Assessment of Learning"), "aol");
    assert.equal(classifyCategory("AOL"), "aol");
    assert.equal(classifyCategory("Progress Check for Learning"), "pcl");
    assert.equal(classifyCategory("PCL"), "pcl");
    assert.equal(classifyCategory("Practice"), "other");
  });

  it("fuzzy matches courses across code, title, substring, abbreviation, and ambiguity", () => {
    const courses = loadFixtureCourses();

    const byCode = matchCourse("SCI34200", courses);
    assert.equal(byCode.status, "matched");
    if (byCode.status === "matched") assert.equal(byCode.course.title, "AP Biology");

    const bySub = matchCourse("bio", courses);
    assert.equal(bySub.status, "matched");
    if (bySub.status === "matched") assert.equal(bySub.course.title, "AP Biology");

    const byAbbrev = matchCourse("apush", courses);
    assert.equal(byAbbrev.status, "matched");
    if (byAbbrev.status === "matched") assert.equal(byAbbrev.course.title, "AP U.S. History");

    const byToken = matchCourse("calc", courses);
    assert.equal(byToken.status, "matched");
    if (byToken.status === "matched") assert.equal(byToken.course.title, "AP Calculus BC");

    const ambiguous = matchCourse("AP", courses);
    assert.equal(ambiguous.status, "ambiguous");
    if (ambiguous.status === "ambiguous") assert.equal(ambiguous.matches.length, 3);

    const missing = matchCourse("Underwater Basket Weaving", courses);
    assert.equal(missing.status, "not_found");
  });

  it("simulates target scores and retakes deterministically using AOL items only", () => {
    const courses = loadFixtureCourses();
    const bio = courses[0]; // AP Biology: Unit 3 Exam 85/100 (AOL), Enzyme Lab M (AOL ignored numeric), PCL 9/10 excluded

    const targetSim = simulateGrade(bio, {
      targetGrade: 90,
      nextAssignmentPoints: 100,
    });
    assert.equal(targetSim.mode, "target");
    if (targetSim.mode === "target") {
      assert.equal(targetSim.earned, 85);
      assert.equal(targetSim.possible, 100);
      assert.equal(targetSim.requiredScore, 95);
      assert.equal(targetSim.requiredPercent, 95);
      assert.equal(targetSim.reachable, true);
    }

    const retakeSim = simulateGrade(bio, {
      hypotheticalAssignments: [
        { replace_existing: "Unit 3 Exam", score: 95, total_points: 100 },
        { name: "Unit 4 Exam", score: 90, total_points: 100 },
      ],
    });
    assert.equal(retakeSim.mode, "hypothetical");
    if (retakeSim.mode === "hypothetical") {
      assert.equal(retakeSim.beforeAverage, 85);
      assert.equal(retakeSim.afterAverage, 92.5);
      assert.equal(retakeSim.delta, 7.5);
    }
  });

  it("computes grade updates cleanly for initial baseline, updates, and quarter rollovers", () => {
    const courses = loadFixtureCourses();

    // 1. Initial baseline run: no newGrades, but still captures missingAlerts & upcomingDue
    const initial = computeGradeUpdates(
      null,
      {
        schoolYear: "2026-2027",
        currentPeriod: 2,
        classes: courses,
        fetchedAt: "2026-12-05T12:00:00.000Z",
      },
      { todayIso: "2026-12-05", upcomingDays: 7 },
    );
    assert.equal(initial.isInitialBaseline, true);
    assert.equal(initial.newGrades.length, 0);
    // Enzyme Lab (M) and Gilded Age Quiz (Z) — Lab Safety Quiz (X) must NOT be flagged
    assert.equal(initial.missingAlerts.length, 2);
    // Upcoming ungraded due between 2026-12-05 and 2026-12-12: Taylor Series (12/08), Unit 4 Exam (12/09), Graph Traversal Lab (12/10)
    assert.equal(initial.upcomingDue.length, 3);
    assert.equal(initial.upcomingDue[0].dateDueIso, "2026-12-08");

    // 2. Subsequent check with posted grade, changed grade, and new assignment
    const baseline: GradeBaseline = {
      version: 1,
      schoolYear: "2026-2027",
      currentPeriod: 2,
      fetchedAt: "2026-12-05T12:00:00.000Z",
      classes: courses,
    };

    const nextCourses: Course[] = structuredClone(courses);
    nextCourses[0].grade = "90.00";
    // Unit 4 Exam gets graded 95/100
    nextCourses[0].assignments[4].score = "95";
    nextCourses[0].assignments[4].numericScore = 95;
    nextCourses[0].assignments[4].percent = 95;
    nextCourses[0].assignments[4].status = "graded";
    // Unit 3 Exam score updated 85 -> 90
    nextCourses[0].assignments[0].score = "90";
    nextCourses[0].assignments[0].numericScore = 90;
    nextCourses[0].assignments[0].percent = 90;
    // New ungraded assignment added
    nextCourses[1].assignments.push({
      name: "Parametric Equations Quiz",
      category: "Assessment of Learning",
      categoryKind: "aol",
      dateAssigned: "12/05/2026",
      dateDue: "12/11/2026",
      score: null,
      totalPoints: "50",
      numericScore: null,
      numericTotalPoints: 50,
      percent: null,
      status: "ungraded",
    });

    const diff = computeGradeUpdates(
      baseline,
      {
        schoolYear: "2026-2027",
        currentPeriod: 2,
        classes: nextCourses,
        fetchedAt: "2026-12-05T18:00:00.000Z",
      },
      { todayIso: "2026-12-05", upcomingDays: 7 },
    );

    assert.equal(diff.isInitialBaseline, false);
    assert.equal(diff.quarterRolledOver, false);
    assert.equal(diff.courseGradeChanges.length, 1);
    assert.equal(diff.newGrades.length, 1);
    assert.equal(diff.newGrades[0].assignmentName, "Unit 4 Exam");
    assert.equal(diff.changedGrades.length, 1);
    assert.equal(diff.changedGrades[0].assignmentName, "Unit 3 Exam");
    assert.equal(diff.changedGrades[0].previousScore, "85");
    assert.equal(diff.newAssignments.length, 1);
    assert.equal(diff.newAssignments[0].assignmentName, "Parametric Equations Quiz");

    // Enzyme Lab (AOL, M) and Gilded Age Quiz (AOL, Z) — plus add a PCL missing check
    const pclAndAolCourses = loadFixtureCourses();
    pclAndAolCourses[0].assignments[2].score = "0.00";
    pclAndAolCourses[0].assignments[2].numericScore = 0;
    pclAndAolCourses[0].assignments[2].percent = 0;
    pclAndAolCourses[0].assignments[2].status = "zero";

    const sortedMissing = computeGradeUpdates(
      null,
      {
        schoolYear: "2026-2027",
        currentPeriod: 2,
        classes: pclAndAolCourses,
        fetchedAt: "2026-12-05T12:00:00.000Z",
      },
      { todayIso: "2026-12-05", upcomingDays: 7 },
    );
    assert.equal(sortedMissing.missingAlerts.length, 3);
    assert.equal(sortedMissing.missingAlerts[0].categoryKind, "aol");
    assert.equal(sortedMissing.missingAlerts[1].categoryKind, "aol");
    assert.equal(sortedMissing.missingAlerts[2].categoryKind, "pcl");

    // Quarter rollover: must not report prior/new quarter items as diffs
    const rollover = computeGradeUpdates(
      baseline,
      {
        schoolYear: "2026-2027",
        currentPeriod: 3,
        classes: nextCourses,
        fetchedAt: "2027-01-06T12:00:00.000Z",
      },
      { todayIso: "2027-01-06", upcomingDays: 7 },
    );
    assert.equal(rollover.quarterRolledOver, true);
    assert.equal(rollover.newGrades.length, 0);
    assert.equal(rollover.changedGrades.length, 0);
  });
});
