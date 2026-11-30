"use client";

import React, { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  getLatestBriefForType,
  type BriefArticleType,
  type BriefDoc,
  type ValuePlay,
  type ResidueItem,
  type RadioSegment,
} from "@/lib/firestore";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { seasonForDate, seasonLabel } from "@/lib/constants";
import {
  ARCHIVED_TYPES,
  MONDAY_ROTATION,
  mondayArticleType,
  rotationIndex,
} from "@/lib/brief-schedule";

// ── Tab config ──────────────────────────────────────────────────────────────

type BadgeVariant = "gold" | "orange" | "green" | "blue" | "red";

interface BriefTab {
  type: BriefArticleType;
  label: string;
  badge: BadgeVariant;
  schedule: string;
  color: string;
  playsLabel: string;
  spirit: string;
}

const TABS: BriefTab[] = [
  {
    type: "value_meal",
    label: "Value Meal",
    badge: "gold",
    schedule: "Monday · Week 1 of 4",
    color: "#fbbf24",
    playsLabel: "Top Value Plays",
    spirit: `Find the most underpriced player in the league right now. One subject, one thesis, one number that tells the whole story. PRA/CAP% is your lens — who is delivering All-Star output at a fraction of the cost? Ground it in the data, contextualize it against history, and connect it to why it matters for their team's construction. Medium length, data-forward, one clear argument.`,
  },
  {
    type: "mix_tape",
    label: "Mix Tape",
    badge: "blue",
    schedule: "Archived (was Wednesdays)",
    color: "#3b82f6",
    playsLabel: "Top Performances",
    spirit:
      "Three to five short tracks — no single thesis required. Point at the interesting things from the last few days: the weird stat line, the team trend nobody's talking about, the narrative that contradicts the box score. Each track stands alone. Punchy, smart, a little irreverent. You're a DJ, not a lecturer.",
  },
  {
    type: "residue",
    label: "Residue",
    badge: "green",
    schedule: "Archived (was Fridays)",
    color: "#10b981",
    playsLabel: "What's Left Behind",
    spirit:
      "The long-form essay. One subject, examined slowly. Pick a player, a team, a coaching moment, or a trend from the week and go deep. This isn't news — it's what the news means. Browse the items below — players, teams, coaching decisions, trends, and league-wide stories — and find the one that deserves 2,000 words.",
  },
  {
    type: "picks_pops_rolls",
    label: "Picks, Pops & Rolls",
    badge: "orange",
    schedule: "Monday · Week 4 of 4",
    color: "#f97316",
    playsLabel: "Key Plays",
    spirit:
      "Three calls, one of each. A Pick is what you're backing this week — a player, a prop, a narrative bet. A Pop is the surprise worth watching, the thing most people are sleeping on. A Roll is the disappointment coming that nobody sees yet. Forward-looking, opinionated, accountable. You're putting a stake in the ground — own it.",
  },
  {
    type: "trajectory_twins",
    label: "Trajectory Twins",
    badge: "green",
    schedule: "Monday · Week 2 of 4",
    color: "#10b981",
    playsLabel: "Twin Pairings",
    spirit:
      "Comparing player development arcs. Who is this player turning into, and who did it before them? Pick the pairing that's surprising but defensible — usually someone weird — and use the side-by-side numbers to show where the arcs rhyme and where they split.",
  },
  {
    type: "ad_hoc",
    label: "Ad-Hoc Story",
    badge: "blue",
    schedule: "Monday · Week 3 of 4",
    color: "#a855f7",
    playsLabel: "Story Candidates",
    spirit:
      "No series format this week. Find the one story around the league nobody else is writing yet — a team, a player, a coaching call, a trend — and make the case for it. Fresh, specific, and backed by a number.",
  },
  {
    type: "radio_show",
    label: "Radio Show",
    badge: "red",
    schedule: "Every Friday",
    color: "#ef4444",
    playsLabel: "Run of Show",
    spirit:
      "The week in the league, built to be talked through. Cold open, three or four segments, a hot take, and a closer — talking points written for the mic, with the stats to quote ready at hand.",
  },
];

// ── Helpers ─────────────────────────────────────────────────────────────────

