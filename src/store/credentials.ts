import fs from "node:fs";
import path from "node:path";
import { decryptJson, encryptJson, ensureStorageDir, getOrCreateKey, getStorageDir, isMissingKeyError } from "./crypto.js";

export type CredentialSource = "env" | "dotenv" | "encrypted_store";

export type HacCredentials = {
  username: string;
  password: string;
  source: CredentialSource;
};

type StoredCredentialsRecord = {
  username: string;
  password: string;
  savedAt: string;
};

const CREDENTIALS_FILENAME = "credentials.enc";

export function parseDotEnv(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const line = trimmed.startsWith("export ") ? trimmed.slice(7).trim() : trimmed;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;

    const key = line.slice(0, eqIndex).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    let rawValue = line.slice(eqIndex + 1).trim();
    if (rawValue.startsWith('"') && rawValue.endsWith('"') && rawValue.length >= 2) {
      rawValue = rawValue
        .slice(1, -1)
        .replace(/\\n/g, "\n")
        .replace(/\\r/g, "\r")
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, "\\");
    } else if (rawValue.startsWith("'") && rawValue.endsWith("'") && rawValue.length >= 2) {
      rawValue = rawValue.slice(1, -1);
    } else {
      const commentIndex = rawValue.search(/\s+#/);
      if (commentIndex >= 0) {
        rawValue = rawValue.slice(0, commentIndex).trim();
      }
    }

    result[key] = rawValue;
  }
  return result;
}

function tryReadDotEnv(filePath: string): Record<string, string> | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    return parseDotEnv(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

export function getCredentialsPath(storageDir?: string): string {
  return path.join(getStorageDir(storageDir), CREDENTIALS_FILENAME);
}

export function loadCredentials(storageDir?: string): HacCredentials | null {
  const envUser = process.env.HAC_USERNAME?.trim() ?? "";
  const envPass = process.env.HAC_PASSWORD ?? "";
  if (envUser && envPass) {
    return { username: envUser, password: envPass, source: "env" };
  }

  const resolvedStorageDir = getStorageDir(storageDir);
  const dotEnvCandidates = [
    path.join(process.cwd(), ".env.local"),
    path.join(process.cwd(), ".env"),
    path.join(resolvedStorageDir, ".env"),
  ];

  for (const candidate of dotEnvCandidates) {
    const parsed = tryReadDotEnv(candidate);
    if (!parsed) continue;
    const user = (envUser || parsed.HAC_USERNAME?.trim()) ?? "";
    const pass = envPass || parsed.HAC_PASSWORD || "";
    if (user && pass) {
      return { username: user, password: pass, source: "dotenv" };
    }
  }

  const encPath = getCredentialsPath(resolvedStorageDir);
  if (!fs.existsSync(encPath)) {
    return null;
  }

  try {
    const key = getOrCreateKey(resolvedStorageDir);
    const raw = fs.readFileSync(encPath, "utf8");
    const parsed = decryptJson<StoredCredentialsRecord>(raw, key);
    const username = parsed.username?.trim();
    const password = parsed.password;
    if (!username || !password) {
      throw new Error("Stored credentials record is incomplete.");
    }
    return { username, password, source: "encrypted_store" };
  } catch (error) {
    // A missing key is actionable on its own — don't bury it under the
    // generic "re-run login" advice (login with a fresh key would orphan
    // the existing encrypted files).
    if (isMissingKeyError(error)) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Failed to decrypt stored HAC credentials at ${encPath} (${message}). Re-run \`fisd-hac-mcp login\` to overwrite them.`,
    );
  }
}

export function saveEncryptedCredentials(
  username: string,
  password: string,
  storageDir?: string,
): string {
  const cleanUser = username.trim();
  if (!cleanUser || !password) {
    throw new Error("Both username and password are required.");
  }
  const dir = getStorageDir(storageDir);
  ensureStorageDir(dir);
  const key = getOrCreateKey(dir);
  const encPath = getCredentialsPath(dir);
  const payload = encryptJson(
    {
      username: cleanUser,
      password,
      savedAt: new Date().toISOString(),
    } satisfies StoredCredentialsRecord,
    key,
  );
  fs.writeFileSync(encPath, `${payload}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(encPath, 0o600);
  } catch {
    // Non-POSIX filesystems.
  }
  return encPath;
}

export function clearEncryptedCredentials(storageDir?: string): boolean {
  const encPath = getCredentialsPath(storageDir);
  if (!fs.existsSync(encPath)) return false;
  fs.unlinkSync(encPath);
  return true;
}
