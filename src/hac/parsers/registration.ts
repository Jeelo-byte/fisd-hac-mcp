import * as cheerio from "cheerio";
import type { StudentInfo } from "../types.js";
import { clean, textById } from "./utils.js";

export function parseStudentInfo(html: string): StudentInfo {
  const $ = cheerio.load(html);
  const homeroomTeacher = clean(
    $("#plnMain_lblHomeroomTeacher a").first().text() ||
      textById($, "plnMain_lblHomeroomTeacher"),
  );

  return {
    id: clean(textById($, "plnMain_lblRegStudentID")),
    name: textById($, "plnMain_lblRegStudentName"),
    campus: textById($, "plnMain_lblBuildingName"),
    grade: textById($, "plnMain_lblGrade"),
    birthdate: clean(textById($, "plnMain_lblBirthDate")),
    counselor: clean(textById($, "plnMain_lblCounselor")),
    homeroom: clean(textById($, "plnMain_lblHomeroom")),
    homeroomTeacher,
    houseTeam: clean(textById($, "plnMain_lblHouseTeam")),
    calendar: clean(textById($, "plnMain_lblCalendar")),
    language: clean(textById($, "plnMain_lblLanguage")),
  };
}
