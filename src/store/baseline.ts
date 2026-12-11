import fs from "node:fs";
import path from "node:path";
import type { Course } from "../hac/types.js";
import {
  accountKey,
  decryptJson,
  encryptJson,
  ensureStorageDir,
  getOrCreateKey,
  getStorageDir,
  isMissingKeyError,
} from "./crypto.js";

export type GradeBaseline = {
  version: 1;
  schoolYear: string | null;
  currentPeriod: 1 | 2 | 3 | 4 | null;
  fetchedAt: string;
  classes: Course[];
};

export function getBaselinePath(username: string, storageDir?: string): string {
  return path.join(getStorageDir(storageDir), `baseline-${accountKey(username)}.enc`);
}

export function loadBaseline(username: string, storageDir?: string): GradeBaseline | null {
  const dir = getStorageDir(storageDir);
  const filePath = getBaselinePath(username, dir);
  if (!fs.existsSync(filePath)) return null;
  try {
    const key = getOrCreateKey(dir);
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = decryptJson<GradeBaseline>(raw, key);
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.classes)) {
      return null;
    }
    return parsed;
  } catch (error) {
    // A missing key is actionable on its own — surface it instead of
    // silently treating the baseline as absent.
    if (isMissingKeyError(error)) throw error;
    return null;
  }
}

export function saveBaseline(
  username: string,
  baseline: GradeBaseline,
  storageDir?: string,
): string {
  const dir = getStorageDir(storageDir);
  ensureStorageDir(dir);
  const key = getOrCreateKey(dir);
  const filePath = getBaselinePath(username, dir);
  const payload = encryptJson(baseline, key);
  fs.writeFileSync(filePath, `${payload}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Non-POSIX filesystems.
  }
  return filePath;
}

export function clearBaselines(storageDir?: string): number {
  const dir = getStorageDir(storageDir);
  if (!fs.existsSync(dir)) return 0;
  let removed = 0;
  for (const entry of fs.readdirSync(dir)) {
    if (entry.startsWith("baseline-") && entry.endsWith(".enc")) {
      fs.unlinkSync(path.join(dir, entry));
      removed += 1;
    }
  }
  return removed;
}
