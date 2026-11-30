'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  collection,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { useBoxScore } from '@/components/box-score/BoxScoreContext'
import { formatGameStatus, isGameLive, localDateString, parseLocalDate } from '@/lib/utils'

interface GameDoc {
  gameId: number
  gameDate: string
  season: number
  postseason: boolean
  status: string
  period: number
  time: string | null
  homeTeam: { id: number; abbr: string; fullName: string }
  visitorTeam: { id: number; abbr: string; fullName: string }
  homeScore: number
  visitorScore: number
}

/** BallDontLie /games row, as returned by /api/nba/games. */
interface RawGame {
  id: number
  date: string
  season: number
  postseason: boolean
  status: string | null
  period: number | null
  time: string | null
  home_team: { id: number; abbreviation: string; full_name: string }
  visitor_team: { id: number; abbreviation: string; full_name: string }
  home_team_score: number | null
  visitor_team_score: number | null
}

// Mirrors backend/src/sinks/games.ts so REST and Firestore rows are interchangeable.
function rawToDoc(raw: RawGame): GameDoc {
  return {
    gameId: raw.id,
    gameDate: raw.date.slice(0, 10),
    season: raw.season,
    postseason: raw.postseason,
    status: raw.status ?? '',
    period: raw.period ?? 0,
    time: raw.time,
    homeTeam: { id: raw.home_team.id, abbr: raw.home_team.abbreviation, fullName: raw.home_team.full_name },
    visitorTeam: { id: raw.visitor_team.id, abbr: raw.visitor_team.abbreviation, fullName: raw.visitor_team.full_name },
    homeScore: raw.home_team_score ?? 0,
    visitorScore: raw.visitor_team_score ?? 0,
  }
}

const WINDOW_DAYS = 7
const REFRESH_MS = 60_000

/** Rolling 7-day window ending today; each offset step moves it back 7 days. */
function windowRange(offset: number): { start: Date; end: Date } {
  const end = new Date()
  end.setHours(0, 0, 0, 0)
  end.setDate(end.getDate() - offset * WINDOW_DAYS)
  const start = new Date(end)
  start.setDate(end.getDate() - (WINDOW_DAYS - 1))
  return { start, end }
}

function formatRangeLabel(start: Date, end: Date): string {
  const sameMonth = start.getMonth() === end.getMonth()
  const m = start.toLocaleDateString('en-US', { month: 'short' })
  const e = end.toLocaleDateString('en-US', { month: 'short' })
  if (sameMonth) return `${m} ${start.getDate()}–${end.getDate()}`
  return `${m} ${start.getDate()} – ${e} ${end.getDate()}`
}

function formatDayHeader(date: Date, isToday: boolean, isYesterday: boolean): string {
  if (isToday) return 'Today'
  if (isYesterday) return 'Yesterday'
  return date.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })
}

