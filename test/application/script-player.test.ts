import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ScriptPlayer, type ScriptPlayOptions } from '../../src/application/script-player.ts'
import { ScriptRecorder, type RecorderState } from '../../src/application/script-recorder.ts'
import type { ScriptHost, ScriptHostState } from '../../src/application/ports.ts'
import { parseCollection, writeCollection, type Script } from '../../src/domain/script.ts'

type Call = ['select', number, number] | ['run', string, string[], boolean] | ['alert', string]

function fakeHost(state: Partial<ScriptHostState>, run?: (command: string) => Promise<void>) {
  const calls: Call[] = []
  const host: ScriptHost = {
    state: () => ({
      hasWave: true,
      hasSelection: false,
      rate: 48000,
      length: 1000,
      selStart: 0,
      selLength: 0,
      cursor: 0,
      ...state,
    }),
    select: (a, b) => void calls.push(['select', a, b]),
    run: async (c, p, pause) => {
      calls.push(['run', c, p, pause])
      await run?.(c)
    },
    alert: (m) => void calls.push(['alert', m]),
  }
  return { host, calls }
}

const wave = (over: Partial<RecorderState>): RecorderState => ({
  rate: 48000,
  length: 1000,
  selStart: 0,
  selEnd: -1,
  cursor: 0,
  hasWave: true,
  ...over,
})

const opts: ScriptPlayOptions = { pauseAtDialogs: false, alertWhenComplete: false, relativeToCursor: false }
const script = (mode: 1 | 2 | 4, steps: Script['steps']): Script => ({ title: 't', description: [], mode, steps })
const step = (command: string, selection?: Script['steps'][number]['selection']) => ({
  command,
  params: [],
  extra: [],
  selection,
})

test('selects, then runs each step with its alias resolved', async () => {
  const { host, calls } = fakeHost({})
  const s = script(2, [step('Compressor', { from: 100, to: 199, scaled: 1000 }), step('Cut')])
  const r = await new ScriptPlayer(host, { ...opts, pauseAtDialogs: true }).play(s)
  assert.deepEqual(r, { ok: true })
  assert.deepEqual(calls, [
    ['select', 100, 199],
    ['run', 'Dynamics', [], true],
    ['run', 'Cut', [], true],
  ])
})

test('mode mismatches alert and run nothing', async () => {
  const cases: [Partial<ScriptHostState>, 1 | 2 | 4, RegExp][] = [
    [{}, 1, /Close the current wave/],
    [{ hasSelection: true, selLength: 10 }, 2, /entire wave/],
    [{}, 4, /highlighted selection/],
  ]
  for (const [state, mode, text] of cases) {
    const { host, calls } = fakeHost(state)
    const r = await new ScriptPlayer(host, opts).play(script(mode, [step('Cut')]))
    assert.deepEqual(r, { ok: false })
    assert.equal(calls.length, 1)
    assert.equal(calls[0][0], 'alert')
    assert.match(String(calls[0][1]), text)
    assert.match(String(calls[0][1]), /wrong mode/)
  }
})

test('mode 1 plays with no wave open', async () => {
  const { host, calls } = fakeHost({ hasWave: false })
  const r = await new ScriptPlayer(host, opts).play(script(1, [step('New')]))
  assert.equal(r.ok, true)
  assert.deepEqual(calls, [['run', 'New', [], false]])
})

test('relativeToCursor offsets mode 2 positions', async () => {
  const sel = { from: 10, to: 19, scaled: 1000 }
  const off = fakeHost({ cursor: 200 })
  await new ScriptPlayer(off.host, opts).play(script(2, [step('', sel)]))
  assert.deepEqual(off.calls, [['select', 10, 19]])
  const on = fakeHost({ cursor: 200 })
  await new ScriptPlayer(on.host, { ...opts, relativeToCursor: true }).play(script(2, [step('', sel)]))
  assert.deepEqual(on.calls, [['select', 210, 219]])
})

