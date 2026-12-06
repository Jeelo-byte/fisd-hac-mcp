import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export const FISD_GRADING_POLICY_URI = "fisd://grading-policy";

export const FISD_GRADING_POLICY_TEXT = `# Frisco ISD Grading & Schedule Reference

## 1. Assignment Categories (AOL vs. PCL)
- **Assessment of Learning (AOL):** Summative tests, major labs, essays, and projects. **AOL items determine the quarter course average.**
- **Progress Check for Learning (PCL):** Formative daily work, homework, and practice checks. Tracked for feedback and eligibility/reassessment readiness, not summative weight.

## 2. Common HAC Score Codes
- \`M\` / \`MSG\`: Missing assignment (counts as zero until submitted).
- \`Z\`: Zero recorded.
- \`I\` / \`INC\`: Incomplete.
- \`X\` / \`EX\` / \`CNS\`: Excused / Could Not Score — does **not** count against the average and should not be flagged as missing.
- Blank: Ungraded / not yet posted.
- \`0.00%\` course average at the start of a new quarter with no graded assignments indicates no grades have been posted yet.

## 3. Marking Periods (Quarters)
- School year runs in 4 nine-week marking periods: **Q1**, **Q2** (Semester 1 / Fall) and **Q3**, **Q4** (Semester 2 / Spring).
- Semester averages combine the two quarters in that semester (and semester exam where applicable).

## 4. High School Bell Schedule & A/B Block Cycle
- Frisco ISD high schools alternate **A Days** (Periods 1–4) and **B Days** (Periods 5–8), 9:00 AM – 4:30 PM:
  - Block 1 (Per 1 / 5): 09:00 – 10:30
  - Block 2 (Per 2 / 6): 10:35 – 12:05
  - Block 3 (Per 3 / 7): 12:40 – 14:40 (includes A/B/C/D lunch windows)
  - Block 4 (Per 4 / 8): 14:45 – 16:30
- Note: CTEC and Dual Credit (Collin College) classes may follow separate travel/off-campus times.

## 5. Frisco ISD Weighted GPA Tiers (6.0 Scale)
- **Tier III (6.0 max):** AP, IB, and select advanced/post-AP courses (e.g., Multivariable Calculus). \`Points = (RoundedGrade - 40) / 10\`.
- **Tier II (5.5 max):** Pre-AP, Honors, Advanced, Dual Credit, PLTW, ISM, Academic Decathlon. \`Points = (RoundedGrade - 45) / 10\`.
- **Tier I (5.0 max):** On-level courses. \`Points = (RoundedGrade - 50) / 10\`.
- Grades below 70 earn 0.0 GPA points.
`;

export function registerHacResources(server: McpServer): void {
  server.registerResource(
    "fisd-grading-policy",
    FISD_GRADING_POLICY_URI,
    {
      title: "Frisco ISD Grading & Schedule Policy",
      description:
        "Concise guide to Frisco ISD AOL vs PCL categories, HAC score codes, Q1-Q4 marking periods, A/B schedule blocks, and Tier I/II/III GPA scales.",
      mimeType: "text/markdown",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "text/markdown",
          text: FISD_GRADING_POLICY_TEXT,
        },
      ],
    }),
  );
}
