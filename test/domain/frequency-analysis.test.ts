import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  FREQUENCY_ANALYSIS_WINDOWS,
  analyzeFrequency,
  binToHz,
  clampFrequencyAnalysisSettings,
  dominantFrequency,
  frequencyAnalysisDefaults,
  liveFrequency,
  noteName,
  scanFrequency,
  type FrequencyAnalysisSettings,
} from '../../src/domain/frequency-analysis.ts'

type Signal =
  | { kind: 'silence' }
  | { kind: 'sine'; amp: number; hz: number; rate: number }
  | { kind: 'noise'; seed: number; amp: number }

interface Case {
  name: string
  mode: 'cursor' | 'scan' | 'live'
  signals: Signal[]
  frames: number
  fftSize: number
  window: number
  reference: number
  start: number
  end: number
  offset?: number
  prev?: string
  bins?: number[]
  out: string[]
}

// Output of Cool Edit's spectrum, Scan and live routines. Inputs come from the specs.
const { cases }: { cases: Case[] } = JSON.parse(
  readFileSync(new URL('./frequency-analysis-cases.json', import.meta.url), 'utf8'),
)

function decode(b64: string): Float32Array {
  const buf = Buffer.from(b64, 'base64')
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
}

function generate(s: Signal, frames: number): Float32Array {
  const out = new Float32Array(frames)
  if (s.kind === 'sine') for (let i = 0; i < frames; i++) out[i] = s.amp * Math.sin((2 * Math.PI * s.hz * i) / s.rate)
  if (s.kind === 'noise') {
    let x = s.seed >>> 0
    for (let i = 0; i < frames; i++) {
      x = (x ^ (x << 13)) >>> 0
      x = (x ^ (x >>> 17)) >>> 0
      x = (x ^ (x << 5)) >>> 0
      out[i] = (((x >>> 16) - 32768) / 32768) * s.amp
    }
  }
  return out
}

// The host FFT's error bound is 16 * 2^-24 * ||x|| per bin (fft.test.ts), and ||x|| <= sqrt(n) for samples within
// +-1, so a bin's magnitude, divided by sqrt(2) h, can be off by 16 * 2^-24 * sqrt(n) / (sqrt(2) h). The windows'
// extended-precision cos and the dB map's log2 can each differ from V8 in the last bit, which shows as a few float32 steps in dB.
// So each bin must match in dB to 1e-4, or in linear magnitude to that FFT bound.
function assertBins(
  name: string,
  got: Float32Array,
  want: Float32Array,
  bins: number[] | undefined,
  n: number,
  offsetDb: number,
) {
  const bound = (16 * 2 ** -24 * Math.sqrt(n)) / (Math.SQRT2 * (n / 2))
  for (let j = 0; j < want.length; j++) {
    const k = bins ? bins[j] : j
    const a = got[k]
    const b = want[j]
    if (Math.abs(a - b) <= 1e-4) continue
    const la = 10 ** ((a - offsetDb) / 20)
    const lb = 10 ** ((b - offsetDb) / 20)
    assert.ok(Math.abs(la - lb) <= bound, `${name} bin ${k}: ${a} vs ${b}`)
  }
}

const ease = (v: number, p: number) => (v > p ? Math.fround(0.82) : Math.fround(0.22))

const OFFSETS = [9.027248, 9.03791, 8.369719, 10.555682, 6.533317, 11.92273]

for (const c of cases) {
  test(`matches Cool Edit: ${c.name}`, () => {
    const channels = c.signals.map((s) => generate(s, c.frames))
    const settings: FrequencyAnalysisSettings = {
      fftSize: c.fftSize,
      window: FREQUENCY_ANALYSIS_WINDOWS[c.window],
      referenceDb: c.reference,
      linearView: true,
    }
    let got: Float32Array[]
    let offsetDb = OFFSETS[c.window] - c.reference
    if (c.mode === 'cursor') got = analyzeFrequency(channels, c.start, c.end, settings)
    else if (c.mode === 'scan') got = scanFrequency(channels, c.start, c.end, settings)
    else {
      const prev = decode(c.prev ?? '')
      // The ballistics scale each bin's error by 0.82 or 0.22, so the easing is checked exactly, and the fresh
      // spectrum against the value Cool Edit eased from.
      const h = c.fftSize / 2
      const at = (c.offset ?? 0) + h
      const live = liveFrequency(
        channels,
        c.offset ?? 0,
        settings,
        channels.map(() => prev),
      )
      const fresh = analyzeFrequency(channels, at, at, { ...settings, referenceDb: 0 })
      fresh.forEach((f, ch) => {
        for (let k = 0; k < h; k++)
          assert.equal(live[ch][k], Math.fround(prev[k] + (f[k] - prev[k]) * ease(f[k], prev[k])))
      })
      got = fresh
      offsetDb = OFFSETS[c.window]
      c.out = c.out.map((o) => {
        const back = decode(o).map((v, k) => prev[k] + (v - prev[k]) / ease(v, prev[k]))
        return Buffer.from(back.buffer).toString('base64')
      })
    }
    assert.equal(got.length, c.out.length)
    c.out.forEach((o, ch) => assertBins(`${c.name} ch ${ch}`, got[ch], decode(o), c.bins, c.fftSize, offsetDb))
  })
}

