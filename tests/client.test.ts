import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { FriscoHacClient } from "../src/hac/client.js";

function fixture(name: string): string {
  return fs.readFileSync(path.join(process.cwd(), "tests", "fixtures", name), "utf8");
}

function makeResponse(body: string, status = 200, headers: Record<string, string | string[]> = {}): Response {
  const h = new Headers();
  for (const [k, v] of Object.entries(headers)) {
    if (Array.isArray(v)) {
      for (const item of v) h.append(k, item);
    } else {
      h.set(k, v);
    }
  }
  return new Response(body, { status, headers: h });
}

describe("FriscoHacClient HTTP flow, caching, and re-login", () => {
  it("authenticates once, reuses cookies, caches responses, and re-authenticates on session expiry", async () => {
    const calls: Array<{ url: string; method: string; cookie: string | null }> = [];
    let forceSessionExpiryOnNextAssignments = false;
    let loginCount = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const headers = new Headers(init?.headers);
      const cookie = headers.get("cookie");
      calls.push({ url, method, cookie });

      if (url.includes("/Account/LogOn")) {
        if (method === "GET") {
          return makeResponse(
            '<form><input name="__RequestVerificationToken" value="TOK_123" /></form>',
            200,
            { "Set-Cookie": "__RequestVerificationToken=csrf1; Path=/" },
          );
        }
        loginCount += 1;
        return makeResponse("<html>Home</html>", 200, {
          "Set-Cookie": `.ASPXAUTH=session_${loginCount}; Path=/`,
        });
      }

      if (url.includes("Assignments.aspx")) {
        if (forceSessionExpiryOnNextAssignments) {
          forceSessionExpiryOnNextAssignments = false;
          return makeResponse('<input name="LogOnDetails.UserName" />', 200);
        }
        return makeResponse(fixture("assignments.html"), 200);
      }

      if (url.includes("MonthlyView.aspx")) {
        if (method === "POST") {
          const bodyStr = init?.body?.toString() ?? "";
          if (bodyStr.includes("V9466")) {
            return makeResponse(
              fixture("attendance.html").replace("December 2026", "November 2026"),
              200,
            );
          }
        }
        return makeResponse(fixture("attendance.html"), 200);
      }

      return makeResponse("<html>Not found</html>", 404);
    };

    const client = new FriscoHacClient({
      username: "123456",
      password: "secret",
      cacheTtlMs: 60_000,
      fetchImpl: mockFetch,
    });

    const first = await client.getAssignmentsPage();
    assert.equal(first.currentPeriod, 2);
    assert.equal(first.classes.length, 4);
    assert.equal(loginCount, 1);

    // Second call uses in-memory cache -> no extra network calls
    const beforeCalls = calls.length;
    await client.getAssignmentsPage();
    assert.equal(calls.length, beforeCalls);

    // Force refresh after simulated HAC session expiration -> auto re-login once
    forceSessionExpiryOnNextAssignments = true;
    await client.getAssignmentsPage(undefined, true);
    assert.equal(loginCount, 2);

    // Attendance month navigation via ASP.NET postback
    const nov = await client.getAttendance(11, 2026);
    assert.equal(nov.month, "November");
    assert.equal(nov.monthNumber, 11);
    assert.equal(nov.year, 2026);
  });
});
