import { BalldontlieAPI } from '@balldontlie/sdk'

import { CURRENT_SEASON, SALARY_CAP_USD } from './constants'

export { CURRENT_SEASON, SALARY_CAP_USD }

const BASE_URL_V1 = 'https://api.balldontlie.io/v1'
const BASE_URL_NBA = 'https://api.balldontlie.io/nba/v1'

let api: BalldontlieAPI | null = null

export function getApi(): BalldontlieAPI {
  if (api) return api

  const key = process.env.BALLDONTLIE_API_KEY
  if (!key) {
    throw new Error('BALLDONTLIE_API_KEY is not configured')
  }

  api = new BalldontlieAPI({ apiKey: key })
  return api
}

export function getApiKey(): string {
  const key = process.env.BALLDONTLIE_API_KEY
  if (!key) {
    throw new Error('BALLDONTLIE_API_KEY is not configured')
  }
  return key
}

// ── Shared team data (single cache key for all consumers) ──────────────────

export interface NBATeamInfo {
  id: number
  abbreviation: string
  city: string
  conference: string
  division: string
  full_name: string
  name: string
}

let _teamsPromise: Promise<NBATeamInfo[]> | null = null

/**
 * Fetch all NBA teams with a single shared cache key.
 * Safe to call from multiple endpoints — deduplicates in-flight requests.
 */
export async function getTeamsList(): Promise<NBATeamInfo[]> {
  // Module-level dedup on top of api-cache dedup
  if (_teamsPromise) return _teamsPromise
  const { cached, TTL } = await import('@/lib/api-cache')
  _teamsPromise = cached<NBATeamInfo[]>('nba-teams', TTL.DAY, async () => {
    const apiKey = getApiKey()
    const res = await fetch(`${BASE_URL_V1}/teams`, {
      headers: { Authorization: apiKey },
    })
    if (!res.ok) throw new Error(`Teams API returned ${res.status}`)
    const json = await res.json()
    return json.data ?? json
  })
  _teamsPromise.finally(() => { _teamsPromise = null })
  return _teamsPromise
}

/**
 * Get a Map of team_id → { abbreviation, full_name } for quick lookups.
 */
export async function getTeamsMap(): Promise<Map<number, { abbreviation: string; full_name: string }>> {
  const teams = await getTeamsList()
  const map = new Map<number, { abbreviation: string; full_name: string }>()
  for (const t of teams) map.set(t.id, { abbreviation: t.abbreviation, full_name: t.full_name })
  return map
}

// ── Weekly snapshot collector (for Phase 1 Value Meal brief) ────────────────

export interface PlayerSnapshot {
  playerId: number
  firstName: string
  lastName: string
  fullName: string
  position: string
  team: string
  games: number
  mpg: number
  ppg: number
  rpg: number
  apg: number
  pra: number
  salary: number | null
  capPct: number | null
}

interface StatRow {
  pts: number
  reb: number
  ast: number
  min: string
  player: {
    id: number
    first_name: string
    last_name: string
    position: string
    team_id: number
  }
}

interface TeamRow {
  id: number
  abbreviation: string
}

function formatDate(d: Date): string {
  return d.toISOString().split('T')[0]
}

function parseMin(min: string | null | undefined): number {
  if (!min) return 0
  const parts = min.split(':')
  if (parts.length === 2) return parseInt(parts[0], 10) + parseInt(parts[1], 10) / 60
  return parseFloat(min) || 0
}

async function fetchTeamMap(apiKey: string): Promise<Map<number, string>> {
  const res = await fetch(`${BASE_URL_V1}/teams`, {
    headers: { Authorization: apiKey },
  })
  if (!res.ok) throw new Error(`Teams API returned ${res.status}`)
  const json = await res.json()
  const teams: TeamRow[] = json.data ?? []
  const map = new Map<number, string>()
  for (const t of teams) map.set(t.id, t.abbreviation)
  return map
}

async function fetchStatsRange(
  apiKey: string,
  startDate: string,
  endDate: string,
  season: number,
): Promise<StatRow[]> {
  const all: StatRow[] = []
  let cursor: number | null = null
  do {
    const url = new URL(`${BASE_URL_V1}/stats`)
    url.searchParams.set('seasons[]', String(season))
    url.searchParams.set('start_date', startDate)
    url.searchParams.set('end_date', endDate)
    url.searchParams.set('per_page', '100')
    if (cursor != null) url.searchParams.set('cursor', String(cursor))
    const res = await fetch(url.toString(), { headers: { Authorization: apiKey } })
    if (!res.ok) throw new Error(`Stats API returned ${res.status}`)
    const json = await res.json()
    all.push(...((json.data ?? []) as StatRow[]))
    cursor = json.meta?.next_cursor ?? null
  } while (cursor != null)
  return all
}

