---
name: fisd-hac
description: Connect to Frisco ISD Home Access Center (HAC) locally to check grades, assignment updates, missing work, GPA, A/B schedules, attendance, and run what-if grade simulations. Trigger phrases include "HAC", "Home Access Center", "Frisco ISD grades", "assignment updates", "missing assignments", "what's my grade", "what do I need on the test", or "A/B day schedule".
version: 0.1.0
tags:
  - frisco-isd
  - hac
  - grades
  - mcp
  - education
---

# Frisco ISD Home Access Center (FISD HAC)

Use `fisd-hac-mcp` to read Frisco ISD Home Access Center (`https://hac.friscoisd.org`) directly from this device or cloud VM with no third-party hosting or external grade servers.

## 1. Install (One Command)

Install globally or run on demand with Node.js >= 20:

```bash
npm install -g github:Jeelo-byte/fisd-hac-mcp
```

Or invoke directly without a global install via `npx`:

```bash
npx -y github:Jeelo-byte/fisd-hac-mcp --help
```

## 2. Configure Credentials Safely

Never log, print, commit, or echo the student's HAC password into files or outputs.

1. Check if credentials are already configured:
   ```bash
   fisd-hac-mcp doctor
   ```
2. If not configured:
   - **On a VM with a secure credential prompt (e.g., Meta Muse):** Ask the user for their Frisco ISD student ID (`HAC_USERNAME`) and password (`HAC_PASSWORD`) through your secure secret prompt / credential store, then run:
     ```bash
     printf '%s\n' "$HAC_PASSWORD" | fisd-hac-mcp login --username "$HAC_USERNAME" --password-stdin
     ```
     This verifies the login against `hac.friscoisd.org` and stores it **encrypted with AES-256-GCM** in `~/.fisd-hac-mcp/credentials.enc` (mode `0600`).
   - **In an interactive terminal:** Run `fisd-hac-mcp login` (masked prompt).
   - **Or via env vars:** Set `HAC_USERNAME` and `HAC_PASSWORD` in the environment.

## 3. Use via MCP (`stdio`) or Direct CLI

### Option A: Native MCP (`stdio`)
If your client supports `stdio` MCP servers, connect:
- Command: `fisd-hac-mcp` (or `npx -y github:Jeelo-byte/fisd-hac-mcp`)
- Available tools:
  - `hac_get_updates` — diffs against encrypted local baseline (new grades, changed scores, new assignments, missing/zero alerts, upcoming due dates)
  - `hac_get_overview` — compact joined dashboard of classes, teachers, periods, GPA/rank, missing counts
  - `hac_get_assignments` — fuzzy course filter + status (`missing`, `ungraded`, `graded`, `below_threshold`) + category (`aol`, `pcl`)
  - `hac_what_if_grade` — deterministic Frisco ISD AOL target-grade and retake simulator
  - `hac_get_week_schedule` — WeekView with live A/B day cycle, bell blocks, teacher notes, and due items
  - `hac_get_attendance` — monthly attendance summary (hides routine Present days by default)
  - `hac_get_academic_record` — `summary`, `report_card`, `transcript`, or `course_requests`

### Option B: Direct CLI (Inside Cloud VMs / Shell Agents)
Every MCP tool has a 1:1 CLI subcommand supporting Markdown (default) or `--json`:

```bash
fisd-hac-mcp updates                     # Check what changed & update local baseline
fisd-hac-mcp updates --no-mark-seen      # Preview changes without updating baseline
fisd-hac-mcp overview                    # Class averages, teachers, periods, GPA/rank
fisd-hac-mcp assignments --status missing
fisd-hac-mcp assignments --course "bio" --category aol
fisd-hac-mcp what-if --course "AP Biology" --target 90 --points 100
fisd-hac-mcp what-if --course "AP Biology" --replace "Unit 2 Test=88/100"
fisd-hac-mcp week                        # This week's A/B days, notes, and due items
fisd-hac-mcp attendance                  # Non-present attendance events this month
fisd-hac-mcp record --section transcript # Official transcript / report_card / course_requests
```

## 4. Frisco ISD Domain Rules

- **AOL vs. PCL:** **Assessment of Learning (AOL)** assignments determine the quarter grade; **Progress Checks for Learning (PCL)** are formative. Always prioritize missing or low AOL items when advising the student.
- **Score Codes:** `M` (Missing), `Z` (Zero), `I`/`INC` (Incomplete) hurt the grade. `X`/`EX`/`CNS` (Excused / Could Not Score) do **not** count against the average.
- **New Quarter `0.00%`:** If HAC shows `0.00%` at the start of a new quarter with no graded assignments, no grades have been posted yet (handled automatically as ungraded).
- **Do Not Guess Math:** Always use `hac_what_if_grade` (`what-if`) rather than estimating grade changes mentally.
