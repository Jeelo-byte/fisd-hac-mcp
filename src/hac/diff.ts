import type { GradeBaseline } from "../store/baseline.js";
import { addDaysIso, isMissingOrZero, toIsoDate } from "./fisd.js";
import type { Assignment, CategoryKind, Course } from "./types.js";

export type GradeChangeItem = {
  courseId: string;
  courseTitle: string;
  courseCode: string | null;
  assignmentName: string;
  category: string | null;
  categoryKind: CategoryKind;
  dateDue: string | null;
  score: string;
  totalPoints: string | null;
  percent: number | null;
  previousScore: string | null;
  previousTotalPoints: string | null;
};

export type NewAssignmentItem = {
  courseId: string;
  courseTitle: string;
  courseCode: string | null;
  assignmentName: string;
  category: string | null;
  categoryKind: CategoryKind;
  dateAssigned: string | null;
  dateDue: string | null;
  totalPoints: string | null;
};

export type MissingAlertItem = {
  courseId: string;
  courseTitle: string;
  courseCode: string | null;
  assignmentName: string;
  category: string | null;
  categoryKind: CategoryKind;
  dateDue: string | null;
  score: string | null;
  totalPoints: string | null;
  status: Assignment["status"];
};

export type UpcomingDueItem = {
  courseId: string;
  courseTitle: string;
  courseCode: string | null;
  assignmentName: string;
  category: string | null;
  categoryKind: CategoryKind;
  dateDueIso: string;
  dateDueRaw: string;
  totalPoints: string | null;
};

export type CourseGradeChange = {
  courseId: string;
  courseTitle: string;
  courseCode: string | null;
  previousGrade: string | null;
  currentGrade: string | null;
};

export type GradeUpdatesReport = {
  isInitialBaseline: boolean;
  quarterRolledOver: boolean;
  previousFetchedAt: string | null;
  fetchedAt: string;
  schoolYear: string | null;
  currentPeriod: 1 | 2 | 3 | 4 | null;
  courseGradeChanges: CourseGradeChange[];
  newGrades: GradeChangeItem[];
  changedGrades: GradeChangeItem[];
  newAssignments: NewAssignmentItem[];
  missingAlerts: MissingAlertItem[];
  upcomingDue: UpcomingDueItem[];
};

export function assignmentDiffKey(courseId: string, assignment: Pick<Assignment, "name" | "dateDue">): string {
  return `${courseId}|${assignment.name}|${assignment.dateDue ?? ""}`;
}

function scoreSignature(assignment: Pick<Assignment, "score" | "totalPoints">): string {
  return `${assignment.score ?? ""}\n${assignment.totalPoints ?? ""}`;
}