async function fetchPlayerSalary(
  apiKey: string,
  playerId: number,
  season: number,
): Promise<number | null> {
  try {
    const res = await fetch(
      `${BASE_URL_NBA}/contracts/players?player_id=${playerId}&per_page=100`,
      { headers: { Authorization: apiKey } },
    )
    if (!res.ok) return null
    const json = await res.json()
    const records: Array<Record<string, number>> = json.data ?? []
    if (!records.length) return null
    const current = records.find((r) => r.season === season) ?? records[records.length - 1]
    return (current.base_salary ?? current.cap_hit ?? null) as number | null
  } catch {
    return null
  }
}

interface WeeklySnapshotOptions {
  /** Minimum games played in the window to qualify. Default 3. */
  minGames?: number
  /** Minimum minutes per game to qualify. Default 15. */
  minMpg?: number
  /** How many top players (by PRA) to enrich with contract data. Default 20. */
  topN?: number
  /** Days of history to pull. Default 7. */
  days?: number
  /** Season. Default CURRENT_SEASON. */
  season?: number
}

/**
 * Fetches per-player stats over the last N days and returns a ranked snapshot
 * with PRA and CAP% for the top N players. Used to seed the Value Meal brief.
 */
export async function getWeeklyPlayerSnapshots(
  opts: WeeklySnapshotOptions = {},
): Promise<PlayerSnapshot[]> {
  const {
    minGames = 3,
    minMpg = 15,
    topN = 20,
    days = 7,
    season = CURRENT_SEASON,
  } = opts

  const apiKey = getApiKey()
  const end = new Date()
  const start = new Date()
  start.setDate(start.getDate() - days)

  const [stats, teamMap] = await Promise.all([
    fetchStatsRange(apiKey, formatDate(start), formatDate(end), season),
    fetchTeamMap(apiKey),
  ])

  interface Agg {
    player: StatRow['player']
    games: number
    totalMin: number
    totalPts: number
    totalReb: number
    totalAst: number
  }

  const byPlayer = new Map<number, Agg>()
  for (const s of stats) {
    const pid = s.player.id
    const min = parseMin(s.min)
    const existing = byPlayer.get(pid)
    if (existing) {
      existing.games++
      existing.totalMin += min
      existing.totalPts += s.pts ?? 0
      existing.totalReb += s.reb ?? 0
      existing.totalAst += s.ast ?? 0
    } else {
      byPlayer.set(pid, {
        player: s.player,
        games: 1,
        totalMin: min,
        totalPts: s.pts ?? 0,
        totalReb: s.reb ?? 0,
        totalAst: s.ast ?? 0,
      })
    }
  }

  const ranked: PlayerSnapshot[] = []
  for (const [pid, agg] of byPlayer) {
    if (agg.games < minGames) continue
    const mpg = agg.totalMin / agg.games
    if (mpg < minMpg) continue
    const ppg = agg.totalPts / agg.games
    const rpg = agg.totalReb / agg.games
    const apg = agg.totalAst / agg.games
    const pra = ppg + rpg + apg
    ranked.push({
      playerId: pid,
      firstName: agg.player.first_name,
      lastName: agg.player.last_name,
      fullName: `${agg.player.first_name} ${agg.player.last_name}`,
      position: agg.player.position,
      team: teamMap.get(agg.player.team_id) ?? '—',
      games: agg.games,
      mpg: Math.round(mpg * 10) / 10,
      ppg: Math.round(ppg * 10) / 10,
      rpg: Math.round(rpg * 10) / 10,
      apg: Math.round(apg * 10) / 10,
      pra: Math.round(pra * 10) / 10,
      salary: null,
      capPct: null,
    })
  }

  ranked.sort((a, b) => b.pra - a.pra)
  const topSlice = ranked.slice(0, topN)

  // Enrich top slice with contract data in parallel.
  const salaries = await Promise.all(
    topSlice.map((p) => fetchPlayerSalary(apiKey, p.playerId, season)),
  )
  for (let i = 0; i < topSlice.length; i++) {
    const salary = salaries[i]
    topSlice[i].salary = salary
    topSlice[i].capPct = salary != null ? salary / SALARY_CAP_USD : null
  }

  return topSlice
}

// ── Weekly league context (team results over the last N days) ───────────────

export interface TeamWeek {
  team: string
  wins: number
  losses: number
  ptsFor: number
  ptsAgainst: number
  /** Average point margin per game in the window. */
  avgMargin: number
}

export interface NotableGame {
  date: string
  winner: string
  loser: string
  score: string
  margin: number
  overtime: boolean
}

export interface LeagueWeekContext {
  startDate: string
  endDate: string
  gamesPlayed: number
  teams: TeamWeek[]
  blowouts: NotableGame[]
  closeGames: NotableGame[]
}

/**
 * Every final game in the last N days, rolled up into per-team records and
 * the week's most lopsided and closest results. Gives the brief generators a
 * league-wide view beyond individual player lines.
 */
