// Counts the files being created in storage or written to disk, so closing the tab can warn.

import { Work } from './running-app.ts'

export interface PendingWrites {
  /** True while any tracked write runs. */
  readonly pending: boolean
  /** Runs `work` and counts it until it settles. Resolves or rejects as `work` does. */
  track<T>(work: () => Promise<T>): Promise<T>
}

export function createPendingWrites(): PendingWrites {
  const writes = new Work()
  return {
    get pending() {
      return writes.running
    },
    // `work` starts in a later microtask, so it is counted before any of it runs, and a throw becomes a rejection.
    track: <T>(work: () => Promise<T>) => writes.track(Promise.resolve().then(work)),
  }
}
