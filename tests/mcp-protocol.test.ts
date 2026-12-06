import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { HacService } from "../src/hac/client.js";
import { parseAssignments } from "../src/hac/parsers/assignments.js";
import { parseAttendance } from "../src/hac/parsers/attendance.js";
import { parseStudentInfo } from "../src/hac/parsers/registration.js";
import { parseReportCard } from "../src/hac/parsers/reportCard.js";
import { parseCourseRequests, parseSchedule } from "../src/hac/parsers/schedule.js";
import { parseTranscript } from "../src/hac/parsers/transcript.js";
import { parseWeekView } from "../src/hac/parsers/weekView.js";
import { HacCredentialsMissingError, type Course } from "../src/hac/types.js";
import { FISD_GRADING_POLICY_URI } from "../src/mcp/resources.js";
import { createHacMcpServer } from "../src/mcp/server.js";

function fixture(name: string): string {
  return fs.readFileSync(path.join(process.cwd(), "tests", "fixtures", name), "utf8");
}

function createMockService(classesOverride?: () => Course[]): HacService {
  const scheduleHtml = fixture("schedule.html");
  const transcriptParsed = parseTranscript(fixture("transcript.html"));
  const studentInfo = parseStudentInfo(fixture("registration.html"));
  const reportCard = parseReportCard(fixture("report-card.html"));
  const schedule = parseSchedule(scheduleHtml);
  const requests = parseCourseRequests(scheduleHtml);
  const weekView = parseWeekView(fixture("week-view.html"));
  const attendance = parseAttendance(fixture("attendance.html"));

  const getClasses = () =>
    classesOverride ? classesOverride() : parseAssignments(fixture("assignments.html"));

  return {
    username: "123456",
    async verifyLogin() {
      return studentInfo;
    },
    async getAssignmentsPage(quarter) {
      const period = quarter ?? 2;
      return {
        schoolYear: "2026-2027",
        currentPeriod: 2,
        selectedPeriod: period,
        availablePeriods: [1, 2, 3, 4],
        classes: getClasses(),
      };
    },
    async getScheduleAndRequests() {
      return {
        schedule,
        courseRequests: requests.requests,
        courseRequestYear: requests.year,
      };
    },
    async getStudentInfo() {
      return studentInfo;
    },
    async getTranscriptAndGpa() {
      return transcriptParsed;
    },
    async getReportCard() {
      return reportCard;
    },
    async getWeekView() {
      return weekView;
    },
    async getAttendance() {
      return attendance;
    },
    async getOverviewBundle(quarter) {
      return {
        assignments: await this.getAssignmentsPage(quarter),
        schedule,
        student: studentInfo,
        gpa: transcriptParsed.gpa,
      };
    },
  };
}

