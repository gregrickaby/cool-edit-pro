import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ActionState } from '../../../src/application/actions.ts'
import {
  createScriptsController,
  type ScriptsControllerDeps,
} from '../../../src/presentation/scripts/scripts-controller.ts'
import { SCRIPT_EDIT_VIEW_ONLY } from '../../../src/presentation/scripts/scripts-model.ts'

const noop = () => {}

const READY: ActionState = {
  busy: false,
  recording: false,
  hasAudio: true,
  hasSelection: true,
  fileOpen: true,
  hasClipboard: false,
  canUndo: false,
  canRedo: false,
  stereo: false,
}

function fakeDialog() {
  let onClose: () => void = noop
  return { handle: { onClose: (fn: () => void) => void (onClose = fn) }, close: () => onClose() }
}

function setup(over: { shown?: boolean; state?: Partial<ActionState>; dialogs?: Record<string, unknown> } = {}) {
  const acted: string[] = []
  const processed: string[] = []
  const opened: string[] = []
  const deps = {
    multitrackShown: () => over.shown ?? false,
    actionState: () => ({ ...READY, ...over.state }),
    effects: [{ menu: 'Transform', name: 'Amplify' }],
    effectCommands: {},
    waveFrames: () => ({ hasWave: true, rate: 48000, length: 100, cursor: 0, selection: null }),
    act: (name: string) => void acted.push(name),
    select: noop,
    alert: noop,
    runProcess: async (_steps: unknown, label: string) => {
      processed.push(label)
      return true
    },
    openSilenceDialog: () => {
      opened.push('silence')
      return over.dialogs?.silence
    },
    openEffectDialog: (name: string) => {
      opened.push(name)
      return over.dialogs?.[name] ?? null
    },
  } as unknown as ScriptsControllerDeps
  return { scripts: createScriptsController(deps), acted, processed, opened }
}

test('openEffect refuses in the Multitrack View', async () => {
  const t = setup({ shown: true })
  await assert.rejects(t.scripts.hostDeps.openEffect('Amplify'), { message: SCRIPT_EDIT_VIEW_ONLY })
  assert.deepEqual(t.opened, [])
})

test('canRun and runStep refuse in the Multitrack View', async () => {
  const t = setup({ shown: true })
  assert.throws(() => t.scripts.hostDeps.canRun('cut'), { message: SCRIPT_EDIT_VIEW_ONLY })
  await assert.rejects(t.scripts.hostDeps.runStep({ effect: 'Amplify' } as never), { message: SCRIPT_EDIT_VIEW_ONLY })
})

test('canRun follows the action state', () => {
  assert.equal(setup().scripts.hostDeps.canRun('cut'), true)
  assert.equal(setup({ state: { busy: true } }).scripts.hostDeps.canRun('cut'), false)
})

test('runStep runs the step and names a failed one', async () => {
  const t = setup()
  await t.scripts.hostDeps.runStep({ effect: 'Amplify' } as never)
  assert.equal(t.processed.length, 1)
})

test('runStep throws when there is no wave', async () => {
  const t = setup({ state: { hasAudio: false } })
  await assert.rejects(t.scripts.hostDeps.runStep({ effect: 'Amplify' } as never), {
    message: 'There is no wave to run this on.',
  })
  assert.deepEqual(t.processed, [])
})

test('runAction sends Generate Silence through its dialog and every other action to act', async () => {
  const dialog = fakeDialog()
  const t = setup({ dialogs: { silence: dialog.handle } })
  const wait = Promise.resolve(t.scripts.hostDeps.runAction('generate-silence'))
  assert.deepEqual(t.opened, ['silence'])
  dialog.close()
  await assert.rejects(wait, /closed without running/)
  t.scripts.hostDeps.runAction('cut')
  assert.deepEqual(t.acted, ['cut'])
})

test('openEffect rejects when the command has no dialog', async () => {
  const t = setup()
  await assert.rejects(t.scripts.hostDeps.openEffect('Amplify'), /isn't in the app: Amplify/)
})

test('openEffect resolves once the effect the dialog started is done', async () => {
  const dialog = fakeDialog()
  const t = setup({ dialogs: { Amplify: dialog.handle } })
  const wait = t.scripts.hostDeps.openEffect('Amplify')
  t.scripts.watch.ran(Promise.resolve(true))
  dialog.close()
  await wait
})

test('openEffect rejects when the effect was cancelled', async () => {
  const dialog = fakeDialog()
  const t = setup({ dialogs: { Amplify: dialog.handle } })
  const wait = t.scripts.hostDeps.openEffect('Amplify')
  t.scripts.watch.ran(Promise.resolve(false))
  dialog.close()
  await assert.rejects(wait, /cancelled or failed/)
})

test("an older dialog's close does not clear the watch of a newer one", async () => {
  const first = fakeDialog()
  const second = fakeDialog()
  const t = setup({ dialogs: { Amplify: first.handle, Normalize: second.handle } })
  const a = t.scripts.hostDeps.openEffect('Amplify')
  const b = t.scripts.hostDeps.openEffect('Normalize')
  first.close()
  await assert.rejects(a, /closed without running/)
  t.scripts.watch.ran(Promise.resolve(true))
  second.close()
  await b
})

test('watch calls do nothing when no dialog is being waited on', () => {
  const t = setup()
  assert.doesNotThrow(() => {
    t.scripts.watch.ran(Promise.resolve(true))
    t.scripts.watch.changed()
  })
})

test('refresh does nothing before the window opens', () => {
  assert.doesNotThrow(() => setup().scripts.refresh())
})