export function ScoresDrawer() {
  const [open, setOpen] = useState(false)
  const [offset, setOffset] = useState(0)
  const [restGames, setRestGames] = useState<GameDoc[]>([])
  const [liveGames, setLiveGames] = useState<GameDoc[]>([])
  const [loading, setLoading] = useState(true)

  const { start, end } = useMemo(() => windowRange(offset), [offset])
  const startDate = useMemo(() => localDateString(start), [start])
  const endDate = useMemo(() => localDateString(end), [end])
  const today = useMemo(() => localDateString(new Date()), [])
  const yesterday = useMemo(() => {
    const d = new Date()
    d.setDate(d.getDate() - 1)
    return localDateString(d)
  }, [])

  // Baseline: BallDontLie via our cached API route. Works even when the
  // Railway poller isn't writing to Firestore. Refreshes while the window
  // includes today so in-progress scores keep moving.
  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const res = await fetch(`/api/nba/games?start=${startDate}&end=${endDate}`)
        if (!res.ok) throw new Error(`games ${res.status}`)
        const rows = (await res.json()) as RawGame[]
        if (!cancelled) setRestGames(rows.map(rawToDoc))
      } catch (err) {
        console.warn('[scores] fetch error:', err)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    setLoading(true)
    setRestGames([])
    load()
    const timer = offset === 0 ? setInterval(load, REFRESH_MS) : undefined
    return () => {
      cancelled = true
      if (timer) clearInterval(timer)
    }
  }, [startDate, endDate, offset])

  // Live layer: Firestore docs written by the Railway poller, when it's
  // running. These override REST rows for the same game.
  useEffect(() => {
    setLiveGames([])
    const q = query(
      collection(db, 'games'),
      where('gameDate', '>=', startDate),
      where('gameDate', '<=', endDate),
      orderBy('gameDate'),
    )
    const unsub = onSnapshot(
      q,
      (snap) => setLiveGames(snap.docs.map((doc) => doc.data() as GameDoc)),
      (err) => console.warn('[scores] snapshot error:', err),
    )
    return unsub
  }, [startDate, endDate])

  const games = useMemo(() => {
    const merged = new Map<number, GameDoc>()
    for (const g of restGames) merged.set(g.gameId, g)
    for (const g of liveGames) merged.set(g.gameId, g)
    return Array.from(merged.values())
  }, [restGames, liveGames])

  const liveCount = games.filter((g) => isGameLive(g.status)).length

  // Group by gameDate, newest day first; every day renders even when empty.
  const byDay = useMemo(() => {
    const groups = new Map<string, GameDoc[]>()
    for (const g of games) {
      const list = groups.get(g.gameDate) ?? []
      list.push(g)
      groups.set(g.gameDate, list)
    }
    const days: { dateStr: string; date: Date; games: GameDoc[] }[] = []
    for (let i = 0; i < WINDOW_DAYS; i++) {
      const d = new Date(end)
      d.setDate(end.getDate() - i)
      const dateStr = localDateString(d)
      days.push({ dateStr, date: d, games: groups.get(dateStr) ?? [] })
    }
    return days
  }, [games, end])

  const windowLabel = offset === 0 ? 'Last 7 Days' : formatRangeLabel(start, end)

  return (
    <>
      <button
        onClick={() => setOpen((o) => !o)}
        className="fixed right-0 top-1/2 -translate-y-1/2 z-50 bg-[#111118] border border-r-0 border-[#1e1e2a] rounded-l-lg px-1.5 py-4 flex flex-col items-center gap-1.5 hover:bg-[#1e1e2a] transition-colors"
        style={{ writingMode: 'vertical-rl' }}
      >
        <span className="font-mono text-[10px] font-bold text-[#fbbf24] tracking-widest uppercase">
          Scores
        </span>
        {liveCount > 0 && (
          <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
        )}
      </button>

      <div
        className={`fixed top-0 right-0 h-full w-80 z-40 bg-[#0a0a0f] border-l border-[#1e1e2a] transform transition-transform duration-300 ease-in-out ${
          open ? 'translate-x-0' : 'translate-x-full pointer-events-none'
        } overflow-y-auto`}
        aria-hidden={!open}
      >
        <div className="sticky top-0 bg-[#0a0a0f] border-b border-[#1e1e2a] px-4 py-3 flex items-center justify-between z-10">
          <h2 className="font-mono text-sm font-bold text-[#e8e6e3] tracking-wide">
            Scoreboard
          </h2>
          <button
            onClick={() => setOpen(false)}
            className="font-mono text-[#5a5a64] hover:text-[#e8e6e3] text-lg transition-colors"
            aria-label="Close scoreboard"
          >
            &times;
          </button>
        </div>

        {/* 7-day window navigation */}
        <div className="sticky top-[49px] bg-[#0a0a0f] border-b border-[#1e1e2a] px-4 py-2.5 flex items-center justify-between z-10">
          <button
            onClick={() => setOffset((o) => o + 1)}
            className="font-mono text-[#8a8a94] hover:text-[#fbbf24] transition-colors text-sm px-2 py-1"
            aria-label="Previous 7 days"
          >
            ◀
          </button>
          <div className="flex flex-col items-center">
            <span className="font-mono text-[10px] text-[#5a5a64] tracking-widest uppercase">
              {windowLabel}
            </span>
            <span className="font-mono text-[9px] text-[#3a3a44]">
              {formatRangeLabel(start, end)}
            </span>
          </div>
          <button
            onClick={() => setOffset((o) => Math.max(0, o - 1))}
            disabled={offset === 0}
            className="font-mono text-[#8a8a94] hover:text-[#fbbf24] disabled:opacity-30 disabled:hover:text-[#8a8a94] transition-colors text-sm px-2 py-1"
            aria-label="Next 7 days"
          >
            ▶
          </button>
        </div>

        <div className="px-4 py-4">
          {byDay.map(({ dateStr, date, games: dayGames }) => {
            const isToday = dateStr === today
            const isYesterday = dateStr === yesterday
            return (
              <div key={dateStr} className="mb-5">
                <h3
                  className={`font-mono text-[10px] font-bold tracking-widest uppercase mb-2 ${
                    isToday ? 'text-[#fbbf24]' : 'text-[#5a5a64]'
                  }`}
                >
                  {formatDayHeader(parseLocalDate(dateStr) ?? date, isToday, isYesterday)}
                </h3>
                {dayGames.length === 0 ? (
                  <p className="font-mono text-xs text-[#3a3a44]">
                    {loading ? 'Loading…' : 'No games'}
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {dayGames.map((g) => (
                      <GameCard key={g.gameId} game={g} />
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {open && (
        <div
          className="fixed inset-0 z-30 bg-black/40"
          onClick={() => setOpen(false)}
        />
      )}
    </>
  )
}

function GameCard({ game }: { game: GameDoc }) {
  const { openBoxScore } = useBoxScore()
  const live = isGameLive(game.status)
  const final = game.status === 'Final'
  const homeWon = final && game.homeScore > game.visitorScore
  const visitorWon = final && game.visitorScore > game.homeScore
  const hasScore = game.homeScore + game.visitorScore > 0
  const clickable = final

  return (
    <div
      onClick={clickable ? () => openBoxScore(game.gameId) : undefined}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      onKeyDown={
        clickable
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                openBoxScore(game.gameId)
              }
            }
          : undefined
      }
      className={`rounded-lg border p-3 transition-colors ${
        live
          ? 'border-green-500/40 bg-green-500/5'
          : 'border-[#1e1e2a] bg-[#111118]'
      } ${clickable ? 'cursor-pointer hover:border-[#fbbf24]/40' : ''}`}
    >
      <div className="flex items-center justify-between mb-2">
        <span
          className={`font-mono text-[10px] font-bold tracking-wide ${
            live ? 'text-green-400' : 'text-[#5a5a64]'
          }`}
        >
          {live && (
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-green-400 animate-pulse mr-1.5 align-middle" />
          )}
          {formatGameStatus(game.status)}
        </span>
        {game.postseason && (
          <span className="font-mono text-[9px] tracking-widest text-[#fbbf24] uppercase">
            Playoffs
          </span>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <span
            className={`font-mono text-sm ${
              visitorWon ? 'text-[#e8e6e3] font-bold' : 'text-[#8a8a94]'
            }`}
          >
            {game.visitorTeam.abbr}
          </span>
          <span
            className={`font-mono text-sm tabular-nums ${
              visitorWon ? 'text-[#e8e6e3] font-bold' : 'text-[#8a8a94]'
            }`}
          >
            {hasScore ? game.visitorScore : '—'}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span
            className={`font-mono text-sm ${
              homeWon ? 'text-[#e8e6e3] font-bold' : 'text-[#8a8a94]'
            }`}
          >
            {game.homeTeam.abbr}
          </span>
          <span
            className={`font-mono text-sm tabular-nums ${
              homeWon ? 'text-[#e8e6e3] font-bold' : 'text-[#8a8a94]'
            }`}
          >
            {hasScore ? game.homeScore : '—'}
          </span>
        </div>
      </div>
    </div>
  )
}
