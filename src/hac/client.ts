import * as cheerio from "cheerio";
import { currentSchoolYear, toHacDate } from "./fisd.js";
import { parseAssignments, parsePeriodOptions, periodPostback } from "./parsers/assignments.js";
import { parseAttendance, parseAttendanceNavLinks } from "./parsers/attendance.js";
import { parseStudentInfo } from "./parsers/registration.js";
import { parseReportCard } from "./parsers/reportCard.js";
import { parseCourseRequests, parseSchedule } from "./parsers/schedule.js";
import { parseTranscript } from "./parsers/transcript.js";
import { extractFormPostback, isLoginPage, pageGone } from "./parsers/utils.js";
import { parseWeekView } from "./parsers/weekView.js";
import {
  HacAuthError,
  HacFetchError,
  type AssignmentsPageResult,
  type AttendanceMonth,
  type CourseRequest,
  type GpaSummary,
  type ReportCardCourse,
  type ScheduleEntry,
  type StudentInfo,
  type TranscriptYear,
  type WeekViewData,
} from "./types.js";

export const HAC_BASE_URL = "https://hac.friscoisd.org/HomeAccess";
const LOGIN_URL = `${HAC_BASE_URL}/Account/LogOn?ReturnUrl=%2fHomeAccess%2f`;
const ASSIGNMENTS_URL = `${HAC_BASE_URL}/Content/Student/Assignments.aspx`;
const SCHEDULE_URL = `${HAC_BASE_URL}/Content/Student/Classes.aspx`;
const TRANSCRIPT_URL = `${HAC_BASE_URL}/Content/Student/Transcript.aspx`;
const REGISTRATION_URL = `${HAC_BASE_URL}/Content/Student/Registration.aspx`;
const REPORT_CARD_URL = `${HAC_BASE_URL}/Content/Student/ReportCards.aspx`;
const WEEK_VIEW_URL = `${HAC_BASE_URL}/Home/WeekView`;
const ATTENDANCE_URL = `${HAC_BASE_URL}/Content/Attendance/MonthlyView.aspx`;

const USER_AGENT =
  "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const DEFAULT_CACHE_TTL_MS = 180_000;
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 6;
const MAX_ATTENDANCE_HOPS = 12;

export type OverviewBundle = {
  assignments: AssignmentsPageResult;
  schedule: ScheduleEntry[];
  student: StudentInfo | null;
  gpa: GpaSummary;
};

export interface HacService {
  readonly username: string;
  verifyLogin(): Promise<StudentInfo>;
  getAssignmentsPage(quarter?: 1 | 2 | 3 | 4, forceRefresh?: boolean): Promise<AssignmentsPageResult>;
  getScheduleAndRequests(forceRefresh?: boolean): Promise<{
    schedule: ScheduleEntry[];
    courseRequests: CourseRequest[];
    courseRequestYear: string | null;
  }>;
  getStudentInfo(forceRefresh?: boolean): Promise<StudentInfo>;
  getTranscriptAndGpa(forceRefresh?: boolean): Promise<{
    transcript: TranscriptYear[];
    gpa: GpaSummary;
  }>;
  getReportCard(forceRefresh?: boolean): Promise<ReportCardCourse[]>;
  getWeekView(startDateIso?: string, forceRefresh?: boolean): Promise<WeekViewData>;
  getAttendance(month?: number, year?: number, forceRefresh?: boolean): Promise<AttendanceMonth>;
  getOverviewBundle(quarter?: 1 | 2 | 3 | 4, forceRefresh?: boolean): Promise<OverviewBundle>;
}

type CacheEntry<T> = {
  value: T;
  expiresAt: number;
};

export type FriscoHacClientOptions = {
  username: string;
  password: string;
  cacheTtlMs?: number;
  fetchImpl?: typeof fetch;
};

export function resolveCacheTtlMs(): number {
  const raw = process.env.HAC_CACHE_TTL_SECONDS?.trim();
  if (!raw) return DEFAULT_CACHE_TTL_MS;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds < 0) return DEFAULT_CACHE_TTL_MS;
  return seconds * 1000;
}

