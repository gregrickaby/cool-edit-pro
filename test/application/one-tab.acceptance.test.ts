import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { ANSWER_WAIT_MS, OPEN_WAIT_MS, OneTab, type RunningApp, type TabState } from '../../src/application/one-tab.ts'
import type { AbortSignalLike, TabChannel, TabLock } from '../../src/application/ports.ts'
import { autosaver } from '../../src/application/store.ts'

const AUTOSAVE_MS = 800
const LONG_MS = 60_000
/** How long after `reload()` the old page's lock is freed. */
const RELOAD_MS = 50

/** Lets the messages and promises under way finish, in a fixed number of turns. */
async function settle(): Promise<void> {
  for (let i = 0; i < 50; i++) await new Promise((resolve) => setImmediate(resolve))
}

/** One page: what `OneTab` gets from the browser, and the app it starts. */
class Tab {
  readonly app: OneTab
  readonly states: TabState['kind'][] = []
  readonly timers = new Map<number, { atMs: number; fn: () => void }>()
  dead = false
  /** A frozen page queues its messages until it thaws. */
  frozen = false
  private queued: unknown[] = []
  starts = 0
  reloads = 0
  /** The app's one value, as this page holds it in memory. */
  value = ''
  /** How many writes storage had when this page loaded it. */
  writesAtLoad = 0
  refusal: ReturnType<RunningApp['refusal']> = null
  /** Keeps `start` from finishing until `finishStart`. */
  holdStart = false
  finishStart: () => void = () => {}
  saveError: Error | null = null
  holdSaves = false
  private heldSaves: (() => void)[] = []
  listener: (message: unknown) => void = () => {}
  private lastTimer = 0
  private saver

  constructor(browser: Browser, name: string, locks: Locks) {
    const timers = {
      set: (fn: () => void, delayMs: number) => {
        this.timers.set(++this.lastTimer, { atMs: browser.nowMs + delayMs, fn })
        return this.lastTimer
      },
      clear: (handle: unknown) => void this.timers.delete(handle as number),
    }
    this.saver = autosaver(
      async (value: string) => {
        if (this.holdSaves) await new Promise<void>((resolve) => void this.heldSaves.push(resolve))
        if (this.saveError) throw this.saveError
        browser.stored = value
        browser.writes.push({ tab: name, value })
        if (this.dead) browser.deadWrites++
      },
      AUTOSAVE_MS,
      timers,
    )
    const channel: TabChannel = {
      post: (message) => {
        const copy: unknown = structuredClone(message)
        for (const other of browser.tabs) if (other !== this) setImmediate(() => other.receive(structuredClone(copy)))
      },
      onMessage: (fn) => {
        this.listener = fn
      },
    }
    let ids = 0
    this.app = new OneTab({
      lock: locks === 'none' ? undefined : locks === 'refused' ? refusedLock : browser.lockFor(this),
      channel,
      timers,
      now: () => browser.nowMs,
      newId: () => `${name}-${++ids}`,
      start: async () => {
        this.starts++
        if (locks === 'web' && !browser.holds(this)) browser.locklessStarts++
        if (this.holdStart) await new Promise<void>((resolve) => (this.finishStart = resolve))
        this.value = browser.stored
        this.writesAtLoad = browser.writes.length
        return {
          refusal: () => this.refusal,
          pending: () => this.saver.pending,
          flush: () => this.saver.flush(),
        }
      },
      reload: () => {
        this.reloads++
        browser.close(this, RELOAD_MS)
      },
      onState: (state) => void this.states.push(state.kind),
    })
  }

  /** The state, which `onState` must have been told of. */
  get state(): TabState {
    assert.equal(this.states.at(-1) ?? 'opening', this.app.state.kind)
    return this.app.state
  }

  get kind(): TabState['kind'] {
    return this.state.kind
  }

  private receive(message: unknown): void {
    if (this.dead) return
    if (this.frozen) this.queued.push(message)
    else this.listener(message)
  }

  async thaw(): Promise<void> {
    this.frozen = false
    for (const message of this.queued.splice(0)) this.receive(message)
    await settle()
  }

  edit(value: string): void {
    this.value = value
    this.saver.schedule(value)
  }

  flush(): Promise<void> {
    return this.saver.flush()
  }

  releaseSaves(): void {
    this.holdSaves = false
    for (const resolve of this.heldSaves.splice(0)) resolve()
  }
}

type Locks = 'web' | 'none' | 'refused'

const refusedLock: TabLock = {
  take: async () => {
    throw new Error('locks are not allowed here')
  },
}

