import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  brickWallTaps,
  cachesRows,
  designBrickWall,
  directFir,
  firFilter,
  offCutoffHz,
  polyphaseTaps,
  resample,
  resampleRatio,
  type ResampleOptions,
} from '../../src/domain/resample.ts'

const opts = (fromHz: number, toHz: number, o: Partial<ResampleOptions> = {}): ResampleOptions => ({
  fromHz,
  toHz,
  quality: 150,
  prePost: true,
  ...o,
})

const sine = (hz: number, rate: number, n: number, phase = 0.3): Float32Array =>
  Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate + phase))

/** Amplitude and phase of a sine at `hz`, fitted over `count` samples from `start` (a whole number of cycles). */
function fit(x: Float32Array, hz: number, rate: number, start: number, count: number) {
  let re = 0
  let im = 0
  for (let i = start; i < start + count; i++) {
    const w = (2 * Math.PI * hz * i) / rate
    re += x[i] * Math.sin(w)
    im += x[i] * Math.cos(w)
  }
  return { amp: (2 / count) * Math.hypot(re, im), phase: Math.atan2(im, re) }
}

const db = (ratio: number) => 20 * Math.log10(ratio)

test('48000 to 44100 reduces to 147/160 with 151 polyphase taps and 1801 pre/post taps at quality 150', () => {
  assert.deepEqual(resampleRatio(48000, 44100), { up: 147, down: 160 })
  assert.equal(polyphaseTaps(150), 151)
  assert.equal(brickWallTaps(150), 1801)
})

test('the tap counts follow the slider: the next odd number, and 12q+1 up to the cap', () => {
  assert.equal(polyphaseTaps(149), 151)
  assert.equal(polyphaseTaps(151), 153)
  assert.equal(polyphaseTaps(30), 31)
  assert.equal(polyphaseTaps(999), 1001)
  assert.equal(brickWallTaps(30), 361)
  assert.equal(brickWallTaps(999), 9999)
  assert.deepEqual(resampleRatio(44100, 22050), { up: 1, down: 2 })
})

test('with Pre/Post off the cutoff sits a transition width under the lower Nyquist', () => {
  assert.ok(Math.abs(offCutoffHz(48000, 44100, 150) - 21301) < 1)
  assert.ok(Math.abs(offCutoffHz(44100, 48000, 150) - 21418) < 1)
})

test('output length is floor(length * Rout / Rin + 0.2)', () => {
  assert.equal(resample(new Float32Array(4410), opts(44100, 48000)).length, 4800)
  assert.equal(resample(new Float32Array(1000), opts(48000, 44100)).length, 918)
  assert.equal(resample(new Float32Array(1000), opts(44100, 22050)).length, 500)
  assert.equal(resample(new Float32Array(0), opts(44100, 48000)).length, 0)
})

test('the same rate returns a copy', () => {
  const x = Float32Array.from([1, 2, 3])
  const y = resample(x, opts(48000, 48000))
  assert.deepEqual(y, x)
  assert.notEqual(y, x)
})

for (const prePost of [true, false]) {
  test(`a 1 kHz sine keeps its level, frequency and phase, 48k to 44.1k (Pre/Post ${prePost})`, () => {
    const y = resample(sine(1000, 48000, 4800), opts(48000, 44100, { prePost }))
    const { amp, phase } = fit(y, 1000, 44100, 1500, 441)
    assert.ok(Math.abs(db(amp)) < 0.1, `level off by ${db(amp)} dB`)
    // Time alignment: output sample m is input time m * Rin / Rout, so the phase stays 0.3 rad.
    assert.ok(Math.abs(phase - 0.3) < 0.01, `phase ${phase}`)
  })

  test(`a 1 kHz sine keeps its level, frequency and phase, 44.1k to 48k (Pre/Post ${prePost})`, () => {
    const y = resample(sine(1000, 44100, 4410), opts(44100, 48000, { prePost }))
    const { amp, phase } = fit(y, 1000, 48000, 1920, 480)
    assert.ok(Math.abs(db(amp)) < 0.1, `level off by ${db(amp)} dB`)
    assert.ok(Math.abs(phase - 0.3) < 0.01, `phase ${phase}`)
  })

  test(`an impulse lands at round(i * Rout / Rin) (Pre/Post ${prePost})`, () => {
    for (const [from, to, n] of [
      [48000, 44100, 4800],
      [44100, 48000, 4410],
      [44100, 22050, 4410],
    ] as const) {
      for (const at of [2000, 2001, 2002]) {
        const x = new Float32Array(n)
        x[at] = 1
        const y = resample(x, opts(from, to, { prePost }))
        let peak = 0
        for (let i = 0; i < y.length; i++) if (Math.abs(y[i]) > Math.abs(y[peak])) peak = i
        assert.ok(Math.abs(peak - Math.round((at * to) / from)) <= 1, `${from}->${to} at ${at}: peak ${peak}`)
      }
    }
  })

  test(`a constant stays constant away from the edges (Pre/Post ${prePost})`, () => {
    for (const [from, to] of [
      [48000, 44100],
      [44100, 48000],
    ] as const) {
      const y = resample(new Float32Array(4800).fill(0.5), opts(from, to, { prePost }))
      for (let i = 1500; i < 3000; i += 97) assert.ok(Math.abs(y[i] - 0.5) < 1e-3, `${from}->${to} at ${i}: ${y[i]}`)
    }
  })
}