export class FriscoHacClient implements HacService {
  readonly username: string;
  private readonly password: string;
  private readonly cacheTtlMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly jar = new Map<string, string>();
  private readonly cache = new Map<string, CacheEntry<unknown>>();
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private loggedIn = false;
  private loginPromise: Promise<void> | null = null;

  constructor(options: FriscoHacClientOptions) {
    this.username = options.username.trim();
    this.password = options.password;
    this.cacheTtlMs = options.cacheTtlMs ?? resolveCacheTtlMs();
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  private storeCookies(response: Response): void {
    const headers = response.headers as Headers & { getSetCookie?: () => string[] };
    const lines = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [];
    for (const line of lines) {
      const pair = line.split(";")[0] ?? "";
      const eq = pair.indexOf("=");
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (!value) this.jar.delete(name);
      else this.jar.set(name, value);
    }
  }

  private cookieHeader(): string {
    return [...this.jar.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  private async request(url: string, init: RequestInit = {}): Promise<Response> {
    let current = url;
    let method = init.method ?? "GET";
    let body = init.body;
    const extra = new Headers(init.headers);

    for (let hop = 0; hop < MAX_REDIRECTS; hop += 1) {
      const headers = new Headers(extra);
      headers.set("User-Agent", USER_AGENT);
      const cookies = this.cookieHeader();
      if (cookies) headers.set("Cookie", cookies);

      const response = await this.fetchImpl(current, {
        method,
        body: method === "GET" ? undefined : body,
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      this.storeCookies(response);

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) return response;
        current = new URL(location, current).toString();
        method = "GET";
        body = undefined;
        continue;
      }

      return response;
    }

    throw new HacFetchError("Too many redirects while contacting HAC.");
  }

  private async performLogin(): Promise<void> {
    this.jar.clear();
    this.loggedIn = false;

    const loginPage = await this.request(LOGIN_URL);
    if (!loginPage.ok) {
      throw new HacFetchError(`HAC login page returned HTTP ${loginPage.status}.`);
    }
    const loginHtml = await loginPage.text();
    const token = cheerio
      .load(loginHtml)('input[name="__RequestVerificationToken"]')
      .attr("value");
    if (!token) {
      throw new HacFetchError("Could not find HAC login verification token.");
    }

    const payload = new URLSearchParams({
      __RequestVerificationToken: token,
      SCKTY00328510CustomEnabled: "False",
      SCKTY00436568CustomEnabled: "False",
      Database: "10",
      VerificationOption: "UsernamePassword",
      "LogOnDetails.UserName": this.username,
      tempUN: "",
      tempPW: "",
      "LogOnDetails.Password": this.password,
    });

    const loggedIn = await this.request(LOGIN_URL, {
      method: "POST",
      body: payload,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Requested-With": "XMLHttpRequest",
        Referer: LOGIN_URL,
        __RequestVerificationToken: token,
      },
    });
    const loggedInHtml = await loggedIn.text();
    if (!loggedIn.ok || isLoginPage(loggedInHtml)) {
      throw new HacAuthError();
    }

    this.loggedIn = true;
  }

  private async ensureLoggedIn(force = false): Promise<void> {
    if (this.loggedIn && !force) return;
    if (this.loginPromise && !force) {
      return this.loginPromise;
    }
    this.loginPromise = this.performLogin().finally(() => {
      this.loginPromise = null;
    });
    return this.loginPromise;
  }

  private async fetchPageHtml(
    url: string,
    init: RequestInit = {},
    allowMissing = false,
  ): Promise<string | null> {
    await this.ensureLoggedIn(false);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await this.request(url, init);
      if (allowMissing && (response.status === 404 || response.status === 410 || response.status >= 500)) {
        return null;
      }
      if (!response.ok) {
        if (allowMissing) return null;
        throw new HacFetchError(`HAC returned HTTP ${response.status} for ${url}.`);
      }

      const html = await response.text();
      if (isLoginPage(html)) {
        if (attempt === 0) {
          await this.ensureLoggedIn(true);
          continue;
        }
        throw new HacAuthError("HAC session expired and re-login failed.");
      }

      if (pageGone(html)) {
        if (allowMissing) return null;
        throw new HacFetchError(`HAC returned an error page for ${url}.`);
      }

      return html;
    }

    throw new HacAuthError();
  }

  private async withCache<T>(
    key: string,
    forceRefresh: boolean,
    loader: () => Promise<T>,
  ): Promise<T> {
    if (forceRefresh) {
      this.cache.delete(key);
    } else {
      const cached = this.cache.get(key) as CacheEntry<T> | undefined;
      if (cached && cached.expiresAt > Date.now()) {
        return cached.value;
      }
    }

    const existing = this.inFlight.get(key) as Promise<T> | undefined;
    if (existing) {
      return existing;
    }

    const promise = loader()
      .then((value) => {
        if (this.cacheTtlMs > 0) {
          this.cache.set(key, { value, expiresAt: Date.now() + this.cacheTtlMs });
        }
        return value;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });

    this.inFlight.set(key, promise);
    return promise;
  }

  async verifyLogin(): Promise<StudentInfo> {
    await this.ensureLoggedIn(true);
    return this.getStudentInfo(true);
  }

  async getAssignmentsPage(
    quarter?: 1 | 2 | 3 | 4,
    forceRefresh = false,
  ): Promise<AssignmentsPageResult> {
    const cacheKey = `assignments:${quarter ?? "current"}`;
    return this.withCache(cacheKey, forceRefresh, async () => {
      const baseHtml = await this.fetchPageHtml(ASSIGNMENTS_URL);
      if (!baseHtml) {
        throw new HacFetchError("Assignments page was unavailable.");
      }

      const choices = parsePeriodOptions(baseHtml);
      const current = choices.find((choice) => choice.selected) ?? null;
      const endYear = current?.value.match(/-(\d{4})$/)?.[1];
      const schoolYear = endYear ? `${Number(endYear) - 1}-${endYear}` : currentSchoolYear();
      const availablePeriods = choices.map((c) => c.period);

      if (!quarter || !current || quarter === current.period) {
        return {
          schoolYear,
          currentPeriod: current?.period ?? null,
          selectedPeriod: current?.period ?? null,
          availablePeriods,
          classes: parseAssignments(baseHtml),
        };
      }

      const targetChoice = choices.find((choice) => choice.period === quarter);
      if (!targetChoice) {
        throw new HacFetchError(
          `Quarter Q${quarter} is not listed in HAC. Available periods: ${availablePeriods.map((p) => `Q${p}`).join(", ") || "none"}.`,
        );
      }

      const postHtml = await this.fetchPageHtml(ASSIGNMENTS_URL, {
        method: "POST",
        body: periodPostback(baseHtml, targetChoice.value),
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: ASSIGNMENTS_URL,
        },
      });
      if (!postHtml) {
        throw new HacFetchError(`Failed to load Quarter Q${quarter} assignments.`);
      }

      const postSelected = parsePeriodOptions(postHtml).some(
        (opt) => opt.value === targetChoice.value && opt.selected,
      );
      if (!postSelected) {
        throw new HacFetchError(
          `Quarter Q${quarter} does not appear to be open in HAC yet (active quarter is Q${current.period}).`,
        );
      }

      return {
        schoolYear,
        currentPeriod: current.period,
        selectedPeriod: quarter,
        availablePeriods,
        classes: parseAssignments(postHtml),
      };
    });
  }