export async function getWeeklyLeagueContext(days = 7): Promise<LeagueWeekContext> {
  const end = new Date()
  const start = new Date()
  start.setDate(start.getDate() - days)
  const startDate = formatDate(start)
  const endDate = formatDate(end)

  const api = getApi()
  const games: Awaited<ReturnType<typeof api.nba.getGames>>['data'] = []
  let cursor: number | undefined
  for (let i = 0; i < 10; i++) {
    const res = await api.nba.getGames({ start_date: startDate, end_date: endDate, per_page: 100, cursor })
    games.push(...(res.data ?? []))
    const next = (res.meta as { next_cursor?: number } | undefined)?.next_cursor
    if (next == null) break
    cursor = next
  }

  const finals = games.filter((g) => g.status === 'Final')
  const byTeam = new Map<string, TeamWeek>()
  const notable: NotableGame[] = []

  for (const g of finals) {
    const home = g.home_team.abbreviation
    const away = g.visitor_team.abbreviation
    const hs = g.home_team_score
    const vs = g.visitor_team_score
    for (const [team, pf, pa] of [
      [home, hs, vs],
      [away, vs, hs],
    ] as const) {
      const t = byTeam.get(team) ?? { team, wins: 0, losses: 0, ptsFor: 0, ptsAgainst: 0, avgMargin: 0 }
      if (pf > pa) t.wins++
      else t.losses++
      t.ptsFor += pf
      t.ptsAgainst += pa
      byTeam.set(team, t)
    }
    const homeWon = hs > vs
    notable.push({
      date: g.date.slice(0, 10),
      winner: homeWon ? home : away,
      loser: homeWon ? away : home,
      score: homeWon ? `${hs}-${vs}` : `${vs}-${hs}`,
      margin: Math.abs(hs - vs),
      overtime: (g.period ?? 4) > 4,
    })
  }

  const teams = Array.from(byTeam.values())
    .map((t) => {
      const gp = t.wins + t.losses
      return { ...t, avgMargin: gp ? Math.round(((t.ptsFor - t.ptsAgainst) / gp) * 10) / 10 : 0 }
    })
    .sort((a, b) => b.wins - a.wins || b.avgMargin - a.avgMargin)

  const byMargin = [...notable].sort((a, b) => b.margin - a.margin)
  return {
    startDate,
    endDate,
    gamesPlayed: finals.length,
    teams,
    blowouts: byMargin.slice(0, 5),
    closeGames: [...notable]
      .sort((a, b) => Number(b.overtime) - Number(a.overtime) || a.margin - b.margin)
      .slice(0, 6),
  }
}

// ── Draft years ──────────────────────────────────────────────────────────────
//
// BallDontLie's /leaders and /stats rows already embed draft_year on each
// player, so callers should use that first. This lookup is only for rows that
// lack it (e.g. game logs read from Firestore). One daily-cached map of every
// active player covers almost everything in ~5 requests/day; the rare
// inactive player (older seasons) is fetched once and memoized in-process.

const missingDraftYears = new Map<number, number | null>()

async function getActiveDraftYears(): Promise<Record<string, number | null>> {
  const { cached, TTL } = await import('@/lib/api-cache')
  return cached<Record<string, number | null>>('active-player-draft-years-v1', TTL.DAY, async () => {
    const apiKey = getApiKey()
    const out: Record<string, number | null> = {}
    let cursor: number | null = null
    for (let page = 0; page < 20; page++) {
      const url = new URL(`${BASE_URL_V1}/players/active`)
      url.searchParams.set('per_page', '100')
      if (cursor != null) url.searchParams.set('cursor', String(cursor))
      const res = await fetch(url.toString(), { headers: { Authorization: apiKey } })
      if (!res.ok) throw new Error(`Active players API returned ${res.status}`)
      const json = await res.json()
      for (const p of (json.data ?? []) as { id: number; draft_year: number | null }[]) {
        out[p.id] = p.draft_year ?? null
      }
      cursor = json.meta?.next_cursor ?? null
      if (cursor == null) break
    }
    return out
  })
}

/** draft_year for each requested player id (null = undrafted). */
export async function getDraftYears(playerIds: number[]): Promise<Map<number, number | null>> {
  const result = new Map<number, number | null>()
  if (playerIds.length === 0) return result

  const active = await getActiveDraftYears().catch(() => ({}) as Record<string, number | null>)
  const missing: number[] = []
  for (const id of playerIds) {
    if (id in active) result.set(id, active[id])
    else if (missingDraftYears.has(id)) result.set(id, missingDraftYears.get(id) ?? null)
    else missing.push(id)
  }

  if (missing.length > 0) {
    const apiKey = getApiKey()
    for (let i = 0; i < missing.length; i += 100) {
      const batch = missing.slice(i, i + 100)
      const url = new URL(`${BASE_URL_V1}/players`)
      for (const id of batch) url.searchParams.append('player_ids[]', String(id))
      url.searchParams.set('per_page', '100')
      const res = await fetch(url.toString(), { headers: { Authorization: apiKey } })
      if (!res.ok) continue
      const json = await res.json()
      for (const p of (json.data ?? []) as { id: number; draft_year: number | null }[]) {
        missingDraftYears.set(p.id, p.draft_year ?? null)
        result.set(p.id, p.draft_year ?? null)
      }
    }
  }
  return result
}
