import { z } from "zod";
import type { HacService } from "../../hac/client.js";
import type {
  CourseRequest,
  GpaSummary,
  ReportCardCourse,
  StudentInfo,
  TranscriptYear,
} from "../../hac/types.js";
import { formatTextWithLimit, type ToolHandlerResult } from "../format.js";

export const academicRecordInputShape = {
  section: z
    .enum(["summary", "report_card", "transcript", "course_requests"])
    .default("summary")
    .describe(
      "Which record section to return: 'summary' (student info, GPA/rank, counts), 'report_card' (Q1-Q4 report card grades), 'transcript' (full historical transcript), or 'course_requests' (next year's requested courses).",
    ),
  force_refresh: z
    .boolean()
    .default(false)
    .describe("Bypass short cache and fetch fresh HAC data."),
};

export const academicRecordInputSchema = z.object(academicRecordInputShape);
export type AcademicRecordInput = z.infer<typeof academicRecordInputSchema>;

export const academicRecordOutputShape = {
  section: z.enum(["summary", "report_card", "transcript", "course_requests"]),
  student: z
    .object({
      id: z.string().nullable(),
      name: z.string(),
      campus: z.string(),
      grade: z.string(),
      birthdate: z.string().nullable(),
      counselor: z.string().nullable(),
      homeroom: z.string().nullable(),
      homeroomTeacher: z.string().nullable(),
      houseTeam: z.string().nullable(),
      calendar: z.string().nullable(),
      language: z.string().nullable(),
    })
    .nullable(),
  gpa: z
    .object({
      weighted: z.string().nullable(),
      unweighted: z.string().nullable(),
      rank: z.string().nullable(),
    })
    .nullable(),
  report_card: z
    .array(
      z.object({
        courseName: z.string(),
        periods: z.tuple([
          z.string().nullable(),
          z.string().nullable(),
          z.string().nullable(),
          z.string().nullable(),
        ]),
      }),
    )
    .nullable(),
  transcript: z
    .array(
      z.object({
        yearsAttended: z.string(),
        gradeLevel: z.string(),
        building: z.string(),
        totalCredits: z.string(),
        courses: z.array(
          z.object({
            courseCode: z.string().nullable(),
            courseName: z.string().nullable(),
            sem1Grade: z.string().nullable(),
            sem2Grade: z.string().nullable(),
            finalGrade: z.string().nullable(),
            courseCredits: z.string().nullable(),
          }),
        ),
      }),
    )
    .nullable(),
  course_request_year: z.string().nullable(),
  course_requests: z
    .array(
      z.object({
        courseCode: z.string(),
        courseName: z.string(),
        requestType: z.string(),
      }),
    )
    .nullable(),
};

