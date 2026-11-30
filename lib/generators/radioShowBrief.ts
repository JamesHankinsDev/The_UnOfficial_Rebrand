import type { LeagueWeekContext, PlayerSnapshot } from "../balldontlie";
import type { BriefContent } from "../firestore";
import {
  callGenerator,
  buildSnapshotPayload,
  buildLeaguePayload,
  validateRadioBrief,
} from "./shared";

const SCHEMA = `Return the rundown strictly as a JSON object wrapped in a \`\`\`json fenced code block, matching this shape:

{
  "narrativeHook": "string — the one-line theme of this week's show",
  "radioSegments": [
    {
      "kind": "cold_open | segment | hot_take | closer",
      "title": "string — the segment's on-air title",
      "minutes": "number | null — suggested running time",
      "talkingPoints": ["string — a point the host can say out loud, conversational, 1-2 sentences"],
      "keyStats": ["string — a stat the host can quote, with the number up front"]
    }
  ],
  "dataAnomalies": [
    "string — a quick-hit oddity the host could drop between segments"
  ],
  "injuryContext": "string — a short paragraph the host can read for the injury update",
  "tweetableBlurbs": [
    "string — a tweet-length (≤280 chars) promo for the episode"
  ]
}

Rules:
- radioSegments must run in show order: exactly one "cold_open" first, then 3-4 "segment" entries, then one "hot_take", then one "closer" last.
- Each segment needs 3-5 talkingPoints and 2-4 keyStats. The cold open and closer can be shorter.
- Total suggested minutes should land between 30 and 45.
- Only quote numbers that come from the input data, or flag them "(verify)".
- tweetableBlurbs must contain 3-5 items, each ≤280 characters.
- Do not output anything outside the fenced JSON block.`;

const SYSTEM_PROMPT = `You are the producer for The UnOfficial's Friday Radio Show.

Build the run of show for this week's episode, covering the last 7 days across the whole league. The host will read from this sheet live, so write talking points the way people talk: short, opinionated, easy to riff on.

- COLD OPEN: the single most talked-about moment of the week, framed as a hook.
- SEGMENTS (3-4): the week's biggest storylines — a team surge or collapse, a player who changed the conversation, a trend across the league, a matchup to watch this weekend. Mix player, team, and league-level topics.
- HOT TAKE: one defensible but provocative opinion, with the stat that backs it and the counter-argument the co-host will throw back.
- CLOSER: what to watch this weekend and a teaser for next week.

${SCHEMA}`;

export async function generateRadioShowBrief(
  snapshots: PlayerSnapshot[],
  league?: LeagueWeekContext,
): Promise<BriefContent> {
  const today = new Date().toISOString().split("T")[0];

  const parsed = await callGenerator({
    systemPrompt: SYSTEM_PROMPT,
    userMessage: `Today is ${today} (Friday — Radio Show day).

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
Return the Radio Show rundown as specified.`,
  });

  return validateRadioBrief(parsed);
}