  async getScheduleAndRequests(forceRefresh = false): Promise<{
    schedule: ScheduleEntry[];
    courseRequests: CourseRequest[];
    courseRequestYear: string | null;
  }> {
    return this.withCache("schedule", forceRefresh, async () => {
      const html = await this.fetchPageHtml(SCHEDULE_URL, {}, true);
      if (!html) {
        return { schedule: [], courseRequests: [], courseRequestYear: null };
      }
      const requested = parseCourseRequests(html);
      return {
        schedule: parseSchedule(html),
        courseRequests: requested.requests,
        courseRequestYear: requested.year,
      };
    });
  }

  async getStudentInfo(forceRefresh = false): Promise<StudentInfo> {
    return this.withCache("student", forceRefresh, async () => {
      const html = await this.fetchPageHtml(REGISTRATION_URL);
      if (!html) {
        throw new HacFetchError("Student registration page was unavailable.");
      }
      const info = parseStudentInfo(html);
      if (!info.id) {
        const schedHtml = await this.fetchPageHtml(SCHEDULE_URL, {}, true);
        if (schedHtml) {
          const $ = cheerio.load(schedHtml);
          const fallbackId = $("#plnMain_lblRegStudentID").first().text().trim();
          if (fallbackId) info.id = fallbackId;
        }
      }
      return info;
    });
  }

