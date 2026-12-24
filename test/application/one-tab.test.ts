import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ANSWER_WAIT_MS,
  OneTab,
  OPEN_WAIT_MS,
  parseTabMessage,
  SAVE_WAIT_MS,
  type RunningApp,
  type TabState,
} from '../../src/application/one-tab.ts'
import type { AbortSignalLike } from '../../src/application/ports.ts'

const noop = () => {}

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve))
}

interface Page {
  tab: OneTab
  starts: number
  /** Unloads the page: it hears nothing more and lets the lock go. */
  close: () => void
  /** Stops the page hearing the others, until the returned function is called. */
  deafen: () => () => void
}

/** Tabs that share one lock queue, a channel and timers fired by hand. */
function browser() {
  const pages: { dead: boolean; hear: (message: unknown) => void }[] = []
  const queue: { page: object; grant: (held: boolean) => void }[] = []
  let holder: object | null = null
  let ids = 0
  let nowMs = 0
  const timers = new Map<number, { atMs: number; fn: () => void }>()
  const grantNext = () => {
    const next = holder ? undefined : queue.shift()
    if (!next) return
    holder = next.page
    next.grant(true)
  }
  return {
    open(app: Partial<RunningApp> = {}, start?: () => Promise<RunningApp>): Page {
      const page = { dead: false, hear: (_message: unknown) => {} }
      pages.push(page)
      const close = () => {
        page.dead = true
        for (let i = queue.length - 1; i >= 0; i--) if (queue[i].page === page) queue.splice(i, 1)
        if (holder === page) holder = null
        grantNext()
      }
      const running: RunningApp = { refusal: () => null, pending: () => false, flush: async () => {}, ...app }
      const tab = new OneTab({
        lock: {
          take: (signal: AbortSignalLike) =>
            new Promise<boolean>((grant) => {
              const waiter = { page, grant }
              queue.push(waiter)
              signal.addEventListener('abort', () => {
                const i = queue.indexOf(waiter)
                if (i < 0) return
                queue.splice(i, 1)
                grant(false)
              })
              grantNext()
            }),
        },
        channel: {
          post: (message) => {
            for (const other of pages) if (other !== page) setImmediate(() => void (other.dead || other.hear(message)))
          },
          onMessage: (fn) => (page.hear = fn),
        },
        timers: {
          set: (fn, ms) => {
            timers.set(++ids, { atMs: nowMs + ms, fn })
            return ids
          },
          clear: (handle) => void timers.delete(handle as number),
        },
        now: () => nowMs,
        newId: () => `id-${++ids}`,
        start: async () => {
          result.starts++
          return start ? start() : running
        },
        reload: close,
        onState: () => {},
      })
      const result: Page = {
        tab,
        starts: 0,
        close,
        deafen: () => {
          const heard = page.hear
          page.hear = () => {}
          return () => void (page.hear = heard)
        },
      }
      return result
    },
    async advance(ms: number) {
      nowMs += ms
      for (const [id, timer] of timers)
        if (timer.atMs <= nowMs) {
          timers.delete(id)
          timer.fn()
        }
      await settle()
    },
  }
}

/** A save that stays running until `finish`. */
function heldSave() {
  let finish: () => void = noop
  const done = new Promise<void>((resolve) => (finish = resolve))
  return { flush: () => done, finish: () => finish() }
}

const kind = (page: Page): TabState['kind'] => page.tab.state.kind

test('a tab still opening gives up its place to the tab that was told yes', async () => {
  const b = browser()
  const save = heldSave()
  const holder = b.open({ flush: save.flush })
  void holder.tab.open()
  await settle()
  const asker = b.open()
  void asker.tab.open()
  await b.advance(OPEN_WAIT_MS)
  const opening = b.open()
  void opening.tab.open()
  await settle()
  void asker.tab.useHere()
  await settle()
  assert.equal(kind(opening), 'elsewhere')
  save.finish()
  await settle()
  assert.equal(kind(asker), 'active')
  assert.equal(opening.starts, 0)
})

/** A holder whose save is held, and a second tab that asked for the app and was told yes. */
async function saving() {
  const b = browser()
  const save = heldSave()
  const holder = b.open({ flush: save.flush })
  void holder.tab.open()
  await settle()
  const asker = b.open()
  void asker.tab.open()
  await b.advance(OPEN_WAIT_MS)
  void asker.tab.useHere()
  await settle()
  assert.equal(kind(asker), 'saving')
  return { b, save, holder, asker }
}

