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
  getOrCreateKey,
} from "../src/store/crypto.js";

describe("Encrypted credential and baseline store", () => {
  let tempDir: string;
  let origUser: string | undefined;
  let origPass: string | undefined;
  let origHome: string | undefined;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "fisd-hac-mcp-test-"));
    origUser = process.env.HAC_USERNAME;
    origPass = process.env.HAC_PASSWORD;
    origHome = process.env.FISD_HAC_HOME;
    delete process.env.HAC_USERNAME;
    delete process.env.HAC_PASSWORD;
    process.env.FISD_HAC_HOME = tempDir;
  });

  afterEach(() => {
    if (origUser !== undefined) process.env.HAC_USERNAME = origUser;
    else delete process.env.HAC_USERNAME;
    if (origPass !== undefined) process.env.HAC_PASSWORD = origPass;
    else delete process.env.HAC_PASSWORD;
    if (origHome !== undefined) process.env.FISD_HAC_HOME = origHome;
    else delete process.env.FISD_HAC_HOME;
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
});
