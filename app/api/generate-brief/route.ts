import { NextResponse } from 'next/server'
import {
  getWeeklyPlayerSnapshots,
  getWeeklyLeagueContext,
  type LeagueWeekContext,
  type PlayerSnapshot,
} from '@/lib/balldontlie'
import { generateValueMealBrief } from '@/lib/generators/valueMealBrief'
import { generateMixTapeBrief } from '@/lib/generators/mixTapeBrief'
import { generateResidueBrief } from '@/lib/generators/residueBrief'
import { generatePicksPopsBrief } from '@/lib/generators/picksPopsBrief'
import { generateTrajectoryTwinsBrief } from '@/lib/generators/trajectoryTwinsBrief'
import { generateAdHocBrief } from '@/lib/generators/adHocBrief'
import { generateRadioShowBrief } from '@/lib/generators/radioShowBrief'
import { saveBrief } from '@/lib/briefs-server'
import { briefDayFor, defaultBriefType } from '@/lib/brief-schedule'
import type { BriefArticleType, BriefContent } from '@/lib/firestore'

export const runtime = 'nodejs'
// Claude + web search + contract fetches can exceed the default 10s limit.
export const maxDuration = 300

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const header = request.headers.get('authorization')
  return header === `Bearer ${secret}`
}

type Generator = (snapshots: PlayerSnapshot[], league?: LeagueWeekContext) => Promise<BriefContent>

// Scheduled: Monday rotation (value_meal → trajectory_twins → ad_hoc →
// picks_pops_rolls) and Friday radio_show — see lib/brief-schedule.ts.
// mix_tape and residue are archived but can still be run by hand with ?type=.
const GENERATORS: Record<BriefArticleType, Generator> = {
  value_meal: generateValueMealBrief,
  trajectory_twins: generateTrajectoryTwinsBrief,
  ad_hoc: generateAdHocBrief,
  picks_pops_rolls: generatePicksPopsBrief,
  radio_show: generateRadioShowBrief,
  mix_tape: generateMixTapeBrief,
  residue: generateResidueBrief,
}

/** Formats whose prompts use the league-wide team context. */
const NEEDS_LEAGUE = new Set<BriefArticleType>(['trajectory_twins', 'ad_hoc', 'radio_show'])

async function handleGenerate(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const { searchParams } = new URL(request.url)
    const typeParam = searchParams.get('type') as BriefArticleType | null
    const articleType: BriefArticleType =
      typeParam && typeParam in GENERATORS ? typeParam : defaultBriefType()

    const snapshots = await getWeeklyPlayerSnapshots()
    if (snapshots.length === 0) {
      return NextResponse.json(
        { error: 'No player snapshots available — nothing to brief' },
        { status: 500 },
      )
    }

    const league = NEEDS_LEAGUE.has(articleType) ? await getWeeklyLeagueContext() : undefined

    const generate = GENERATORS[articleType]
    const content = await generate(snapshots, league)
    const id = await saveBrief({
      day: briefDayFor(articleType),
      articleType,
      content,
    })

    return NextResponse.json({ ok: true, id, articleType, playerCount: snapshots.length })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[generate-brief] failed:', message)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

export async function POST(request: Request) {
  return handleGenerate(request)
}

export async function GET(request: Request) {
  return handleGenerate(request)
}