function formatPct(n: number | null): string {
  if (n == null) return "—";
  return `${(n * 100).toFixed(1)}%`;
}

function formatSalary(n: number | null): string {
  if (n == null) return "—";
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  return `$${(n / 1_000).toFixed(0)}K`;
}

// ── Main page ───────────────────────────────────────────────────────────────

type PageView = "monday" | "radio_show" | "mix_tape" | "residue";

const PRIMARY_VIEWS: { view: PageView; label: string; color: string }[] = [
  { view: "monday", label: "Monday Article", color: "#fbbf24" },
  { view: "radio_show", label: "Radio Show", color: "#ef4444" },
];

/** Latest brief for a view; the Monday view is the newest across the rotation formats. */
async function loadBriefForView(view: PageView): Promise<BriefDoc | null> {
  if (view !== "monday") return getLatestBriefForType(view);
  const latest = await Promise.all(MONDAY_ROTATION.map((t) => getLatestBriefForType(t)));
  return latest.reduce<BriefDoc | null>(
    (best, b) => (b && (!best || b.generatedAt.toMillis() > best.generatedAt.toMillis()) ? b : best),
    null,
  );
}

function initialView(): PageView {
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "long",
  }).format(new Date());
  return ["Friday", "Saturday", "Sunday"].includes(weekday) ? "radio_show" : "monday";
}

