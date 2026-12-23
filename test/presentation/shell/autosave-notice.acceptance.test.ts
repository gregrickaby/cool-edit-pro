import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import type { DialogTemplate } from '../../../src/presentation/cool-edit-ui.ts'
import { openDialog, type DialogHandle } from '../../../src/presentation/dialog.ts'
import { installFakeDom, resetFakeDom } from '../fake-dom.ts'

installFakeDom()
beforeEach(resetFakeDom)

const load = () => import('../../../src/presentation/shell/autosave-notice.ts')
const full = () => new DOMException('full', 'QuotaExceededError')
const FULL_CAUSE = "This browser's storage is full."

/** Timers that run only when the test ticks them. */
function handTimers() {
  const waiting = new Map<number, { fn: () => void; delayMs: number }>()
  let n = 0
  return {
    set: (fn: () => void, delayMs: number) => {
      waiting.set(++n, { fn, delayMs })
      return n
    },
    clear: (handle: unknown) => void waiting.delete(handle as number),
    delays: () => [...waiting.values()].map((t) => t.delayMs),
    tick() {
      const due = [...waiting.values()]
      waiting.clear()
      for (const t of due) t.fn()
    },
  }
}

async function setup(what: 'file' | 'session' = 'file') {
  const { createAutosaveNotice } = await load()
  const state = { blocked: false, pending: true }
  const statuses: string[] = []
  const dialogs: DialogHandle[] = []
  const timers = handTimers()
  const notice = createAutosaveNotice({
    what,
    blocked: () => state.blocked,
    pending: () => state.pending,
    setStatus: (msg: string) => void statuses.push(msg),
    open: (t: DialogTemplate) => {
      const handle = openDialog(t)
      dialogs.push(handle)
      return handle
    },
    timers,
  })
  return { notice, state, statuses, dialogs, timers }
}

test('two failures in a row open one dialog and then set the status bar', async () => {
  const { notice, statuses, dialogs } = await setup()
  notice.failed(full())
  assert.equal(dialogs.length, 1)
  assert.deepEqual(statuses, [])
  notice.failed(full())
  assert.equal(dialogs.length, 1)
  assert.deepEqual(statuses, [`Autosave failed: ${FULL_CAUSE}`])
})

test('OK closes the dialog', async () => {
  const { notice, dialogs } = await setup()
  notice.failed(full())
  const ok = dialogs[0].control(1)
  assert.ok(ok)
  ;(ok as unknown as { click(): void }).click()
  assert.equal(dialogs[0].closed, true)
})

test('a session failure names the session in the status bar', async () => {
  const { notice, statuses } = await setup('session')
  notice.failed(new Error('The write was aborted.'))
  notice.failed(new Error('The write was aborted.'))
  assert.deepEqual(statuses, ['Session autosave failed: The write was aborted.'])
})

test('a failure after a save that worked opens the dialog again', async () => {
  const { notice, statuses, dialogs } = await setup()
  notice.failed(full())
  notice.saved()
  assert.deepEqual(statuses, ['Autosave is working again. Your work is saved.'])
  dialogs[0].close()
  notice.failed(full())
  assert.equal(dialogs.length, 2)
  assert.equal(statuses.length, 1)
})

test('a save with no failure before it says nothing', async () => {
  const { notice, statuses, dialogs } = await setup()
  notice.saved()
  assert.deepEqual(statuses, [])
  assert.equal(dialogs.length, 0)
})

test('a failure during a recording sets the status bar, then opens one dialog once it ends', async () => {
  const { notice, state, statuses, dialogs, timers } = await setup()
  state.blocked = true
  notice.failed(full())
  assert.deepEqual(statuses, [`Autosave failed: ${FULL_CAUSE}`])
  assert.equal(dialogs.length, 0)
  assert.deepEqual(timers.delays(), [500])
  notice.failed(full())
  assert.equal(statuses.length, 2)
  assert.deepEqual(timers.delays(), [500])
  timers.tick()
  assert.equal(dialogs.length, 0)
  state.blocked = false
  notice.failed(full())
  assert.equal(dialogs.length, 0)
  timers.tick()
  assert.equal(dialogs.length, 1)
  timers.tick()
  assert.equal(dialogs.length, 1)
  notice.failed(full())
  assert.equal(dialogs.length, 1)
})

test('a held dialog is dropped when a save works first', async () => {
  const { notice, state, dialogs, timers } = await setup()
  state.blocked = true
  notice.failed(full())
  notice.saved()
  state.blocked = false
  timers.tick()
  assert.equal(dialogs.length, 0)
})

test('a held dialog is dropped when nothing is pending any more', async () => {
  const { notice, state, dialogs, timers } = await setup()
  state.blocked = true
  notice.failed(full())
  state.blocked = false
  state.pending = false
  timers.tick()
  assert.equal(dialogs.length, 0)
  state.pending = true
  notice.failed(full())
  assert.equal(dialogs.length, 1)
})

const textOf = (t: DialogTemplate) =>
  t.controls
    .filter((c) => c[0] === 'STATIC')
    .map((c) => c[6])
    .join(' ')

test('the dialog for a file names the cause and suggests File > Save As', async () => {
  const { autosaveFailureTemplate } = await load()
  const t = autosaveFailureTemplate('file', new Error('The write was aborted.'))
  assert.equal(t.caption, 'Cool Edit Pro')
  const text = textOf(t)
  assert.ok(text.includes("Your latest edits to this file aren't saved."))
  assert.ok(text.includes('The write was aborted.'))
  assert.ok(text.includes('Use File > Save As to keep a copy on your disk.'))
  assert.ok(text.includes('The app tries again after your next edit.'))
  assert.ok(!text.includes('storage is full'))
  assert.ok(!text.includes('Files tab'))
  const push = t.controls.filter((c) => c[0] === 'PUSH')
  assert.deepEqual(
    push.map((c) => [c[1], c[6].replaceAll('&', ''), c[7] & 0xf]),
    [[1, 'OK', 1]],
  )
})

test('the dialog for a session suggests File > Save Session As', async () => {
  const { autosaveFailureTemplate } = await load()
  const text = textOf(autosaveFailureTemplate('session', new Error('The write was aborted.')))
  assert.ok(text.includes("Your latest changes to this session aren't saved."))
  assert.ok(text.includes('Use File > Save Session As to keep a copy on your disk.'))
})

test('the dialog for full storage says so and mentions the Files tab', async () => {
  const { autosaveFailureTemplate } = await load()
  for (const what of ['file', 'session'] as const) {
    const text = textOf(autosaveFailureTemplate(what, full()))
    assert.ok(text.includes(FULL_CAUSE))
    assert.ok(text.includes("To free space, delete files you don't need from the Files tab."))
  }
})

test('a long cause makes the dialog taller, with every control inside it', async () => {
  const { autosaveFailureTemplate } = await load()
  const short = autosaveFailureTemplate('file', new Error('The write was aborted.'))
  const long = autosaveFailureTemplate('file', new Error(Array.from({ length: 80 }, () => 'word').join(' ')))
  assert.ok(long.h > short.h)
  for (const c of long.controls) assert.ok(c[3] + c[5] <= long.h, `${c[0]} ${c[6]} ends below the dialog`)
})
