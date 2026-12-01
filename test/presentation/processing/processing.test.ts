import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ActionState } from '../../../src/application/actions.ts'
import type { Session } from '../../../src/application/session.ts'
import type { MultiStep } from '../../../src/domain/multi.ts'
import type { EffectStep } from '../../../src/domain/settings.ts'
import { createProcessing, type ProcessingDeps } from '../../../src/presentation/processing/processing.ts'
import type { ProcessingHandle } from '../../../src/presentation/processing/processing-dialog.ts'

type EffectOpts = NonNullable<Parameters<Session['runEffect']>[1]>
type MultiOpts = NonNullable<Parameters<Session['runMulti']>[3]>

interface Fakes {
  state?: Partial<ActionState>
  sessionBusy?: boolean
  effect?: number | null | Error
  multi?: { elapsedMs: number; files: [] } | null | Error
  /** Runs inside the effect, before it resolves. */
  during?: () => void
  crossfadeMs?: number
}

const effectStep = { effect: 'amplify', params: {} } as unknown as EffectStep
const generatorStep = { effect: 'noise', params: {} } as unknown as EffectStep
const multiStep = { effect: 'vocoder', params: {} } as unknown as MultiStep

function setup(f: Fakes = {}) {
  const log: string[] = []
  const status: string[] = []
  let cancel: (() => void) | undefined
  let effectOpts: EffectOpts | undefined
  let multiOpts: MultiOpts | undefined
  let recorded: { steps: readonly EffectStep[]; before: string } | undefined
  const state: ActionState = {
    busy: false,
    recording: false,
    hasAudio: true,
    hasSelection: false,
    fileOpen: true,
    hasClipboard: false,
    canUndo: false,
    canRedo: false,
    stereo: false,
    ...f.state,
  }
  const deps: ProcessingDeps<string> = {
    session: {
      busy: f.sessionBusy ?? false,
      actionState: () => state,
      runEffect: async (_steps: readonly EffectStep[], opts: EffectOpts) => {
        log.push('runEffect')
        effectOpts = opts
        f.during?.()
        if (f.effect instanceof Error) throw f.effect
        return f.effect === undefined ? 12.4 : f.effect
      },
      runMulti: async (_step: MultiStep, _ids: readonly string[], _names: readonly string[], opts: MultiOpts) => {
        log.push('runMulti')
        multiOpts = opts
        f.during?.()
        if (f.multi instanceof Error) throw f.multi
        return f.multi === undefined ? { elapsedMs: 99.6, files: [] } : f.multi
      },
    },
    busy: async <T>(work: () => Promise<T>) => {
      log.push('busy')
      return work()
    },
    openProcessing: (title: string, onCancel: () => void): ProcessingHandle => {
      log.push(`open ${title}`)
      cancel = onCancel
      return { progress: () => {}, close: () => void log.push('close') }
    },
    stopPlayback: () => void log.push('stop'),
    setStatus: (t: string) => {
      log.push(`status ${t}`)
      status.push(t)
    },
    updateButtons: () => void log.push('buttons'),
    render: () => void log.push('render'),
    viewEnd: () => 777,
    crossfadeMs: () => f.crossfadeMs,
    abortBatch: () => void log.push('abortBatch'),
    scriptState: () => {
      log.push('snapshot')
      return 'before'
    },
    recordSteps: (steps: readonly EffectStep[], before: string) => {
      log.push('record')
      recorded = { steps, before }
    },
  }
  return {
    processing: createProcessing(deps),
    log,
    status,
    cancel: () => cancel?.(),
    effectOpts: () => effectOpts,
    multiOpts: () => multiOpts,
    recorded: () => recorded,
  }
}

test('run does nothing when effects cannot run', async () => {
  const s = setup({ state: { hasAudio: false } })
  assert.equal(await s.processing.run([effectStep], 'Amplify'), false)
  assert.deepEqual(s.log, [])
})

test('run does nothing while busy', async () => {
  const s = setup({ state: { busy: true } })
  assert.equal(await s.processing.run([generatorStep], 'Noise'), false)
  assert.deepEqual(s.log, [])
})

test('a generator chain runs on an empty open file', async () => {
  const s = setup({ state: { hasAudio: false } })
  assert.equal(await s.processing.run([generatorStep], 'Noise'), true)
})

