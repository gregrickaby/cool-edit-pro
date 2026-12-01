import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildPyramid,
  hasPyramid,
  pyramidFor,
  pyramidPeaks,
  rangeOf,
  viewPeaks,
} from '../../../src/presentation/edit-view/peak-pyramid.ts'
import { computePeaks } from '../../../src/presentation/waveform.ts'

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

test('pyramid levels hold each block min and max, partial last block included', () => {
  const samples = new Float32Array(300)
  samples[10] = -0.5
  samples[299] = 0.75
  const [l256, l4096] = buildPyramid(samples)
  assert.deepEqual([...l256], [-0.5, 0, 0, 0.75])
  assert.deepEqual([...l4096], [-0.5, 0.75])
})

test('pyramidFor builds once per array', () => {
  const samples = new Float32Array(1000)
  assert.equal(pyramidFor(samples), pyramidFor(samples))
  assert.notEqual(pyramidFor(samples), pyramidFor(new Float32Array(1000)))
})

test('pyramidPeaks matches computePeaks for empty and 1-sample arrays', () => {
  for (const samples of [new Float32Array(0), new Float32Array([0.3])]) {
    for (const view of [
      { start: 0, spp: 0.25 },
      { start: 0, spp: 1 },
      { start: -3, spp: 2 },
      { start: 0, spp: 1e6 },
    ]) {
      assert.deepEqual(pyramidPeaks(samples, view, 7), computePeaks(samples, view, 7))
    }
  }
})

test('pyramidPeaks matches computePeaks over random views', () => {
  const r = rng(42)
  const lengths = [2, 255, 256, 257, 4095, 4097, 65535, 65537, 300_001]
  for (const length of lengths) {
    const samples = new Float32Array(length)
    for (let i = 0; i < length; i++) samples[i] = r() * 2 - 1
    for (let n = 0; n < 40; n++) {
      const spp = 10 ** (r() * 7 - 1.5)
      const start = r() < 0.1 ? -r() * 100 : r() * length * 1.1
      const view = { start: r() < 0.3 ? Math.floor(start) : start, spp }
      const width = 1 + Math.floor(r() * 300)
      assert.deepEqual(
        pyramidPeaks(samples, view, width),
        computePeaks(samples, view, width),
        JSON.stringify({ length, view, width }),
      )
    }
  }
})

test('viewPeaks scans zoomed-in views directly and only builds a pyramid when zoomed out', () => {
  const samples = new Float32Array(4_000_000).map((_, i) => Math.sin(i / 7))
  const near = { start: 1000, spp: 2 }
  assert.deepEqual(viewPeaks(samples, near, 500), computePeaks(samples, near, 500))
  assert.equal(hasPyramid(samples), false)
  const far = { start: 0, spp: 4000 }
  assert.deepEqual(viewPeaks(samples, far, 1000), computePeaks(samples, far, 1000))
  assert.equal(hasPyramid(samples), true)
})

test('rangeOf matches a direct scan for short and long ranges', () => {
  const next = rng(7)
  const samples = Float32Array.from({ length: 400000 }, () => next() * 2 - 1)
  const out = new Float32Array(2)
  for (const [lo, hi] of [
    [0, 1],
    [5, 5],
    [10, 200],
    [100, 5000],
    [3, 399999],
    [0, 400000],
    [70000, 330000],
    [-10, 50],
    [399990, 500000],
  ]) {
    rangeOf(samples, lo, hi, out)
    let min = Infinity
    let max = -Infinity
    for (let i = Math.max(0, lo); i < Math.min(samples.length, hi); i++) {
      if (samples[i] < min) min = samples[i]
      if (samples[i] > max) max = samples[i]
    }
    assert.deepEqual([...out], [min, max], `${lo}..${hi}`)
  }
})