interface Waiter {
  tab: Tab
  grant: (held: boolean) => void
}

const browsers: Browser[] = []

afterEach(() => {
  for (const browser of browsers.splice(0)) {
    assert.equal(browser.locklessStarts, 0, 'a page started without the lock')
    assert.equal(browser.deadWrites, 0, 'a page wrote after it was gone')
  }
})

/** What all the tabs share: the lock, the channel, storage and the clock. */
class Browser {
  nowMs = 1_000_000
  stored = 'saved'
  readonly writes: { tab: string; value: string }[] = []
  readonly tabs: Tab[] = []
  /** Starts by a page that didn't hold the lock. */
  locklessStarts = 0
  /** Writes by a page that was closed or had called `reload()`. */
  deadWrites = 0
  private holder: Tab | null = null
  private queue: Waiter[] = []
  private releases: { atMs: number; tab: Tab }[] = []

  constructor() {
    browsers.push(this)
  }

  holds(tab: Tab): boolean {
    return this.holder === tab
  }

  tab(name: string, locks: Locks = 'web'): Tab {
    const tab = new Tab(this, name, locks)
    this.tabs.push(tab)
    return tab
  }

  lockFor(tab: Tab): TabLock {
    return {
      take: (signal: AbortSignalLike) =>
        new Promise<boolean>((grant) => {
          if (signal.aborted) return grant(false)
          const waiter = { tab, grant }
          this.queue.push(waiter)
          signal.addEventListener('abort', () => {
            const i = this.queue.indexOf(waiter)
            if (i < 0) return
            this.queue.splice(i, 1)
            grant(false)
          })
          this.grantNext()
        }),
    }
  }

  /** Closes a page. The browser may free its lock only `releaseDelayMs` later. */
  close(tab: Tab, releaseDelayMs = 0): void {
    tab.dead = true
    tab.timers.clear()
    this.queue = this.queue.filter((waiter) => waiter.tab !== tab)
    if (releaseDelayMs > 0) this.releases.push({ atMs: this.nowMs + releaseDelayMs, tab })
    else this.release(tab)
  }

  /** Moves the clock on, running what comes due in order. */
  async advance(ms: number): Promise<void> {
    const endMs = this.nowMs + ms
    await settle()
    for (;;) {
      const due = [
        ...this.tabs.flatMap((tab) =>
          [...tab.timers].map(([id, t]) => ({
            atMs: t.atMs,
            run: () => {
              tab.timers.delete(id)
              t.fn()
            },
          })),
        ),
        ...this.releases.map((r) => ({
          atMs: r.atMs,
          run: () => {
            this.releases.splice(this.releases.indexOf(r), 1)
            this.release(r.tab)
          },
        })),
      ]
        .filter((d) => d.atMs <= endMs)
        .toSorted((a, b) => a.atMs - b.atMs)[0]
      if (!due) break
      this.nowMs = due.atMs
      due.run()
      await settle()
    }
    this.nowMs = endMs
  }

  private release(tab: Tab): void {
    if (this.holder !== tab) return
    this.holder = null
    this.grantNext()
  }

  private grantNext(): void {
    if (this.holder) return
    const next = this.queue.shift()
    if (!next) return
    this.holder = next.tab
    next.grant(true)
  }
}

// A call to `open` or `useHere` isn't awaited, so one that never resolves fails an assertion instead of hanging.
async function open(tab: Tab): Promise<void> {
  void tab.app.open()
  await settle()
}

async function useHere(tab: Tab): Promise<void> {
  void tab.app.useHere()
  await settle()
}

/** A first tab holding the app. */
async function firstTab(browser: Browser): Promise<Tab> {
  const tab = browser.tab('a')
  await open(tab)
  assert.equal(tab.kind, 'active')
  assert.equal(tab.starts, 1)
  return tab
}

/** A tab opened while another holds the app. */
async function laterTab(browser: Browser, name = 'b'): Promise<Tab> {
  const tab = browser.tab(name)
  await open(tab)
  await browser.advance(OPEN_WAIT_MS)
  assert.equal(tab.kind, 'elsewhere')
  return tab
}

test('a second tab loads nothing and saves nothing while the first is active', async () => {
  const browser = new Browser()
  await firstTab(browser)
  const b = await laterTab(browser)
  await browser.advance(LONG_MS)
  assert.equal(b.kind, 'elsewhere')
  assert.equal(b.starts, 0)
  assert.deepEqual(browser.writes, [])
})

