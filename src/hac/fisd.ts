import type {
  Assignment,
  AssignmentStatus,
  CategoryKind,
  Course,
  ScheduleEntry,
} from "./types.js";

const CODE_RE = /^([A-Z]{2,10}\d{3,8}[A-Z0-9]*)(?:\s*-\s*\d+)?\b\s*/i;

/** High school bell schedule blocks (9:00 AM - 4:30 PM). Periods 1-4 are A-day, 5-8 are B-day. */
export const HIGH_SCHOOL_BLOCKS: Record<number, { start: string; end: string }> = {
  1: { start: "09:00", end: "10:30" },
  2: { start: "10:35", end: "12:05" },
  3: { start: "12:40", end: "14:40" },
  4: { start: "14:45", end: "16:30" },
};

export function todayCentralIso(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = parts.find((p) => p.type === "year")?.value ?? "1970";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

export function currentSchoolYear(now = new Date()): string {
  const iso = todayCentralIso(now);
  const year = Number(iso.slice(0, 4));
  const start = iso.slice(5) >= "08-01" ? year : year - 1;
  return `${start}-${start + 1}`;
}

export function toIsoDate(raw: string | null | undefined): string | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  const isoMatch = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
    return null;
  }
  const usMatch = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (usMatch) {
    const month = Number(usMatch[1]);
    const day = Number(usMatch[2]);
    const year = Number(usMatch[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }
  return null;
}

export function toHacDate(iso: string): string | null {
  const m = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return `${m[2]}/${m[3]}/${m[1]}`;
}

export function addDaysIso(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function catalogCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const match = raw.trim().match(CODE_RE);
  return match ? match[1].toUpperCase() : null;
}

export function courseTitle(raw: string | null | undefined): string {
  const text = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  return text.replace(CODE_RE, "").trim();
}

export function displayTitle(className: string, scheduleName?: string | null): string {
  return (
    courseTitle(className) ||
    courseTitle(scheduleName) ||
    (scheduleName ?? className).replace(/\s+/g, " ").trim()
  );
}

export function isAssessmentOfLearning(category: string | null | undefined): boolean {
  const text = (category ?? "").toLowerCase();
  if (!text) return false;
  if (text.includes("progress check") || /\bpcl\b/.test(text)) return false;
  return text.includes("assessment of learning") || /\baol\b/.test(text);
}

export function classifyCategory(category: string | null | undefined): CategoryKind {
  const text = (category ?? "").toLowerCase();
  if (!text) return "other";
  if (text.includes("progress check") || /\bpcl\b/.test(text)) return "pcl";
  if (text.includes("assessment of learning") || /\baol\b/.test(text)) return "aol";
  return "other";
}

export function numericScore(raw: string | null | undefined): number | null {
  const value = raw?.trim().replace(/%$/, "") ?? "";
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function assignmentPercent(
  score: string | null | undefined,
  totalPoints: string | null | undefined,
): number | null {
  const earned = numericScore(score);
  if (earned === null) return null;
  const total = numericScore(totalPoints);
  if (total !== null && total > 0) return (earned / total) * 100;
  if (!totalPoints && earned >= 0 && earned <= 150) return earned;
  return null;
}

export function classifyAssignmentStatus(
  score: string | null | undefined,
  totalPoints: string | null | undefined,
): AssignmentStatus {
  const trimmed = (score ?? "").trim();
  if (!trimmed) return "ungraded";

  const upper = trimmed.toUpperCase();
  if (upper === "M" || upper === "MSG" || upper === "MISSING") return "missing";
  if (upper === "Z" || upper === "ZERO") return "zero";
  if (upper === "I" || upper === "INC" || upper === "INCOMPLETE") return "incomplete";
  if (upper === "X" || upper === "EX" || upper === "EXCUSED" || upper === "CNS") return "excused";
  if (upper === "L" || upper === "LATE") return "late";

  const num = numericScore(trimmed);
  if (num !== null) {
    if (num === 0) return "zero";
    // Verify totalPoints is valid or omitted; still treat numeric score as graded.
    void totalPoints;
    return "graded";
  }

  return "other";
}

export function isMissingOrZero(status: AssignmentStatus): boolean {
  return status === "missing" || status === "zero" || status === "incomplete";
}

export type JoinedCourseMeta = {
  code: string | null;
  title: string;
  teacher: string | null;
  periods: string[];
  days: string[];
  rooms: string[];
  buildings: string[];
};

export function joinCourseWithSchedule(
  course: Pick<Course, "name" | "code" | "title">,
  schedule: ScheduleEntry[],
): JoinedCourseMeta {
  const leftCode = course.code ?? catalogCode(course.name);
  const leftTitle = normalizeText(course.title || displayTitle(course.name));
  const matches = schedule.filter((entry) => {
    const rightCode = catalogCode(entry.courseCode) ?? catalogCode(entry.courseName);
    if (leftCode && rightCode) return leftCode === rightCode;
    const rightTitle = normalizeText(displayTitle(entry.courseName ?? "", entry.courseName));
    return Boolean(leftTitle && rightTitle && leftTitle === rightTitle);
  });

  const teachers = [
    ...new Set(matches.map((m) => m.teacher?.trim()).filter(Boolean)),
  ] as string[];
  const periods = [
    ...new Set(matches.map((m) => m.periods?.trim()).filter(Boolean)),
  ] as string[];
  const days = [
    ...new Set(matches.map((m) => m.days?.trim()).filter(Boolean)),
  ] as string[];
  const rooms = [
    ...new Set(matches.map((m) => m.room?.trim()).filter(Boolean)),
  ] as string[];
  const buildings = [
    ...new Set(matches.map((m) => m.building?.trim()).filter(Boolean)),
  ] as string[];

  return {
    code:
      leftCode ??
      catalogCode(matches[0]?.courseCode) ??
      catalogCode(matches[0]?.courseName),
    title: displayTitle(course.name, matches.find((m) => m.courseName)?.courseName),
    teacher: teachers.length > 0 ? teachers.join(", ") : null,
    periods,
    days,
    rooms,
    buildings,
  };
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/\biii\b/g, "3")
    .replace(/\bii\b/g, "2")
    .replace(/\biv\b/g, "4")
    .replace(/\bi\b/g, "1")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function acronymOf(value: string): string {
  return normalizeText(value)
    .split(" ")
    .filter(Boolean)
    .map((word) => word[0])
    .join("");
}

const COURSE_ABBREVIATIONS: Record<string, string[]> = {
  apush: ["ap u s history", "ap us history", "ap united states history"],
  apwh: ["ap world history"],
  apeuro: ["ap european history"],
  apgov: ["ap government", "ap u s government"],
  aplang: ["ap english language", "ap lang"],
  aplit: ["ap english literature", "ap lit"],
  cs: ["computer science"],
  calc: ["calculus"],
  chem: ["chemistry"],
  bio: ["biology"],
  phys: ["physics"],
  psych: ["psychology"],
  stats: ["statistics"],
  econ: ["economics"],
  alg: ["algebra"],
  geo: ["geometry"],
  precal: ["precalculus", "pre calculus"],
  precalc: ["precalculus", "pre calculus"],
};

export type CourseMatchResult =
  | { status: "matched"; course: Course }
  | { status: "ambiguous"; matches: Course[] }
  | { status: "not_found" };

export function matchCourse(query: string, courses: Course[]): CourseMatchResult {
  const raw = query.trim();
  if (!raw || courses.length === 0) return { status: "not_found" };

  const rawLower = raw.toLowerCase();
  const normQuery = normalizeText(raw);

  // Tier 1: exact id, code, or raw name match
  const exactIdOrCode = courses.filter(
    (c) =>
      c.id.toLowerCase() === rawLower ||
      (c.code && c.code.toLowerCase() === rawLower) ||
      c.name.toLowerCase() === rawLower,
  );
  if (exactIdOrCode.length === 1) return { status: "matched", course: exactIdOrCode[0] };
  if (exactIdOrCode.length > 1) return { status: "ambiguous", matches: exactIdOrCode };

  // Tier 2: exact normalized title match
  const exactTitle = courses.filter((c) => normalizeText(c.title) === normQuery);
  if (exactTitle.length === 1) return { status: "matched", course: exactTitle[0] };
  if (exactTitle.length > 1) return { status: "ambiguous", matches: exactTitle };

  // Tier 3: substring match against normalized title, name, or code
  const expandedQueries = [normQuery, ...(COURSE_ABBREVIATIONS[normQuery] ?? [])];
  const substringMatches = courses.filter((c) => {
    const titleNorm = normalizeText(c.title);
    const nameNorm = normalizeText(c.name);
    const codeNorm = (c.code ?? "").toLowerCase();
    return expandedQueries.some(
      (q) =>
        q.length > 0 &&
        (titleNorm.includes(q) || nameNorm.includes(q) || codeNorm.includes(rawLower)),
    );
  });
  if (substringMatches.length === 1) return { status: "matched", course: substringMatches[0] };
  if (substringMatches.length > 1) return { status: "ambiguous", matches: substringMatches };

  // Tier 4: token prefix / acronym match (e.g. "ap bio" -> "AP Biology", "apush" -> "AP US History")
  const queryTokens = normQuery.split(" ").filter(Boolean);
  const tokenMatches = courses.filter((c) => {
    const titleNorm = normalizeText(c.title);
    const titleTokens = titleNorm.split(" ").filter(Boolean);
    const acro = acronymOf(c.title);
    if (normQuery.length >= 2 && acro === normQuery.replace(/\s+/g, "")) {
      return true;
    }
    if (queryTokens.length === 0) return false;
    return queryTokens.every((qt) => {
      const expanded = COURSE_ABBREVIATIONS[qt] ?? [qt];
      return expanded.some((exp) => {
        const expTokens = exp.split(" ").filter(Boolean);
        return expTokens.every((et) => titleTokens.some((tt) => tt.startsWith(et)));
      });
    });
  });

  if (tokenMatches.length === 1) return { status: "matched", course: tokenMatches[0] };
  if (tokenMatches.length > 1) return { status: "ambiguous", matches: tokenMatches };

  return { status: "not_found" };
}

export type AssessmentTotals = {
  earned: number;
  possible: number;
  counted: number;
  missingTotals: number;
};

export function assessmentTotals(
  assignments: Pick<Assignment, "category" | "score" | "totalPoints">[],
): AssessmentTotals {
  let earned = 0;
  let possible = 0;
  let counted = 0;
  let missingTotals = 0;

  for (const assignment of assignments) {
    if (!isAssessmentOfLearning(assignment.category)) continue;
    const score = numericScore(assignment.score);
    if (score === null) continue;
    const total = numericScore(assignment.totalPoints);
    if (total === null || total <= 0) {
      missingTotals += 1;
      continue;
    }
    earned += score;
    possible += total;
    counted += 1;
  }

  return { earned, possible, counted, missingTotals };
}

export type HypotheticalAssignmentInput = {
  name?: string;
  score: number;
  total_points: number;
  replace_existing?: string;
};

export type WhatIfTargetResult = {
  mode: "target";
  courseTitle: string;
  courseCode: string | null;
  officialCourseGrade: number | null;
  currentAolAverage: number | null;
  earned: number;
  possible: number;
  countedAol: number;
  missingTotals: number;
  targetGrade: number;
  nextAssignmentPoints: number;
  requiredScore: number;
  requiredPercent: number;
  maxPossibleGrade: number;
  reachable: boolean;
  achievedWithZero: boolean;
};

export type WhatIfScenarioResult = {
  mode: "hypothetical";
  courseTitle: string;
  courseCode: string | null;
  officialCourseGrade: number | null;
  beforeAverage: number | null;
  afterAverage: number | null;
  delta: number | null;
  beforeEarned: number;
  beforePossible: number;
  afterEarned: number;
  afterPossible: number;
  countedAol: number;
  missingTotals: number;
  appliedChanges: Array<{
    name: string;
    action: "added" | "replaced";
    score: number;
    totalPoints: number;
    percent: number;
  }>;
};

export type WhatIfErrorResult = {
  mode: "error";
  message: string;
};

export function simulateGrade(
  course: Course,
  params: {
    targetGrade?: number;
    nextAssignmentPoints?: number;
    hypotheticalAssignments?: HypotheticalAssignmentInput[];
  },
): WhatIfTargetResult | WhatIfScenarioResult | WhatIfErrorResult {
  const totals = assessmentTotals(course.assignments);

  if (params.hypotheticalAssignments && params.hypotheticalAssignments.length > 0) {
    const aolItems: Array<{ name: string; earned: number; possible: number }> = [];
    let missingTotals = 0;

    for (const assignment of course.assignments) {
      if (!isAssessmentOfLearning(assignment.category)) continue;
      const score = numericScore(assignment.score);
      if (score === null) continue;
      const total = numericScore(assignment.totalPoints);
      if (total === null || total <= 0) {
        missingTotals += 1;
        continue;
      }
      aolItems.push({ name: assignment.name, earned: score, possible: total });
    }

    const beforeEarned = aolItems.reduce((sum, item) => sum + item.earned, 0);
    const beforePossible = aolItems.reduce((sum, item) => sum + item.possible, 0);
    const beforeAverage = beforePossible > 0 ? (beforeEarned / beforePossible) * 100 : null;

    const working = aolItems.map((item) => ({ ...item }));
    const appliedChanges: WhatIfScenarioResult["appliedChanges"] = [];

    for (let i = 0; i < params.hypotheticalAssignments.length; i += 1) {
      const hypo = params.hypotheticalAssignments[i];
      if (!Number.isFinite(hypo.score) || hypo.score < 0 || !Number.isFinite(hypo.total_points) || hypo.total_points <= 0) {
        return {
          mode: "error",
          message: `Hypothetical assignment #${i + 1} must have score >= 0 and total_points > 0.`,
        };
      }

      if (hypo.replace_existing) {
        const needle = normalizeText(hypo.replace_existing);
        const exactIdx = working.findIndex((item) => normalizeText(item.name) === needle);
        const subIdx =
          exactIdx >= 0
            ? exactIdx
            : working.findIndex((item) => normalizeText(item.name).includes(needle));
        if (subIdx < 0) {
          const available = working.map((item) => item.name);
          return {
            mode: "error",
            message:
              available.length > 0
                ? `Could not find an existing graded AOL assignment matching "${hypo.replace_existing}" in ${course.title}. Available graded AOL assignments: ${available.join(", ")}.`
                : `No graded AOL assignments with point totals exist yet in ${course.title} to replace.`,
          };
        }
        const replacedName = working[subIdx].name;
        working[subIdx] = {
          name: hypo.name ?? replacedName,
          earned: hypo.score,
          possible: hypo.total_points,
        };
        appliedChanges.push({
          name: working[subIdx].name,
          action: "replaced",
          score: hypo.score,
          totalPoints: hypo.total_points,
          percent: (hypo.score / hypo.total_points) * 100,
        });
      } else {
        const itemName = hypo.name?.trim() || `Hypothetical AOL #${i + 1}`;
        working.push({
          name: itemName,
          earned: hypo.score,
          possible: hypo.total_points,
        });
        appliedChanges.push({
          name: itemName,
          action: "added",
          score: hypo.score,
          totalPoints: hypo.total_points,
          percent: (hypo.score / hypo.total_points) * 100,
        });
      }
    }

    const afterEarned = working.reduce((sum, item) => sum + item.earned, 0);
    const afterPossible = working.reduce((sum, item) => sum + item.possible, 0);
    const afterAverage = afterPossible > 0 ? (afterEarned / afterPossible) * 100 : null;
    const delta =
      beforeAverage !== null && afterAverage !== null ? afterAverage - beforeAverage : null;

    return {
      mode: "hypothetical",
      courseTitle: course.title,
      courseCode: course.code,
      officialCourseGrade: course.numericGrade,
      beforeAverage,
      afterAverage,
      delta,
      beforeEarned,
      beforePossible,
      afterEarned,
      afterPossible,
      countedAol: working.length,
      missingTotals,
      appliedChanges,
    };
  }

  if (
    params.targetGrade === undefined ||
    params.nextAssignmentPoints === undefined
  ) {
    return {
      mode: "error",
      message:
        "Provide either (target_grade AND next_assignment_points) or non-empty hypothetical_assignments.",
    };
  }

  const target = params.targetGrade;
  const remaining = params.nextAssignmentPoints;
  if (
    !Number.isFinite(target) ||
    target < 0 ||
    target > 100 ||
    !Number.isFinite(remaining) ||
    remaining <= 0
  ) {
    return {
      mode: "error",
      message: "target_grade must be between 0 and 100, and next_assignment_points must be > 0.",
    };
  }

  const currentAolAverage =
    totals.possible > 0 ? (totals.earned / totals.possible) * 100 : null;
  const required = Math.max(0, (target / 100) * (totals.possible + remaining) - totals.earned);
  const requiredPercent = (required / remaining) * 100;
  const maxPossibleGrade = ((totals.earned + remaining) / (totals.possible + remaining)) * 100;

  return {
    mode: "target",
    courseTitle: course.title,
    courseCode: course.code,
    officialCourseGrade: course.numericGrade,
    currentAolAverage,
    earned: totals.earned,
    possible: totals.possible,
    countedAol: totals.counted,
    missingTotals: totals.missingTotals,
    targetGrade: target,
    nextAssignmentPoints: remaining,
    requiredScore: required,
    requiredPercent,
    maxPossibleGrade,
    reachable: required <= remaining + 1e-9,
    achievedWithZero: required === 0,
  };
}

export function blockForPeriod(
  period: string | null | undefined,
  grade: string | number | null | undefined,
): { start: string; end: string } | null {
  const gradeNum =
    typeof grade === "number"
      ? grade
      : Number((grade ?? "").toString().match(/\d+/)?.[0] ?? "");
  if (Number.isFinite(gradeNum) && gradeNum >= 6 && gradeNum <= 8) return null;
  const match = (period ?? "").match(/\d+/);
  if (!match) return null;
  const num = Number(match[0]);
  if (num >= 1 && num <= 4) return HIGH_SCHOOL_BLOCKS[num] ?? null;
  if (num >= 5 && num <= 8) return HIGH_SCHOOL_BLOCKS[num - 4] ?? null;
  return null;
}

export function inferPlace(
  entry: Pick<ScheduleEntry, "building" | "room" | "courseName" | "courseCode">,
): "campus" | "ctec" | "dual" {
  const blob = [entry.building, entry.room, entry.courseName, entry.courseCode]
    .filter(Boolean)
    .join(" ");
  if (/\bctec\b|career\s*(and|&)\s*technical|cte center/i.test(blob)) return "ctec";
  if (/dual\s*credit|\bdc\b|collin/i.test(blob)) return "dual";
  return "campus";
}
