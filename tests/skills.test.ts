import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

describe("Agent Skills and MCPB manifest validation", () => {
  const expectedSkills = [
    "fisd-hac",
    "fisd-hac-daily-briefing",
    "fisd-hac-grade-planner",
  ];

  it("ships valid SKILL.md files with matching YAML frontmatter names", () => {
    const skillsDir = path.join(process.cwd(), "skills");
    assert.equal(fs.existsSync(skillsDir), true);

    for (const skillName of expectedSkills) {
      const skillFile = path.join(skillsDir, skillName, "SKILL.md");
      assert.equal(fs.existsSync(skillFile), true, `Missing ${skillFile}`);
      const content = fs.readFileSync(skillFile, "utf8");
      const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      assert.ok(fmMatch, `${skillFile} must start with YAML frontmatter`);
      const frontmatter = fmMatch[1];
      assert.match(frontmatter, new RegExp(`^name:\\s*${skillName}\\s*$`, "m"));
      assert.match(frontmatter, /^description:\s*.+/m);
    }
  });

  it("ships valid manifest.json pointing to dist/cli.js", () => {
    const manifestPath = path.join(process.cwd(), "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      manifest_version: string;
      name: string;
      server: { type: string; entry_point: string };
      user_config: Record<string, { required?: boolean; sensitive?: boolean }>;
    };
    assert.equal(manifest.manifest_version, "0.2");
    assert.equal(manifest.name, "fisd-hac-mcp");
    assert.equal(manifest.server.type, "node");
    assert.equal(manifest.server.entry_point, "dist/cli.js");
    assert.equal(manifest.user_config.hac_password.sensitive, true);
  });
});