export function computeGradeUpdates(
  previous: GradeBaseline | null,
  next: {
    schoolYear: string | null;
    currentPeriod: 1 | 2 | 3 | 4 | null;
    classes: Course[];
    fetchedAt: string;
  },
  options: {
    todayIso: string;
    upcomingDays: number;
  },
): GradeUpdatesReport {
  const isInitialBaseline = previous === null;
  const quarterRolledOver = Boolean(
    previous &&
      ((previous.currentPeriod &&
        next.currentPeriod &&
        previous.currentPeriod !== next.currentPeriod) ||
        (previous.schoolYear && next.schoolYear && previous.schoolYear !== next.schoolYear)),
  );

  const courseGradeChanges: CourseGradeChange[] = [];
  const newGrades: GradeChangeItem[] = [];
  const changedGrades: GradeChangeItem[] = [];
  const newAssignments: NewAssignmentItem[] = [];

  if (previous && !quarterRolledOver) {
    const prevCourseMap = new Map<string, Course>();
    const prevAssignmentMap = new Map<string, Assignment>();

    for (const course of previous.classes) {
      prevCourseMap.set(course.id, course);
      for (const assignment of course.assignments) {
        prevAssignmentMap.set(assignmentDiffKey(course.id, assignment), assignment);
      }
    }

    for (const course of next.classes) {
      const prevCourse = prevCourseMap.get(course.id);
      if (prevCourse && (prevCourse.grade ?? null) !== (course.grade ?? null)) {
        courseGradeChanges.push({
          courseId: course.id,
          courseTitle: course.title,
          courseCode: course.code,
          previousGrade: prevCourse.grade,
          currentGrade: course.grade,
        });
      }

      for (const assignment of course.assignments) {
        const key = assignmentDiffKey(course.id, assignment);
        const prior = prevAssignmentMap.get(key);
        const posted = Boolean(assignment.score?.trim());

        if (!prior) {
          if (posted) {
            newGrades.push({
              courseId: course.id,
              courseTitle: course.title,
              courseCode: course.code,
              assignmentName: assignment.name,
              category: assignment.category,
              categoryKind: assignment.categoryKind,
              dateDue: assignment.dateDue,
              score: assignment.score ?? "",
              totalPoints: assignment.totalPoints,
              percent: assignment.percent,
              previousScore: null,
              previousTotalPoints: null,
            });
          } else {
            newAssignments.push({
              courseId: course.id,
              courseTitle: course.title,
              courseCode: course.code,
              assignmentName: assignment.name,
              category: assignment.category,
              categoryKind: assignment.categoryKind,
              dateAssigned: assignment.dateAssigned,
              dateDue: assignment.dateDue,
              totalPoints: assignment.totalPoints,
            });
          }
          continue;
        }

        const previouslyPosted = Boolean(prior.score?.trim());
        if (scoreSignature(prior) !== scoreSignature(assignment) && (posted || previouslyPosted)) {
          if (!previouslyPosted && posted) {
            newGrades.push({
              courseId: course.id,
              courseTitle: course.title,
              courseCode: course.code,
              assignmentName: assignment.name,
              category: assignment.category,
              categoryKind: assignment.categoryKind,
              dateDue: assignment.dateDue,
              score: assignment.score ?? "",
              totalPoints: assignment.totalPoints,
              percent: assignment.percent,
              previousScore: prior.score,
              previousTotalPoints: prior.totalPoints,
            });
          } else {
            changedGrades.push({
              courseId: course.id,
              courseTitle: course.title,
              courseCode: course.code,
              assignmentName: assignment.name,
              category: assignment.category,
              categoryKind: assignment.categoryKind,
              dateDue: assignment.dateDue,
              score: assignment.score ?? "",
              totalPoints: assignment.totalPoints,
              percent: assignment.percent,
              previousScore: prior.score,
              previousTotalPoints: prior.totalPoints,
            });
          }
        }
      }
    }
  }

  const missingAlerts: MissingAlertItem[] = [];
  const upcomingDue: UpcomingDueItem[] = [];
  const windowEndIso = addDaysIso(options.todayIso, Math.max(0, options.upcomingDays));

  for (const course of next.classes) {
    for (const assignment of course.assignments) {
      if (isMissingOrZero(assignment.status)) {
        missingAlerts.push({
          courseId: course.id,
          courseTitle: course.title,
          courseCode: course.code,
          assignmentName: assignment.name,
          category: assignment.category,
          categoryKind: assignment.categoryKind,
          dateDue: assignment.dateDue,
          score: assignment.score,
          totalPoints: assignment.totalPoints,
          status: assignment.status,
        });
      }

      if (assignment.status === "ungraded" && assignment.dateDue) {
        const dueIso = toIsoDate(assignment.dateDue);
        if (dueIso && dueIso >= options.todayIso && dueIso <= windowEndIso) {
          upcomingDue.push({
            courseId: course.id,
            courseTitle: course.title,
            courseCode: course.code,
            assignmentName: assignment.name,
            category: assignment.category,
            categoryKind: assignment.categoryKind,
            dateDueIso: dueIso,
            dateDueRaw: assignment.dateDue,
            totalPoints: assignment.totalPoints,
          });
        }
      }
    }
  }

  const categoryPriority: Record<CategoryKind, number> = {
    aol: 0,
    other: 1,
    pcl: 2,
  };

  missingAlerts.sort(
    (a, b) =>
      categoryPriority[a.categoryKind] - categoryPriority[b.categoryKind] ||
      a.courseTitle.localeCompare(b.courseTitle) ||
      a.assignmentName.localeCompare(b.assignmentName),
  );

  upcomingDue.sort(
    (a, b) =>
      a.dateDueIso.localeCompare(b.dateDueIso) ||
      a.courseTitle.localeCompare(b.courseTitle) ||
      a.assignmentName.localeCompare(b.assignmentName),
  );

  return {
    isInitialBaseline,
    quarterRolledOver,
    previousFetchedAt: previous?.fetchedAt ?? null,
    fetchedAt: next.fetchedAt,
    schoolYear: next.schoolYear,
    currentPeriod: next.currentPeriod,
    courseGradeChanges,
    newGrades,
    changedGrades,
    newAssignments,
    missingAlerts,
    upcomingDue,
  };
}