test('a generator chain needs an open file', async () => {
  const s = setup({ state: { fileOpen: false } })
  assert.equal(await s.processing.run([generatorStep], 'Noise'), false)
  assert.deepEqual(s.log, [])
})

test('run snapshots, stops, runs, reports, records and redraws', async () => {
  const s = setup({ crossfadeMs: 5 })
  assert.equal(await s.processing.run([effectStep], 'Amplify'), true)
  assert.deepEqual(s.log, [
    'snapshot',
    'stop',
    'status Amplify…',
    'open Amplify',
    'busy',
    'runEffect',
    'buttons',
    'status Amplify done in 12 ms.',
    'close',
    'record',
    'render',
  ])
  const opts = s.effectOpts()
  assert.equal(opts?.viewEnd, 777)
  assert.equal(opts?.crossfadeMs, 5)
  assert.equal(typeof opts?.onProgress, 'function')
  assert.equal(opts?.signal?.aborted, false)
  assert.deepEqual(s.recorded(), { steps: [effectStep], before: 'before' })
})

test('run passes no crossfade when there is none', async () => {
  const s = setup()
  await s.processing.run([effectStep], 'Amplify')
  assert.equal(s.effectOpts()?.crossfadeMs, undefined)
})

test('run that did not start reports nothing done and records nothing', async () => {
  const s = setup({ effect: null })
  assert.equal(await s.processing.run([effectStep], 'Amplify'), false)
  assert.deepEqual(s.status, ['Amplify…'])
  assert.deepEqual(s.log.slice(-2), ['close', 'render'])
  assert.equal(s.recorded(), undefined)
})

test('cancel aborts the run and the batch', async () => {
  const s = setup({ during: () => s.cancel() })
  assert.equal(await s.processing.run([effectStep], 'Amplify'), false)
  assert.equal(s.effectOpts()?.signal?.aborted, true)
  assert.ok(s.log.includes('abortBatch'))
  assert.deepEqual(s.status, ['Amplify…', 'Amplify cancelled.'])
  assert.equal(s.recorded(), undefined)
  assert.deepEqual(s.log.slice(-2), ['close', 'render'])
})

test('a failed run says why and still redraws', async () => {
  const s = setup({ effect: new Error('out of memory') })
  assert.equal(await s.processing.run([effectStep], 'Amplify'), false)
  assert.deepEqual(s.status, ['Amplify…', 'Amplify failed: out of memory'])
  assert.deepEqual(s.log.slice(-2), ['close', 'render'])
  assert.equal(s.recorded(), undefined)
})

test('runMulti does nothing while the session is busy', async () => {
  const s = setup({ sessionBusy: true })
  assert.equal(await s.processing.runMulti(multiStep, ['a', 'b'], ['out'], 'Vocoder'), false)
  assert.deepEqual(s.log, [])
})

test('runMulti reports the elapsed time', async () => {
  const s = setup()
  assert.equal(await s.processing.runMulti(multiStep, ['a', 'b'], ['out'], 'Vocoder'), true)
  assert.deepEqual(s.log, [
    'stop',
    'status Vocoder…',
    'open Vocoder',
    'busy',
    'runMulti',
    'buttons',
    'status Vocoder done in 100 ms.',
    'close',
    'render',
  ])
  assert.equal(s.multiOpts()?.signal?.aborted, false)
})

test('runMulti that produced nothing resolves false', async () => {
  const s = setup({ multi: null })
  assert.equal(await s.processing.runMulti(multiStep, ['a', 'b'], ['out'], 'Vocoder'), false)
  assert.deepEqual(s.status, ['Vocoder…'])
})

test('runMulti cancel leaves the batch alone', async () => {
  const s = setup({ during: () => s.cancel() })
  assert.equal(await s.processing.runMulti(multiStep, ['a', 'b'], ['out'], 'Vocoder'), false)
  assert.equal(s.multiOpts()?.signal?.aborted, true)
  assert.ok(!s.log.includes('abortBatch'))
  assert.deepEqual(s.status, ['Vocoder…', 'Vocoder cancelled.'])
})

test('runMulti failure says why and still redraws', async () => {
  const s = setup({ multi: new Error('rates differ') })
  assert.equal(await s.processing.runMulti(multiStep, ['a', 'b'], ['out'], 'Vocoder'), false)
  assert.deepEqual(s.status, ['Vocoder…', 'Vocoder failed: rates differ'])
  assert.deepEqual(s.log.slice(-2), ['close', 'render'])
})
