import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Multitrack } from '../../../src/application/multitrack.ts'
import { createTrackFxRenderer, type TrackFxDeps } from '../../../src/presentation/multitrack/track-fx.ts'

/** A rack step. It throws `error` when it has one, and works when it has none. */
interface Step {
  error?: string
  track: number
}

/** A session with a block on tracks 1 to 3 (indexes 0 to 2), and a rack on each index in `racks`. */
function setup(racks: Record<number, Omit<Step, 'track'>>) {
  const multitrack = new Multitrack()
  for (let i = 0; i < 3; i++) {
    multitrack.currentTrack = i
    multitrack.insert(`s${i}`, `s${i}`, {
      format: { sampleRate: 48000, bits: 32, channels: 1 },
      data: [new Float32Array(10)],
    })
  }
  const rack = (index: number, step: Omit<Step, 'track'>) =>
    multitrack.setTrackFx(index, [{ name: 'fx', step: { ...step, track: index } as never }])
  for (const [index, step] of Object.entries(racks)) rack(Number(index), step)

  const status: string[] = []
  const held = new Map<number, Promise<void>>()
  const started = new Map<number, () => void>()
  /** Holds the render of a track until `release`. `running` resolves when that render starts. */
  const hold = (index: number) => {
    const gate: { release?: () => void } = {}
    held.set(
      index,
      new Promise<void>((resolve) => {
        gate.release = resolve
      }),
    )
    const running = new Promise<void>((resolve) => void started.set(index, resolve))
    return { running, release: () => gate.release?.() }
  }
  const deps: TrackFxDeps = {
    multitrack,
    runChain: async (data, _rate, steps) => {
      const step = steps[0] as unknown as Step
      started.get(step.track)?.()
      await held.get(step.track)
      if (step.error) throw new Error(step.error)
      return data
    },
    setStatus: (text) => {
      // A renderer that retries for ever gets an error here, so the test fails instead of hanging.
      if (status.push(text) > 50) throw new Error('too many status updates')
    },
  }
  const render = createTrackFxRenderer(deps)
  return { multitrack, render, rack, hold, status }
}

test('one failed track is named', async () => {
  const s = setup({ 0: { error: 'worker died' }, 2: {} })
  await s.render()
  assert.equal(s.status.at(-1), 'Background mixing failed on track 1: worker died')
})

test('several failed tracks are named, with the error of the last one', async () => {
  const s = setup({ 0: { error: 'worker died' }, 1: {}, 2: { error: 'out of memory' } })
  await s.render()
  assert.equal(s.status.at(-1), 'Background mixing failed on tracks 1, 3: out of memory')
})

test('a failed track that renders on the retry is not named', async () => {
  const s = setup({ 0: { error: 'worker died' }, 2: { error: 'out of memory' } })
  const third = s.hold(2)
  const job = s.render()
  // The job ending first is the other way out, so a render that never starts cannot hang the test.
  await Promise.race([third.running, job])
  s.rack(0, {})
  assert.equal(s.render(), job)
  third.release()
  await job
  assert.equal(s.status.at(-1), 'Background mixing failed on track 3: out of memory')
  assert.deepEqual(s.multitrack.staleFx(), [2])
})

test('tracks are named in track order when a later track fails first', async () => {
  const s = setup({ 2: { error: 'out of memory' } })
  const third = s.hold(2)
  const job = s.render()
  await Promise.race([third.running, job])
  s.rack(0, { error: 'worker died' })
  third.release()
  await job
  assert.equal(s.status.at(-1), 'Background mixing failed on tracks 1, 3: out of memory')
})

test('the failure is reported once in a job', async () => {
  const s = setup({ 0: { error: 'worker died' }, 1: { error: 'out of memory' }, 2: {} })
  await s.render()
  assert.equal(s.status.filter((text) => text.includes('failed')).length, 1)
})
