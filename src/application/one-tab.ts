// Only one tab works at a time. A second tab can ask the first to save and hand the app over.

import { errorText } from '../domain/error-text.ts'
import { abortable, type TabChannel, type TabLock, type Timers } from './ports.ts'

/** Why the app didn't move to the tab that asked. */
export type RefusalReason = 'recording' | 'busy' | 'starting' | 'moving' | 'save-failed'

export type TabState =
  | { kind: 'opening' } // waiting briefly for the lock at startup
  | { kind: 'active' } // this tab holds the app
  | { kind: 'elsewhere' } // another tab holds it
  | { kind: 'asking' } // Use Here was clicked, no answer yet
  | { kind: 'saving' } // the other tab said yes and is saving
  | { kind: 'slow' } // the save is taking long: still in line, and Use Here asks again
  | { kind: 'refused'; reason: RefusalReason; detail?: string } // detail: the save error's text
  | { kind: 'no-answer' }
  | { kind: 'leaving' } // this tab handed the app over and is reloading
  | { kind: 'failed'; detail?: string } // `start` rejected; detail: the error's text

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
export const SAVE_WAIT_MS = 15_000

/** What tabs send each other: a tab asks for the app, and the tab holding it answers. */
export type TabMessage =
  | { kind: 'ask'; id: string; expiresMs: number }
  | { kind: 'yes'; id: string }
  | { kind: 'no'; id: string; reason: RefusalReason; detail?: string }

const REASONS: ReadonlySet<unknown> = new Set(['recording', 'busy', 'starting', 'moving', 'save-failed'])
const ID_MAX_CHARS = 100
const DETAIL_MAX_CHARS = 500

const isReason = (value: unknown): value is RefusalReason => REASONS.has(value)

/** The message in `data`, or null. Any page on the origin can post to the channel. */
export function parseTabMessage(data: unknown): TabMessage | null {
  if (typeof data !== 'object' || data === null) return null
  const { kind, id, expiresMs, reason, detail } = data as Record<string, unknown>
  if (typeof id !== 'string' || id.length === 0 || id.length > ID_MAX_CHARS) return null
  if (kind === 'yes') return { kind, id }
  if (kind === 'ask')
    return typeof expiresMs === 'number' && Number.isFinite(expiresMs) ? { kind, id, expiresMs } : null
  if (kind !== 'no' || !isReason(reason)) return null
  if (detail === undefined) return { kind, id, reason }
  return typeof detail === 'string' ? { kind, id, reason, detail: detail.slice(0, DETAIL_MAX_CHARS) } : null
}

/** This tab's own request for the app. */
interface Ask {
  id: string
  /** Set when the request ends without the app: refused or unanswered. */
  failed?: TabState
  end(state: TabState): void
  /** The one timer running for the request. */
  timer?: unknown
}

export class OneTab {
  #deps: OneTabDeps
  #state: TabState = { kind: 'opening' }
  /** Whether this tab holds the lock, and so answers the others. */
  #holding = false
  /** Null until `start` resolves. */
  #app: RunningApp | null = null
  /** The id of the request the app is on its way to, while it is. */
  #movingTo: string | null = null
  /** Ends `open`'s wait for the lock. */
  #stopWaiting = () => {}
  #ask: Ask | null = null

  constructor(deps: OneTabDeps) {
    this.#deps = deps
    deps.channel.onMessage((data) => {
      const message = parseTabMessage(data)
      if (!message) return
      if (message.kind === 'ask') return void this.#answer(message.id, message.expiresMs)
      // The app is moving to the tab that asked, so a tab still opening must not get the lock first.
      if (message.kind === 'yes') this.#stopWaiting()
      this.#hear(message)
    })
  }

  get state(): TabState {
    return this.#state
  }

  /** Called once at startup. Resolves when the tab is active and started, or shows 'elsewhere'. */
  async open(): Promise<void> {
    const { lock, timers } = this.#deps
    if (!lock) return this.#start()
    const abort = abortable()
    const timer = timers.set(() => abort.abort(), OPEN_WAIT_MS)
    this.#stopWaiting = () => abort.abort()
    let held: boolean
    try {
      held = await lock.take(abort.signal)
    } catch {
      // The browser refuses locks here, so the app starts as it would without them.
      return this.#start()
    } finally {
      timers.clear(timer)
    }
    if (!held) return this.#set({ kind: 'elsewhere' })
    this.#holding = true
    await this.#start()
  }

