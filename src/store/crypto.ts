import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CIPHER_VERSION = "v1";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const KEY_HEX_PATTERN = /^[0-9a-fA-F]{64}$/;
const KEY_ENV_VAR = "FISD_HAC_KEY";

/** Thrown when encrypted files exist but no encryption key can be found. */
export class MissingEncryptionKeyError extends Error {
  constructor(dir: string) {
    super(
      `No encryption key found for the store at ${dir}, but encrypted files already exist there. ` +
        `The key was created on the machine where \`fisd-hac-mcp login\` first ran and does not travel with the encrypted files. ` +
        `Provide it with the ${KEY_ENV_VAR} environment variable (64-char hex, e.g. FISD_HAC_KEY=$(cat ~/.fisd-hac-mcp/.key) on the original machine) ` +
        `or copy the .key file into this storage directory. Refusing to generate a new key because it would make the existing encrypted files permanently unreadable.`,
    );
    this.name = "MissingEncryptionKeyError";
  }
}

export function isMissingKeyError(error: unknown): boolean {
  return error instanceof MissingEncryptionKeyError;
}

function parseKeyHex(raw: string): Buffer | null {
  const trimmed = raw.trim();
  if (!KEY_HEX_PATTERN.test(trimmed)) return null;
  return Buffer.from(trimmed, "hex");
}

function encryptedFilesExist(dir: string): boolean {
  if (!fs.existsSync(dir)) return false;
  try {
    if (fs.existsSync(path.join(dir, "credentials.enc"))) return true;
    return fs
      .readdirSync(dir)
      .some((entry) => entry.startsWith("baseline-") && entry.endsWith(".enc"));
  } catch {
    return false;
  }
}

/**
 * Where the encryption key comes from, without revealing the key itself.
 * "env" = FISD_HAC_KEY, "file" = .key in the storage dir, "none" = no key yet.
 */
export function getKeySource(dir: string): "env" | "file" | "none" {
  if (process.env[KEY_ENV_VAR]?.trim()) return "env";
  if (fs.existsSync(path.join(dir, ".key"))) return "file";
  return "none";
}

export function getStorageDir(overrideDir?: string): string {
  const candidate = overrideDir?.trim() || process.env.FISD_HAC_HOME?.trim();
  return candidate ? path.resolve(candidate) : path.join(os.homedir(), ".fisd-hac-mcp");
}

export function ensureStorageDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // Ignore permission errors on platforms that do not enforce POSIX mode bits.
  }
}

export function getOrCreateKey(dir: string): Buffer {
  ensureStorageDir(dir);

  // 1. Portable key: FISD_HAC_KEY lets the same store be decrypted on any
  // machine/agent host (Muse VM, Claude Code, Cursor, ...). It is never
  // written to disk — the environment remains the source of truth.
  const envRaw = process.env[KEY_ENV_VAR]?.trim();
  if (envRaw) {
    const envKey = parseKeyHex(envRaw);
    if (!envKey) {
      throw new Error(
        `${KEY_ENV_VAR} must be a 64-character hex string (32 bytes). ` +
          `Copy it from the machine where login first ran, e.g. FISD_HAC_KEY=$(cat ~/.fisd-hac-mcp/.key).`,
      );
    }
    return envKey;
  }

  // 2. Local key file, created on first login on this machine.
  const keyPath = path.join(dir, ".key");
  if (fs.existsSync(keyPath)) {
    const raw = fs.readFileSync(keyPath, "utf8").trim();
    if (!KEY_HEX_PATTERN.test(raw)) {
      throw new Error(`Invalid encryption key file at ${keyPath}. Delete it or restore a 64-char hex key.`);
    }
    return Buffer.from(raw, "hex");
  }

  // 3. No key anywhere. Never silently mint a new one when encrypted files
  // already exist — that would orphan them under an unreadable key.
  if (encryptedFilesExist(dir)) {
    throw new MissingEncryptionKeyError(dir);
  }

  const key = crypto.randomBytes(KEY_BYTES);
  try {
    fs.writeFileSync(keyPath, `${key.toString("hex")}\n`, { mode: 0o600, flag: "wx" });
    try {
      fs.chmodSync(keyPath, 0o600);
    } catch {
      // Non-POSIX filesystems.
    }
    return key;
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === "EEXIST") {
      const existing = fs.readFileSync(keyPath, "utf8").trim();
      if (KEY_HEX_PATTERN.test(existing)) {
        return Buffer.from(existing, "hex");
      }
    }
    throw error;
  }
}

export function encryptJson(data: unknown, key: Buffer): string {
  if (key.length !== KEY_BYTES) {
    throw new Error(`Encryption key must be ${KEY_BYTES} bytes.`);
  }
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(data), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${CIPHER_VERSION}:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

export function decryptJson<T>(payload: string, key: Buffer): T {
  if (key.length !== KEY_BYTES) {
    throw new Error(`Encryption key must be ${KEY_BYTES} bytes.`);
  }
  const parts = payload.trim().split(":");
  if (parts.length !== 4 || parts[0] !== CIPHER_VERSION) {
    throw new Error("Unsupported or corrupted encrypted payload format.");
  }
  const [, ivHex, tagHex, dataHex] = parts;
  if (!ivHex || !tagHex || !dataHex) {
    throw new Error("Corrupted encrypted payload.");
  }
  const iv = Buffer.from(ivHex, "hex");
  const tag = Buffer.from(tagHex, "hex");
  const ciphertext = Buffer.from(dataHex, "hex");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(decrypted.toString("utf8")) as T;
}

export function accountKey(username: string): string {
  return crypto
    .createHash("sha256")
    .update(username.trim().toLowerCase())
    .digest("hex")
    .slice(0, 16);
}
