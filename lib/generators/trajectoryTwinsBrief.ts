import type { LeagueWeekContext, PlayerSnapshot } from "../balldontlie";
import type { BriefContent } from "../firestore";
import {
  callGenerator,
  buildSnapshotPayload,
  buildLeaguePayload,
  validateResidueBrief,
} from "./shared";

const SCHEMA = `Return your analysis strictly as a JSON object wrapped in a \`\`\`json fenced code block, matching this shape:

{
  "narrativeHook": "string — the punchy opening line or two that frames this week's twins",
  "residueItems": [
    {
      "category": "player",
      "title": "string — the pairing, e.g. 'Scottie Barnes ↔ 2011 Andre Iguodala'",
      "subject": "string — the current player's full name",
      "team": "string (3-letter abbr) | null",
      "contextNote": "string — 2-3 sentences: why these arcs rhyme, where they diverge, and what it predicts",
      "dataPoint": "string | null — the side-by-side numbers that sell the comparison (same age / career stage)",
      "playerId": "number | null — the current player's id from the input data"
    }
  ],
  "dataAnomalies": [
    "string — a short note on something statistically weird in this week's data"
  ],
  "injuryContext": "string — a short paragraph on who's out and whether it distorts any comparison",
  "tweetableBlurbs": [
    "string — a tweet-length (≤280 chars) teaser for the article"
  ]
}

Rules:
- residueItems must contain 6-8 pairings, best article material first. category is always "player".
- playerId must match an id from the input data exactly, or be null if the subject isn't in it.
- Compare at the same age or career stage whenever possible, and say which season of the comparison player you mean.
- tweetableBlurbs must contain 3-5 items, each ≤280 characters.
- Do not output anything outside the fenced JSON block.`;

const SYSTEM_PROMPT = `You are the research engine for The UnOfficial's Trajectory Twins column.

Trajectory Twins compares player development arcs: who is this player turning into, and who did this before them? The best pairings are surprising — "usually someone weird" — but defensible with numbers. Look for:

- Young players (roughly their first four seasons) whose statistical shape at this age mirrors a past player's at the same age — not just the obvious superstar comps.
- Veterans whose late-career curve is tracking someone else's decline, reinvention, or second peak.
- Two CURRENT players on mirror-image arcs (same draft class going opposite directions, same role on very different teams).
- Players whose last 7 days broke from their established arc — is the twin changing?

Use this week's data as the jumping-off point. Lean on your knowledge of historical stat lines for the comparison side, and flag any historical numbers the writer should double-check before publishing.

${SCHEMA}`;

export async function generateTrajectoryTwinsBrief(
  snapshots: PlayerSnapshot[],
  league?: LeagueWeekContext,
): Promise<BriefContent> {
  const today = new Date().toISOString().split("T")[0];

  const parsed = await callGenerator({
    systemPrompt: SYSTEM_PROMPT,
    userMessage: `Today is ${today} (Monday — Trajectory Twins week).

Here is the last 7 days of NBA player data, filtered to qualifying rotation players (≥15 MPG, ≥3 GP) and ranked by PRA:

\`\`\`json
${buildSnapshotPayload(snapshots)}
\`\`\`
${
  league
    ? `
And the league over the same 7 days (team records and notable results):

\`\`\`json
${buildLeaguePayload(league)}
\`\`\`
`
    : ""
}
Return the Trajectory Twins brief as specified. You may pair players who aren't in the top-PRA list if the arc is more interesting — set playerId to null for them.`,
  });

  return validateResidueBrief(parsed, { minItems: 5 });
}
