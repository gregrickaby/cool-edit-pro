import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  STATISTICS_HISTOGRAM_BINS,
  clampStatisticsSettings,
  measureStatistics,
  rezeroStatistics,
  statisticsDefaults,
  statisticsHistogramRangeDb,
  statisticsWindowFrames,
  statisticsZeroDbShift,
  type ChannelStatistics,
  type StatisticsSettings,
} from '../../../src/domain/effects/statistics.ts'

type ChannelSpec =
  | { kind: 'silence' }
  | { kind: 'square'; amp: number; period: number }
  | { kind: 'noise'; seed: number; amp: number; dc?: number }

type ExpectedChannel = Omit<ChannelStatistics, 'histogram'> & { histogram: [number, number][] }

interface Case {
  name: string
  sampleRate: number
  bits: 8 | 16 | 32
  frames: number
  settings: StatisticsSettings
  channelSpecs: ChannelSpec[]
  channels: ExpectedChannel[]
  bitDepth: number
  histogramMax: number
}

// Values from Cool Edit's Statistics gather routine. Inputs come from the specs, so only the results are stored.
const { cases }: { cases: Case[] } = JSON.parse(
  readFileSync(new URL('./statistics-cases.json', import.meta.url), 'utf8'),
)

function generate(s: ChannelSpec, frames: number): Float32Array {
  const out = new Float32Array(frames)
  if (s.kind === 'square') {
    const half = Math.floor(s.period / 2)
    for (let i = 0; i < frames; i++) out[i] = Math.floor(i / half) % 2 === 0 ? s.amp : -s.amp
  } else if (s.kind === 'noise') {
    let x = s.seed >>> 0
    for (let i = 0; i < frames; i++) {
      x = (x ^ (x << 13)) >>> 0
      x = (x ^ (x >>> 17)) >>> 0
      x = (x ^ (x << 5)) >>> 0
      out[i] = (((x >>> 16) - 32768) / 32768) * s.amp + (s.dc ?? 0)
    }
  }
  return out
}

const sparse = (h: Uint32Array) => {
  const out: [number, number][] = []
  h.forEach((n, i) => {
    if (n) out.push([i, n])
  })
  return out
}

// Cool Edit takes log10 and keeps running sums in extended precision, so a dB value can be a few
// ulps off V8's. The worst is the -255 dB peak of silence, 5.7e-14 off. Counts, offsets and samples match exactly.
const DB_TOLERANCE = 1e-13

for (const c of cases) {
  test(`matches Statistics: ${c.name}`, () => {
    const data = c.channelSpecs.map((s) => generate(s, c.frames))
    const got = measureStatistics(data, c.settings, c.sampleRate, c.bits)
    assert.ok(got)
    assert.equal(got.bitDepth, c.bitDepth)
    assert.equal(got.histogramMax, c.histogramMax)
    got.channels.forEach((ch, i) => {
      const { histogram, ...want } = c.channels[i]
      const { histogram: gotHist, ...rest } = ch
      assert.deepEqual(sparse(gotHist), histogram)
      for (const [k, v] of Object.entries(want)) {
        const g = rest[k as keyof typeof rest]
        if (k.endsWith('Db')) assert.ok(Math.abs(g - v) <= DB_TOLERANCE, `${k}: ${g} vs ${v}`)
        else assert.equal(g, v, k)
      }
    })
  })
}

test('fewer than two frames measure nothing', () => {
  assert.equal(measureStatistics([Float32Array.of(0.5)], statisticsDefaults, 48000, 16), null)
  assert.equal(measureStatistics([new Float32Array(0)], statisticsDefaults, 48000, 16), null)
})

test('the window is held to 10..16384 frames', () => {
  assert.equal(statisticsWindowFrames(50, 44100), 2205)
  assert.equal(statisticsWindowFrames(0, 48000), 10)
  assert.equal(statisticsWindowFrames(1000, 48000), 16384)
})

test('the histogram has 2600 bins per channel', () => {
  const got = measureStatistics([generate({ kind: 'noise', seed: 7, amp: 0.5 }, 4000)], statisticsDefaults, 48000, 16)
  assert.equal(got?.channels[0].histogram.length, STATISTICS_HISTOGRAM_BINS)
})

const ch = (minRmsDb: number, maxRmsDb: number) => ({ minRmsDb, maxRmsDb })

test('the histogram range runs from the lowest minimum to the highest maximum, floored at -120 dB', () => {
  assert.deepEqual(statisticsHistogramRangeDb([ch(-30.7, -10.2), ch(-40.2, -5.6)]), [-40.5, -5])
  assert.deepEqual(statisticsHistogramRangeDb([ch(-300, -300)]), [-120.5, -119])
})

test('clamp keeps a valid window and replaces a bad one', () => {
  assert.deepEqual(clampStatisticsSettings({ ...statisticsDefaults, rmsWindowMs: Number.NaN }), statisticsDefaults)
  assert.equal(clampStatisticsSettings({ ...statisticsDefaults, rmsWindowMs: -5 }).rmsWindowMs, 0)
  assert.equal(clampStatisticsSettings({ ...statisticsDefaults, rmsWindowMs: 25 }).rmsWindowMs, 25)
})

test('0 dB = FS Square takes 20 log10 sqrt 2 off the RMS levels', () => {
  assert.equal(statisticsZeroDbShift('sine'), 0)
  assert.ok(Math.abs(statisticsZeroDbShift('square') - 3.0103) < 1e-4)
})

test('switching the 0 dB reference shifts the RMS levels as measuring again would', () => {
  const data = [
    generate({ kind: 'noise', seed: 3, amp: 0.4 }, 6000),
    generate({ kind: 'square', amp: 0.25, period: 50 }, 6000),
  ]
  const square = measureStatistics(data, { ...statisticsDefaults, zeroDb: 'square' }, 48000, 16)
  const sine = measureStatistics(data, { ...statisticsDefaults, zeroDb: 'sine' }, 48000, 16)
  assert.ok(square && sine)
  const got = rezeroStatistics(square, 'square', 'sine')
  for (let c = 0; c < 2; c++) {
    for (const k of ['minRmsDb', 'maxRmsDb', 'averageRmsDb', 'totalRmsDb'] as const) {
      assert.ok(Math.abs(got.channels[c][k] - sine.channels[c][k]) < 1e-9, k)
    }
    assert.equal(got.channels[c].peakDb, sine.channels[c].peakDb)
  }
  assert.equal(
    square.channels[0].minRmsDb,
    measureStatistics(data, { ...statisticsDefaults, zeroDb: 'square' }, 48000, 16)?.channels[0].minRmsDb,
  )
})
