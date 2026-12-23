import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTrackFxRenderer, type TrackFxDeps } from '../../../src/presentation/multitrack/track-fx.ts'

function setup({ firstCheckThrows = false } = {}) {
  const stale: number[] = []
  const status: string[] = []
  const rendered: number[] = []
  const hold: { release?: () => void } = {}
  const gate = new Promise<void>((resolve) => {
    hold.release = resolve
  })
  const release = () => hold.release?.()
  let checks = 0
  const deps: TrackFxDeps = {
    multitrack: {
      staleFx: () => {
        if (checks++ === 0 && firstCheckThrows) throw new Error('no session')
        return [...stale]
      },
      renderFx: async (index: number) => {
        await gate
        rendered.push(index)
        stale.splice(stale.indexOf(index), 1)
        return true
      },
    },
    runChain: async (data) => data,
    setStatus: (text: string) => void status.push(text),
  }
  const render = createTrackFxRenderer(deps)
  return { render, stale, status, rendered, release }
}

test('a track that goes stale after an idle call is rendered once', async () => {
  const s = setup()
  s.release()
  await s.render()
  s.stale.push(0)
  await s.render()
  assert.deepEqual(s.rendered, [0])
})

test('several idle calls in a row do not stop a later render', async () => {
  const s = setup()
  s.release()
  await s.render()
  await s.render()
  await s.render()
  s.stale.push(1)
  await s.render()
  assert.deepEqual(s.rendered, [1])
})

test('an error on the first stale check does not stop a later render', async () => {
  const s = setup({ firstCheckThrows: true })
  s.release()
  await s.render()
  assert.equal(s.status.at(-1), 'Background mixing failed: no session')
  s.stale.push(0)
  await s.render()
  assert.deepEqual(s.rendered, [0])
})

test('a call during a render after an idle call gets that render', async () => {
  const s = setup()
  await s.render()
  s.stale.push(0)
  const first = s.render()
  const second = s.render()
  assert.equal(first, second)
  s.release()
  await second
  assert.deepEqual(s.rendered, [0])
})

test('a new render starts after one finishes', async () => {
  const s = setup()
  s.release()
  s.stale.push(0)
  await s.render()
  s.stale.push(1)
  await s.render()
  assert.deepEqual(s.rendered, [0, 1])
})