  async getTranscriptAndGpa(forceRefresh = false): Promise<{
    transcript: TranscriptYear[];
    gpa: GpaSummary;
  }> {
    return this.withCache("transcript", forceRefresh, async () => {
      const html = await this.fetchPageHtml(TRANSCRIPT_URL, {}, true);
      if (!html) {
        return { transcript: [], gpa: { weighted: null, unweighted: null, rank: null } };
      }
      return parseTranscript(html);
    });
  }

  async getReportCard(forceRefresh = false): Promise<ReportCardCourse[]> {
    return this.withCache("report-card", forceRefresh, async () => {
      const html = await this.fetchPageHtml(REPORT_CARD_URL, {}, true);
      if (!html) return [];
      return parseReportCard(html);
    });
  }

  async getWeekView(startDateIso?: string, forceRefresh = false): Promise<WeekViewData> {
    const cacheKey = `week-view:${startDateIso ?? "current"}`;
    return this.withCache(cacheKey, forceRefresh, async () => {
      let url = WEEK_VIEW_URL;
      if (startDateIso) {
        const hacDate = toHacDate(startDateIso) ?? startDateIso;
        url = `${WEEK_VIEW_URL}?startDate=${encodeURIComponent(hacDate)}`;
      }
      const html = await this.fetchPageHtml(url);
      if (!html) {
        throw new HacFetchError("Weekly schedule view was unavailable.");
      }
      return parseWeekView(html);
    });
  }

  async getAttendance(
    month?: number,
    year?: number,
    forceRefresh = false,
  ): Promise<AttendanceMonth> {
    const cacheKey = `attendance:${year ?? "cur"}-${month ?? "cur"}`;
    return this.withCache(cacheKey, forceRefresh, async () => {
      let html = await this.fetchPageHtml(ATTENDANCE_URL);
      if (!html) {
        throw new HacFetchError("Attendance page was unavailable.");
      }

      let parsed = parseAttendance(html);
      if (!month && !year) return parsed;
      if (!parsed.monthNumber || !parsed.year) return parsed;

      const targetYear = year ?? parsed.year;
      const targetMonth = month ?? parsed.monthNumber;
      const targetSerial = targetYear * 12 + (targetMonth - 1);

      for (let hop = 0; hop < MAX_ATTENDANCE_HOPS; hop += 1) {
        if (!parsed.monthNumber || !parsed.year) break;
        const currentSerial = parsed.year * 12 + (parsed.monthNumber - 1);
        if (currentSerial === targetSerial) break;

        const nav = parseAttendanceNavLinks(html);
        const step = targetSerial < currentSerial ? nav.prev : nav.next;
        if (!step) break;

        const nextHtml = await this.fetchPageHtml(ATTENDANCE_URL, {
          method: "POST",
          body: extractFormPostback(html, step.target, step.argument),
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Referer: ATTENDANCE_URL,
          },
        });
        if (!nextHtml) break;
        html = nextHtml;
        parsed = parseAttendance(html);
      }

      return parsed;
    });
  }

  async getOverviewBundle(
    quarter?: 1 | 2 | 3 | 4,
    forceRefresh = false,
  ): Promise<OverviewBundle> {
    const [assignments, scheduleResult, student, transcriptResult] = await Promise.all([
      this.getAssignmentsPage(quarter, forceRefresh),
      this.getScheduleAndRequests(forceRefresh),
      this.getStudentInfo(forceRefresh).catch(() => null),
      this.getTranscriptAndGpa(forceRefresh).catch(() => ({
        transcript: [],
        gpa: { weighted: null, unweighted: null, rank: null },
      })),
    ]);

    return {
      assignments,
      schedule: scheduleResult.schedule,
      student,
      gpa: transcriptResult.gpa,
    };
  }
}