export async function handleGetAcademicRecord(
  service: HacService,
  input: AcademicRecordInput,
): Promise<ToolHandlerResult<z.infer<z.ZodObject<typeof academicRecordOutputShape>>>> {
  let student: StudentInfo | null = null;
  let gpa: GpaSummary | null = null;
  let transcript: TranscriptYear[] | null = null;
  let reportCard: ReportCardCourse[] | null = null;
  let courseRequests: CourseRequest[] | null = null;
  let courseRequestYear: string | null = null;

  if (input.section === "summary") {
    const [st, tr, rc, sched] = await Promise.all([
      service.getStudentInfo(input.force_refresh).catch(() => null),
      service.getTranscriptAndGpa(input.force_refresh),
      service.getReportCard(input.force_refresh).catch(() => []),
      service.getScheduleAndRequests(input.force_refresh),
    ]);
    student = st;
    gpa = tr.gpa;
    transcript = tr.transcript;
    reportCard = rc;
    courseRequests = sched.courseRequests;
    courseRequestYear = sched.courseRequestYear;
  } else if (input.section === "report_card") {
    reportCard = await service.getReportCard(input.force_refresh);
  } else if (input.section === "transcript") {
    const tr = await service.getTranscriptAndGpa(input.force_refresh);
    gpa = tr.gpa;
    transcript = tr.transcript;
  } else {
    const sched = await service.getScheduleAndRequests(input.force_refresh);
    courseRequests = sched.courseRequests;
    courseRequestYear = sched.courseRequestYear;
  }

  const lines: string[] = [];

  if (input.section === "summary") {
    lines.push("## Student Academic Record Summary");
    if (student) {
      lines.push(
        `- **Name:** ${student.name || "—"}${student.id ? ` (ID: ${student.id})` : ""}`,
        `- **Campus / Grade:** ${student.campus || "—"} · Grade ${student.grade || "—"}`,
      );
      if (student.counselor) lines.push(`- **Counselor:** ${student.counselor}`);
      if (student.homeroom || student.homeroomTeacher) {
        lines.push(
          `- **Homeroom:** ${[student.homeroom, student.homeroomTeacher].filter(Boolean).join(" · ")}`,
        );
      }
    }
    if (gpa) {
      lines.push(
        `- **Weighted GPA:** ${gpa.weighted ?? "—"} · **Unweighted GPA:** ${gpa.unweighted ?? "—"} · **Rank:** ${gpa.rank ?? "—"}`,
      );
    }
    lines.push(
      `- **Transcript years on file:** ${transcript?.length ?? 0}`,
      `- **Report card courses:** ${reportCard?.length ?? 0}`,
      `- **Course requests${courseRequestYear ? ` (${courseRequestYear})` : ""}:** ${courseRequests?.length ?? 0}`,
      "",
      "**Next:** Pass `section=\"report_card\"`, `section=\"transcript\"`, or `section=\"course_requests\"` to inspect the full tables.",
    );
  } else if (input.section === "report_card") {
    lines.push("## Report Card Grades");
    if (!reportCard || reportCard.length === 0) {
      lines.push("No report card rows found in HAC.");
    } else {
      lines.push("| Course | Q1 | Q2 | Q3 | Q4 |");
      lines.push("| --- | --- | --- | --- | --- |");
      for (const row of reportCard) {
        lines.push(
          `| ${row.courseName} | ${row.periods[0] ?? "—"} | ${row.periods[1] ?? "—"} | ${row.periods[2] ?? "—"} | ${row.periods[3] ?? "—"} |`,
        );
      }
    }
  } else if (input.section === "transcript") {
    lines.push("## Official Transcript & GPA");
    if (gpa) {
      lines.push(
        `**Weighted GPA:** ${gpa.weighted ?? "—"} · **Unweighted GPA:** ${gpa.unweighted ?? "—"} · **Rank:** ${gpa.rank ?? "—"}`,
      );
    }
    if (!transcript || transcript.length === 0) {
      lines.push("", "No transcript records found in HAC.");
    } else {
      for (const year of transcript) {
        lines.push(
          "",
          `### ${year.yearsAttended || "Year"} — Grade ${year.gradeLevel || "—"} (${year.building || "—"}) · Credits: ${year.totalCredits || "—"}`,
          "| Code | Course | Sem 1 | Sem 2 | Final | Credits |",
          "| --- | --- | --- | --- | --- | --- |",
        );
        for (const c of year.courses) {
          lines.push(
            `| ${c.courseCode ?? "—"} | ${c.courseName ?? "—"} | ${c.sem1Grade ?? "—"} | ${c.sem2Grade ?? "—"} | ${c.finalGrade ?? "—"} | ${c.courseCredits ?? "—"} |`,
          );
        }
      }
    }
  } else {
    lines.push(
      `## Course Requests${courseRequestYear ? ` (${courseRequestYear})` : ""}`,
    );
    if (!courseRequests || courseRequests.length === 0) {
      lines.push("No course requests found in HAC.");
    } else {
      lines.push("| Code | Course | Request Type |");
      lines.push("| --- | --- | --- |");
      for (const req of courseRequests) {
        lines.push(
          `| ${req.courseCode || "—"} | ${req.courseName || "—"} | ${req.requestType || "—"} |`,
        );
      }
    }
  }

  return {
    text: formatTextWithLimit(lines),
    structuredContent: {
      section: input.section,
      student,
      gpa,
      report_card: input.section === "report_card" ? reportCard : null,
      transcript: input.section === "transcript" ? transcript : null,
      course_request_year: courseRequestYear,
      course_requests: input.section === "course_requests" ? courseRequests : null,
    },
  };
}
