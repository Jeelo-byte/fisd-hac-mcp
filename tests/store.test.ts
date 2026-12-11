import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  clearBaselines,
  loadBaseline,
  saveBaseline,
} from "../src/store/baseline.js";
import {
  clearEncryptedCredentials,
  loadCredentials,
  parseDotEnv,
  saveEncryptedCredentials,
} from "../src/store/credentials.js";
import {
  decryptJson,
  encryptJson,
  getKeySource,
  getOrCreateKey,
  isMissingKeyError,
} from "../src/store/crypto.js";

describe("Encrypted credential and baseline store", () => {
  let tempDir: string;
  let origUser: string | undefined;
  let origPass: string | undefined;
  let origHome: string | undefined;
  let origKey: string | undefined;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "fisd-hac-mcp-test-"));
    origUser = process.env.HAC_USERNAME;
    origPass = process.env.HAC_PASSWORD;
    origHome = process.env.FISD_HAC_HOME;
    origKey = process.env.FISD_HAC_KEY;
    delete process.env.HAC_USERNAME;
    delete process.env.HAC_PASSWORD;
    delete process.env.FISD_HAC_KEY;
    process.env.FISD_HAC_HOME = tempDir;
  });

  afterEach(() => {
    if (origUser !== undefined) process.env.HAC_USERNAME = origUser;
    else delete process.env.HAC_USERNAME;
    if (origPass !== undefined) process.env.HAC_PASSWORD = origPass;
    else delete process.env.HAC_PASSWORD;
    if (origHome !== undefined) process.env.FISD_HAC_HOME = origHome;
    else delete process.env.FISD_HAC_HOME;
    if (origKey !== undefined) process.env.FISD_HAC_KEY = origKey;
    else delete process.env.FISD_HAC_KEY;
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("encrypts and decrypts payloads with AES-256-GCM and rejects tampering", () => {
    const key = getOrCreateKey(tempDir);
    const cipher = encryptJson({ hello: "world", num: 42 }, key);
    const decoded = decryptJson<{ hello: string; num: number }>(cipher, key);
    assert.deepEqual(decoded, { hello: "world", num: 42 });

    const parts = cipher.split(":");
    const tampered = `${parts[0]}:${parts[1]}:${parts[2]}:ff${parts[3].slice(2)}`;
    assert.throws(() => decryptJson(tampered, key));
  });

  it("parses .env files accurately", () => {
    const parsed = parseDotEnv(`
      # comment
      HAC_USERNAME=123456
      export HAC_PASSWORD="my\\"secret#1"
      SINGLE='quoted value'
      PLAIN=abc # trailing comment
    `);
    assert.equal(parsed.HAC_USERNAME, "123456");
    assert.equal(parsed.HAC_PASSWORD, 'my"secret#1');
    assert.equal(parsed.SINGLE, "quoted value");
    assert.equal(parsed.PLAIN, "abc");
  });

  it("enforces credential precedence: env > dotenv > encrypted store", () => {
    assert.equal(loadCredentials(tempDir), null);

    const encPath = saveEncryptedCredentials("student1", "enc-pass", tempDir);
    assert.equal(fs.existsSync(encPath), true);
    const rawEnc = fs.readFileSync(encPath, "utf8");
    assert.equal(rawEnc.includes("enc-pass"), false);

    const fromEnc = loadCredentials(tempDir);
    assert.deepEqual(fromEnc, {
      username: "student1",
      password: "enc-pass",
      source: "encrypted_store",
    });

    // Storage-dir .env overrides encrypted store
    fs.writeFileSync(
      path.join(tempDir, ".env"),
      "HAC_USERNAME=student2\nHAC_PASSWORD=dotenv-pass\n",
      "utf8",
    );
    const fromDotEnv = loadCredentials(tempDir);
    assert.deepEqual(fromDotEnv, {
      username: "student2",
      password: "dotenv-pass",
      source: "dotenv",
    });

    // process.env overrides dotenv
    process.env.HAC_USERNAME = "student3";
    process.env.HAC_PASSWORD = "env-pass";
    const fromEnv = loadCredentials(tempDir);
    assert.deepEqual(fromEnv, {
      username: "student3",
      password: "env-pass",
      source: "env",
    });

    assert.equal(clearEncryptedCredentials(tempDir), true);
    assert.equal(clearEncryptedCredentials(tempDir), false);
  });

  it("isolates encrypted baselines per student username", () => {
    saveBaseline(
      "alice",
      {
        version: 1,
        schoolYear: "2026-2027",
        currentPeriod: 2,
        fetchedAt: "2026-12-05T10:00:00.000Z",
        classes: [],
      },
      tempDir,
    );

    assert.ok(loadBaseline("alice", tempDir));
    assert.equal(loadBaseline("bob", tempDir), null);
    assert.equal(clearBaselines(tempDir), 1);
    assert.equal(loadBaseline("alice", tempDir), null);
  });

  it("uses FISD_HAC_KEY from the environment and never writes it to disk", () => {
    const fileKey = getOrCreateKey(tempDir);
    assert.equal(getKeySource(tempDir), "file");

    const envHex = "ab".repeat(32);
    process.env.FISD_HAC_KEY = envHex;
    assert.equal(getKeySource(tempDir), "env");

    // The env key wins over the .key file and round-trips data.
    const envKey = getOrCreateKey(tempDir);
    assert.equal(envKey.toString("hex"), envHex);
    assert.notEqual(envKey.toString("hex"), fileKey.toString("hex"));
    const cipher = encryptJson({ hello: "env" }, envKey);
    assert.deepEqual(decryptJson(cipher, envKey), { hello: "env" });
    // And it was not persisted to the .key file.
    assert.equal(fs.readFileSync(path.join(tempDir, ".key"), "utf8").trim(), fileKey.toString("hex"));
  });

  it("decrypts a store created with the file key when the same key is supplied via env", () => {
    const fileKey = getOrCreateKey(tempDir);
    saveEncryptedCredentials("student1", "enc-pass", tempDir);

    // Simulate a second machine/agent host: same encrypted files, key via env.
    fs.rmSync(path.join(tempDir, ".key"));
    process.env.FISD_HAC_KEY = fileKey.toString("hex");
    assert.equal(getKeySource(tempDir), "env");
    assert.deepEqual(loadCredentials(tempDir), {
      username: "student1",
      password: "enc-pass",
      source: "encrypted_store",
    });
  });

  it("rejects a malformed FISD_HAC_KEY", () => {
    process.env.FISD_HAC_KEY = "not-hex";
    assert.throws(() => getOrCreateKey(tempDir), /FISD_HAC_KEY must be a 64-character hex string/);
  });

  it("refuses to mint a new key when encrypted files exist without one", () => {
    saveEncryptedCredentials("student1", "enc-pass", tempDir);
    saveBaseline(
      "student1",
      {
        version: 1,
        schoolYear: "2026-2027",
        currentPeriod: 2,
        fetchedAt: "2026-12-05T10:00:00.000Z",
        classes: [],
      },
      tempDir,
    );
    const originalHex = fs.readFileSync(path.join(tempDir, ".key"), "utf8").trim();
    // Key file lost (e.g. store copied to a new machine without it).
    fs.rmSync(path.join(tempDir, ".key"));

    assert.throws(() => getOrCreateKey(tempDir), isMissingKeyError);
    // The error surfaces unwrapped so agents/users get the fix, not a
    // generic "re-run login" that would orphan the files.
    assert.throws(() => loadCredentials(tempDir), isMissingKeyError);
    assert.throws(() => loadBaseline("student1", tempDir), isMissingKeyError);

    // Supplying the original key via env restores access.
    process.env.FISD_HAC_KEY = originalHex;
    assert.deepEqual(loadCredentials(tempDir), {
      username: "student1",
      password: "enc-pass",
      source: "encrypted_store",
    });
    assert.ok(loadBaseline("student1", tempDir));
  });
});