test('mode 4 scales against the selection and offsets by its start', async () => {
  const { host, calls } = fakeHost({ hasSelection: true, selStart: 500, selLength: 100 })
  await new ScriptPlayer(host, opts).play(script(4, [step('', { from: 0, to: 49, scaled: 200 })]))
  assert.deepEqual(calls, [['select', 500, 524]])
})

test('the complete alert follows alertWhenComplete', async () => {
  const on = fakeHost({})
  await new ScriptPlayer(on.host, { ...opts, alertWhenComplete: true }).play(script(2, [step('Cut')]))
  assert.deepEqual(on.calls.at(-1), ['alert', 'You finished the script.'])
  const off = fakeHost({})
  await new ScriptPlayer(off.host, opts).play(script(2, [step('Cut')]))
  assert.ok(off.calls.every((c) => c[0] !== 'alert'))
})

test('stop aborts between steps', async () => {
  let player: ScriptPlayer | undefined
  const { host, calls } = fakeHost({}, async () => player?.stop())
  player = new ScriptPlayer(host, { ...opts, alertWhenComplete: true })
  const r = await player.play(script(2, [step('Cut'), step('Copy')]))
  assert.deepEqual(r, { ok: false, stopped: true })
  assert.deepEqual(calls, [['run', 'Cut', [], false]])
})

test('a failing step stops the script with an alert naming it', async () => {
  const { host, calls } = fakeHost({}, async (c) => {
    if (c === 'Copy') throw new Error('Nothing is selected.')
  })
  const r = await new ScriptPlayer(host, { ...opts, alertWhenComplete: true }).play(
    script(2, [step('Cut'), step('Copy'), step('Paste')]),
  )
  assert.deepEqual(r, { ok: false })
  assert.equal(calls.length, 3)
  const alert = calls[2]
  assert.equal(alert[0], 'alert')
  assert.match(String(alert[1]), /step 2, Copy\. Nothing is selected\./)
})

test('a recorded script plays back the same calls through the text format', async () => {
  const rec = new ScriptRecorder()
  rec.start('Round', wave({ selStart: 100, selEnd: 299 }))
  rec.record({ command: 'Copy', params: [] }, wave({ selStart: 100, selEnd: 299 }))
  rec.record({ command: 'Reverse', params: [] }, wave({ selStart: 150, selEnd: 199 }))
  rec.record({ command: 'Dynamics', params: ['Rickaby (Gump - Comp)'] }, wave({ cursor: 120 }))
  const text = writeCollection({ scripts: [rec.stop()] })
  const parsed = parseCollection(text).scripts[0]
  const { host, calls } = fakeHost({ hasSelection: true, selStart: 100, selLength: 200, cursor: 100 })
  const r = await new ScriptPlayer(host, opts).play(parsed)
  assert.equal(r.ok, true)
  assert.deepEqual(calls, [
    ['run', 'Copy', [], false],
    ['select', 150, 199],
    ['run', 'Reverse', [], false],
    ['select', 120, 119],
    ['run', 'Dynamics', ['Rickaby (Gump - Comp)'], false],
  ])
})

test('mode 2 scales each step against the wave length at that step', async () => {
  let length = 1000
  const calls: Call[] = []
  const host: ScriptHost = {
    state: () => ({ hasWave: true, hasSelection: false, rate: 48000, length, selStart: 0, selLength: 0, cursor: 0 }),
    select: (a, b) => void calls.push(['select', a, b]),
    run: async (c, p, pause) => {
      calls.push(['run', c, p, pause])
      if (c === 'Cut') length = 2000
    },
    alert: (m) => void calls.push(['alert', m]),
  }
  const s = script(2, [
    step('Cut', { from: 0, to: 99, scaled: 500 }),
    step('Reverse', { from: 0, to: 99, scaled: 500 }),
  ])
  await new ScriptPlayer(host, opts).play(s)
  assert.deepEqual(calls, [
    ['select', 0, 199],
    ['run', 'Cut', [], false],
    ['select', 0, 399],
    ['run', 'Reverse', [], false],
  ])
})