  /** The Use Here button. Resolves when the tab is active and started, was refused, or got no answer. */
  async useHere(): Promise<void> {
    const { lock, timers, newId } = this.#deps
    const { kind } = this.#state
    // The request is still in line, so only the question is sent again.
    if (kind === 'slow' && this.#ask) return this.#request(this.#ask, { kind: 'slow' })
    if (!lock || this.#ask || (kind !== 'elsewhere' && kind !== 'refused' && kind !== 'no-answer')) return
    const abort = abortable()
    const ask: Ask = {
      id: newId(),
      end: (state) => {
        ask.failed = state
        abort.abort()
      },
    }
    this.#ask = ask
    // In line for the lock before asking, so it can't go by while the answer is on its way.
    const granted = lock.take(abort.signal).catch(() => false)
    this.#request(ask)
    const held = await granted
    timers.clear(ask.timer)
    this.#ask = null
    if (!held) return this.#set(ask.failed ?? { kind: 'elsewhere' })
    this.#holding = true
    await this.#start()
  }

  /** Asks the holder for the app. With no answer in time the request ends, unless it goes back to `unanswered`. */
  #request(ask: Ask, unanswered?: TabState): void {
    const { channel, now } = this.#deps
    this.#set({ kind: 'asking' })
    this.#wait(ask, ANSWER_WAIT_MS, () => (unanswered ? this.#set(unanswered) : ask.end({ kind: 'no-answer' })))
    channel.post({ kind: 'ask', id: ask.id, expiresMs: now() + ANSWER_WAIT_MS } satisfies TabMessage)
  }

  #wait(ask: Ask, delayMs: number, then: () => void): void {
    const { timers } = this.#deps
    timers.clear(ask.timer)
    ask.timer = timers.set(then, delayMs)
  }

  async #start(): Promise<void> {
    try {
      this.#app = await this.#deps.start()
    } catch (e) {
      return this.#set({ kind: 'failed', detail: errorText(e) })
    }
    this.#set({ kind: 'active' })
  }

  #set(state: TabState): void {
    this.#state = state
    this.#deps.onState(state)
  }

  /** Takes an answer to this tab's request. */
  #hear(message: Exclude<TabMessage, { kind: 'ask' }>): void {
    const ask = this.#ask
    if (!ask || ask.id !== message.id || ask.failed) return
    if (message.kind === 'yes') {
      this.#set({ kind: 'saving' })
      return this.#wait(ask, SAVE_WAIT_MS, () => this.#set({ kind: 'slow' }))
    }
    const { reason, detail } = message
    ask.end({ kind: 'refused', reason, ...(detail === undefined ? {} : { detail }) })
  }

  /** Answers another tab's request: saves everything and reloads to hand the app over, or says why not. */
  async #answer(id: string, expiresMs: number): Promise<void> {
    const { channel, now, reload } = this.#deps
    // A request that waited out its time, as in a frozen tab, is no longer wanted.
    if (!this.#holding || now() >= expiresMs) return
    const refuse = (reason: RefusalReason, detail?: string) =>
      channel.post({ kind: 'no', id, reason, ...(detail === undefined ? {} : { detail }) } satisfies TabMessage)
    const app = this.#app
    if (!app) return refuse('starting')
    // The tab the app is going to may ask again during a long save.
    if (this.#movingTo === id) return channel.post({ kind: 'yes', id } satisfies TabMessage)
    if (this.#movingTo !== null) return refuse('moving')
    let refusal = app.refusal()
    if (refusal) return refuse(refusal)
    this.#movingTo = id
    channel.post({ kind: 'yes', id } satisfies TabMessage)
    try {
      // Edits and new work can arrive while a save runs.
      do {
        await app.flush()
        refusal = app.refusal()
      } while (!refusal && app.pending())
    } catch (e) {
      this.#movingTo = null
      return refuse('save-failed', errorText(e))
    }
    if (refusal) {
      this.#movingTo = null
      return refuse(refusal)
    }
    this.#set({ kind: 'leaving' })
    reload()
  }
}
