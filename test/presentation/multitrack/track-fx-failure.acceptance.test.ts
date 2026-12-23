import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Multitrack } from '../../../src/application/multitrack.ts'
import type { MixRequest } from '../../../src/domain/multitrack.ts'
import { createTrackFxRenderer, type TrackFxDeps } from '../../../src/presentation/multitrack/track-fx.ts'

interface Step {
  effect: 'works' | 'broken'
  track: number
}

const failedOn = (named: string) => `Background mixing failed on ${named}: worker died`

/** A session with a block on tracks 1 to 3 (indexes 0 to 2), and a rack on each index in `racks`. */
function setup(racks: Record<number, Step['effect']>) {
  const multitrack = new Multitrack()
  for (let i = 0; i < 3; i++) {
    multitrack.currentTrack = i
    multitrack.insert(`s${i}`, `s${i}`, {
      format: { sampleRate: 48000, bits: 32, channels: 1 },
      data: [new Float32Array(10)],
    })
  }
  const rack = (index: number, effect: Step['effect']) =>
    multitrack.setTrackFx(index, [{ name: effect, step: { effect, track: index } as never }])
  for (const [index, effect] of Object.entries(racks)) rack(Number(index), effect)

  const tried: number[] = []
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
      tried.push(step.track)
      started.get(step.track)?.()
      await held.get(step.track)
      if (step.effect === 'broken') throw new Error('worker died')
      return data
    },
    setStatus: (text) => {
      // A renderer that retries for ever gets an error here, so the test fails instead of hanging.
      if (status.push(text) > 50) throw new Error('too many status updates')
    },
  }
  const render = createTrackFxRenderer(deps)
  return { multitrack, render, rack, hold, tried, status }
}

const tries = (tried: number[], index: number) => tried.filter((t) => t === index).length

test('a track that fails does not stop the tracks after it', async () => {
  const s = setup({ 0: 'broken', 2: 'works' })
  await s.render()
  assert.equal(tries(s.tried, 2), 1, 'track 3 is rendered')
  assert.equal(tries(s.tried, 0), 1, 'track 1 is tried once')
  assert.deepEqual(s.multitrack.staleFx(), [0])
})

test('the failure is the last status after the other tracks render', async () => {
  const s = setup({ 0: 'broken', 2: 'works' })
  await s.render()
  assert.equal(s.status.at(-1), failedOn('track 1'))
})

test('the next call tries a failed track again', async () => {
  const s = setup({ 0: 'broken', 2: 'works' })
  await s.render()
  await s.render()
  assert.equal(tries(s.tried, 0), 2)
})

test('a failed track given a working rack during the job is rendered by that job', async () => {
  const s = setup({ 0: 'broken', 2: 'works' })
  const third = s.hold(2)
  const job = s.render()
  // The job ending first is the other way out, so a renderer that stops at track 1 cannot hang the test.
  await Promise.race([third.running, job])
  assert.equal(tries(s.tried, 2), 1, 'track 3 renders while the job runs')
  assert.equal(tries(s.tried, 0), 1)
  s.rack(0, 'works')
  assert.equal(s.render(), job)
  third.release()
  await job
  assert.deepEqual(s.multitrack.staleFx(), [])
  assert.equal(s.status.at(-1), 'Ready.')
})

test('when every stale track fails, each is tried once and the job ends', async () => {
  const s = setup({ 0: 'broken', 1: 'broken', 2: 'broken' })
  await s.render()
  assert.deepEqual(
    s.tried.toSorted((a, b) => a - b),
    [0, 1, 2],
  )
  assert.equal(s.status.at(-1), failedOn('tracks 1, 2, 3'))
})

test('a failure on the last track is the last status', async () => {
  const s = setup({ 0: 'works', 2: 'broken' })
  await s.render()
  assert.deepEqual(s.multitrack.staleFx(), [2])
  assert.equal(s.status.at(-1), failedOn('track 3'))
})

test('mixdown has the wet audio of the track rendered after a failure', async () => {
  const s = setup({ 0: 'broken', 2: 'works' })
  await s.render()
  const requests: MixRequest[] = []
  await s.multitrack.mixDown({}, async (request) => {
    requests.push(request)
    return null as never
  })
  const [first, , third] = s.multitrack.session.tracks
  assert.equal(requests[0]?.wet?.has(third), true, 'track 3 is wet')
  assert.equal(requests[0]?.wet?.has(first), false, 'track 1 is dry')
})
