---
name: fisd-hac-grade-planner
description: Analyze Frisco ISD class grades, inspect low or missing Assessment of Learning (AOL) assignments, and simulate exact target scores or retakes. Trigger phrases include "what do I need on the test", "how can I raise my grade", "what if I score", "grade recovery", or "retake simulation".
version: 0.1.0
tags:
  - frisco-isd
  - hac
  - grades
  - planning
---

# FISD HAC Grade & Recovery Planner

Use deterministic Assessment of Learning (AOL) calculations from `fisd-hac-mcp` to build an accurate grade recovery or target-score plan. Never estimate grade math by hand.

## Workflow

1. **Get Class Overview:**
   - Via MCP: call `hac_get_overview`.
   - Via CLI: `fisd-hac-mcp overview`.
   - Identify courses below the student's target (e.g., 90% for A, 80% for B, 70% passing) or with missing work.

2. **Inspect Low or Missing Assignments:**
   - Via MCP: call `hac_get_assignments(course="<course>", status="below_threshold", threshold=<target>)`.
   - Via CLI: `fisd-hac-mcp assignments --course "<course>" --status below_threshold --threshold <target>`.
   - Separate **AOL** items (which drive the quarter grade) from **PCL** items (formative).

3. **Simulate Target or Retakes:**
   - **Target on next test/project:**
     - MCP: `hac_what_if_grade(course="<course>", target_grade=<target>, next_assignment_points=<pts>)`
     - CLI: `fisd-hac-mcp what-if --course "<course>" --target <target> --points <pts>`
   - **Retaking / replacing a specific AOL grade:**
     - MCP: `hac_what_if_grade(course="<course>", hypothetical_assignments=[{ replace_existing: "<assignment name>", score: <new_score>, total_points: <pts> }])`
     - CLI: `fisd-hac-mcp what-if --course "<course>" --replace "<assignment name>=<new_score>/<pts>"`
   - **Adding a hypothetical future score:**
     - CLI: `fisd-hac-mcp what-if --course "<course>" --add "<score>/<pts>:UnitTest"`

4. **Present Ranked Recommendations:**
   - Lead with highest-impact AOL missing/retake opportunities.
   - Clearly state when a target is already secured (`achievedWithZero`) or mathematically unreachable on a single assessment alone (`maxPossibleGrade`).