describe("MCP protocol end-to-end integration", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "fisd-hac-mcp-proto-"));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("exposes all 7 tools, 2 prompts, and 1 resource and executes every tool cleanly", async () => {
    let phase = 1;
    const service = createMockService(() => {
      const classes = parseAssignments(fixture("assignments.html"));
      if (phase >= 2) {
        classes[0].assignments[4].score = "96";
        classes[0].assignments[4].numericScore = 96;
        classes[0].assignments[4].percent = 96;
        classes[0].assignments[4].status = "graded";
      }
      return classes;
    });

    const server = createHacMcpServer({
      serviceFactory: () => service,
      storageDir: tempDir,
      now: () => new Date("2026-12-05T18:00:00.000Z"),
    });
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      const toolsList = await client.listTools();
      const toolNames = toolsList.tools.map((t) => t.name).sort();
      assert.deepEqual(toolNames, [
        "hac_get_academic_record",
        "hac_get_assignments",
        "hac_get_attendance",
        "hac_get_overview",
        "hac_get_updates",
        "hac_get_week_schedule",
        "hac_what_if_grade",
      ]);

      for (const tool of toolsList.tools) {
        assert.equal(tool.annotations?.destructiveHint, false);
        assert.equal(tool.annotations?.readOnlyHint, true);
      }

      // Prompts & Resources
      const promptsList = await client.listPrompts();
      assert.deepEqual(
        promptsList.prompts.map((p) => p.name).sort(),
        ["daily_grade_briefing", "grade_recovery_plan"],
      );
      const promptRes = await client.getPrompt({
        name: "grade_recovery_plan",
        arguments: { target_grade: "90" },
      });
      assert.ok(promptRes.messages[0].content);

      const resourcesList = await client.listResources();
      assert.equal(resourcesList.resources[0].uri, FISD_GRADING_POLICY_URI);
      const resourceRes = await client.readResource({ uri: FISD_GRADING_POLICY_URI });
      assert.ok((resourceRes.contents[0] as { text: string }).text.includes("Assessment of Learning"));

      // 1. hac_get_updates (first run initializes baseline)
      const updates1 = await client.callTool({ name: "hac_get_updates", arguments: {} });
      assert.equal(updates1.isError, undefined);
      const u1Struct = updates1.structuredContent as { is_initial_baseline: boolean; missing_alerts: unknown[] };
      assert.equal(u1Struct.is_initial_baseline, true);
      assert.equal(u1Struct.missing_alerts.length, 2);

      // 2. hac_get_updates (second run sees new graded Unit 4 Exam)
      phase = 2;
      const updates2 = await client.callTool({ name: "hac_get_updates", arguments: {} });
      const u2Struct = updates2.structuredContent as {
        is_initial_baseline: boolean;
        new_grades: Array<{ assignmentName: string; score: string }>;
      };
      assert.equal(u2Struct.is_initial_baseline, false);
      assert.equal(u2Struct.new_grades.length, 1);
      assert.equal(u2Struct.new_grades[0].assignmentName, "Unit 4 Exam");
      assert.equal(u2Struct.new_grades[0].score, "96");

      // 3. hac_get_overview
      const overview = await client.callTool({ name: "hac_get_overview", arguments: {} });
      assert.equal(overview.isError, undefined);
      const ovStruct = overview.structuredContent as { classes: Array<{ title: string }> };
      assert.equal(ovStruct.classes.length, 4);

      // 4. hac_get_assignments (valid fuzzy course + missing filter)
      const bioMissing = await client.callTool({
        name: "hac_get_assignments",
        arguments: { course: "bio", status: "missing" },
      });
      assert.equal(bioMissing.isError, undefined);
      const bmStruct = bioMissing.structuredContent as { assignments: Array<{ name: string }> };
      assert.equal(bmStruct.assignments.length, 1);
      assert.equal(bmStruct.assignments[0].name, "Enzyme Catalysis Lab");

      // 5. hac_get_assignments (unmatched course returns isError steering response listing real courses)
      const badCourse = await client.callTool({
        name: "hac_get_assignments",
        arguments: { course: "Astrology 101" },
      });
      assert.equal(badCourse.isError, true);
      const badText = (badCourse.content[0] as { text: string }).text;
      assert.ok(badText.includes("AP Biology"));
      assert.ok(badText.includes("AP Calculus BC"));

      // 6. hac_what_if_grade (phase 2 has 85/100 + 96/100 = 181/200; to hit 90% on 300 total -> 270 - 181 = 89)
      const whatIf = await client.callTool({
        name: "hac_what_if_grade",
        arguments: { course: "bio", target_grade: 90, next_assignment_points: 100 },
      });
      assert.equal(whatIf.isError, undefined);
      const wiStruct = whatIf.structuredContent as {
        earned_points: number;
        possible_points: number;
        required_score: number;
      };
      assert.equal(wiStruct.earned_points, 181);
      assert.equal(wiStruct.possible_points, 200);
      assert.equal(wiStruct.required_score, 89);

      // 7. hac_get_week_schedule
      const week = await client.callTool({ name: "hac_get_week_schedule", arguments: {} });
      assert.equal(week.isError, undefined);
      const wStruct = week.structuredContent as { days: Array<{ cycle_day: string }> };
      assert.equal(wStruct.days[0].cycle_day, "A");

      // 8. hac_get_attendance
      const att = await client.callTool({ name: "hac_get_attendance", arguments: {} });
      assert.equal(att.isError, undefined);
      const aStruct = att.structuredContent as {
        summary: { tardy_events: number; unexcused_events: number; excused_events: number };
        days: unknown[];
      };
      assert.equal(aStruct.summary.excused_events, 1);
      assert.equal(aStruct.summary.tardy_events, 1);
      assert.equal(aStruct.summary.unexcused_events, 1);
      // Present-only day 12/01 should be filtered out
      assert.equal(aStruct.days.length, 3);

      // 9. hac_get_academic_record
      const rec = await client.callTool({
        name: "hac_get_academic_record",
        arguments: { section: "transcript" },
      });
      assert.equal(rec.isError, undefined);
      const rStruct = rec.structuredContent as { gpa: { weighted: string } };
      assert.equal(rStruct.gpa.weighted, "4.8250");
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it("filters off-day A/B classes without items while keeping off-day due items in hac_get_week_schedule", async () => {
    const baseService = createMockService();
    const customService: HacService = {
      ...baseService,
      async getWeekView() {
        return {
          startDate: "2026-12-07",
          endDate: "2026-12-07",
          days: [
            {
              date: "2026-12-07",
              weekday: "Monday",
              cycleDay: "A",
              classes: [
                // B-day class with an assignment due on Monday -> must stay visible with meets_today: false
                {
                  name: "HIS31100 - 1 AP U.S. History",
                  period: "5",
                  teacher: "Ms. Grace Hopper",
                  items: [
                    {
                      kind: "assignment",
                      title: "DBQ Outline",
                      dueDate: "2026-12-07",
                      category: "Assessment of Learning",
                      categoryKind: "aol",
                      type: "Major",
                      maxScore: 100,
                      score: null,
                      status: null,
                      gradeText: null,
                      canBeDropped: false,
                      extraCredit: false,
                      hasAttachments: false,
                    },
                  ],
                },
                // B-day class with NO items on Monday -> must be filtered out
                {
                  name: "CS3100 - 1 Computer Science III Adv",
                  period: "6",
                  teacher: "Mr. Edsger Dijkstra",
                  items: [],
                },
                // A-day class with NO items on Monday -> must stay visible with meets_today: true
                {
                  name: "SCI34200 - 1 AP Biology",
                  period: "1",
                  teacher: "Dr. Ada Lovelace",
                  items: [],
                },
              ],
            },
          ],
        };
      },
    };

    const server = createHacMcpServer({
      serviceFactory: () => customService,
      storageDir: tempDir,
    });
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      const res = await client.callTool({ name: "hac_get_week_schedule", arguments: {} });
      assert.equal(res.isError, undefined);
      const text = (res.content[0] as { text: string }).text;
      assert.ok(text.includes("(off-day due/note)"));
      assert.ok(!text.includes("Computer Science III Adv"));

      const structured = res.structuredContent as {
        days: Array<{
          classes: Array<{ title: string; meets_today: boolean }>;
        }>;
      };
      assert.equal(structured.days[0].classes.length, 2);
      // Meeting A-day class sorted before off-day due-only class
      assert.equal(structured.days[0].classes[0].title, "AP Biology");
      assert.equal(structured.days[0].classes[0].meets_today, true);
      assert.equal(structured.days[0].classes[1].title, "AP U.S. History");
      assert.equal(structured.days[0].classes[1].meets_today, false);
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it("returns actionable steering guidance when HAC credentials are missing", async () => {
    const server = createHacMcpServer({
      serviceFactory: () => {
        throw new HacCredentialsMissingError();
      },
      storageDir: tempDir,
    });
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      const res = await client.callTool({ name: "hac_get_overview", arguments: {} });
      assert.equal(res.isError, true);
      const text = (res.content[0] as { text: string }).text;
      assert.ok(text.includes("fisd-hac-mcp login"));
      assert.ok(text.includes("HAC_USERNAME"));
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });
});
