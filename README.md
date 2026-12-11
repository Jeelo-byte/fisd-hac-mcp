<p align="center">
  <img src="assets/icon.svg" width="72" height="72" alt="fisd-hac-mcp">
</p>

<h1 align="center">fisd-hac-mcp</h1>

<p align="center">
  <strong>Local-first, AI-first MCP server, CLI, and Agent Skills for Frisco ISD Home Access Center (HAC).</strong>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg?logo=node.js&logoColor=white" alt="Node.js >= 20">
  <img src="https://img.shields.io/badge/MCP-stdio-7c3aed.svg" alt="MCP stdio">
  <img src="https://img.shields.io/badge/Agent_Skills-3_included-0ea5e9.svg" alt="Agent Skills">
</p>

---

Connect **Meta Muse**, **Claude Code**, **Claude Desktop**, **Cursor**, **Codex**, or any MCP-compatible assistant directly to **Frisco ISD Home Access Center (`https://hac.friscoisd.org`)** from your computer or your agent’s cloud VM — with **no third-party proxy server or external hosting required**.

## Why `fisd-hac-mcp`?

Most HAC wrappers mirror raw HTML endpoints 1:1 and force you to send your district password in URLs to someone else’s server. `fisd-hac-mcp` is designed around **AI-first workflows** and **local-only security**:

- **Direct & Local-Only:** Runs on your machine or inside an agent VM (like Meta Muse) and talks straight to `hac.friscoisd.org` over HTTPS.
- **Encrypted Credential & Grade History Store:** Credentials and per-student grade snapshots are encrypted at rest with **AES-256-GCM** (`~/.fisd-hac-mcp/`). Passwords never appear in MCP tool arguments.
- **Built-in Grade Diffing (`hac_get_updates`):** Automatically tracks what changed since the last check — newly posted grades, updated scores (`82 → 91`), newly listed assignments, missing/zero alerts, and upcoming due dates.
- **Token-Efficient Dashboard (`hac_get_overview`):** Joins class grades with teachers, periods, A/B days, AOL/PCL counts, missing counts, and official GPA/rank in one compact table.
- **Fuzzy Course Matching & Filtering (`hac_get_assignments`):** Accepts `"bio"`, `"apush"`, or `"calc"`, filters by `missing`, `ungraded`, `graded`, or `below_threshold`, and separates Frisco ISD **AOL** from **PCL**.
- **Deterministic Grade Math (`hac_what_if_grade`):** Calculates exact target scores needed on upcoming **Assessment of Learning (AOL)** tests or simulates retakes (`replace_existing`) without LLM arithmetic errors.
- **A/B Schedule, Attendance & Records:** Merges HAC `WeekView` (A/B cycle, teacher notes, due dates) with bell blocks (`hac_get_week_schedule`), summarizes non-present attendance (`hac_get_attendance`), and fetches report cards, transcripts, or course requests on demand (`hac_get_academic_record`).

---

## Quick Start

### Option 1: One-Command Agent Skills Install

