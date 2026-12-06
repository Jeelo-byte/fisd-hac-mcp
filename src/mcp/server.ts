import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { FriscoHacClient, type HacService } from "../hac/client.js";
import { HacCredentialsMissingError } from "../hac/types.js";
import { loadCredentials } from "../store/credentials.js";
import { formatUserError, type ToolHandlerResult } from "./format.js";
import { registerHacPrompts } from "./prompts.js";
import { registerHacResources } from "./resources.js";
import {
  academicRecordInputShape,
  academicRecordOutputShape,
  handleGetAcademicRecord,
} from "./tools/academicRecord.js";
import {
  assignmentsInputShape,
  assignmentsOutputShape,
  handleGetAssignments,
} from "./tools/assignments.js";
import {
  attendanceInputShape,
  attendanceOutputShape,
  handleGetAttendance,
} from "./tools/attendance.js";
import {
  handleGetOverview,
  overviewInputShape,
  overviewOutputShape,
} from "./tools/overview.js";
import {
  handleGetUpdates,
  updatesInputShape,
  updatesOutputShape,
} from "./tools/updates.js";
import {
  handleGetWeekSchedule,
  weekScheduleInputShape,
  weekScheduleOutputShape,
} from "./tools/weekSchedule.js";
import {
  handleWhatIfGrade,
  whatIfInputShape,
  whatIfOutputShape,
} from "./tools/whatIf.js";

export const SERVER_NAME = "fisd-hac-mcp";
export const SERVER_VERSION = "0.1.0";

export type CreateHacMcpServerOptions = {
  serviceFactory?: () => HacService;
  storageDir?: string;
  now?: () => Date;
};

function toCallToolResult(res: ToolHandlerResult): CallToolResult {
  if (res.isError) {
    return {
      content: [{ type: "text", text: res.text }],
      isError: true,
    };
  }
  return {
    content: [{ type: "text", text: res.text }],
    ...(res.structuredContent ? { structuredContent: res.structuredContent } : {}),
  };
}

export function createDefaultServiceFactory(storageDir?: string): () => HacService {
  let cachedClient: FriscoHacClient | null = null;
  let cachedUsername: string | null = null;

  return () => {
    const creds = loadCredentials(storageDir);
    if (!creds) {
      throw new HacCredentialsMissingError();
    }
    if (!cachedClient || cachedUsername !== creds.username) {
      cachedClient = new FriscoHacClient({
        username: creds.username,
        password: creds.password,
      });
      cachedUsername = creds.username;
    }
    return cachedClient;
  };
}

export function createHacMcpServer(options: CreateHacMcpServerOptions = {}): McpServer {
  const getService = options.serviceFactory ?? createDefaultServiceFactory(options.storageDir);
  const getNow = options.now ?? (() => new Date());

  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });

  async function runSafely(
    executor: (service: HacService) => Promise<ToolHandlerResult>,
  ): Promise<CallToolResult> {
    try {
      const service = getService();
      const result = await executor(service);
      return toCallToolResult(result);
    } catch (error) {
      return toCallToolResult(formatUserError(error));
    }
  }

  server.registerTool(
    "hac_get_updates",
    {
      title: "Get HAC Assignment & Grade Updates",
      description:
        "Check Frisco ISD Home Access Center for newly posted grades, score changes, newly added assignments, missing/zero alerts, and upcoming due dates since the previous check. Stores an encrypted baseline locally on-device. Use this first for daily check-ins or 'what changed' questions.",
      inputSchema: updatesInputShape,
      outputSchema: updatesOutputShape,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    (args) =>
      runSafely((service) =>
        handleGetUpdates(service, args, options.storageDir, getNow()),
      ),
  );

  server.registerTool(
    "hac_get_overview",
    {
      title: "Get Academic Overview",
      description:
        "Get a compact dashboard of all current classes joined with teachers, periods, A/B days, grades, AOL/PCL counts, missing-work counts, and official GPA/rank. Omits raw assignment rows to keep context small; use hac_get_assignments for per-assignment details.",
      inputSchema: overviewInputShape,
      outputSchema: overviewOutputShape,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    (args) => runSafely((service) => handleGetOverview(service, args)),
  );

  server.registerTool(
    "hac_get_assignments",
    {
      title: "Get Filtered Assignments",
      description:
        "List assignments from HAC with server-side fuzzy course matching (e.g. 'bio', 'apush', 'calc') and filters for status (missing, ungraded, graded, below_threshold) and FISD category (aol vs pcl). Supports pagination via limit.",
      inputSchema: assignmentsInputShape,
      outputSchema: assignmentsOutputShape,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    (args) => runSafely((service) => handleGetAssignments(service, args)),
  );

  server.registerTool(
    "hac_what_if_grade",
    {
      title: "Simulate What-If Grade (AOL)",
      description:
        "Run deterministic Frisco ISD Assessment of Learning (AOL) grade math for a class. Use target mode (target_grade + next_assignment_points) to find what score is needed on an upcoming test/project, or hypothetical_assignments to simulate new scores or retaking/replacing existing AOL items.",
      inputSchema: whatIfInputShape,
      outputSchema: whatIfOutputShape,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    (args) => runSafely((service) => handleWhatIfGrade(service, args)),
  );

  server.registerTool(
    "hac_get_week_schedule",
    {
      title: "Get Weekly Schedule & Due Items",
      description:
        "Fetch HAC WeekView merged with class schedule, rooms, teachers, FISD high school bell block times, live A/B day cycle, teacher notes, and due assignments day-by-day.",
      inputSchema: weekScheduleInputShape,
      outputSchema: weekScheduleOutputShape,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    (args) => runSafely((service) => handleGetWeekSchedule(service, args)),
  );

  server.registerTool(
    "hac_get_attendance",
    {
      title: "Get Attendance Summary",
      description:
        "Check monthly attendance from HAC. Summarizes excused, unexcused, and tardy counts and hides routine 'Present' days by default to keep output focused unless include_present_days is true.",
      inputSchema: attendanceInputShape,
      outputSchema: attendanceOutputShape,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    (args) => runSafely((service) => handleGetAttendance(service, args)),
  );

  server.registerTool(
    "hac_get_academic_record",
    {
      title: "Get Academic Record (Transcript / Report Card / Requests)",
      description:
        "Retrieve heavier historical or administrative HAC records on demand: 'summary' (student info, GPA/rank, counts), 'report_card' (Q1-Q4 report card grades), 'transcript' (all years & credits), or 'course_requests' (next year's requests).",
      inputSchema: academicRecordInputShape,
      outputSchema: academicRecordOutputShape,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    (args) => runSafely((service) => handleGetAcademicRecord(service, args)),
  );

  registerHacPrompts(server);
  registerHacResources(server);

  return server;
}
