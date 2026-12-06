import * as cheerio from "cheerio";
import type { GpaSummary, TranscriptCourse, TranscriptYear } from "../types.js";
import { cell, clean, textById } from "./utils.js";

export function parseTranscript(html: string): {
  transcript: TranscriptYear[];
  gpa: GpaSummary;
} {
  const $ = cheerio.load(html);
  const transcript: TranscriptYear[] = [];

  $("td.sg-transcript-group").each((index, group) => {
    const tables = $(group).find("table").toArray();
    const header = tables[0] ? $(tables[0]) : null;
    const coursesTable = tables[1] ? $(tables[1]) : null;
    const totals = tables[2] ? $(tables[2]) : null;

    const courses: TranscriptCourse[] = [];
    coursesTable?.find("tr.sg-asp-table-data-row").each((__, row) => {
      const cells = $(row)
        .find("td")
        .toArray()
        .map((cellNode) => $(cellNode).text().replace(/\s+/g, " ").trim());
      courses.push({
        courseCode: cell(cells, 0),
        courseName: cell(cells, 1),
        sem1Grade: cell(cells, 2),
        sem2Grade: cell(cells, 3),
        finalGrade: cell(cells, 4),
        courseCredits: cell(cells, 5),
      });
    });

    transcript.push({
      yearsAttended:
        header?.find(`#plnMain_rpTranscriptGroup_lblYearValue_${index}`).text().trim() ?? "",
      gradeLevel:
        header?.find(`#plnMain_rpTranscriptGroup_lblGradeValue_${index}`).text().trim() ?? "",
      building:
        header?.find(`#plnMain_rpTranscriptGroup_lblBuildingValue_${index}`).text().trim() ?? "",
      totalCredits:
        totals?.find(`#plnMain_rpTranscriptGroup_LblTCreditValue_${index}`).text().trim() ?? "",
      courses,
    });
  });

  return {
    transcript,
    gpa: {
      weighted: clean(textById($, "plnMain_rpTranscriptGroup_lblGPACum1")),
      unweighted: clean(textById($, "plnMain_rpTranscriptGroup_lblGPACum2")),
      rank: clean(textById($, "plnMain_rpTranscriptGroup_lblGPARank1")),
    },
  };
}
