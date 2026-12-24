import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildPyramid,
  hasPyramid,
  linkPeaks,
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

const noise = (length: number, seed: number) => {
  const r = rng(seed)
  return Float32Array.from({ length }, () => r() - 0.5)
}

/** `old` with `removed` samples from `start` swapped for `inserted` new ones, and the change. */
function edited(old: Float32Array, start: number, removed: number, inserted: number, seed = 99) {
  const next = new Float32Array(old.length - removed + inserted)
  next.set(old.subarray(0, start))
  next.set(noise(inserted, seed), start)
  next.set(old.subarray(start + removed), start + inserted)
  return { next, change: { start, removed, inserted } }
}

/** A counting view of `samples`: `reads` collects every index read. */
function counted(samples: Float32Array) {
  const reads = new Set<number>()
  const proxy = new Proxy(samples, {
    get(target, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads.add(Number(key))
      return Reflect.get(target, key)
    },
  })
  return { proxy, reads }
}

test('linkPeaks updates a pyramid to equal a rebuilt one after a mid-file edit', () => {
  const old = noise(300_001, 1)
  pyramidFor(old)
  const { next, change } = edited(old, 100_000, 500, 500)
  linkPeaks([old], [next], change)
  assert.equal(hasPyramid(next), false)
  assert.deepEqual(pyramidFor(next), buildPyramid(next))
})

test('linkPeaks copies the blocks after an aligned length change and rebuilds after an unaligned one', () => {
  const old = noise(300_001, 2)
  pyramidFor(old)
  for (const [removed, inserted, toEnd] of [
    [0, 65_536, false],
    [65_536, 0, false],
    [512, 0, false],
    [0, 100, true],
    [100, 0, true],
  ] as const) {
    const { next, change } = edited(old, 70_000, removed, inserted)
    const { proxy, reads } = counted(next)
    linkPeaks([old], [proxy], change)
    assert.equal(reads.size, 0, 'linkPeaks reads no samples')
    assert.deepEqual(pyramidFor(proxy), buildPyramid(next), `${removed} out, ${inserted} in`)
    // buildPyramid above read `next` itself, so only the update's reads are counted.
    assert.equal(reads.has(next.length - 1), toEnd, `${removed} out, ${inserted} in: read to the end`)
  }
})

test('linkPeaks composes changes that no one read in between', () => {
  const a = noise(300_001, 3)
  pyramidFor(a)
  const one = edited(a, 200_000, 256, 768, 4)
  const two = edited(one.next, 1000, 512, 0, 5)
  linkPeaks([a], [one.next], one.change)
  const { proxy, reads } = counted(two.next)
  linkPeaks([one.next], [proxy], two.change)
  assert.equal(hasPyramid(one.next), false)
  assert.deepEqual(pyramidFor(proxy), buildPyramid(two.next))
  assert.ok(!reads.has(two.next.length - 1), 'the blocks after both changes are copied')
})

test('linkPeaks marks a pyramid of samples changed in place as stale, and leaves the old one unmodified', () => {
  const samples = noise(100_000, 6)
  const before = pyramidFor(samples)
  const copy = before.map((level) => level.slice())
  for (const at of [10, 90_000]) {
    samples[at] = 1
    linkPeaks([samples], [samples], { start: at, removed: 1, inserted: 1 })
    assert.equal(hasPyramid(samples), false)
  }
  assert.deepEqual(pyramidFor(samples), buildPyramid(samples))
  assert.deepEqual(before, copy)
})

test('linkPeaks keeps the pyramid a different new array already has', () => {
  const a = noise(1000, 7)
  const b = noise(1000, 8)
  pyramidFor(a)
  const kept = pyramidFor(b)
  linkPeaks([a], [b], { start: 0, removed: 1000, inserted: 1000 })
  assert.equal(pyramidFor(b), kept)
})

test('linkPeaks records nothing for lengths that do not add up or a new channel count', () => {
  const old = noise(10_000, 9)
  pyramidFor(old)
  // Each claims that nothing before the last sample changed, which would leave stale blocks if it were believed.
  for (const [change, channels] of [
    [{ start: 9999, removed: 1, inserted: 2 }, 1],
    [{ start: 9999, removed: 2, inserted: 2 }, 1],
    [{ start: 9999, removed: 1, inserted: 1 }, 2],
  ] as const) {
    const next = noise(10_000, 10)
    linkPeaks(
      [old],
      Array.from({ length: channels }, () => next),
      change,
    )
    assert.deepEqual(pyramidFor(next), buildPyramid(next))
  }
})

test('linkPeaks drops a stale record when the old array has no peaks to start from', () => {
  const a = noise(10_000, 11)
  const b = noise(10_000, 12)
  pyramidFor(a)
  linkPeaks([a], [b], { start: 0, removed: 1, inserted: 1 })
  linkPeaks([noise(10_000, 13)], [b], { start: 0, removed: 1, inserted: 1 })
  assert.deepEqual(pyramidFor(b), buildPyramid(b))
})

test('linkPeaks matches a rebuild over many random edits', () => {
  const r = rng(14)
  const pick = (max: number) => Math.floor(r() * (max + 1))
  const size = () => [0, 1, 255, 256, 4096, 65_536, pick(2000), pick(100_000)][pick(7)]
  let samples = noise(200_000, 15)
  pyramidFor(samples)
  for (let n = 0; n < 300; n++) {
    const start = r() < 0.1 ? samples.length : pick(samples.length)
    const removed = Math.min(size(), samples.length - start)
    const inPlace = r() < 0.2
    const { next, change } = edited(samples, start, removed, inPlace ? removed : size(), n + 100)
    if (inPlace) {
      samples.set(next)
      linkPeaks([samples], [samples], change)
    } else {
      linkPeaks([samples], [next], change)
      samples = next
    }
    if (r() < 0.5) assert.deepEqual(pyramidFor(samples), buildPyramid(samples), `edit ${n}, ${JSON.stringify(change)}`)
  }
})