test('a full-scale sine on a bin reads 0 dB', () => {
  const n = 1024
  const x = generate({ kind: 'sine', amp: 1, hz: 64, rate: n }, 4096)
  const [db] = analyzeFrequency([x], 2048, 2048, { ...frequencyAnalysisDefaults })
  assert.ok(Math.abs(db[64]) < 0.05, `${db[64]}`)
})

test('binToHz maps bins to the sample rate', () => {
  assert.equal(binToHz(0, 48000, 1024), 0)
  assert.equal(binToHz(512, 48000, 1024), 24000)
})

test('clamp holds the reference and FFT size to the dialog', () => {
  const s = clampFrequencyAnalysisSettings({ ...frequencyAnalysisDefaults, fftSize: 3000, referenceDb: -500 })
  assert.equal(s.fftSize, 2048)
  assert.equal(s.referenceDb, -220)
  assert.equal(clampFrequencyAnalysisSettings({ ...frequencyAnalysisDefaults, fftSize: 1 }).fftSize, 128)
  assert.equal(clampFrequencyAnalysisSettings({ ...frequencyAnalysisDefaults, referenceDb: 900 }).referenceDb, 100)
})

test('Scan refuses selections of 16 frames or fewer', () => {
  assert.throws(() => scanFrequency([new Float32Array(100)], 10, 26, frequencyAnalysisDefaults), RangeError)
})

type DominantSignal = Signal | { kind: 'harmonics'; hz: number; rate: number; partials: [number, number][] }

interface DominantCase {
  name: string
  signals: DominantSignal[]
  frames: number
  fftSize: number
  window: number
  rate: number
  start: number
  end: number
  hz: number[]
}

// Cool Edit's dominant frequency (with its harmonics flag) and note name.
const dominant: { cases: DominantCase[]; notes: [number, string][] } = JSON.parse(
  readFileSync(new URL('./frequency-analysis-dominant-cases.json', import.meta.url), 'utf8'),
)

function generateDominant(s: DominantSignal, frames: number): Float32Array {
  if (s.kind !== 'harmonics') return generate(s, frames)
  const out = new Float32Array(frames)
  for (let i = 0; i < frames; i++) {
    let v = 0
    for (const [m, a] of s.partials) v += a * Math.sin((2 * Math.PI * s.hz * m * i) / s.rate)
    out[i] = v
  }
  return out
}

for (const c of dominant.cases) {
  test(`dominant frequency matches Cool Edit: ${c.name}`, () => {
    const channels = c.signals.map((s) => generateDominant(s, c.frames))
    const settings: FrequencyAnalysisSettings = {
      ...frequencyAnalysisDefaults,
      fftSize: c.fftSize,
      window: FREQUENCY_ANALYSIS_WINDOWS[c.window],
    }
    channels.forEach((samples, ch) => {
      const got = dominantFrequency(samples, c.start, c.end, settings, c.rate)
      // The FFT runs in float32 like the reference run's, and the phases go through an extended-precision arctangent, so each estimate can differ
      // from Cool Edit's in the low bits; 1e-6 relative is far under the readout's five digits.
      assert.ok(Math.abs(got - c.hz[ch]) <= 1e-6 * Math.max(1, c.hz[ch]), `${c.name} ch ${ch}: ${got} vs ${c.hz[ch]}`)
    })
  })
}

test('note names match Cool Edit', () => {
  for (const [hz, name] of dominant.notes) assert.equal(noteName(hz), name, `${hz} Hz`)
})

test('silence has no dominant frequency', () => {
  assert.equal(dominantFrequency(new Float32Array(4000), 2000, 2000, frequencyAnalysisDefaults, 44100), 0)
  assert.equal(dominantFrequency(new Float32Array(0), 0, 0, frequencyAnalysisDefaults, 44100), 0)
})
