// Dialog buttons that measure the selection on the page: the hourglass is set and painted before the work blocks it.

import { errorText } from '../../domain/error-text.ts'
import { createBusy, nextPaint, type BusyRoot } from '../busy.ts'

type Measure = (work: () => void, fail: (message: string) => void) => Promise<void>

/**
 * Returns a wrapper that shows the hourglass on `root`, waits for `paint`, runs the work, and clears it after. A throw
 * in the work goes to `fail` as a message, so the promise never rejects.
 */
export function createMeasuring(root: BusyRoot, paint: () => Promise<void> = nextPaint): Measure {
  const busy = createBusy(root, paint)
  return (work, fail) => busy(async () => work()).catch((e: unknown) => fail(errorText(e)))
}

let shared: Measure | null = null

/** Runs `work` under the page's hourglass, once it has been painted, and sends a failure to `fail`. */
export function measuring(work: () => void, fail: (message: string) => void): Promise<void> {
  shared ??= createMeasuring(document.documentElement)
  return shared(work, fail)
}
