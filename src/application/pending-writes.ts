// Counts the files being created in storage or written to disk, so closing the tab can warn and Use Here is refused.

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
    track: (work) => writes.run(work),
  }
}