test('Use Here saves a waiting edit before the second tab loads', async () => {
  const browser = new Browser()
  const a = await firstTab(browser)
  const b = await laterTab(browser)
  a.holdSaves = true
  a.edit('edit')
  await useHere(b)
  assert.equal(b.kind, 'saving')
  assert.equal(b.starts, 0)
  assert.equal(a.reloads, 0)
  await browser.advance(ANSWER_WAIT_MS)
  assert.equal(b.kind, 'saving')
  a.edit('later edit')
  a.releaseSaves()
  await browser.advance(RELOAD_MS)
  assert.equal(b.kind, 'active')
  assert.equal(b.starts, 1)
  assert.equal(b.value, 'later edit')
  assert.equal(a.reloads, 1)
})

test('Use Here is refused while the first tab records, and the recording goes on', async () => {
  const browser = new Browser()
  const a = await firstTab(browser)
  const b = await laterTab(browser)
  a.refusal = 'recording'
  await useHere(b)
  await browser.advance(LONG_MS)
  assert.partialDeepStrictEqual(b.state, { kind: 'refused', reason: 'recording' })
  assert.equal(a.kind, 'active')
  assert.equal(a.reloads, 0)
  assert.equal(b.starts, 0)

  // A recording that begins while the save runs.
  a.refusal = null
  a.holdSaves = true
  a.edit('edit')
  await useHere(b)
  a.refusal = 'recording'
  a.releaseSaves()
  await browser.advance(LONG_MS)
  assert.partialDeepStrictEqual(b.state, { kind: 'refused', reason: 'recording' })
  assert.equal(a.reloads, 0)
  assert.equal(b.starts, 0)
})

test("Use Here is refused when the first tab's save fails, and the first tab stays active", async () => {
  const browser = new Browser()
  const a = await firstTab(browser)
  const b = await laterTab(browser)
  a.saveError = new Error('the disk is full')
  a.edit('edit')
  await useHere(b)
  assert.partialDeepStrictEqual(b.state, { kind: 'refused', reason: 'save-failed', detail: 'the disk is full' })
  assert.equal(a.kind, 'active')
  assert.equal(a.reloads, 0)
  assert.equal(b.starts, 0)

  a.saveError = null
  await a.flush()
  assert.equal(browser.stored, 'edit')

  await useHere(b)
  await browser.advance(RELOAD_MS)
  assert.equal(b.kind, 'active')
  assert.equal(b.value, 'edit')
  assert.equal(a.reloads, 1)
})

test('Use Here works after the first tab closes', async () => {
  const browser = new Browser()
  const a = await firstTab(browser)
  const b = await laterTab(browser)
  browser.close(a)
  await browser.advance(LONG_MS)
  assert.equal(b.starts, 0)
  await useHere(b)
  assert.equal(b.kind, 'active')
  assert.equal(b.starts, 1)
})

test("Use Here says so and doesn't take over when the first tab doesn't answer", async () => {
  const browser = new Browser()
  const a = await firstTab(browser)
  const b = await laterTab(browser)
  a.frozen = true
  await useHere(b)
  assert.equal(b.kind, 'asking')
  await browser.advance(ANSWER_WAIT_MS)
  assert.equal(b.kind, 'no-answer')
  assert.equal(b.starts, 0)

  browser.close(a)
  await browser.advance(LONG_MS)
  assert.equal(b.starts, 0)
  assert.notEqual(b.kind, 'active')

  await useHere(b)
  assert.equal(b.kind, 'active')
  assert.equal(b.starts, 1)

  // A first tab that thaws after the wait is over keeps the app.
  const other = new Browser()
  const frozen = await firstTab(other)
  const asker = await laterTab(other)
  frozen.frozen = true
  await useHere(asker)
  await other.advance(ANSWER_WAIT_MS)
  await frozen.thaw()
  await other.advance(LONG_MS)
  assert.equal(frozen.kind, 'active')
  assert.equal(frozen.reloads, 0)
  assert.equal(asker.starts, 0)
})

test('the first tab writes nothing after the handover', async () => {
  const browser = new Browser()
  const a = await firstTab(browser)
  const b = await laterTab(browser)
  a.edit('edit')
  await useHere(b)
  await browser.advance(RELOAD_MS)
  assert.equal(b.kind, 'active')
  b.edit('second edit')
  await browser.advance(LONG_MS)
  assert.deepEqual(browser.writes.slice(b.writesAtLoad), [{ tab: 'b', value: 'second edit' }])
  assert.equal(browser.stored, 'second edit')
})

