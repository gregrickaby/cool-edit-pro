import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ActionName } from '../../src/application/actions.ts'
import {
  actionEntry,
  createDialogWatch,
  unattended,
  createScriptHost,
  effectCommandName,
  effectEntry,
  readEffectParams,
  toHostState,
  toRecorderState,
  type ScriptEffect,
  type ScriptHostDeps,
} from '../../src/application/script-host.ts'
import { scriptCommandName } from '../../src/application/script-commands-map.ts'
import { standardFavorites, type EffectStep } from '../../src/domain/settings.ts'

const effects: ScriptEffect[] = [
  { menu: 'Effects', name: 'Invert' },
  { menu: 'Effects > Amplitude', name: 'Channel Mixer' },
  { menu: 'Effects > Amplitude', name: 'Dynamics Processing' },
  { menu: 'Effects > Delay Effects', name: 'QuickVerb' },
  { menu: 'Effects > Special', name: 'Convolution' },
  { menu: 'Generate', name: 'DTMF Signals' },
  { menu: 'Effects > Noise Reduction', name: 'Click/Pop Eliminator' },
]
const effectCommands: Record<string, ActionName> = { 'Effects > Invert': 'invert' }
const step: EffectStep = standardFavorites[0].steps[0]

function fakeHost(over: Partial<ScriptHostDeps> = {}) {
  const calls: string[] = []
  const deps: ScriptHostDeps = {
    state: () => toHostState({ hasWave: true, rate: 48000, length: 100, cursor: 0, selection: null }),
    select: () => {},
    alert: () => {},
    effects,
    effectCommands,
    canRun: () => true,
    runAction: (a) => void calls.push(`action ${a}`),
    runStep: async (s) => void calls.push(`step ${s.effect}`),
    openEffect: async (n) => void calls.push(`dialog ${n}`),
    ...over,
  }
  return { host: createScriptHost(deps), calls }
}

test('toHostState and toRecorderState turn an exclusive selection into the script frames', () => {
  const w = { hasWave: true, rate: 48000, length: 1000, cursor: 10, selection: { start: 10, end: 20 } }
  assert.deepEqual(toHostState(w), {
    hasWave: true,
    hasSelection: true,
    rate: 48000,
    length: 1000,
    selStart: 10,
    selLength: 10,
    cursor: 10,
  })
  assert.deepEqual(toRecorderState(w), {
    hasWave: true,
    rate: 48000,
    length: 1000,
    cursor: 10,
    selStart: 10,
    selEnd: 19,
  })
  assert.equal(toRecorderState({ ...w, selection: null }).selEnd, -1)
  assert.equal(toHostState({ ...w, selection: null }).hasSelection, false)
})

test('a built-in command runs its action', async () => {
  const { host, calls } = fakeHost()
  await host.run('Reverse', [], false)
  await host.run('Amplitude\\Cut', [], false)
  assert.deepEqual(calls, ['action reverse', 'action cut'])
})