export default function BriefPage() {
  const [view, setView] = useState<PageView>(initialView);
  const [brief, setBrief] = useState<BriefDoc | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [expandedPlay, setExpandedPlay] = useState<ValuePlay | null>(null);
  const [expansionText, setExpansionText] = useState("");
  const [expansionLoading, setExpansionLoading] = useState(false);
  const [expansionError, setExpansionError] = useState("");

  // Mix Tape reframe selection
  const [selectedPlays, setSelectedPlays] = useState<Set<number>>(new Set());
  const [reframeText, setReframeText] = useState("");
  const [reframeLoading, setReframeLoading] = useState(false);
  const [reframeError, setReframeError] = useState("");
  const [reframeOpen, setReframeOpen] = useState(false);

  const [thisWeekType] = useState<BriefArticleType>(() => mondayArticleType());
  const [thisWeekIndex] = useState(() => rotationIndex());
  const shownType: BriefArticleType =
    brief?.articleType ?? (view === "monday" ? thisWeekType : view);
  const tab = TABS.find((t) => t.type === shownType) ?? TABS[0];

  useEffect(() => {
    let cancelled = false;
    setSelectedPlays(new Set());
    setReframeText("");
    setReframeError("");
    setReframeOpen(false);
    setLoading(true);
    setError("");
    setBrief(null);
    loadBriefForView(view)
      .then((b) => {
        if (!cancelled) setBrief(b);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load the brief. Try refreshing.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [view]);

  async function openExpand(play: ValuePlay) {
    setExpandedPlay(play);
    setExpansionText("");
    setExpansionError("");
    setExpansionLoading(true);

    try {
      const res = await fetch("/api/generate-brief/expand", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          play,
          surroundingContext: brief?.content.narrativeHook ?? "",
          briefType: tab.label,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `Request failed (${res.status})`);
      }
      const body = await res.json();
      setExpansionText(body.text ?? "");
    } catch (err) {
      setExpansionError(err instanceof Error ? err.message : "Unknown error");
    } finally {
      setExpansionLoading(false);
    }
  }

  function closeExpand() {
    setExpandedPlay(null);
    setExpansionText("");
    setExpansionError("");
  }

  function togglePlay(playerId: number) {
    setSelectedPlays((prev) => {
      const next = new Set(prev);
      if (next.has(playerId)) {
        next.delete(playerId);
      } else if (next.size < 5) {
        next.add(playerId);
      }
      return next;
    });
  }

  async function handleReframe() {
    if (!brief) return;
    const plays = brief.content.topValuePlays.filter((p) =>
      selectedPlays.has(p.playerId),
    );
    if (plays.length < 3 || plays.length > 5) return;

    setReframeOpen(true);
    setReframeText("");
    setReframeError("");
    setReframeLoading(true);

    try {
      const res = await fetch("/api/generate-brief/reframe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          plays,
          narrativeHook: brief.content.narrativeHook,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? `Request failed (${res.status})`);
      }
      const body = await res.json();
      setReframeText(body.text ?? "");
    } catch (err) {
      setReframeError(err instanceof Error ? err.message : "Unknown error");
    } finally {
      setReframeLoading(false);
    }
  }

  function closeReframe() {
    setReframeOpen(false);
    setReframeText("");
    setReframeError("");
  }

  const isMixTape = tab.type === "mix_tape";
  const selectable =
    isMixTape && brief != null && brief.content.topValuePlays.length >= 3;

  return (
    <div className="p-8 max-w-5xl">
      {/* Header */}
      <div className="mb-6">
        <h1 className="font-mono font-bold text-2xl text-[#e8e6e3] mb-1">
          Morning Brief
        </h1>
        <p className="text-sm text-[#5a5a64] font-mono">
          The last 7 days around the league. One article every Monday, one Radio Show every Friday.
        </p>
      </div>

      {/* Tab bar */}
      <div className="flex flex-wrap items-center gap-1 mb-3">
        {PRIMARY_VIEWS.map((v) => (
          <button
            key={v.view}
            onClick={() => setView(v.view)}
            className={`px-4 py-2 text-sm font-mono font-bold rounded-lg transition-all whitespace-nowrap cursor-pointer ${
              view === v.view
                ? "text-[#0a0a0f]"
                : "text-[#8a8a94] hover:text-[#e8e6e3] bg-[#111118] hover:bg-[#1e1e2a]"
            }`}
            style={view === v.view ? { backgroundColor: v.color } : undefined}
          >
            {v.label}
          </button>
        ))}
        <span className="ml-4 text-[10px] font-mono uppercase tracking-widest text-[#3a3a44]">
          Archive
        </span>
        {ARCHIVED_TYPES.map((t) => {
          const cfg = TABS.find((x) => x.type === t);
          if (!cfg) return null;
          return (
            <button
              key={t}
              onClick={() => setView(t as PageView)}
              className={`px-2.5 py-1 text-xs font-mono rounded-md transition-colors cursor-pointer ${
                view === t
                  ? "text-[#e8e6e3] bg-[#1e1e2a]"
                  : "text-[#5a5a64] hover:text-[#e8e6e3]"
              }`}
            >
              {cfg.label}
            </button>
          );
        })}
      </div>

      {/* Monday rotation */}
      {view === "monday" ? (
        <div className="flex flex-wrap gap-2 mb-8">
          {MONDAY_ROTATION.map((t, i) => {
            const cfg = TABS.find((x) => x.type === t);
            const current = i === thisWeekIndex;
            return (
              <div
                key={t}
                className="px-3 py-1.5 rounded-md border text-xs font-mono"
                style={{
                  borderColor: current ? cfg?.color : "#1e1e2a",
                  color: current ? cfg?.color : "#5a5a64",
                  background: current ? `${cfg?.color}14` : "transparent",
                }}
              >
                Wk {i + 1} · {cfg?.label}
                {current && " · this week"}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="mb-8" />
      )}

      {/* Schedule tag + spirit */}
      <div className="mb-6">
        <div className="flex items-center gap-3 mb-2">
          <Badge variant={tab.badge}>{tab.label}</Badge>
          <span className="text-xs font-mono text-[#5a5a64] uppercase tracking-widest">
            {tab.schedule}
          </span>
        </div>
        <p className="text-sm text-[#8a8a94] max-w-2xl leading-relaxed">
          {tab.spirit}
        </p>
      </div>

      {/* Content */}
      {loading ? (
        <LoadingState />
      ) : error ? (
        <EmptyState title="Something went wrong" body={error} />
      ) : !brief ? (
        <EmptyState
          title="No brief yet"
          body={
            view === "monday"
              ? `No Monday article brief yet. This week's format is ${tab.label}; it generates Monday morning.`
              : `The ${tab.label} brief hasn't been generated yet. It will appear here after the next scheduled run.`
          }
        />
      ) : (
        <BriefView
          brief={brief}
          tab={tab}
          onExpand={openExpand}
          selectable={selectable}
          selectedPlays={selectedPlays}
          onTogglePlay={togglePlay}
          onReframe={handleReframe}
          onClearSelection={() => setSelectedPlays(new Set())}
        />
      )}

      {/* Expand modal */}
      <Modal
        open={expandedPlay != null}
        onClose={closeExpand}
        title={expandedPlay ? `${expandedPlay.playerName} — Deep Read` : ""}
      >
        {expansionLoading ? (
          <div className="py-8 text-center font-mono text-sm text-[#5a5a64] animate-pulse">
            Claude is writing…
          </div>
        ) : expansionError ? (
          <div className="py-4 font-mono text-sm text-red-400">
            {expansionError}
          </div>
        ) : (
          <div className="prose prose-invert prose-sm max-w-none max-h-[60vh] overflow-y-auto [&>p]:my-2 [&>ul]:my-2 [&>ol]:my-2 [&>h1]:mt-4 [&>h1]:mb-2 [&>h2]:mt-3 [&>h2]:mb-1 [&>h3]:mt-3 [&>h3]:mb-1 [&>blockquote]:my-2">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {expansionText}
            </ReactMarkdown>
          </div>
        )}
      </Modal>

      {/* Reframe modal */}
      <Modal
        open={reframeOpen}
        onClose={closeReframe}
        title={`Mix Tape Reframe — ${selectedPlays.size} Tracks`}
        size="lg"
      >
        {reframeLoading ? (
          <div className="py-8 text-center font-mono text-sm text-[#5a5a64] animate-pulse">
            Claude is writing…
          </div>
        ) : reframeError ? (
          <div className="py-4 font-mono text-sm text-red-400">
            {reframeError}
          </div>
        ) : (
          <div>
            <div className="prose prose-invert prose-sm max-w-none max-h-[60vh] overflow-y-auto [&>p]:my-2 [&>ul]:my-2 [&>ol]:my-2 [&>h1]:mt-4 [&>h1]:mb-2 [&>h2]:mt-3 [&>h2]:mb-1 [&>h3]:mt-3 [&>h3]:mb-1 [&>blockquote]:my-2">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {reframeText}
              </ReactMarkdown>
            </div>
            {reframeText && (
              <button
                onClick={() => navigator.clipboard.writeText(reframeText)}
                className="mt-4 text-xs font-mono text-[#5a5a64] hover:text-[#e8e6e3] transition-colors cursor-pointer"
              >
                Copy to clipboard
              </button>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Briefs regenerate weekly per type; older than this means a cron run was missed. */
const STALE_AFTER_DAYS = 8;

// ── Sub-components ──────────────────────────────────────────────────────────

function LoadingState() {
  return (
    <div className="space-y-4">
      <div className="h-24 bg-[#111118] border border-[#1e1e2a] rounded-xl animate-pulse" />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-32 bg-[#111118] border border-[#1e1e2a] rounded-xl animate-pulse"
          />
        ))}
      </div>
    </div>
  );
}

function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="border border-[#1e1e2a] bg-[#111118] rounded-xl p-10 text-center">
      <div className="font-mono text-[#e8e6e3] text-sm mb-2">{title}</div>
      <p className="text-sm text-[#5a5a64] font-mono max-w-md mx-auto">
        {body}
      </p>
    </div>
  );
}

function BriefView({
  brief,
  tab,
  onExpand,
  selectable,
  selectedPlays,
  onTogglePlay,
  onReframe,
  onClearSelection,
}: {
  brief: BriefDoc;
  tab: BriefTab;
  onExpand: (play: ValuePlay) => void;
  selectable: boolean;
  selectedPlays: Set<number>;
  onTogglePlay: (playerId: number) => void;
  onReframe: () => void;
  onClearSelection: () => void;
}) {
  const [now] = useState(() => Date.now());
  const generatedDate = brief.generatedAt.toDate();
  const generatedLabel = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(generatedDate);

  // The brief covers the 7 days of game logs before it was generated.
  const etDate = (d: Date, opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", ...opts }).format(d);
  const preparedFor = etDate(generatedDate, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  const windowStart = new Date(generatedDate.getTime() - 7 * DAY_MS);
  const statsWindow = `${etDate(windowStart, { month: "short", day: "numeric" })} – ${etDate(generatedDate, { month: "short", day: "numeric" })}`;
  const season = seasonLabel(seasonForDate(generatedDate));
  const ageDays = Math.floor((now - generatedDate.getTime()) / DAY_MS);
  const stale = ageDays >= STALE_AFTER_DAYS;

  return (
    <div className="space-y-8">
      {/* Prepared-for header */}
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#1e1e2a] pb-4">
        <div>
          <div
            className="text-[10px] font-mono uppercase tracking-widest mb-1"
            style={{ color: tab.color }}
          >
            Prepared for
          </div>
          <div className="font-mono font-bold text-xl text-[#e8e6e3]">{preparedFor}</div>
          <div className="text-xs font-mono text-[#5a5a64] mt-1">
            {season} season · Stats from {statsWindow}
          </div>
        </div>
        {stale && (
          <span className="text-xs font-mono px-2.5 py-1 rounded-md border border-[#f87171]/40 bg-[#f87171]/10 text-[#f87171]">
            {ageDays} days old — newer brief not generated
          </span>
        )}
      </div>

      {/* Narrative hook */}
      <section
        className="rounded-xl p-6 border"
        style={{
          borderColor: `${tab.color}4D`,
          background: `linear-gradient(to bottom right, ${tab.color}0D, transparent)`,
        }}
      >
        <div
          className="text-xs font-mono uppercase tracking-widest mb-3"
          style={{ color: tab.color }}
        >
          Narrative hook
        </div>
        <p className="text-lg text-[#e8e6e3] leading-relaxed">
          {brief.content.narrativeHook}
        </p>
        <div className="text-xs font-mono text-[#5a5a64] mt-4">
          Generated {generatedLabel} ET
        </div>
      </section>

      {/* Items */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-mono font-bold text-sm text-[#e8e6e3] uppercase tracking-widest">
            {tab.playsLabel}
          </h2>
          {selectable && (
            <span className="text-xs font-mono text-[#5a5a64]">
              Select 3-5 tracks to reframe
            </span>
          )}
        </div>

        {brief.content.radioSegments && brief.content.radioSegments.length > 0 ? (
          <RadioRundown segments={brief.content.radioSegments} tab={tab} />
        ) : brief.content.residueItems && brief.content.residueItems.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {brief.content.residueItems.map((item, i) => (
              <ResidueCard key={`${item.subject}-${i}`} item={item} tab={tab} />
            ))}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {brief.content.topValuePlays.map((play, i) => (
                <PlayCard
                  key={`${play.playerId}-${i}`}
                  play={play}
                  tab={tab}
                  onExpand={() => onExpand(play)}
                  selectable={selectable}
                  selected={selectedPlays.has(play.playerId)}
                  onToggle={() => onTogglePlay(play.playerId)}
                />
              ))}
            </div>
            {selectable && selectedPlays.size > 0 && (
              <div className="sticky bottom-0 mt-4 p-4 bg-[#111118] border border-[#1e1e2a] rounded-xl flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span className="text-sm font-mono text-[#e8e6e3]">
                    {selectedPlays.size} selected
                  </span>
                  <button
                    onClick={onClearSelection}
                    className="text-xs font-mono text-[#5a5a64] hover:text-[#e8e6e3] transition-colors cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
                <button
                  onClick={onReframe}
                  disabled={selectedPlays.size < 3 || selectedPlays.size > 5}
                  className="px-4 py-2 text-sm font-mono font-bold rounded-lg transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed text-[#0a0a0f]"
                  style={{ backgroundColor: tab.color }}
                >
                  Reframe Selected
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {/* Data anomalies */}
      {brief.content.dataAnomalies.length > 0 && (
        <section>
          <h2 className="font-mono font-bold text-sm text-[#e8e6e3] uppercase tracking-widest mb-3">
            Data Anomalies
          </h2>
          <ul className="border border-[#1e1e2a] bg-[#111118] rounded-xl divide-y divide-[#1e1e2a]">
            {brief.content.dataAnomalies.map((item, i) => (
              <li
                key={i}
                className="px-4 py-3 text-sm text-[#e8e6e3] font-mono flex gap-3"
              >
                <span style={{ color: tab.color }}>▸</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Tweetable blurbs */}
      {brief.content.tweetableBlurbs?.length > 0 && (
        <section>
          <h2 className="font-mono font-bold text-sm text-[#e8e6e3] uppercase tracking-widest mb-3">
            Tweetable Blurbs
          </h2>
          <div className="space-y-2">
            {brief.content.tweetableBlurbs.map((blurb, i) => (
              <div
                key={i}
                className="border border-[#1e1e2a] bg-[#111118] rounded-xl p-4 flex items-start gap-3 group"
              >
                <span
                  className="text-xs font-mono font-bold mt-0.5 shrink-0"
                  style={{ color: tab.color }}
                >
                  {i + 1}.
                </span>
                <p className="text-sm text-[#e8e6e3] leading-relaxed flex-1">
                  {blurb}
                </p>
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(blurb);
                  }}
                  className="text-xs font-mono text-[#5a5a64] hover:text-[#e8e6e3] transition-colors opacity-0 group-hover:opacity-100 shrink-0 cursor-pointer"
                >
                  Copy
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Injury context */}
      <section>
        <h2 className="font-mono font-bold text-sm text-[#e8e6e3] uppercase tracking-widest mb-3">
          Injury Context
        </h2>
        <div className="border border-[#1e1e2a] bg-[#111118] rounded-xl p-5">
          <p className="text-sm text-[#e8e6e3] leading-relaxed">
            {brief.content.injuryContext}
          </p>
        </div>
      </section>
    </div>
  );
}

function PlayCard({
  play,
  tab,
  onExpand,
  selectable,
  selected,
  onToggle,
}: {
  play: ValuePlay;
  tab: BriefTab;
  onExpand: () => void;
  selectable?: boolean;
  selected?: boolean;
  onToggle?: () => void;
}) {
  return (
    <div
      className={`border rounded-xl p-5 flex flex-col gap-3 transition-all ${
        selected
          ? "bg-[#111118] ring-1"
          : "border-[#1e1e2a] bg-[#111118]"
      } ${selectable ? "cursor-pointer" : ""}`}
      style={{
        borderColor: selected ? `${tab.color}99` : "#1e1e2a",
        boxShadow: selected ? `0 0 0 1px ${tab.color}33` : undefined,
      }}
      onClick={selectable ? onToggle : undefined}
      onMouseEnter={(e) => {
        if (!selected) e.currentTarget.style.borderColor = `${tab.color}66`;
      }}
      onMouseLeave={(e) => {
        if (!selected) e.currentTarget.style.borderColor = "#1e1e2a";
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          {selectable && (
            <div
              className="mt-1 w-4 h-4 rounded border flex-shrink-0 flex items-center justify-center text-xs transition-colors"
              style={{
                borderColor: selected ? tab.color : "#5a5a64",
                backgroundColor: selected ? tab.color : "transparent",
                color: selected ? "#0a0a0f" : "transparent",
              }}
            >
              {selected ? "✓" : ""}
            </div>
          )}
          <div>
            <div className="font-mono font-bold text-[#e8e6e3]">
              {play.playerName}
            </div>
            <div className="font-mono text-xs text-[#5a5a64] uppercase tracking-widest">
              {play.team}
            </div>
          </div>
        </div>
        <Badge variant={tab.badge}>{play.pra.toFixed(1)} PRA</Badge>
      </div>

      <div className="flex items-center gap-4 text-xs font-mono">
        <div>
          <div className="text-[#5a5a64] uppercase tracking-widest">Cap %</div>
          <div className="text-[#e8e6e3]">{formatPct(play.capPct)}</div>
        </div>
        <div>
          <div className="text-[#5a5a64] uppercase tracking-widest">Salary</div>
          <div className="text-[#e8e6e3]">{formatSalary(play.salary)}</div>
        </div>
      </div>

      {play.contextNote && (
        <p className="text-xs text-[#8a8a94] leading-relaxed">
          {play.contextNote}
        </p>
      )}

      <Button
        variant="secondary"
        size="sm"
        className="mt-auto"
        onClick={(e: React.MouseEvent) => {
          e.stopPropagation();
          onExpand();
        }}
      >
        Expand this angle →
      </Button>
    </div>
  );
}

const SEGMENT_LABEL: Record<RadioSegment["kind"], string> = {
  cold_open: "Cold Open",
  segment: "Segment",
  hot_take: "Hot Take",
  closer: "Closer",
};

function RadioRundown({ segments, tab }: { segments: RadioSegment[]; tab: BriefTab }) {
  const total = segments.reduce((sum, s) => sum + (s.minutes ?? 0), 0);
  let segmentNo = 0;
  return (
    <div className="space-y-3">
      {total > 0 && (
        <div className="text-xs font-mono text-[#5a5a64]">~{total} min total</div>
      )}
      {segments.map((seg, i) => {
        const label =
          seg.kind === "segment" ? `Segment ${++segmentNo}` : SEGMENT_LABEL[seg.kind];
        return (
          <div key={i} className="border border-[#1e1e2a] bg-[#111118] rounded-xl p-5">
            <div className="flex items-baseline justify-between gap-3 mb-2">
              <div
                className="text-[10px] font-mono uppercase tracking-widest"
                style={{ color: seg.kind === "hot_take" ? "#f97316" : tab.color }}
              >
                {label}
              </div>
              {seg.minutes != null && (
                <span className="text-xs font-mono text-[#5a5a64]">{seg.minutes} min</span>
              )}
            </div>
            <h3 className="font-mono font-bold text-[#e8e6e3] mb-3">{seg.title}</h3>
            {seg.talkingPoints.length > 0 && (
              <ul className="space-y-1.5 mb-3">
                {seg.talkingPoints.map((pt, j) => (
                  <li key={j} className="text-sm text-[#c8c6c3] leading-relaxed flex gap-2">
                    <span style={{ color: tab.color }}>▸</span>
                    <span>{pt}</span>
                  </li>
                ))}
              </ul>
            )}
            {seg.keyStats.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {seg.keyStats.map((st, j) => (
                  <span
                    key={j}
                    className="text-xs font-mono px-2 py-1 rounded-md bg-[#0a0a0f] border border-[#1e1e2a] text-[#e8e6e3]"
                  >
                    {st}
                  </span>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

const CATEGORY_STYLE: Record<string, { label: string; color: string }> = {
  player: { label: "Player", color: "#10b981" },
  team: { label: "Team", color: "#3b82f6" },
  coaching: { label: "Coaching", color: "#f97316" },
  trend: { label: "Trend", color: "#a855f7" },
  league: { label: "League", color: "#fbbf24" },
};

function ResidueCard({ item, tab }: { item: ResidueItem; tab: BriefTab }) {
  const cat = CATEGORY_STYLE[item.category] ?? CATEGORY_STYLE.trend;

  return (
    <div
      className="border border-[#1e1e2a] bg-[#111118] rounded-xl p-5 flex flex-col gap-3 transition-colors"
      onMouseEnter={(e) =>
        (e.currentTarget.style.borderColor = `${tab.color}66`)
      }
      onMouseLeave={(e) => (e.currentTarget.style.borderColor = "#1e1e2a")}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="font-mono font-bold text-[#e8e6e3] leading-snug">
            {item.title}
          </div>
          <div className="font-mono text-xs text-[#5a5a64] uppercase tracking-widest mt-1">
            {item.subject}
            {item.team && ` · ${item.team}`}
          </div>
        </div>
        <span
          className="shrink-0 px-2 py-0.5 text-[10px] font-mono font-bold uppercase tracking-widest rounded"
          style={{
            color: cat.color,
            backgroundColor: `${cat.color}15`,
            border: `1px solid ${cat.color}30`,
          }}
        >
          {cat.label}
        </span>
      </div>

      {item.dataPoint && (
        <div
          className="text-sm font-mono font-bold"
          style={{ color: tab.color }}
        >
          {item.dataPoint}
        </div>
      )}

      <p className="text-xs text-[#8a8a94] leading-relaxed">
        {item.contextNote}
      </p>
    </div>
  );
}
