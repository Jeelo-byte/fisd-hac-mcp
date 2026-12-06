export type AssignmentStatus =
  | "graded"
  | "missing"
  | "zero"
  | "incomplete"
  | "excused"
  | "late"
  | "ungraded"
  | "other";

export type CategoryKind = "aol" | "pcl" | "other";

export type Assignment = {
  name: string;
  category: string | null;
  categoryKind: CategoryKind;
  dateAssigned: string | null;
  dateDue: string | null;
  score: string | null;
  totalPoints: string | null;
  numericScore: number | null;
  numericTotalPoints: number | null;
  percent: number | null;
  status: AssignmentStatus;
};

export type Course = {
  id: string;
  code: string | null;
  title: string;
  name: string;
  grade: string | null;
  numericGrade: number | null;
  lastUpdated: string | null;
  assignments: Assignment[];
};

export type MarkingPeriodOption = {
  period: 1 | 2 | 3 | 4;
  value: string;
  selected: boolean;
};

export type AssignmentsPageResult = {
  schoolYear: string | null;
  currentPeriod: 1 | 2 | 3 | 4 | null;
  selectedPeriod: 1 | 2 | 3 | 4 | null;
  availablePeriods: Array<1 | 2 | 3 | 4>;
  classes: Course[];
};

export type ScheduleEntry = {
  courseCode: string | null;
  courseName: string | null;
  periods: string | null;
  teacher: string | null;
  room: string | null;
  days: string | null;
  markingPeriods: string | null;
  building: string | null;
  status: string | null;
};

export type CourseRequest = {
  courseCode: string;
  courseName: string;
  requestType: string;
};

export type TranscriptCourse = {
  courseCode: string | null;
  courseName: string | null;
  sem1Grade: string | null;
  sem2Grade: string | null;
  finalGrade: string | null;
  courseCredits: string | null;
};

export type TranscriptYear = {
  yearsAttended: string;
  gradeLevel: string;
  building: string;
  totalCredits: string;
  courses: TranscriptCourse[];
};

export type GpaSummary = {
  weighted: string | null;
  unweighted: string | null;
  rank: string | null;
};

export type ReportCardCourse = {
  courseName: string;
  periods: [string | null, string | null, string | null, string | null];
};

export type StudentInfo = {
  id: string | null;
  name: string;
  campus: string;
  grade: string;
  birthdate: string | null;
  counselor: string | null;
  homeroom: string | null;
  homeroomTeacher: string | null;
  houseTeam: string | null;
  calendar: string | null;
  language: string | null;
};

export type WeekViewItem =
  | {
      kind: "note";
      text: string;
    }
  | {
      kind: "assignment";
      title: string;
      dueDate: string | null;
      category: string | null;
      categoryKind: CategoryKind;
      type: string | null;
      maxScore: number | null;
      score: number | null;
      status: string | null;
      gradeText: string | null;
      canBeDropped: boolean | null;
      extraCredit: boolean | null;
      hasAttachments: boolean | null;
    };

export type WeekViewCourse = {
  name: string;
  period: string | null;
  teacher: string | null;
  items: WeekViewItem[];
};

export type WeekViewDay = {
  date: string;
  weekday: string | null;
  cycleDay: "A" | "B" | null;
  classes: WeekViewCourse[];
};

export type WeekViewData = {
  startDate: string | null;
  endDate: string | null;
  days: WeekViewDay[];
};

export type AttendanceEventStatus =
  | "Present"
  | "Excused"
  | "Unexcused"
  | "Tardy"
  | "Other";

export type AttendanceEvent = {
  period: number;
  status: AttendanceEventStatus;
  detail: string;
};

export type AttendanceDay = {
  date: string;
  events: AttendanceEvent[];
};

export type AttendanceMonth = {
  month: string | null;
  monthNumber: number | null;
  year: number | null;
  days: AttendanceDay[];
};

export class HacCredentialsMissingError extends Error {
  constructor(message?: string) {
    super(
      message ??
        "No Frisco ISD HAC credentials found. Run `fisd-hac-mcp login` or set HAC_USERNAME and HAC_PASSWORD.",
    );
    this.name = "HacCredentialsMissingError";
  }
}

export class HacAuthError extends Error {
  constructor(message = "Frisco ISD HAC login failed. Check your student ID and password.") {
    super(message);
    this.name = "HacAuthError";
  }
}

export class HacFetchError extends Error {
  constructor(detail?: string) {
    super(detail ? `Failed to fetch data from Frisco ISD HAC: ${detail}` : "Failed to fetch data from Frisco ISD HAC.");
    this.name = "HacFetchError";
  }
}