test('a long save offers Use Here again and still hands the app over', async () => {
  const { b, save, asker } = await saving()
  await b.advance(SAVE_WAIT_MS)
  assert.equal(kind(asker), 'slow')
  void asker.tab.useHere()
  assert.equal(kind(asker), 'asking')
  await settle()
  assert.equal(kind(asker), 'saving')
  await b.advance(SAVE_WAIT_MS)
  assert.equal(kind(asker), 'slow')
  save.finish()
  await settle()
  assert.equal(kind(asker), 'active')
  assert.equal(asker.starts, 1)
  await b.advance(SAVE_WAIT_MS)
  assert.equal(kind(asker), 'active')
})

test('when the lock goes to a third tab, asking again reaches it', async () => {
  const b = browser()
  const holder = b.open({ flush: () => new Promise<void>(() => {}) })
  void holder.tab.open()
  await settle()
  const asker = b.open()
  void asker.tab.open()
  await b.advance(OPEN_WAIT_MS)
  // The third tab is still opening and misses the yes, so it stays ahead in line.
  const third = b.open()
  const hearAgain = third.deafen()
  void third.tab.open()
  await settle()
  void asker.tab.useHere()
  await settle()
  holder.close()
  await settle()
  hearAgain()
  assert.equal(kind(third), 'active')
  assert.equal(asker.starts, 0)
  await b.advance(SAVE_WAIT_MS)
  assert.equal(kind(asker), 'slow')
  void asker.tab.useHere()
  await settle()
  assert.equal(kind(asker), 'active')
  assert.equal(asker.starts, 1)
})

test('an unanswered second request keeps the place in line', async () => {
  const { b, holder, asker } = await saving()
  await b.advance(SAVE_WAIT_MS)
  // The holder hears nothing more, as a frozen page wouldn't.
  holder.deafen()
  void asker.tab.useHere()
  await b.advance(ANSWER_WAIT_MS)
  assert.equal(kind(asker), 'slow')
  holder.close()
  await settle()
  assert.equal(kind(asker), 'active')
})

test('an app that fails to load is shown, with the reason', async () => {
  const b = browser()
  const page = b.open({}, () => Promise.reject(new Error('No script.')))
  await page.tab.open()
  assert.deepEqual(page.tab.state, { kind: 'failed', detail: 'No script.' })
})

test('a handover to an app that fails to load ends on the same state', async () => {
  const b = browser()
  const holder = b.open()
  void holder.tab.open()
  await settle()
  const asker = b.open({}, () => Promise.reject(new Error('No script.')))
  void asker.tab.open()
  await b.advance(OPEN_WAIT_MS)
  await asker.tab.useHere()
  assert.deepEqual(asker.tab.state, { kind: 'failed', detail: 'No script.' })
})

test('the three messages between tabs are read', () => {
  for (const message of [
    { kind: 'ask', id: 'a', expiresMs: 5 },
    { kind: 'yes', id: 'a' },
    { kind: 'no', id: 'a', reason: 'busy' },
    { kind: 'no', id: 'a', reason: 'save-failed', detail: 'full' },
  ])
    assert.deepEqual(parseTabMessage(message), message)
})

test('anything else on the channel is ignored', () => {
  for (const data of [
    null,
    'ask',
    [],
    {},
    { kind: 'ask', id: 'a' },
    { kind: 'ask', id: 'a', expiresMs: Infinity },
    { kind: 'ask', id: 'a', expiresMs: '5' },
    { kind: 'yes' },
    { kind: 'yes', id: '' },
    { kind: 'yes', id: 'a'.repeat(101) },
    { kind: 'no', id: 'a', reason: 'because' },
    { kind: 'no', id: 'a', reason: 'busy', detail: 7 },
    { kind: 'reload', id: 'a' },
  ])
    assert.equal(parseTabMessage(data), null)
})

test('a long error text is cut to 500 characters', () => {
  const message = parseTabMessage({ kind: 'no', id: 'a', reason: 'save-failed', detail: 'x'.repeat(501) })
  assert.equal(message?.kind === 'no' && message.detail?.length, 500)
})
