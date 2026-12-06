import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CIPHER_VERSION = "v1";
const KEY_BYTES = 32;
const IV_BYTES = 12;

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
  const keyPath = path.join(dir, ".key");
  if (fs.existsSync(keyPath)) {
    const raw = fs.readFileSync(keyPath, "utf8").trim();
    if (!/^[0-9a-fA-F]{64}$/.test(raw)) {
      throw new Error(`Invalid encryption key file at ${keyPath}. Delete it or restore a 64-char hex key.`);
    }
    return Buffer.from(raw, "hex");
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
      if (/^[0-9a-fA-F]{64}$/.test(existing)) {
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
