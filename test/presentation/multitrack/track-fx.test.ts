import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTrackFxRenderer, type TrackFxDeps } from '../../../src/presentation/multitrack/track-fx.ts'

/** A `setStatus` that keeps each text in `status`. */
const record = (status: string[]) => (text: string) => {
  // A renderer that retries for ever gets an error here, so the test fails instead of hanging.
  if (status.push(text) > 50) throw new Error('too many status updates')
}

function setup(stale: number[][], renderThrows = false) {
  const status: string[] = []
  const rendered: number[] = []
  let calls = 0
  const hold: { release?: () => void } = {}
  const gate = new Promise<void>((resolve) => {
    hold.release = resolve
  })
  const release = () => hold.release?.()
  const deps: TrackFxDeps = {
    multitrack: {
      staleFx: () => stale[calls] ?? [],
      renderFx: async (index: number, run: TrackFxDeps['runChain']) => {
        await gate
        if (renderThrows) throw new Error('worker died')
        await run([], 48000, [])
        rendered.push(index)
        calls++
        return true
      },
    },
    runChain: async () => [],
    setStatus: record(status),
  }
  const render = createTrackFxRenderer(deps)
  return { render, status, rendered, release }
}

test('renders each stale track in turn until none is left', async () => {
  const s = setup([[2, 4], [4], []])
  s.release()
  await s.render()
  assert.deepEqual(s.rendered, [2, 4])
  assert.deepEqual(s.status, ['Background mixing track 3...', 'Ready.', 'Background mixing track 5...', 'Ready.'])
})

test('does nothing when no track is stale', async () => {
  const s = setup([[]])
  await s.render()
  assert.deepEqual(s.rendered, [])
  assert.deepEqual(s.status, [])
})

test('a call while a render runs waits for that one', async () => {
  const s = setup([[0], []])
  const first = s.render()
  const second = s.render()
  assert.equal(first, second)
  s.release()
  await second
  assert.deepEqual(s.rendered, [0])
})

test('a failed render shows the error and lets the next call start again', async () => {
  const s = setup([[1]], true)
  s.release()
  await s.render()
  assert.equal(s.status.at(-1), 'Background mixing failed on track 2: worker died')
  const again = s.render()
  await again
  assert.equal(s.status.at(-1), 'Background mixing failed on track 2: worker died')
  assert.equal(s.status.filter((t) => t.startsWith('Background mixing track')).length, 2)
})

/** Stale tracks the test edits, where track 1 (index 0) always fails and `during` runs as a render is under way. */
function failing(tracks: number[], during: (s: ReturnType<typeof failing>, index: number) => void) {
  const stale = new Set(tracks)
  const status: string[] = []
  const tried: number[] = []
  const broken = { check: false }
  const deps: TrackFxDeps = {
    multitrack: {
      staleFx: () => {
        if (broken.check) {
          broken.check = false
          throw new Error('no session')
        }
        return [...stale].toSorted((a, b) => a - b)
      },
      renderFx: async (index: number) => {
        tried.push(index)
        await Promise.resolve()
        during(s, index)
        if (index === 0) throw new Error('worker died')
        stale.delete(index)
        return true
      },
    },
    runChain: async (data) => data,
    setStatus: record(status),
  }
  const s = { render: createTrackFxRenderer(deps), stale, status, tried, broken }
  return s
}

test('a stale check that throws after a render started ends the job, and a later call works', async () => {
  const s = failing([1, 2], (t) => void (t.broken.check = t.tried.length === 1))
  await s.render()
  assert.equal(s.status.at(-1), 'Background mixing failed: no session')
  await s.render()
  assert.deepEqual(s.tried, [1, 2])
  assert.equal(s.status.at(-1), 'Ready.')
})

test('a track edited while its own failing render runs is retried', async () => {
  const s = failing([0, 1], (t) => {
    if (t.tried.length === 1) void t.render()
  })
  await s.render()
  assert.deepEqual(s.tried, [0, 1, 0])
})

test('a failed track whose rack is removed during the job ends on Ready', async () => {
  const s = failing([0, 1], (t, index) => {
    if (index === 1) t.stale.delete(0)
  })
  await s.render()
  assert.deepEqual(s.tried, [0, 1])
  assert.equal(s.status.at(-1), 'Ready.')
})

test('a call during the job on a track that always fails ends after one retry', async () => {
  const s = failing([0], (t) => {
    if (t.tried.length === 1) void t.render()
  })
  await s.render()
  assert.deepEqual(s.tried, [0, 0])
  assert.equal(s.status.at(-1), 'Background mixing failed on track 1: worker died')
})

/** Stale tracks the test edits, each failing with its text in `errors`, if it has one. */
function withErrors(errors: Map<number, string>) {
  const stale = new Set<number>()
  const status: string[] = []
  const tried: number[] = []
  const render = createTrackFxRenderer({
    multitrack: {
      staleFx: () => [...stale].toSorted((a, b) => a - b),
      renderFx: async (index: number) => {
        tried.push(index)
        await Promise.resolve()
        const error = errors.get(index)
        if (error) throw new Error(error)
        stale.delete(index)
        return true
      },
    },
    runChain: async (data) => data,
    setStatus: record(status),
  })
  return { render, stale, status, tried }
}

test('a call during one job does not add a retry to the next job', async () => {
  const errors = new Map<number, string>()
  const s = withErrors(errors)
  s.stale.add(1)
  const first = s.render()
  assert.equal(s.render(), first)
  await first
  errors.set(0, 'worker died')
  s.stale.add(0)
  await s.render()
  assert.deepEqual(s.tried, [1, 0])
})

test('with two failed tracks the status shows the later error', async () => {
  const s = withErrors(
    new Map([
      [0, 'first error'],
      [1, 'second error'],
    ]),
  )
  s.stale.add(0).add(1)
  await s.render()
  assert.equal(s.status.at(-1), 'Background mixing failed on tracks 1, 2: second error')
})
