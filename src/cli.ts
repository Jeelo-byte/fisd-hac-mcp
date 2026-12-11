#!/usr/bin/env node
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { FriscoHacClient } from "./hac/client.js";
import type { HypotheticalAssignmentInput } from "./hac/fisd.js";
import { formatUserError, type ToolHandlerResult } from "./mcp/format.js";
import {
  createDefaultServiceFactory,
  createHacMcpServer,
  SERVER_NAME,
  SERVER_VERSION,
} from "./mcp/server.js";
import {
  academicRecordInputSchema,
  handleGetAcademicRecord,
} from "./mcp/tools/academicRecord.js";
import {
  assignmentsInputSchema,
  handleGetAssignments,
} from "./mcp/tools/assignments.js";
import {
  attendanceInputSchema,
  handleGetAttendance,
} from "./mcp/tools/attendance.js";
import {
  handleGetOverview,
  overviewInputSchema,
} from "./mcp/tools/overview.js";
import { handleGetUpdates, updatesInputSchema } from "./mcp/tools/updates.js";
import {
  handleGetWeekSchedule,
  weekScheduleInputSchema,
} from "./mcp/tools/weekSchedule.js";
import { handleWhatIfGrade, whatIfInputSchema } from "./mcp/tools/whatIf.js";
import { clearBaselines } from "./store/baseline.js";
import {
  clearEncryptedCredentials,
  loadCredentials,
  saveEncryptedCredentials,
} from "./store/credentials.js";
import { getKeySource, getOrCreateKey, getStorageDir } from "./store/crypto.js";

function printHelp(): void {
  process.stdout.write(`fisd-hac-mcp v${SERVER_VERSION} — Local-first MCP server & CLI for Frisco ISD HAC

Usage:
  fisd-hac-mcp [serve | --stdio]       Start MCP server over stdio (default)
  fisd-hac-mcp login [--username ID]   Verify HAC login & save encrypted credentials
  fisd-hac-mcp logout [--clear-cache]  Remove saved encrypted credentials
  fisd-hac-mcp key                     Print the storage encryption key (hex) so it can be reused on another machine/agent host
  fisd-hac-mcp doctor                  Check credentials and live HAC connectivity

Direct Tool Commands (useful for scripts & AI VM workflows):
  fisd-hac-mcp updates [options]       New grades, score changes, missing & due items
    --no-mark-seen                     Preview diffs without updating local baseline
    --upcoming-days <1-30>             Upcoming due window in days (default: 7)

  fisd-hac-mcp overview [options]      Class averages, teachers, periods & GPA/rank
    --quarter <1-4>                    Marking period (default: active quarter)

  fisd-hac-mcp assignments [options]   Filter assignments by course, status, category
    --course <name|code>               Fuzzy course name or code (e.g. "bio", "apush")
    --quarter <1-4>                    Marking period
    --status <all|missing|ungraded|graded|below_threshold>
    --category <all|aol|pcl>
    --threshold <0-100>                Percentage for below_threshold (default: 80)
    --limit <1-100>                    Max items (default: 30)

  fisd-hac-mcp what-if [options]       Deterministic FISD AOL grade simulation
    --course <name|code>               Target course (required)
    --quarter <1-4>                    Marking period
    --target <0-100> --points <n>      Score needed on an upcoming AOL item
    --add <score/total[:name]>         Add hypothetical AOL score (repeatable)
    --replace <name=score/total>       Simulate retaking an existing AOL item (repeatable)

  fisd-hac-mcp week [options]          Weekly schedule, A/B cycle & teacher notes
    --start-date <YYYY-MM-DD>          Week anchor date

  fisd-hac-mcp attendance [options]    Monthly attendance summary
    --month <1-12> --year <YYYY>       Target month/year
    --include-present                  Include routine Present days

  fisd-hac-mcp record [options]        Report card, transcript, or course requests
    --section <summary|report_card|transcript|course_requests>

Global Options:
  --json                               Print structured JSON instead of Markdown
  --refresh, --force-refresh           Bypass in-memory cache
  -h, --help                           Show this help
  -v, --version                        Show version

Credentials:
  Run \`fisd-hac-mcp login\` (stores AES-256-GCM encrypted creds in ~/.fisd-hac-mcp/)
  or set HAC_USERNAME and HAC_PASSWORD in environment / .env.local.

Encryption key (for using the same store on another machine or agent host):
  The store is encrypted with a 256-bit key that lives in ~/.fisd-hac-mcp/.key
  on the machine where login first ran. To use the same encrypted store
  elsewhere (Muse VM, Claude Code, Cursor, ...), copy the key there with:
    FISD_HAC_KEY=$(cat ~/.fisd-hac-mcp/.key)   # or: fisd-hac-mcp key
  then set FISD_HAC_KEY in the MCP client env block alongside HAC_USERNAME
  and HAC_PASSWORD. The server never writes an env-provided key to disk.
  If encrypted files exist but no key can be found, the server refuses to
  generate a new one (that would orphan the existing files) and tells you
  how to provide the key instead.
`);
}