test('a tone above the target Nyquist is attenuated by more than 60 dB with Pre/Post on', () => {
  // 23 kHz is below the input Nyquist (24 kHz) but above the output Nyquist (22.05 kHz).
  const y = resample(sine(23000, 48000, 4800), opts(48000, 44100))
  let sum = 0
  for (let i = 1500; i < 3000; i++) sum += y[i] * y[i]
  const rms = Math.sqrt(sum / 1500)
  assert.ok(db(rms / Math.SQRT1_2) < -60, `${db(rms / Math.SQRT1_2)} dB`)
})

test('a tone above the target Nyquist is also reduced with Pre/Post off', () => {
  const y = resample(sine(23000, 48000, 4800), opts(48000, 44100, { prePost: false }))
  let sum = 0
  for (let i = 1500; i < 3000; i++) sum += y[i] * y[i]
  assert.ok(db(Math.sqrt(sum / 1500) / Math.SQRT1_2) < -40)
})

test('the FFT filter matches direct convolution and has no delay', () => {
  const x = Float32Array.from({ length: 3000 }, (_, i) => Math.sin(i * 0.37) + Math.cos(i * 0.011))
  const h = designBrickWall(0.5, 301)
  const a = firFilter(x, h)
  const b = directFir(x, h)
  assert.equal(a.length, x.length)
  for (let i = 0; i < x.length; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-5, `at ${i}`)
  const sum = h.reduce((s, v) => s + v, 0)
  assert.ok(Math.abs(sum - 1) < 1e-9)
})

test('the polyphase rows are cached only while they fit the budget', () => {
  assert.equal(cachesRows(resampleRatio(44100, 48000).up, polyphaseTaps(999)), true)
  // 48001 is prime to 44100, so the output has 48001 phases: cached at the default quality, but about 384 MB of rows
  // at quality 999.
  assert.equal(cachesRows(resampleRatio(44100, 48001).up, polyphaseTaps(150)), true)
  assert.equal(cachesRows(resampleRatio(44100, 48001).up, polyphaseTaps(999)), false)
})

test('rates prime to each other, too many rows to cache, still keep a sine level and in phase', () => {
  assert.equal(cachesRows(resampleRatio(44100, 192001).up, polyphaseTaps(150)), false)
  // 192001 = 101 * 1901, so 1901 Hz is exactly 101 samples a cycle at the output rate.
  const y = resample(sine(1901, 44100, 4410), opts(44100, 192001, { prePost: false }))
  const { amp, phase } = fit(y, 1901, 192001, 8080, 1010)
  assert.ok(Math.abs(db(amp)) < 0.1, `level off by ${db(amp)} dB`)
  assert.ok(Math.abs(phase - 0.3) < 0.01, `phase ${phase}`)
})

test('progress leaves the output as it was, never falls and reaches 1 once, at the end', () => {
  const x = sine(1000, 44100, 200_000)
  for (const [fromHz, toHz] of [
    [44100, 48000],
    [96000, 48000],
    [48000, 44100],
  ]) {
    for (const prePost of [true, false]) {
      const o = opts(fromHz, toHz, { prePost })
      const seen: number[] = []
      const name = `${fromHz} to ${toHz}, Pre/Post ${prePost}`
      assert.deepEqual(
        resample(x, o, (f) => seen.push(f)),
        resample(x, o),
        name,
      )
      assert.ok(seen.length >= 2, name)
      assert.ok(
        seen.every((f, i) => f > 0 && f <= 1 && (i === 0 || f >= seen[i - 1])),
        name,
      )
      assert.equal(seen.indexOf(1), seen.length - 1, name)
    }
  }
})
