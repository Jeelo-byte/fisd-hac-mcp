import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";

export function clean(value: string | undefined | null): string | null {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  return text || null;
}

export function cell(cells: string[], index: number): string | null {
  return clean(cells[index]);
}

export function textById($: CheerioAPI, id: string): string {
  const exactEl = $(`#${id}`).first();
  if (exactEl.length > 0) {
    return exactEl.text().replace(/\s+/g, " ").trim();
  }
  let found = "";
  $(`[id^="${id}"]`).each((_, element) => {
    if (found) return;
    const elId = $(element).attr("id") ?? "";
    if (/Label$/i.test(elId)) return;
    found = $(element).text().replace(/\s+/g, " ").trim();
  });
  return found;
}

export function slug(value: string): string {
  const base = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  return base || "class";
}

export function lastUpdated(raw: string | null): string | null {
  if (!raw) return null;
  const normalized = raw.replace(/\+/g, " ");
  const match = normalized.match(/\d{1,2}\/\d{1,2}\/\d{4}/);
  return match?.[0] ?? (normalized.replace(/[()]/g, "").trim() || null);
}

export function isLoginPage(html: string): boolean {
  return (
    html.includes('name="LogOnDetails.UserName"') ||
    html.includes("Invalid user name") ||
    html.includes("Invalid username")
  );
}

export function pageGone(html: string): boolean {
  const text = html.replace(/\s+/g, " ").toLowerCase();
  return (
    text.includes("an error has occurred") ||
    text.includes("server error in '/' application") ||
    text.includes("the resource cannot be found") ||
    text.includes("http 404") ||
    text.includes("this page is not available") ||
    text.includes("page you requested was not found") ||
    text.includes("page cannot be displayed")
  );
}

/**
 * Serializes all ASP.NET form inputs and selects, then applies __EVENTTARGET,
 * __EVENTARGUMENT, and any extra field overrides for a dynamic postback.
 */
export function extractFormPostback(
  html: string,
  eventTarget: string,
  eventArgument = "",
  overrides: Record<string, string> = {},
): URLSearchParams {
  const $ = cheerio.load(html);
  const payload = new URLSearchParams();

  $("form input[name]").each((_, element) => {
    const input = $(element);
    const name = input.attr("name");
    if (!name) return;
    const type = input.attr("type")?.toLowerCase();
    if (["submit", "button", "file", "image"].includes(type ?? "")) return;
    if (["checkbox", "radio"].includes(type ?? "") && !input.is(":checked")) return;
    payload.set(name, input.attr("value") ?? "");
  });

  $("form select[name]").each((_, element) => {
    const select = $(element);
    const name = select.attr("name");
    if (!name) return;
    payload.set(name, String(select.val() ?? ""));
  });

  payload.set("__EVENTTARGET", eventTarget);
  payload.set("__EVENTARGUMENT", eventArgument);
  for (const [key, value] of Object.entries(overrides)) {
    payload.set(key, value);
  }
  return payload;
}