test('a built-in command that cannot run rejects', async () => {
  const { host } = fakeHost({ canRun: () => false })
  await assert.rejects(host.run('Cut', [], false), /Cut isn't available right now/)
})

test('an effect that runs an app action runs it', async () => {
  const { host, calls } = fakeHost()
  await host.run('invert', [], false)
  assert.deepEqual(calls, ['action invert'])
})

test('an effect with recorded settings runs them, and with pause opens its dialog', async () => {
  const entry = effectEntry(step, effects)
  assert.ok(entry)
  const { host, calls } = fakeHost()
  await host.run('Amplitude\\channel mixer', entry.params, false)
  await host.run('Channel Mixer', entry.params, true)
  assert.deepEqual(calls, ['step channel-mixer', 'dialog Channel Mixer'])
})

test('an effect with no readable settings opens its dialog', async () => {
  const { host, calls } = fakeHost()
  await host.run('QuickVerb', [], false)
  await host.run('QuickVerb', ['not json'], false)
  assert.deepEqual(calls, ['dialog QuickVerb', 'dialog QuickVerb'])
})

test('an unknown command rejects with its name', async () => {
  const { host } = fakeHost()
  await assert.rejects(host.run('Mystery\\Thing', [], false), /This command isn't in the app: Mystery\\Thing\./)
})

test('a dialog that cannot open rejects', async () => {
  const { host } = fakeHost({
    openEffect: async () => {
      throw new Error('No dialog.')
    },
  })
  await assert.rejects(host.run('Convolution', [], false), /No dialog/)
})

test('effectCommandName finds an effect by its id, with a few names set by hand', () => {
  assert.equal(effectCommandName('channel-mixer', effects), 'Channel Mixer')
  assert.equal(effectCommandName('click-pop-eliminator', effects), 'Click/Pop Eliminator')
  assert.equal(effectCommandName('quickverb', effects), 'QuickVerb')
  assert.equal(effectCommandName('dynamics', effects), 'Dynamics Processing')
  assert.equal(effectCommandName('dtmf', effects), 'DTMF Signals')
  assert.equal(effectCommandName('silence', effects), 'Generate Silence')
  assert.equal(effectCommandName('vocoder', effects), null)
})

test('effect settings round trip through one JSON parameter', () => {
  const entry = effectEntry(step, effects)
  assert.ok(entry)
  assert.equal(entry.command, 'Channel Mixer')
  assert.equal(entry.params.length, 1)
  assert.deepEqual(readEffectParams(entry.params), step)
})

test('readEffectParams refuses anything but one valid step', () => {
  assert.equal(readEffectParams([]), null)
  assert.equal(readEffectParams(['1', '2']), null)
  assert.equal(readEffectParams(['null']), null)
  assert.equal(readEffectParams(['{"effect":"nope","params":{}}']), null)
  assert.equal(readEffectParams(['{"effect":"channel-mixer","params":{}}']), null)
})

test('actionEntry names built-ins and effect-list commands, and skips the rest', () => {
  assert.deepEqual(actionEntry('cut', effects, effectCommands), { command: 'Cut', params: [] })
  assert.deepEqual(actionEntry('edit-left', effects, effectCommands), { command: 'Edit Left', params: [] })
  assert.deepEqual(actionEntry('invert', effects, effectCommands), { command: 'Invert', params: [] })
  assert.equal(actionEntry('zoom-in', effects, effectCommands), null)
  assert.equal(actionEntry('generate-silence', effects, effectCommands), null)
  assert.equal(scriptCommandName('generate-silence'), 'Generate Silence')
})

test('the host waits for an action that returns a promise', async () => {
  let finished = false
  const { host } = fakeHost({
    runAction: async () => {
      await new Promise((r) => setTimeout(r, 1))
      finished = true
    },
  })
  await host.run('Reverse', [], false)
  assert.equal(finished, true)
})

test('a dialog watch waits for the effect its dialog started, and fails when it fails or never ran', async () => {
  const ok = createDialogWatch()
  ok.ran(Promise.resolve(true))
  await ok.settle('Amplify')

  const failed = createDialogWatch()
  failed.ran(Promise.resolve(false))
  await assert.rejects(failed.settle('Amplify'), /Amplify was cancelled or failed\./)

  const changed = createDialogWatch()
  changed.changed()
  await changed.settle('Envelope')

  await assert.rejects(createDialogWatch().settle('Amplify'), /Amplify closed without running\./)
})

test('an unattended host refuses commands that would open a dialog', async () => {
  const calls: string[] = []
  const deps: ScriptHostDeps = {
    state: () => toHostState({ hasWave: true, rate: 48000, length: 100, cursor: 0, selection: null }),
    select: () => {},
    alert: () => {},
    effects,
    effectCommands,
    canRun: () => true,
    runAction: (a) => void calls.push(`action ${a}`),
    runStep: async (s) => void calls.push(`step ${s.effect}`),
    openEffect: async (n) => void calls.push(`dialog ${n}`),
  }
  const host = createScriptHost(unattended(deps))
  await host.run('Reverse', [], false)
  await host.run('Invert', [], false)
  await assert.rejects(
    Promise.resolve().then(() => host.run('Convert', [], false)),
    /^Error: Convert needs its dialog/,
  )
  await assert.rejects(
    Promise.resolve().then(() => host.run('New Sample Rate', [], false)),
    /needs its dialog/,
  )
  await assert.rejects(
    Promise.resolve().then(() => host.run('Generate Silence', [], false)),
    /needs its dialog/,
  )
  await assert.rejects(
    Promise.resolve().then(() => host.run(effects[1].name, [], false)),
    /needs its dialog/,
  )
  assert.deepEqual(calls, ['action reverse', 'action invert'])
})
