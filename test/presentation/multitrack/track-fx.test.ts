import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTrackFxRenderer, type TrackFxDeps } from '../../../src/presentation/multitrack/track-fx.ts'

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
    setStatus: (text: string) => void status.push(text),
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
  assert.equal(s.status.at(-1), 'Background mixing failed: worker died')
  const again = s.render()
  await again
  assert.equal(s.status.at(-1), 'Background mixing failed: worker died')
  assert.equal(s.status.filter((t) => t.startsWith('Background mixing track')).length, 2)
})

test('the render reports the tracks it left dry', async () => {
  const done = setup([[0], []])
  done.release()
  assert.deepEqual(await done.render(), [])
  const failed = setup([[1]], true)
  failed.release()
  assert.deepEqual(await failed.render(), [1])
})
