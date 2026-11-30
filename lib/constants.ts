/** 2025-26 NBA salary cap, in US dollars. */
export const SALARY_CAP_USD = 154_647_000

/** 2025-26 luxury tax threshold. */
export const LUXURY_TAX_USD = 188_931_000

/** 2025-26 first apron (hard cap for certain transactions). */
export const FIRST_APRON_USD = 196_531_000

/** 2025-26 second apron (most restrictive tier). */
export const SECOND_APRON_USD = 204_131_000

/**
 * NBA season year for a given date (2026 = the 2026-27 season).
 * A new season starts in October; before that, the previous season
 * (including its playoffs) is still "current".
 */
export function seasonForDate(date: Date = new Date()): number {
  const year = date.getUTCFullYear()
  return date.getUTCMonth() >= 9 ? year : year - 1
}

/** Current NBA season year (2026 = the 2026-27 season). Rolls over each October. */
export const CURRENT_SEASON = seasonForDate()

/** Display label for a season year, e.g. 2026 -> "2026-27". */
export function seasonLabel(season: number = CURRENT_SEASON): string {
  return `${season}-${String(season + 1).slice(-2)}`
}

/**
 * True for a player in their first NBA season: drafted the summer that
 * `season` began (2026 draft → 2026-27 rookies). Undrafted rookies have no
 * draft year in BallDontLie, so they can't be distinguished and count as
 * non-rookies.
 */
export function isRookie(draftYear: number | null | undefined, season: number): boolean {
  return draftYear != null && draftYear === season
}
