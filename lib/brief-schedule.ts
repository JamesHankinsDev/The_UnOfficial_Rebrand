import type { BriefArticleType, BriefDay } from './firestore'

/**
 * Writers' cadence:
 *   Monday — one article, rotating through a 4-week cycle.
 *   Friday — the Radio Show rundown.
 *
 * Safe to import from both server and client code.
 */

/** Monday article rotation, in cycle order (week 1 → week 4). */
export const MONDAY_ROTATION: readonly BriefArticleType[] = [
  'value_meal',
  'trajectory_twins',
  'ad_hoc',
  'picks_pops_rolls',
]

/** Formats that no longer run on a schedule; kept so past briefs stay viewable. */
export const ARCHIVED_TYPES: readonly BriefArticleType[] = ['mix_tape', 'residue']

/** The Monday (ET) that starts week 1 of the rotation. */
const ROTATION_ANCHOR = '2026-11-30'

const DAY_MS = 24 * 60 * 60 * 1000

/** Calendar date + weekday for `date` in America/New_York. */
function etParts(date: Date): { ymd: string; weekday: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'long',
  }).formatToParts(date)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return {
    ymd: `${get('year')}-${get('month')}-${get('day')}`,
    weekday: get('weekday').toLowerCase(),
  }
}

/** UTC-midnight timestamp for a YYYY-MM-DD string (pure calendar arithmetic). */
function dayNumber(ymd: string): number {
  return Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) / DAY_MS
}

/** 0-based position in the 4-week Monday rotation for the ET week containing `date`. */
export function rotationIndex(date: Date = new Date()): number {
  const { ymd } = etParts(date)
  const today = dayNumber(ymd)
  const dow = new Date(today * DAY_MS).getUTCDay() // 0 = Sun
  const monday = today - ((dow + 6) % 7)
  const weeks = Math.floor((monday - dayNumber(ROTATION_ANCHOR)) / 7)
  return ((weeks % MONDAY_ROTATION.length) + MONDAY_ROTATION.length) % MONDAY_ROTATION.length
}

/** The Monday article format for the ET week containing `date`. */
export function mondayArticleType(date: Date = new Date()): BriefArticleType {
  return MONDAY_ROTATION[rotationIndex(date)]
}

/** What the cron should generate when no type is given: Radio Show on Fridays, else the week's article. */
export function defaultBriefType(date: Date = new Date()): BriefArticleType {
  return etParts(date).weekday === 'friday' ? 'radio_show' : mondayArticleType(date)
}

/** The publishing day a brief type belongs to. */
export function briefDayFor(type: BriefArticleType): BriefDay {
  if (type === 'radio_show') return 'friday'
  if (type === 'mix_tape') return 'wednesday'
  if (type === 'residue') return 'friday'
  return 'monday'
}