type ParsedFlags = {
  flags: Record<string, string[]>;
  booleans: Set<string>;
  positionals: string[];
};

function parseArgs(argv: string[]): ParsedFlags {
  const flags: Record<string, string[]> = {};
  const booleans = new Set<string>();
  const positionals: string[] = [];

  const valueFlags = new Set([
    "username",
    "u",
    "upcoming-days",
    "quarter",
    "q",
    "course",
    "c",
    "status",
    "category",
    "threshold",
    "limit",
    "target",
    "target-grade",
    "points",
    "next-points",
    "add",
    "replace",
    "start-date",
    "month",
    "year",
    "section",
  ]);

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("-") || token === "-") {
      positionals.push(token);
      continue;
    }

    if (token.startsWith("--")) {
      const eqIdx = token.indexOf("=");
      if (eqIdx > 2) {
        const key = token.slice(2, eqIdx);
        const val = token.slice(eqIdx + 1);
        flags[key] ??= [];
        flags[key].push(val);
        continue;
      }
      const key = token.slice(2);
      if (valueFlags.has(key)) {
        const next = argv[i + 1];
        if (next === undefined) {
          throw new Error(`Option --${key} requires a value.`);
        }
        flags[key] ??= [];
        flags[key].push(next);
        i += 1;
      } else {
        booleans.add(key);
      }
      continue;
    }

    // Short flags
    const shortKey = token.slice(1);
    if (valueFlags.has(shortKey)) {
      const next = argv[i + 1];
      if (next === undefined) {
        throw new Error(`Option -${shortKey} requires a value.`);
      }
      flags[shortKey] ??= [];
      flags[shortKey].push(next);
      i += 1;
    } else {
      booleans.add(shortKey);
    }
  }

  return { flags, booleans, positionals };
}

function lastFlag(parsed: ParsedFlags, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const vals = parsed.flags[key];
    if (vals && vals.length > 0) return vals[vals.length - 1];
  }
  return undefined;
}

