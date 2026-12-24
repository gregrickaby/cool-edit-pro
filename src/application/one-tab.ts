// Only one tab works at a time. A second tab can ask the first to save and hand the app over.

import type { TabChannel, TabLock, Timers } from './ports.ts'

/** Why the app didn't move to the tab that asked. */
export type RefusalReason = 'recording' | 'busy' | 'starting' | 'moving' | 'save-failed'

export type TabState =
  | { kind: 'opening' } // waiting briefly for the lock at startup
  | { kind: 'active' } // this tab holds the app
  | { kind: 'elsewhere' } // another tab holds it
  | { kind: 'asking' } // Use Here was clicked, no answer yet
  | { kind: 'saving' } // the other tab said yes and is saving
  | { kind: 'refused'; reason: RefusalReason; detail?: string } // detail: the save error's text
  | { kind: 'no-answer' }
  | { kind: 'leaving' } // this tab handed the app over and is reloading

/** What the running app tells the handover. */
export interface RunningApp {
  /** Why the app can't move now, or null. */
  refusal(): 'recording' | 'busy' | 'starting' | null
  /** True while anything is unsaved. */
  pending(): boolean
  /** Saves everything waiting. Rejects if a save fails. */
  flush(): Promise<void>
}

export interface OneTabDeps {
  /** Undefined where the browser has no Web Locks: the app then just starts. */
  lock: TabLock | undefined
  channel: TabChannel
  timers: Timers
  /** Wall clock in ms, the same in every tab. */
  now: () => number
  newId: () => string
  /** Loads and starts the app. Called once, only with the lock held (or with no lock support). */
  start: () => Promise<RunningApp>
  /** Reloads the page, which releases the lock. Nothing in this tab runs after it. */
  reload: () => void
  onState: (state: TabState) => void
}

export const OPEN_WAIT_MS = 1000
export const ANSWER_WAIT_MS = 5000

export class OneTab {
  protected readonly deps: OneTabDeps

  constructor(deps: OneTabDeps) {
    this.deps = deps
  }

  get state(): TabState {
    return { kind: 'opening' }
  }

  /** Called once at startup. Resolves when the tab is active and started, or shows 'elsewhere'. */
  async open(): Promise<void> {}

  /** The Use Here button. Resolves when the tab is active and started, was refused, or got no answer. */
  async useHere(): Promise<void> {}
}
