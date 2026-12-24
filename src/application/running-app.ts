// What the running app tells the tab handover: why it can't move now, and how to save everything.

import type { RunningApp } from './one-tab.ts'

/** Counts the work still running, such as file commands or writes. */
export class Work {
  #count = 0

  get running(): boolean {
    return this.#count > 0
  }

  /** Runs `work`, counted as running from before it starts until it settles. */
  async run<T>(work: () => Promise<T>): Promise<T> {
    this.#count++
    try {
      return await work()
    } finally {
      this.#count--
    }
  }

  /** Counts `promise` as running until it settles. */
  track<T>(promise: Promise<T>): Promise<T> {
    return this.run(() => promise)
  }

  /** The same commands, each counted while the promise it returns is unsettled. */
  trackAll<T extends object>(commands: T): T {
    const tracked = Object.entries(commands).map(([name, command]) => [
      name,
      (...args: unknown[]) => {
        const result: unknown = (command as (...args: unknown[]) => unknown)(...args)
        return result instanceof Promise ? this.track(result) : result
      },
    ])
    return Object.fromEntries(tracked) as T
  }
}

/** One autosaver, or anything else with work to write before the app moves. */
export interface Saver {
  pending(): boolean
  flush(): Promise<void>
}

export interface RunningAppDeps {
  /** True while a take records or waits for the mic. */
  recording: () => boolean
  /** True while an effect, a mix, a script or a command that reads or writes files runs. */
  busy: () => boolean
  savers: readonly Saver[]
}

/** True while a script plays or records, or a recorded one waits to be added to a collection. Both live only in memory. */
export function scriptsBusy(recorder: { active: boolean }, scripts: { playing: boolean; pending: unknown }): boolean {
  return scripts.playing || recorder.active || scripts.pending !== null
}

export function runningApp({ recording, busy, savers }: RunningAppDeps): RunningApp {
  return {
    refusal() {
      if (recording()) return 'recording'
      return busy() ? 'busy' : null
    },
    pending: () => savers.some((s) => s.pending()),
    async flush() {
      // Every save is tried and finished, even when one fails.
      const results = await Promise.allSettled(savers.map((s) => s.flush()))
      const failed = results.find((r) => r.status === 'rejected')
      if (failed) throw failed.reason
    },
  }
}