function optionalNumber(raw: string | undefined, label: string): number | undefined {
  if (raw === undefined) return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid number for ${label}: "${raw}".`);
  }
  return num;
}

function parseHypotheticalAdd(raw: string): HypotheticalAssignmentInput {
  const colonIdx = raw.indexOf(":");
  const scorePart = colonIdx >= 0 ? raw.slice(0, colonIdx) : raw;
  const name = colonIdx >= 0 ? raw.slice(colonIdx + 1).trim() : undefined;
  const m = scorePart.trim().match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (!m) {
    throw new Error(
      `Invalid --add format "${raw}". Expected <score>/<total> or <score>/<total>:<name>, e.g. 92/100:Unit4Test.`,
    );
  }
  return {
    name: name || undefined,
    score: Number(m[1]),
    total_points: Number(m[2]),
  };
}

function parseHypotheticalReplace(raw: string): HypotheticalAssignmentInput {
  const eqIdx = raw.lastIndexOf("=");
  if (eqIdx <= 0) {
    throw new Error(
      `Invalid --replace format "${raw}". Expected <existing_name>=<score>/<total>, e.g. "Unit 2 Test=85/100".`,
    );
  }
  const replaceExisting = raw.slice(0, eqIdx).trim();
  const scorePart = raw.slice(eqIdx + 1).trim();
  const m = scorePart.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (!m) {
    throw new Error(
      `Invalid score in --replace "${raw}". Expected <existing_name>=<score>/<total>.`,
    );
  }
  return {
    replace_existing: replaceExisting,
    score: Number(m[1]),
    total_points: Number(m[2]),
  };
}

function askLine(promptText: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl.question(promptText, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

function askMaskedPassword(promptText: string): Promise<string> {
  return new Promise((resolve) => {
    let muted = false;
    const mutableStdout = new Writable({
      write(chunk, encoding, callback) {
        if (!muted) {
          process.stdout.write(chunk, encoding);
        }
        callback();
      },
    });
    const rl = createInterface({
      input: process.stdin,
      output: mutableStdout,
      terminal: true,
    });
    process.stdout.write(promptText);
    muted = true;
    rl.question("", (answer) => {
      muted = false;
      process.stdout.write("\n");
      rl.close();
      resolve(answer);
    });
  });
}

async function readStdinOnce(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8").replace(/[\r\n]+$/, "");
}

async function cmdLogin(parsed: ParsedFlags): Promise<number> {
  let username =
    lastFlag(parsed, "username", "u") ??
    process.env.HAC_USERNAME?.trim() ??
    "";
  let password = process.env.HAC_PASSWORD ?? "";

  if (parsed.booleans.has("password-stdin")) {
    password = await readStdinOnce();
  }

  if (!username) {
    if (!process.stdin.isTTY) {
      process.stderr.write(
        "Missing username. Pass `--username <student_id>` or set HAC_USERNAME.\n",
      );
      return 1;
    }
    username = (await askLine("Frisco ISD HAC Username (Student ID): ")).trim();
  }

  if (!password) {
    if (!process.stdin.isTTY) {
      process.stderr.write(
        "Missing password in non-interactive shell. Use `--password-stdin` or set HAC_PASSWORD.\n",
      );
      return 1;
    }
    password = await askMaskedPassword("Frisco ISD HAC Password: ");
  }

  if (!username || !password) {
    process.stderr.write("Both HAC username and password are required.\n");
    return 1;
  }

  process.stderr.write("Verifying credentials against hac.friscoisd.org...\n");
  const client = new FriscoHacClient({ username, password });
  const info = await client.verifyLogin();
  const savedPath = saveEncryptedCredentials(username, password);

  process.stdout.write(
    [
      `Login verified for ${info.name || username} (${info.campus || "Frisco ISD"}, Grade ${info.grade || "—"}).`,
      `Credentials encrypted with AES-256-GCM and saved to ${savedPath}`,
    ].join("\n") + "\n",
  );
  return 0;
}

function cmdKey(): number {
  const storageDir = getStorageDir();
  const key = getOrCreateKey(storageDir);
  process.stderr.write(
    "WARNING: this key decrypts your stored HAC credentials and grade history. " +
      "Treat it like a password — put it in the MCP client env block, never in chat, logs, or a shared file.\n",
  );
  process.stdout.write(`${key.toString("hex")}\n`);
  return 0;
}

function cmdLogout(parsed: ParsedFlags): number {
  const removedCreds = clearEncryptedCredentials();
  const clearCache = parsed.booleans.has("clear-cache");
  const removedBaselines = clearCache ? clearBaselines() : 0;

  if (!removedCreds && removedBaselines === 0) {
    process.stdout.write("No stored encrypted credentials or baselines were found.\n");
  } else {
    process.stdout.write(
      `Removed encrypted credentials: ${removedCreds ? "yes" : "none"}.` +
        (clearCache ? ` Removed baselines: ${removedBaselines}.` : "") +
        "\n",
    );
  }
  return 0;
}

async function cmdDoctor(): Promise<number> {
  const storageDir = getStorageDir();
  process.stdout.write(`Node.js: ${process.version}\n`);
  process.stdout.write(`Storage directory: ${storageDir}\n`);
  const keySource = getKeySource(storageDir);
  process.stdout.write(
    `Encryption key: ${
      keySource === "env"
        ? "from FISD_HAC_KEY"
        : keySource === "file"
          ? "from .key file"
          : "not configured (will be created on first login)"
    }\n`,
  );

  const creds = loadCredentials();
  if (!creds) {
    process.stdout.write("Credentials: NOT CONFIGURED\n");
    process.stderr.write(
      "Run `fisd-hac-mcp login` or set HAC_USERNAME and HAC_PASSWORD to configure access.\n",
    );
    return 1;
  }

  process.stdout.write(`Credentials: found (source=${creds.source}, user=${creds.username})\n`);
  const client = new FriscoHacClient({ username: creds.username, password: creds.password });

  try {
    const [info, assignments] = await Promise.all([
      client.verifyLogin(),
      client.getAssignmentsPage(undefined, true),
    ]);
    const period = assignments.currentPeriod ? `Q${assignments.currentPeriod}` : "unknown";
    process.stdout.write(
      `HAC connection: OK (${info.name || creds.username} · ${info.campus || "Frisco ISD"} · Grade ${info.grade || "—"} · ${assignments.schoolYear ?? ""} ${period} · ${assignments.classes.length} classes)\n`,
    );
    return 0;
  } catch (error) {
    const errRes = formatUserError(error);
    process.stderr.write(`HAC connection: FAILED\n${errRes.text}\n`);
    return 1;
  }
}

function renderToolResult(result: ToolHandlerResult, asJson: boolean): number {
  if (result.isError) {
    if (asJson) {
      process.stdout.write(`${JSON.stringify({ isError: true, error: result.text }, null, 2)}\n`);
    } else {
      process.stderr.write(`${result.text}\n`);
    }
    return 1;
  }

  if (asJson) {
    process.stdout.write(`${JSON.stringify(result.structuredContent ?? {}, null, 2)}\n`);
  } else {
    process.stdout.write(`${result.text}\n`);
  }
  return 0;
}

async function runToolSubcommand(subcommand: string, parsed: ParsedFlags): Promise<number> {
  const asJson = parsed.booleans.has("json");
  const forceRefresh =
    parsed.booleans.has("refresh") || parsed.booleans.has("force-refresh");
  const getService = createDefaultServiceFactory();

  try {
    const service = getService();

    if (subcommand === "updates") {
      const input = updatesInputSchema.parse({
        mark_as_seen: !parsed.booleans.has("no-mark-seen"),
        upcoming_days: optionalNumber(lastFlag(parsed, "upcoming-days"), "--upcoming-days"),
        force_refresh: forceRefresh,
      });
      return renderToolResult(await handleGetUpdates(service, input), asJson);
    }

    if (subcommand === "overview") {
      const input = overviewInputSchema.parse({
        quarter: optionalNumber(lastFlag(parsed, "quarter", "q"), "--quarter"),
        force_refresh: forceRefresh,
      });
      return renderToolResult(await handleGetOverview(service, input), asJson);
    }

    if (subcommand === "assignments") {
      const input = assignmentsInputSchema.parse({
        course: lastFlag(parsed, "course", "c") ?? parsed.positionals[0],
        quarter: optionalNumber(lastFlag(parsed, "quarter", "q"), "--quarter"),
        status: lastFlag(parsed, "status"),
        category: lastFlag(parsed, "category"),
        threshold: optionalNumber(lastFlag(parsed, "threshold"), "--threshold"),
        limit: optionalNumber(lastFlag(parsed, "limit"), "--limit"),
        force_refresh: forceRefresh,
      });
      return renderToolResult(await handleGetAssignments(service, input), asJson);
    }

    if (subcommand === "what-if") {
      const course = lastFlag(parsed, "course", "c") ?? parsed.positionals[0];
      if (!course) {
        process.stderr.write(
          "Missing --course for `what-if`. Example: fisd-hac-mcp what-if --course \"AP Biology\" --target 90 --points 100\n",
        );
        return 1;
      }
      const adds = (parsed.flags.add ?? []).map(parseHypotheticalAdd);
      const replaces = (parsed.flags.replace ?? []).map(parseHypotheticalReplace);
      const hypothetical = [...adds, ...replaces];
      const input = whatIfInputSchema.parse({
        course,
        quarter: optionalNumber(lastFlag(parsed, "quarter", "q"), "--quarter"),
        target_grade: optionalNumber(lastFlag(parsed, "target", "target-grade"), "--target"),
        next_assignment_points: optionalNumber(lastFlag(parsed, "points", "next-points"), "--points"),
        hypothetical_assignments: hypothetical.length > 0 ? hypothetical : undefined,
        force_refresh: forceRefresh,
      });
      return renderToolResult(await handleWhatIfGrade(service, input), asJson);
    }

    if (subcommand === "week") {
      const input = weekScheduleInputSchema.parse({
        start_date: lastFlag(parsed, "start-date") ?? parsed.positionals[0],
        force_refresh: forceRefresh,
      });
      return renderToolResult(await handleGetWeekSchedule(service, input), asJson);
    }

    if (subcommand === "attendance") {
      const input = attendanceInputSchema.parse({
        month: optionalNumber(lastFlag(parsed, "month"), "--month"),
        year: optionalNumber(lastFlag(parsed, "year"), "--year"),
        include_present_days:
          parsed.booleans.has("include-present") ||
          parsed.booleans.has("include-present-days"),
        force_refresh: forceRefresh,
      });
      return renderToolResult(await handleGetAttendance(service, input), asJson);
    }

    if (subcommand === "record") {
      const input = academicRecordInputSchema.parse({
        section: lastFlag(parsed, "section") ?? parsed.positionals[0],
        force_refresh: forceRefresh,
      });
      return renderToolResult(await handleGetAcademicRecord(service, input), asJson);
    }

    return 1;
  } catch (error) {
    return renderToolResult(formatUserError(error), asJson);
  }
}

async function startStdioServer(): Promise<void> {
  const server = createHacMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const first = args[0];

  if (!first || first === "serve" || first === "--stdio" || first === "-s") {
    await startStdioServer();
    return;
  }

  if (first === "--help" || first === "-h" || first === "help") {
    printHelp();
    return;
  }

  if (first === "--version" || first === "-v" || first === "version") {
    process.stdout.write(`${SERVER_NAME} v${SERVER_VERSION}\n`);
    return;
  }

  const parsed = parseArgs(args.slice(1));
  if (parsed.booleans.has("help") || parsed.booleans.has("h")) {
    printHelp();
    return;
  }

  if (first === "login" || first === "auth") {
    process.exitCode = await cmdLogin(parsed);
    return;
  }

  if (first === "logout") {
    process.exitCode = cmdLogout(parsed);
    return;
  }

  if (first === "key") {
    process.exitCode = cmdKey();
    return;
  }

  if (first === "doctor" || first === "test") {
    process.exitCode = await cmdDoctor();
    return;
  }

  const toolCommands = new Set([
    "updates",
    "overview",
    "assignments",
    "what-if",
    "week",
    "attendance",
    "record",
  ]);
  if (toolCommands.has(first)) {
    process.exitCode = await runToolSubcommand(first, parsed);
    return;
  }

  process.stderr.write(`Unknown command: "${first}"\n\n`);
  printHelp();
  process.exitCode = 1;
}

main().catch((error) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
