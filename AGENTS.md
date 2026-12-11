# AGENTS.md — fisd-hac-mcp

Guide for AI agents (Meta Muse, Claude Code, Codex, Cursor, etc.) interacting with `fisd-hac-mcp`.

## Architecture
- Talks directly to `https://hac.friscoisd.org` over HTTPS from the local device or agent VM — no third-party proxy server.
- Works both as a **local `stdio` MCP server** (`fisd-hac-mcp` / `fisd-hac-mcp serve`) and as a **direct CLI** (`fisd-hac-mcp <subcommand> [--json]`).
- Credentials and per-student grade baselines are encrypted at rest with AES-256-GCM under `~/.fisd-hac-mcp/` (override with `FISD_HAC_HOME`).

## MCP Tools (7)

| Tool | CLI Equivalent | Purpose |
| --- | --- | --- |
| `hac_get_updates` | `fisd-hac-mcp updates` | Diff against encrypted baseline: new grades, score changes, new assignments, missing/zero alerts, upcoming due dates |
| `hac_get_overview` | `fisd-hac-mcp overview` | Compact joined table of classes, grades, teachers, periods, A/B days, AOL/PCL counts, missing counts, and GPA/rank |
| `hac_get_assignments` | `fisd-hac-mcp assignments` | Fuzzy course matcher + filters (`status`, `category`, `threshold`, `limit`) |
| `hac_what_if_grade` | `fisd-hac-mcp what-if` | Deterministic FISD AOL target-score & retake/hypothetical simulator |
| `hac_get_week_schedule` | `fisd-hac-mcp week` | WeekView merged with schedule rooms/teachers/bell blocks, A/B cycle, teacher notes, and due items |
| `hac_get_attendance` | `fisd-hac-mcp attendance` | Monthly attendance summary (hides routine `Present` days by default) |
| `hac_get_academic_record` | `fisd-hac-mcp record` | Heavy records on demand (`summary`, `report_card`, `transcript`, `course_requests`) |

## MCP Prompts & Resources
- Prompts: `daily_grade_briefing`, `grade_recovery_plan`
- Resource: `fisd://grading-policy`

## Security Rules
- NEVER pass `HAC_USERNAME` or `HAC_PASSWORD` in MCP tool arguments.
- NEVER print passwords to stdout, logs, or chat transcripts.
- Use `fisd-hac-mcp login` (or secure prompt + `--password-stdin`) to store credentials encrypted locally.
- In MCP `stdio` mode, `stdout` is reserved exclusively for JSON-RPC frames.
- The storage key (`.key`, 256-bit) is created on the machine where `login` first ran. To use the same encrypted store on another machine or agent host (Muse VM, Claude Code, Cursor, ...), set `FISD_HAC_KEY` (64-char hex, from `fisd-hac-mcp key` on the original machine) in the MCP client `env` block alongside `HAC_USERNAME`/`HAC_PASSWORD`. Env keys take precedence over the `.key` file and are never written to disk. If encrypted files exist but no key is available, the server errors instead of minting a new key — that would orphan the existing files.

## Frisco ISD Domain Essentials
- **AOL (Assessment of Learning)** drives course averages; **PCL (Progress Check for Learning)** is formative.
- `M`, `Z`, `I`/`INC` indicate missing/zero/incomplete work; `X`/`EX`/`CNS` are excused and excluded from missing alerts.
- New quarters showing `0.00%` with no graded work mean no grades are posted yet.
