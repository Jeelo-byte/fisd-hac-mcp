---
name: fisd-hac-daily-briefing
description: Run a daily or weekly Frisco ISD Home Access Center assignment and grade update briefing. Trigger phrases include "check my HAC updates", "any new grades", "what assignments are due", "morning check", "assignment updates", or scheduled check-ins.
version: 0.1.0
tags:
  - frisco-isd
  - hac
  - updates
  - briefing
---

# FISD HAC Daily Briefing

Pull fresh grade changes, missing work alerts, upcoming assignments, and the current A/B day schedule from Frisco ISD HAC in two fast calls.

## Prerequisites

- `fisd-hac-mcp` installed and logged in (`fisd-hac-mcp doctor` passes), or connected as an MCP server.

## Workflow

1. **Pull Assignment & Grade Diffs:**
   - Via MCP: call `hac_get_updates` (`mark_as_seen: true`, `upcoming_days: 7`).
   - Via CLI: run `fisd-hac-mcp updates --upcoming-days 7` (add `--no-mark-seen` if doing a dry run).
   - Note: On the very first run, the encrypted baseline is initialized so historical grades are not falsely reported as new; missing alerts and upcoming due dates are still returned immediately.

2. **Pull Weekly Schedule & A/B Day Cycle:**
   - Via MCP: call `hac_get_week_schedule`.
   - Via CLI: run `fisd-hac-mcp week`.

3. **Optional Deep Dive on Urgent Items:**
   - If any class has a new missing/zero AOL alert or a significant grade drop, call `hac_get_assignments` (`assignments --course "<name>" --status below_threshold`) to check context.

## Output Format

Present a concise, student-friendly summary in this order:
1. **New & Updated Grades** (highlight AOL vs. PCL; show `old -> new` for changed scores).
2. **Urgent Action Items** (Missing/Zero/Incomplete AOL items first, then PCL).
3. **Today & Upcoming Schedule / Due Dates** (include A/B day cycle and teacher notes from WeekView).
4. **Suggested Next Step** (e.g., offer to run `fisd-hac-grade-planner` on a class that dropped).
