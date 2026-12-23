import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fillSingleClick } from '../../src/domain/effects/click-pop-fill-single.ts'
import { SMOOTH_DELETE_HALF_SPAN, smoothJoin, smoothJoinRange } from '../../src/domain/smooth-delete.ts'

const ramp = (n: number, f: (i: number) => number) => Float32Array.from({ length: n }, (_, i) => f(i))
const step = (n: number, at: number) => ramp(n, (i) => (i < at ? 0.5 * Math.sin(i / 7) : -0.4 + 0.3 * Math.cos(i / 5)))

test('the join is filled as one click over 32 frames either side, as Fill Single Click with FFT Auto', () => {
  const ch = [step(4000, 2000), step(4000, 2000).map((x) => -x)]
  const want = fillSingleClick(ch, 2000 - 32, 2000 + 32, { fftSize: 64, fftAuto: true })
  const got = smoothJoin(ch, 2000)
  assert.equal(SMOOTH_DELETE_HALF_SPAN, 32)
  assert.deepEqual(got, want)
  assert.notDeepEqual(got[0], ch[0])
})

test('only frames near the join change', () => {
  const ch = [step(4000, 2000)]
  const out = smoothJoin(ch, 2000)
  for (let i = 0; i < 4000; i++) if (Math.abs(i - 2000) > 128) assert.equal(out[0][i], ch[0][i], `frame ${i}`)
})

test('a join near the file edges reads silence past them, as the fill does', () => {
  const ch = [step(300, 40)]
  assert.deepEqual(smoothJoin(ch, 40), fillSingleClick(ch, 8, 72, { fftSize: 64, fftAuto: true }))
  const end = [step(300, 270)]
  assert.deepEqual(smoothJoin(end, 270), fillSingleClick(end, 238, 302, { fftSize: 64, fftAuto: true }))
})

test('a join at the first frame or the last leaves the audio alone', () => {
  const ch = [step(300, 150)]
  assert.equal(smoothJoin(ch, 0), ch)
  assert.equal(smoothJoin(ch, 299), ch)
  assert.equal(smoothJoin(ch, 300), ch)
  assert.equal(smoothJoin([new Float32Array(0)], 0)[0].length, 0)
})

test('the input is not changed', () => {
  const ch = [step(4000, 2000)]
  const copy = ch[0].slice()
  smoothJoin(ch, 2000)
  assert.deepEqual(ch[0], copy)
})

test('the join range covers every frame the fill changed, up to both ends', () => {
  const ch = [step(600, 300)]
  for (const pos of [1, 5, 40, 200, 300, 400, 560, 594, 598]) {
    const { start, end } = smoothJoinRange(600, pos)
    const out = smoothJoin(ch, pos)[0]
    assert.ok(start >= 0 && start <= pos && end > pos && end <= 600, `range at ${pos}`)
    for (let i = 0; i < 600; i++) if (i < start || i >= end) assert.equal(out[i], ch[0][i], `join ${pos}, frame ${i}`)
  }
})

test('the join range is empty where the join is left alone', () => {
  for (const pos of [0, 299, 300]) assert.deepEqual(smoothJoinRange(300, pos), { start: pos, end: pos })
})
