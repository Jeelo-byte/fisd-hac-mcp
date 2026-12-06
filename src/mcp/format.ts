import { matchCourse } from "../hac/fisd.js";
import {
  HacAuthError,
  HacCredentialsMissingError,
  HacFetchError,
  type Course,
} from "../hac/types.js";

export const MAX_TEXT_CHARS = 18_000;

export const FISD_POLICY_FOOTER =
  "_Frisco ISD note: Course averages are determined by **Assessment of Learning (AOL)** items; **Progress Checks for Learning (PCL)** are formative._";

export type ToolHandlerResult<T extends Record<string, unknown> = Record<string, unknown>> = {
  text: string;
  structuredContent?: T;
  isError?: boolean;
};

export function formatCourseLabel(course: Pick<Course, "title" | "code">): string {
  return course.code ? `${course.title} (${course.code})` : course.title;
}

export function formatPercent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return `${value.toFixed(1)}%`;
}

export function formatScoreValue(
  score: string | null,
  totalPoints: string | null,
  percent: number | null,
): string {
  const s = score?.trim();
  if (!s) return "Ungraded";
  const base = totalPoints?.trim() ? `${s}/${totalPoints.trim()}` : s;
  if (percent !== null && Number.isFinite(percent)) {
    return `${base} (${percent.toFixed(1)}%)`;
  }
  return base;
}

export function formatTextWithLimit(
  lines: string[],
  truncationHint?: string,
): string {
  const full = lines.join("\n");
  if (full.length <= MAX_TEXT_CHARS) {
    return full;
  }

  const notice =
    `\n\n---\n_Output truncated at ${MAX_TEXT_CHARS.toLocaleString()} characters.` +
    (truncationHint ? ` ${truncationHint}_` : "_");
  const sliceLen = Math.max(0, MAX_TEXT_CHARS - notice.length);
  const sliced = full.slice(0, sliceLen);
  const lastNewline = sliced.lastIndexOf("\n");
  const cleanCut = lastNewline > sliceLen * 0.7 ? sliced.slice(0, lastNewline) : sliced;
  return `${cleanCut}${notice}`;
}

export function resolveCourseOrError(
  query: string,
  courses: Course[],
): { ok: true; course: Course } | { ok: false; result: ToolHandlerResult } {
  const match = matchCourse(query, courses);
  if (match.status === "matched") {
    return { ok: true, course: match.course };
  }

  if (match.status === "ambiguous") {
    const candidates = match.matches.map((c) => `- ${formatCourseLabel(c)}`).join("\n");
    return {
      ok: false,
      result: {
        isError: true,
        text: [
          `Course query "${query}" matched multiple enrolled classes:`,
          candidates,
          "",
          "Retry with one of the exact course names or course codes above.",
        ].join("\n"),
      },
    };
  }

  const enrolled = courses.map((c) => `- ${formatCourseLabel(c)}`).join("\n");
  return {
    ok: false,
    result: {
      isError: true,
      text: [
        `No enrolled course matched "${query}".`,
        courses.length > 0 ? "\nEnrolled courses in this marking period:\n" + enrolled : "\nNo courses were found for this marking period.",
        "\nRetry with one of the exact course names or codes above.",
      ].join("\n"),
    },
  };
}

export function formatUserError(error: unknown): ToolHandlerResult {
  if (error instanceof HacCredentialsMissingError) {
    return {
      isError: true,
      text: [
        "Frisco ISD HAC credentials are not configured yet.",
        "",
        "To configure credentials securely without exposing your password in chat:",
        "1. Run `fisd-hac-mcp login` in your terminal or VM shell (stores credentials encrypted with AES-256-GCM at `~/.fisd-hac-mcp/credentials.enc`), OR",
        "2. Set `HAC_USERNAME` and `HAC_PASSWORD` environment variables (or in `.env.local` / `~/.fisd-hac-mcp/.env`).",
      ].join("\n"),
    };
  }

  if (error instanceof HacAuthError) {
    return {
      isError: true,
      text: [
        error.message,
        "",
        "Next step: Verify your Frisco ISD student ID and password, then run `fisd-hac-mcp login` (or update `HAC_USERNAME` / `HAC_PASSWORD`) and try again.",
      ].join("\n"),
    };
  }

  if (error instanceof HacFetchError) {
    return {
      isError: true,
      text: [
        error.message,
        "",
        "Next step: Check that `https://hac.friscoisd.org` is reachable from this environment, or retry with `force_refresh: true`.",
      ].join("\n"),
    };
  }

  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    text: `Unexpected error while talking to Frisco ISD HAC: ${message}`,
  };
}