test('a single tab that opens or reloads never shows the message', async () => {
  const browser = new Browser()
  const a = await firstTab(browser)
  await browser.advance(LONG_MS)

  browser.close(a)
  const reloaded = browser.tab('a2')
  await open(reloaded)
  await browser.advance(LONG_MS)
  assert.equal(reloaded.kind, 'active')

  browser.close(reloaded, 200)
  const slow = browser.tab('a3')
  await open(slow)
  assert.equal(slow.starts, 0)
  await browser.advance(LONG_MS)
  assert.equal(slow.kind, 'active')
  assert.equal(slow.starts, 1)

  for (const tab of [a, reloaded, slow]) assert.equal(tab.states.includes('elsewhere'), false)
})

test('the first tab can take the app back', async () => {
  const browser = new Browser()
  const a = await firstTab(browser)
  const b = await laterTab(browser)
  await useHere(b)
  await browser.advance(RELOAD_MS)
  assert.equal(b.kind, 'active')
  assert.equal(a.reloads, 1)

  const again = await laterTab(browser, 'a2')
  b.edit('second edit')
  await useHere(again)
  await browser.advance(RELOAD_MS)
  assert.equal(again.kind, 'active')
  assert.equal(again.value, 'second edit')
  assert.equal(b.reloads, 1)
})

test('two tabs that start together: one gets the app', async () => {
  const browser = new Browser()
  const tabs = [browser.tab('a'), browser.tab('b')]
  for (const tab of tabs) void tab.app.open()
  await browser.advance(OPEN_WAIT_MS)
  assert.deepEqual(tabs.map((tab) => tab.starts).toSorted(), [0, 1])
  assert.deepEqual(tabs.map((tab) => tab.kind).toSorted(), ['active', 'elsewhere'])
})

test('three tabs: two ask at once and one gets the app', async () => {
  const browser = new Browser()
  const a = await firstTab(browser)
  const askers = [await laterTab(browser, 'b'), await laterTab(browser, 'c')]
  a.holdSaves = true
  a.edit('edit')
  for (const tab of askers) void tab.app.useHere()
  await settle()
  a.releaseSaves()
  await browser.advance(LONG_MS)
  assert.deepEqual(askers.map((tab) => tab.kind).toSorted(), ['active', 'refused'])
  const loser = askers.find((tab) => tab.kind === 'refused')
  assert.partialDeepStrictEqual(loser?.state, { kind: 'refused', reason: 'moving' })
  assert.equal(loser?.starts, 0)
  assert.equal(a.reloads, 1)
})

test('Use Here clicked twice moves the app once', async () => {
  const browser = new Browser()
  const a = await firstTab(browser)
  const b = await laterTab(browser)
  a.holdSaves = true
  a.edit('edit')
  void b.app.useHere()
  void b.app.useHere()
  await settle()
  assert.equal(b.kind, 'saving')
  a.releaseSaves()
  await browser.advance(LONG_MS)
  assert.equal(b.kind, 'active')
  assert.equal(b.starts, 1)
  assert.equal(a.reloads, 1)
})

test('Use Here is refused while an effect or mixdown runs', async () => {
  const browser = new Browser()
  const a = await firstTab(browser)
  const b = await laterTab(browser)
  a.refusal = 'busy'
  await useHere(b)
  assert.partialDeepStrictEqual(b.state, { kind: 'refused', reason: 'busy' })
  assert.equal(a.kind, 'active')
  assert.equal(a.reloads, 0)
  assert.equal(b.starts, 0)

  browser.close(a)
  await browser.advance(LONG_MS)
  assert.equal(b.starts, 0)
})

test('Use Here is refused while the first tab is still starting', async () => {
  const browser = new Browser()
  const a = browser.tab('a')
  a.holdStart = true
  await open(a)
  assert.equal(a.starts, 1)
  const b = await laterTab(browser)
  await useHere(b)
  assert.partialDeepStrictEqual(b.state, { kind: 'refused', reason: 'starting' })
  assert.equal(a.reloads, 0)
  assert.equal(b.starts, 0)

  a.finishStart()
  await settle()
  assert.equal(a.kind, 'active')
  await useHere(b)
  await browser.advance(RELOAD_MS)
  assert.equal(b.kind, 'active')
  assert.equal(a.reloads, 1)
})

test('without Web Locks the app starts as before', async () => {
  for (const locks of ['none', 'refused'] as const) {
    const tab = new Browser().tab('a', locks)
    await open(tab)
    assert.equal(tab.starts, 1, locks)
    assert.equal(tab.kind, 'active', locks)
  }
})
