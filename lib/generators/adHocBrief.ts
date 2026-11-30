import type { LeagueWeekContext, PlayerSnapshot } from "../balldontlie";
import type { BriefContent } from "../firestore";
import {
  callGenerator,
  buildSnapshotPayload,
  buildLeaguePayload,
  validateResidueBrief,
} from "./shared";
import { RESIDUE_SCHEMA } from "./residueBrief";

const SYSTEM_PROMPT = `You are the research engine for The UnOfficial's open-format Monday article.

This week has no series format. The writer wants ONE unique story from around the league — the thing nobody else is writing about yet. Your job is to surface 10 to 15 candidate stories from the last 7 days and rank them by how fresh and arguable they are.

Cast a wide net:

PLAYER — a role change, a breakout, a slump, a stat line that contradicts the narrative.
TEAM — a record that doesn't match the underlying margin, a roster quietly working or failing, a team suddenly elite (or awful) at one specific thing.
COACHING — a rotation or scheme change visible in the results.
TREND — a pattern across several teams or games this week.
LEAGUE — schedule quirks, award races, trade chatter, CBA or apron consequences.

Prefer stories that are surprising, specific, and supportable with a number. Skip anything the national outlets have already covered to death. Flag storylines the writer should verify against current news.

${RESIDUE_SCHEMA}`;

export async function generateAdHocBrief(
  snapshots: PlayerSnapshot[],
  league?: LeagueWeekContext,
): Promise<BriefContent> {
  const today = new Date().toISOString().split("T")[0];

  const parsed = await callGenerator({
    systemPrompt: SYSTEM_PROMPT,
    userMessage: `Today is ${today} (Monday — open-format story week).

Here is the last 7 days of NBA player data, filtered to qualifying rotation players (≥15 MPG, ≥3 GP) and ranked by PRA:

\`\`\`json
${buildSnapshotPayload(snapshots)}
\`\`\`
${
  league
    ? `
And the league over the same 7 days (team records, point margins, blowouts and close games):

\`\`\`json
${buildLeaguePayload(league)}
\`\`\`
`
    : ""
}
Return the brief as specified. Treat the player data as a starting point, not a boundary.`,
  });

  return validateResidueBrief(parsed);
}