Works with Meta Muse, Claude Code, Codex, Cursor, Antigravity, and [40+ other agents](https://skills.sh):

```bash
npx skills add Jeelo-byte/fisd-hac-mcp
```

This installs three workflow skills:
- **`fisd-hac`** — setup, credential security, CLI/MCP usage, and FISD grading rules
- **`fisd-hac-daily-briefing`** — morning/evening check-in workflow (`hac_get_updates` + `hac_get_week_schedule`)
- **`fisd-hac-grade-planner`** — grade recovery and target-score simulation (`hac_get_overview` → `hac_get_assignments` → `hac_what_if_grade`)

---

### Option 2: Meta Muse (Cloud VM, Zero External Hosting)

Meta Muse runs inside a persistent cloud VM. Paste this prompt into Muse once to install `fisd-hac-mcp` and its skills directly inside its VM:

```text
Install the Frisco ISD HAC tool and skills inside your VM:
1. Run `npm install -g github:Jeelo-byte/fisd-hac-mcp` and `npx -y skills add Jeelo-byte/fisd-hac-mcp --yes`
2. Ask me for my Frisco ISD student ID (HAC_USERNAME) and password (HAC_PASSWORD) using your secure credential prompt (never in plain text), then run:
   printf '%s\n' "$HAC_PASSWORD" | fisd-hac-mcp login --username "$HAC_USERNAME" --password-stdin
3. Run `fisd-hac-mcp doctor` to verify login, then run `fisd-hac-mcp updates` to pull my assignment updates.
```

After setup, ask Muse anytime:
- *"Check my HAC assignment updates"*
- *"What am I missing in AP Bio?"*
- *"What do I need on my next Chemistry test for a 90?"*
- *"What's on my schedule tomorrow and is it an A or B day?"*

---

### Option 3: Local `stdio` MCP Client (Claude Desktop, Claude Code, Cursor, Codex, Muse Code)

**1. Save encrypted HAC credentials once:**

```bash
npx -y github:Jeelo-byte/fisd-hac-mcp login
```

**2. Add the MCP server to your client config:**

```json
{
  "mcpServers": {
    "fisd-hac": {
      "command": "npx",
      "args": ["-y", "github:Jeelo-byte/fisd-hac-mcp"]
    }
  }
}
```

Or install globally (`npm install -g github:Jeelo-byte/fisd-hac-mcp`) and use:

```json
{
  "mcpServers": {
    "fisd-hac": {
      "command": "fisd-hac-mcp"
    }
  }
}
```

> **Tip:** You can also provide `HAC_USERNAME` and `HAC_PASSWORD` via the MCP client `env` block or a local `.env.local` file instead of `login`.

---

## Example Prompts

- *"Pull any new grades, score changes, or missing work from HAC."*
- *"Give me an overview of all my current classes and GPA."*
- *"Show all my AOL grades below 85 in AP Biology."*
- *"What do I need on a 100-point test in Chemistry to get a 90?"*
- *"What happens to my AP US History average if I retake Unit 2 Test and get an 88?"*
- *"What's due this week and what A/B days are they?"*
- *"Any absences or tardies this month or last month?"*
- *"Show my next-year course requests and official transcript."*

---

## MCP Reference

### Tools (7)

| Tool | Purpose | Key Parameters |
| --- | --- | --- |
| `hac_get_updates` | Diffs against encrypted local baseline: new grades, score changes, newly added assignments, missing alerts, upcoming due dates | `mark_as_seen`, `upcoming_days`, `force_refresh` |
| `hac_get_overview` | Compact class summary joined with teacher, period, A/B day, AOL/PCL counts, missing count, and GPA/rank | `quarter`, `force_refresh` |
| `hac_get_assignments` | Fuzzy course search + filters for status (`missing`, `ungraded`, `graded`, `below_threshold`) and category (`aol`, `pcl`) | `course`, `quarter`, `status`, `category`, `threshold`, `limit` |
| `hac_what_if_grade` | Deterministic FISD AOL target score & retake simulator | `course`, `quarter`, `target_grade`, `next_assignment_points`, `hypothetical_assignments` |
| `hac_get_week_schedule` | HAC `WeekView` merged with periods, rooms, FISD bell blocks, A/B cycle, teacher notes & weekly due items | `start_date`, `force_refresh` |
| `hac_get_attendance` | Monthly attendance summary (hides routine `Present` days by default; supports month/year navigation) | `month`, `year`, `include_present_days` |
| `hac_get_academic_record` | Student details, Q1–Q4 report card, full transcript, or course requests on demand | `section`, `force_refresh` |

### Prompts (2) & Resources (1)
- **Prompts:** `daily_grade_briefing`, `grade_recovery_plan`
- **Resource:** `fisd://grading-policy` — Frisco ISD AOL/PCL grading rules, score codes (`M`, `Z`, `I`, `X`), A/B bell blocks, and Tier I/II/III GPA scales

---

## Direct CLI Reference

Every MCP tool has a 1:1 CLI subcommand supporting Markdown (default) or `--json`:

```bash
fisd-hac-mcp login                                     # Verify & save AES-256-GCM encrypted creds
fisd-hac-mcp key                                       # Print the storage encryption key (hex) for reuse on another host
fisd-hac-mcp doctor                                    # Verify credentials and live HAC connectivity
fisd-hac-mcp logout --clear-cache                      # Remove stored encrypted creds and baselines

fisd-hac-mcp updates                                   # New/changed grades, missing & upcoming due dates
fisd-hac-mcp updates --no-mark-seen --json             # Preview diff as JSON without updating baseline
fisd-hac-mcp overview --quarter 1                      # Class grades & GPA for Q1
fisd-hac-mcp assignments --course "bio" --status missing
fisd-hac-mcp what-if --course "chem" --target 90 --points 100
fisd-hac-mcp what-if --course "chem" --replace "Unit 2 Test=88/100"
fisd-hac-mcp week                                      # Current week A/B cycle, notes & due items
fisd-hac-mcp attendance --month 11 --year 2026         # Non-present events for Nov 2026
fisd-hac-mcp record --section transcript               # Official transcript & GPA
```

---

## Architecture & Security

```text
AI Agent (Meta Muse / Claude / Cursor / Codex)
   │
   ├── MCP stdio (`fisd-hac-mcp`)  or  Direct CLI (`fisd-hac-mcp <cmd>`)
   │
   ├── Encrypted Local Store (`~/.fisd-hac-mcp/`, AES-256-GCM, mode 0600)
   │     ├── .key
   │     ├── credentials.enc
   │     └── baseline-<accountHash>.enc
   │
   └── Direct HTTPS Session (cookie jar + dynamic ASP.NET ViewState postbacks)
         └── https://hac.friscoisd.org
```

- **Credential Precedence:** `HAC_USERNAME` / `HAC_PASSWORD` env vars → `.env.local` / `.env` / `~/.fisd-hac-mcp/.env` → encrypted `~/.fisd-hac-mcp/credentials.enc`.
- **No Plaintext Secrets at Rest:** `fisd-hac-mcp login` encrypts credentials with AES-256-GCM using a local 256-bit random key.
- **No Password Tool Args:** None of the 7 MCP tools accept usernames or passwords.
- **Using the same store on another machine or agent host:** the encryption key is created on the machine where `login` first ran and lives in `~/.fisd-hac-mcp/.key` — it does not travel with the encrypted files. To run the server somewhere else (a VM, another laptop, or an agent host like Muse), copy the key there as `FISD_HAC_KEY` (64-char hex), e.g. `FISD_HAC_KEY=$(cat ~/.fisd-hac-mcp/.key)` or `fisd-hac-mcp key`, and set it in the MCP client `env` block alongside `HAC_USERNAME` / `HAC_PASSWORD`. The env key takes precedence over the `.key` file, is never written to disk, and decrypts the exact same store — the encryption format is unchanged (AES-256-GCM, `v1:iv:tag:ciphertext`). If encrypted files exist but no key can be found, the server refuses to generate a new one (that would orphan the existing files) and tells you how to provide the key instead.
- **Environment Overrides:**
  - `FISD_HAC_HOME` — customize the storage directory (default `~/.fisd-hac-mcp`)
  - `FISD_HAC_KEY` — 64-char hex storage encryption key (see above)
  - `HAC_CACHE_TTL_SECONDS` — in-memory cache TTL in seconds (default `180`)

---

## Development

```bash
git clone https://github.com/Jeelo-byte/fisd-hac-mcp.git
cd fisd-hac-mcp
npm install
npm run typecheck
npm run build
npm test
```

## Acknowledgments

Built with Frisco ISD HAC parsing and domain logic inspired by [Jeelo-byte/gradium-next](https://github.com/Jeelo-byte/gradium-next) and [SumitNalavade/FriscoISDHACAPI](https://github.com/SumitNalavade/FriscoISDHACAPI).

## License

[MIT](LICENSE)
