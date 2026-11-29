// The processing dialog's view logic: when it shows and what it reads.

/** The dialog shows only once a run has taken this long, in ms, so short effects don't flash it. */
export const PROCESSING_DELAY_MS = 300

/** The fraction done, clamped to 0..1. Anything not a number reads as 0. */
export function clampFraction(fraction: number): number {
  return Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0
}

/** The percent done, as the dialog shows it: whole percents, rounded down, so 100% means finished. */
export function percentText(fraction: number): string {
  return `${Math.floor(clampFraction(fraction) * 100)}%`
}
