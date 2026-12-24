// Counts the files being created in storage or written to disk, so closing the tab can warn and Use Here is refused.

export interface PendingWrites {
  /** True while any tracked write runs. */
  readonly pending: boolean
  /** Runs `work` and counts it until it settles. Resolves or rejects as `work` does. */
  track<T>(work: () => Promise<T>): Promise<T>
}

export function createPendingWrites(): PendingWrites {
  let count = 0
  return {
    get pending() {
      return count > 0
    },
    async track<T>(work: () => Promise<T>) {
      count++
      try {
        return await work()
      } finally {
        count--
      }
    },
  }
}
