import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chainTailFrames, processChain, peakOf } from '../../src/domain/dsp.ts'
import { bandOf, dynamicsDefaults, kneePoints } from '../../src/domain/effects/dynamics.ts'
import { directConvolve } from '../../src/domain/convolve.ts'
import { generateNoise, noiseDefaults, noiseFrames } from '../../src/domain/effects/noise.ts'
import { silenceFrames } from '../../src/domain/effects/silence.ts'
import { applyTones, tonesDefaults, tonesFrameCount } from '../../src/domain/effects/tones.ts'
import { dtmfDefaults, dtmfFrames, generateDtmf } from '../../src/domain/effects/dtmf.ts'
import { curveValue, designKernel, gainAt } from '../../src/domain/effects/fft-filter.ts'
import { normalizeChannels } from '../../src/domain/effects/normalize.ts'
import {
  applyNoiseReduction,
  captureNoiseProfile,
  noiseProfileToData,
  noiseReductionDefaults,
} from '../../src/domain/effects/noise-reduction.ts'
import { applyHardLimiting } from '../../src/domain/effects/hard-limiting.ts'
import { applyPanExpand, panExpandDefaults } from '../../src/domain/effects/pan-expand.ts'
import {
  STEREO_FIELD_ROTATE_FACTORY_PRESETS,
  applyStereoFieldRotate,
  parseStereoFieldRotatePreset,
} from '../../src/domain/effects/stereo-field-rotate.ts'
import { applyChorus, chorusDefaults } from '../../src/domain/effects/chorus.ts'
import { applyDelay, delayDefaults } from '../../src/domain/effects/delay.ts'
import { applyFlanger, flangerDefaults } from '../../src/domain/effects/flanger.ts'
import { applySweepingPhaser, sweepingPhaserDefaults } from '../../src/domain/effects/sweeping-phaser.ts'
import { applyMultitapDelay, multitapDelayDefaults } from '../../src/domain/effects/multitap-delay.ts'
import { applyDynamicDelay, dynamicDelayDefaults } from '../../src/domain/effects/dynamic-delay.ts'
import { applyDynamicEq, dynamicEqDefaults } from '../../src/domain/effects/dynamic-eq.ts'
import { applyNotchFilter, notchFilterDefaults } from '../../src/domain/effects/notch-filter.ts'
import { applyParametricEqualizer, parametricEqualizerDefaults } from '../../src/domain/effects/parametric-equalizer.ts'
import { applyScientificFilters, scientificFiltersDefaults } from '../../src/domain/effects/scientific-filters.ts'
import {
  CLICK_POP_ELIMINATOR_DEFAULTS,
  applyClickPopEliminator,
} from '../../src/domain/effects/click-pop-eliminator.ts'
import { CLIP_RESTORATION_DEFAULTS, applyClipRestoration } from '../../src/domain/effects/clip-restoration.ts'
import { applyPitchBender, pitchBenderDefaults } from '../../src/domain/effects/pitch-bender.ts'
import { applyDopplerShifter, dopplerShifterDefaults } from '../../src/domain/effects/doppler-shifter.ts'
import { applyStretch, stretchDefaults } from '../../src/domain/effects/stretch.ts'
import { musicDefaults, renderMusic, stretchPitchRepitch } from '../../src/domain/effects/music.ts'
import {
  applyDistortion,
  parseDistortionPreset,
  DISTORTION_FACTORY_PRESETS,
} from '../../src/domain/effects/distortion.ts'
import {
  applyHissReduction,
  parseHissReductionPreset,
  HISS_REDUCTION_FACTORY_PRESETS,
} from '../../src/domain/effects/hiss-reduction.ts'
import {
  applyBrainwaveSynchronizer,
  brainwaveSynchronizerDefaults,
} from '../../src/domain/effects/brainwave-synchronizer.ts'
import {
  applyGraphicPhaseShifter,
  graphicPhaseShifterDefaults,
} from '../../src/domain/effects/graphic-phase-shifter.ts'
import { applyEcho, echoDefaults } from '../../src/domain/effects/echo.ts'
import { applyEchoChamber, echoChamberDefaults } from '../../src/domain/effects/echo-chamber.ts'
import { applyFullReverb, fullReverbDefaults } from '../../src/domain/effects/full-reverb.ts'
import { applyReverb, reverbDefaults } from '../../src/domain/effects/reverb.ts'
import { applyQuickverb, quickverbDefaults } from '../../src/domain/effects/quickverb.ts'
import {
  applyConvolution,
  convolutionDefaults,
  defaultConvolutionImpulse,
} from '../../src/domain/effects/convolution.ts'
import { fftCurve, compressor, normalize, type EffectStep } from '../../src/domain/settings.ts'

const SR = 48000
const near = (a: number, b: number, tol: number, msg?: string) =>
  assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b} ± ${tol}, got ${a}`)

function sine(amp: number, hz: number, seconds: number) {
  const n = Math.round(SR * seconds)
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) x[i] = amp * Math.sin((2 * Math.PI * hz * i) / SR)
  return x
}

function firDb(coeffs: Float32Array, hz: number) {
  let re = 0
  let im = 0
  for (let i = 0; i < coeffs.length; i++) {
    const w = (2 * Math.PI * hz * i) / SR
    re += coeffs[i] * Math.cos(w)
    im -= coeffs[i] * Math.sin(w)
  }
  return 20 * Math.log10(Math.hypot(re, im))
}

test('the Gump FFT preset kernel follows its curve', () => {
  const kernel = designKernel(fftCurve)
  assert.equal(kernel.length, 4097)
  const nyquist = SR / 2
  for (const hz of [100, 1000, 3000, 8000]) {
    const want = 20 * Math.log10(gainAt(fftCurve, curveValue(fftCurve, hz / nyquist)))
    near(firDb(kernel, hz), want, 0.1, `${hz} Hz`)
  }
})

const dc = (amp: number, seconds: number) => new Float32Array(Math.round(SR * seconds)).fill(amp)

test('normalize sets the peak to -3.01 dBFS', () => {
  const [x] = normalizeChannels([new Float32Array([0.1, -0.4, 0.2])], normalize)
  near(peakOf(x), 0.707, 1e-6)
  near(x[0], 0.17675, 1e-5)
})

test('normalize leaves silence as silence', () => {
  assert.deepEqual(Array.from(normalizeChannels([new Float32Array(3)], normalize)[0]), [0, 0, 0])
})

test('processChain runs FFT, compressor, then normalize without changing length', async () => {
  const input = sine(0.05, 1000, 0.25)
  const chain: EffectStep[] = [
    { effect: 'fft-filter', params: fftCurve },
    { effect: 'dynamics', params: compressor },
    { effect: 'normalize', params: normalize },
  ]
  const [out] = await processChain([input], SR, chain, directConvolve)
  assert.equal(out.length, input.length)
  near(peakOf(out), 0.707, 1e-6)
  assert.notEqual(out, input)
  near(peakOf(input), 0.05, 1e-6)
})

test('processChain can run a single step', async () => {
  const [out] = await processChain(
    [new Float32Array([0.5, -0.25])],
    SR,
    [{ effect: 'normalize', params: normalize }],
    directConvolve,
  )
  assert.deepEqual(Array.from(out), [0.707, -0.3535].map(Math.fround))
})

test('processChain gives each step its own settings', async () => {
  const [out] = await processChain(
    [new Float32Array([0.5, -0.25])],
    SR,
    [
      {
        effect: 'normalize',
        params: { peakFraction: 0.25, equalChannels: true, dcAdjust: false, dcTarget: 0, normalizeTo: true },
      },
      {
        effect: 'normalize',
        params: { peakFraction: 1, equalChannels: true, dcAdjust: false, dcTarget: 0, normalizeTo: true },
      },
    ],
    directConvolve,
  )
  assert.deepEqual(Array.from(out), [1, -0.5])
})

test('processChain runs each channel on its own', async () => {
  const out = await processChain(
    [new Float32Array([0.5, -0.25]), new Float32Array([0.1, 0.05])],
    SR,
    [
      {
        effect: 'normalize',
        params: { peakFraction: 1, equalChannels: false, dcAdjust: false, dcTarget: 0, normalizeTo: true },
      },
    ],
    directConvolve,
  )
  assert.equal(out.length, 2)
  assert.deepEqual(Array.from(out[0]), [1, -0.5])
  assert.deepEqual(Array.from(out[1]), [1, 0.5].map(Math.fround))
})

const dynamicsStep = (jointChannels: boolean): EffectStep => ({
  effect: 'dynamics',
  params: { ...compressor, jointChannels },
})

test('dynamics without joint channels treats each channel as mono', async () => {
  const loud = dc(0.5, 1)
  const quiet = dc(0.001, 1)
  const [l, r] = await processChain([loud, quiet], SR, [dynamicsStep(false)], directConvolve)
  const [monoLoud] = await processChain([loud], SR, [dynamicsStep(false)], directConvolve)
  const [monoQuiet] = await processChain([quiet], SR, [dynamicsStep(false)], directConvolve)
  assert.deepEqual(l, monoLoud)
  assert.deepEqual(r, monoQuiet)
  // Below the knee the curve is 1:1 less the host's 999 factor, so a quiet channel loses under 0.1 dB.
  near(r[r.length - 1], 0.001, 1e-5)
})

test('dynamics with joint channels gives both channels the gain of the louder one', async () => {
  const loud = dc(0.5, 1)
  const quiet = dc(0.001, 1)
  const [l, r] = await processChain([loud, quiet], SR, [dynamicsStep(true)], directConvolve)
  const [monoLoud] = await processChain([loud], SR, [dynamicsStep(true)], directConvolve)
  assert.deepEqual(l, monoLoud)
  const gainL = l[l.length - 1] / 0.5
  const gainR = r[r.length - 1] / 0.001
  near(gainR / gainL, 1, 1e-5)
  assert.ok(gainL < 0.5, 'the loud channel is compressed')
})

test('joint channels with identical channels match mono', async () => {
  const x = sine(0.5, 440, 0.5)
  const [l, r] = await processChain([x, x], SR, [dynamicsStep(true)], directConvolve)
  const [mono] = await processChain([x], SR, [dynamicsStep(true)], directConvolve)
  assert.deepEqual(l, mono)
  assert.deepEqual(r, mono)
})

test('normalize with L/R equally uses one gain from the peak over both channels', async () => {
  const step: EffectStep = {
    effect: 'normalize',
    params: { peakFraction: 1, equalChannels: true, dcAdjust: false, dcTarget: 0, normalizeTo: true },
  }
  const [l, r] = await processChain(
    [new Float32Array([0.5, -0.25]), new Float32Array([0.25, -0.125])],
    SR,
    [step],
    directConvolve,
  )
  assert.deepEqual(Array.from(l), [1, -0.5])
  assert.deepEqual(Array.from(r), [0.5, -0.25])
})

test('normalize without L/R equally gives each channel its own gain', async () => {
  const step: EffectStep = {
    effect: 'normalize',
    params: { peakFraction: 1, equalChannels: false, dcAdjust: false, dcTarget: 0, normalizeTo: true },
  }
  const [l, r] = await processChain(
    [new Float32Array([0.5, -0.25]), new Float32Array([0.25, -0.125])],
    SR,
    [step],
    directConvolve,
  )
  assert.deepEqual(Array.from(l), [1, -0.5])
  assert.deepEqual(Array.from(r), [1, -0.5])
})

test('normalize with L/R equally leaves a silent channel silent', async () => {
  const step: EffectStep = {
    effect: 'normalize',
    params: { peakFraction: 1, equalChannels: true, dcAdjust: false, dcTarget: 0, normalizeTo: true },
  }
  const [l, r] = await processChain([new Float32Array([0.5]), new Float32Array(1)], SR, [step], directConvolve)
  assert.deepEqual([l[0], r[0]], [1, 0])
})

test('FFT filter runs each channel alone with the same curve', async () => {
  const a = sine(0.3, 500, 0.1)
  const b = sine(0.2, 3000, 0.1)
  const step: EffectStep = { effect: 'fft-filter', params: fftCurve }
  const [l, r] = await processChain([a, b], SR, [step], directConvolve)
  const [la] = await processChain([a], SR, [step], directConvolve)
  const [rb] = await processChain([b], SR, [step], directConvolve)
  assert.deepEqual(l, la)
  assert.deepEqual(r, rb)
})

test('processChain runs Envelope on a copy', async () => {
  const input = [Float32Array.of(1, 1, 1, 1)]
  const steps: EffectStep[] = [
    {
      effect: 'envelope',
      params: {
        points: [
          { x: 0, y: 0 },
          { x: 1000, y: 100 },
        ],
        amplification: 1,
        spline: false,
      },
    },
  ]
  const [out] = await processChain(input, SR, steps, directConvolve)
  assert.deepEqual(Array.from(out), [0, 0.25, 0.5, 0.75])
  assert.deepEqual(Array.from(input[0]), [1, 1, 1, 1])
})

test('processChain runs Hard Limiting at the file rate on a copy', async () => {
  const params = { limitDb: -6, boostDb: 0, lookAheadMs: 1, releaseMs: 10, linkChannels: true }
  const input = [Float32Array.from({ length: 200 }, (_, i) => (i % 2 ? 0.9 : -0.9))]
  const want = [Float32Array.from(input[0])]
  applyHardLimiting(want, params, 8000)
  const [out] = await processChain(input, 8000, [{ effect: 'hard-limiting', params }], directConvolve)
  assert.deepEqual(Array.from(out), Array.from(want[0]))
  assert.ok(Math.max(...out) < 0.6)
  assert.equal(input[0][0], Math.fround(-0.9))
})

test('processChain runs Pan/Expand on a copy', async () => {
  const input = [Float32Array.of(0.5, 0.25, -0.5), Float32Array.of(-0.25, 0.5, 0.75)]
  const want = input.map((c) => Float32Array.from(c))
  applyPanExpand(want, panExpandDefaults)
  const out = await processChain(input, SR, [{ effect: 'pan-expand', params: panExpandDefaults }], directConvolve)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(Array.from(input[0]), [0.5, 0.25, -0.5])
})

test('processChain runs Stereo Field Rotate on a copy', async () => {
  const params = parseStereoFieldRotatePreset(STEREO_FIELD_ROTATE_FACTORY_PRESETS[0]).params
  const input = [Float32Array.of(0.5, 0.25, -0.5), Float32Array.of(-0.25, 0.5, 0.75)]
  const want = input.map((c) => Float32Array.from(c))
  applyStereoFieldRotate(want, params, SR)
  const out = await processChain(input, SR, [{ effect: 'stereo-field-rotate', params }], directConvolve)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(Array.from(input[0]), [0.5, 0.25, -0.5])
})

test('processChain runs Chorus on a copy with a seed from the injected random', async () => {
  const params = { ...chorusDefaults, voices: 3, spreadMs: 1, maxDelayMs: 1 }
  const input = [sine(0.5, 440, 0.05), sine(0.25, 660, 0.05)]
  const before = input.map((c) => Array.from(c))
  const want = applyChorus(
    input.map((c) => Float32Array.from(c)),
    params,
    SR,
    Math.floor(0.25 * 2 ** 32) >>> 0,
  )
  const run = () => processChain(input, SR, [{ effect: 'chorus', params }], directConvolve, () => 0.25)
  const out = await run()
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(
    (await run()).map((c) => Array.from(c)),
    out.map((c) => Array.from(c)),
  )
  assert.deepEqual(
    input.map((c) => Array.from(c)),
    before,
  )
})

test('processChain runs Flanger on a copy', async () => {
  const params = { ...flangerDefaults }
  const input = [Float32Array.of(0.5, 0.25, -0.5, 0.1), Float32Array.of(-0.25, 0.5, 0.75, -0.1)]
  const want = input.map((c) => Float32Array.from(c))
  applyFlanger(want, params, SR)
  const out = await processChain(input, SR, [{ effect: 'flanger', params }], directConvolve)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(Array.from(input[0]), [0.5, 0.25, -0.5, 0.1].map(Math.fround))
})

test('processChain runs Sweeping Phaser on a copy', async () => {
  const params = { ...sweepingPhaserDefaults }
  const input = [Float32Array.of(0.5, 0.25, -0.5, 0.1), Float32Array.of(-0.25, 0.5, 0.75, -0.1)]
  const want = input.map((c) => Float32Array.from(c))
  applySweepingPhaser(want, params, SR)
  const out = await processChain(input, SR, [{ effect: 'sweeping-phaser', params }], directConvolve)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.notDeepEqual(Array.from(out[0]), Array.from(input[0]))
  assert.deepEqual(Array.from(input[0]), [0.5, 0.25, -0.5, 0.1].map(Math.fround))
})

test('processChain runs Delay on a copy', async () => {
  const params = { ...delayDefaults, leftDelayMs: 0.02, rightDelayMs: 0.04 }
  const input = [Float32Array.of(0.5, 0.25, -0.5), Float32Array.of(-0.25, 0.5, 0.75)]
  const want = input.map((c) => Float32Array.from(c))
  applyDelay(want, params, SR)
  const out = await processChain(input, SR, [{ effect: 'delay', params }], directConvolve)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(Array.from(input[0]), [0.5, 0.25, -0.5])
})

test('processChain runs Dynamic Delay on a copy', async () => {
  const params = { ...dynamicDelayDefaults }
  const input = [Float32Array.of(0.5, 0.25, -0.5), Float32Array.of(-0.25, 0.5, 0.75)]
  const want = input.map((c) => Float32Array.from(c))
  applyDynamicDelay(want, params, SR)
  const out = await processChain(input, SR, [{ effect: 'dynamic-delay', params }], directConvolve)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(Array.from(input[0]), [0.5, 0.25, -0.5])
})

test('processChain runs Dynamic EQ on a copy', async () => {
  const params = { ...dynamicEqDefaults }
  const input = [Float32Array.of(0.5, 0.25, -0.5), Float32Array.of(-0.25, 0.5, 0.75)]
  const want = input.map((c) => Float32Array.from(c))
  applyDynamicEq(want, params, SR)
  const out = await processChain(input, SR, [{ effect: 'dynamic-eq', params }], directConvolve)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(Array.from(input[0]), [0.5, 0.25, -0.5])
})

test('processChain runs Echo Chamber on a copy with a seed from the injected random', async () => {
  const params = { ...echoChamberDefaults, echoes: 200, widthFt: 5, lengthFt: 5, heightFt: 3 }
  const p = {
    ...params,
    sourceLeftFt: [1, 1, 1] as const,
    sourceRightFt: [2, 1, 1] as const,
    micLeftFt: [1, 4, 1] as const,
    micRightFt: [4, 4, 1] as const,
  }
  const input = [sine(0.5, 440, 0.02), sine(0.25, 660, 0.02)]
  const before = input.map((c) => Array.from(c))
  const want = await applyEchoChamber(input, p, SR, Math.floor(0.25 * 2 ** 32) >>> 0, directConvolve)
  const run = () => processChain(input, SR, [{ effect: 'echo-chamber', params: p }], directConvolve, () => 0.25)
  const out = await run()
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(
    (await run()).map((c) => Array.from(c)),
    out.map((c) => Array.from(c)),
  )
  assert.deepEqual(
    input.map((c) => Array.from(c)),
    before,
  )
})

test('processChain runs Echo on a copy', async () => {
  const params = { ...echoDefaults, leftDelayMs: 0.02, rightDelayMs: 0.04 }
  const input = [Float32Array.of(0.5, 0.25, -0.5), Float32Array.of(-0.25, 0.5, 0.75)]
  const want = input.map((c) => Float32Array.from(c))
  applyEcho(want, params, SR)
  const out = await processChain(input, SR, [{ effect: 'echo', params }], directConvolve)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(Array.from(input[0]), [0.5, 0.25, -0.5])
})

test('processChain passes an Echo step its selection frames, so the frames after them get echoes but feed none', async () => {
  const params = { ...echoDefaults, leftDelayMs: 0.02, rightDelayMs: 0.04, continueBeyondSelection: true }
  for (const input of [
    [Float32Array.of(0.5, 0.25, -0.5, 0.125, 0.75)],
    [Float32Array.of(0.5, 0.25, -0.5, 0.125, 0.75), Float32Array.of(-0.25, 0.5, 0.75, 0, -0.5)],
  ]) {
    const want = input.map((c) => Float32Array.from(c))
    applyEcho(want, params, SR, 3)
    const out = await processChain(input, SR, [{ effect: 'echo', params, selectionFrames: 3 }], directConvolve)
    assert.deepEqual(
      out.map((c) => Array.from(c)),
      want.map((c) => Array.from(c)),
    )
    const all = input.map((c) => Float32Array.from(c))
    applyEcho(all, params, SR)
    assert.notDeepEqual(Array.from(out[0]), Array.from(all[0]))
  }
})

test('processChain runs Multitap Delay on a copy', async () => {
  const params = structuredClone(multitapDelayDefaults)
  const input = [Float32Array.of(0.5, 0.25, -0.5, 0.1), Float32Array.of(-0.25, 0.5, 0.75, -0.1)]
  const before = input.map((c) => Array.from(c))
  const want = input.map((c) => Float32Array.from(c))
  applyMultitapDelay(want, params, SR)
  const out = await processChain(input, SR, [{ effect: 'multitap-delay', params }], directConvolve)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(
    input.map((c) => Array.from(c)),
    before,
  )
})

test('processChain runs Full Reverb on a copy with a seed from the injected random', async () => {
  const rate = 8000
  const p = { ...fullReverbDefaults, totalLengthMs: 100, attackTimeMs: 10, roomSizeM3: 50, combine: false }
  const input = [Float32Array.of(0.5, 0.25, -0.5, 0.1, 0, 0, 0, 0), Float32Array.of(-0.25, 0.5, 0.75, -0.1, 0, 0, 0, 0)]
  const before = input.map((c) => Array.from(c))
  const want = await applyFullReverb(input, p, rate, Math.floor(0.25 * 2 ** 32) >>> 0, directConvolve)
  const run = () => processChain(input, rate, [{ effect: 'full-reverb', params: p }], directConvolve, () => 0.25)
  const out = await run()
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(
    input.map((c) => Array.from(c)),
    before,
  )
})

test('processChain runs QuickVerb on a copy', async () => {
  const input = [Float32Array.of(0.5, 0.25, -0.5, 0.1, 0, 0, 0, 0), Float32Array.of(-0.25, 0.5, 0.75, -0.1, 0, 0, 0, 0)]
  const before = input.map((c) => Array.from(c))
  const want = applyQuickverb(
    input.map((c) => Float32Array.from(c)),
    quickverbDefaults,
    48000,
  )
  const out = await processChain(input, 48000, [{ effect: 'quickverb', params: quickverbDefaults }], directConvolve)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(
    input.map((c) => Array.from(c)),
    before,
  )
})

test('a reverb step runs with the injected convolver and random seed', async () => {
  const rate = 8000
  const input = [
    new Float32Array(400).map((_, i) => Math.sin(i / 5)),
    new Float32Array(400).map((_, i) => Math.cos(i / 7)),
  ]
  const p = { ...reverbDefaults, totalLengthMs: 50, attackTimeMs: 5, combine: false }
  const want = await applyReverb(input, p, rate, Math.floor(0.25 * 2 ** 32) >>> 0, directConvolve)
  const got = await processChain(input, rate, [{ effect: 'reverb', params: p }], directConvolve, () => 0.25)
  assert.deepEqual(got, want)
})

const passThrough = async (samples: Float32Array) => Float32Array.from(samples)

test('processChain reports progress per step, and per channel for the FFT Filter', async () => {
  const seen: number[] = []
  const steps: EffectStep[] = [
    { effect: 'fft-filter', params: fftCurve },
    { effect: 'normalize', params: normalize },
  ]
  await processChain([new Float32Array(8), new Float32Array(8)], 48000, steps, passThrough, Math.random, (f) =>
    seen.push(f),
  )
  assert.deepEqual(seen, [0.25, 0.5, 1])
})

test('processChain runs Graphic Phase Shifter on a copy', async () => {
  const params = { ...graphicPhaseShifterDefaults, fftSize: 1024, channel: 'both' as const }
  const input = [Float32Array.of(0.5, 0.25, -0.5), Float32Array.of(-0.25, 0.5, 0.75)]
  const want = input.map((c) => Float32Array.from(c))
  applyGraphicPhaseShifter(want, params, SR)
  const out = await processChain(input, SR, [{ effect: 'graphic-phase-shifter', params }], directConvolve)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(Array.from(input[0]), [0.5, 0.25, -0.5])
})

test('processChain runs Notch Filter on a copy', async () => {
  const params = structuredClone(notchFilterDefaults)
  const input = [Float32Array.of(0.5, 0.25, -0.5), Float32Array.of(-0.25, 0.5, 0.75)]
  const want = input.map((c) => Float32Array.from(c))
  applyNotchFilter(want, params, SR)
  const out = await processChain(input, SR, [{ effect: 'notch-filter', params }], directConvolve)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(Array.from(input[0]), [0.5, 0.25, -0.5])
})

test('processChain runs Parametric Equalizer on a copy', async () => {
  const params = structuredClone(parametricEqualizerDefaults)
  params.bands[1] = { enabled: true, frequencyHz: 1000, width: 2, gainDb: 6 }
  params.lowShelfDb = -3
  const input = [Float32Array.of(0.5, 0.25, -0.5), Float32Array.of(-0.25, 0.5, 0.75)]
  const want = input.map((c) => Float32Array.from(c))
  applyParametricEqualizer(want, params, SR)
  const out = await processChain(input, SR, [{ effect: 'parametric-equalizer', params }], directConvolve)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(Array.from(input[0]), [0.5, 0.25, -0.5])
})

test('processChain runs Scientific Filters on a copy', async () => {
  const params = { ...structuredClone(scientificFiltersDefaults), gainRight: 0.5 }
  const input = [Float32Array.of(0.5, 0.25, -0.5), Float32Array.of(-0.25, 0.5, 0.75)]
  const want = input.map((c) => Float32Array.from(c))
  applyScientificFilters(want, params, SR)
  const out = await processChain(input, SR, [{ effect: 'scientific-filters', params }], directConvolve)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(Array.from(input[0]), [0.5, 0.25, -0.5])
})

test('processChain runs Click/Pop Eliminator on a copy', async () => {
  const params = structuredClone(CLICK_POP_ELIMINATOR_DEFAULTS)
  const left = new Float32Array(4000).map((_, i) => 0.1 * Math.sin(i / 7))
  left[2000] = 0.9
  const input = [left, Float32Array.from(left)]
  const before = Float32Array.from(left)
  const want = applyClickPopEliminator(input, SR, params).output
  const out = await processChain(input, SR, [{ effect: 'click-pop-eliminator', params }], directConvolve)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(Array.from(input[0]), Array.from(before))
})

test('processChain runs Clip Restoration on a copy', async () => {
  const params = structuredClone(CLIP_RESTORATION_DEFAULTS)
  const left = new Float32Array(400).map((_, i) => Math.max(-0.8, Math.min(0.8, Math.sin(i / 10))))
  const input = [left, Float32Array.from(left)]
  const before = Float32Array.from(left)
  const want = applyClipRestoration(input, SR, params)
  const out = await processChain(input, SR, [{ effect: 'clip-restoration', params }], directConvolve)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.notDeepEqual(Array.from(out[0]), Array.from(before))
  assert.deepEqual(Array.from(input[0]), Array.from(before))
})

test('processChain runs Brainwave Synchronizer from phase 0 on a copy', async () => {
  const params = structuredClone(brainwaveSynchronizerDefaults)
  const left = new Float32Array(400).map((_, i) => Math.sin(i / 7))
  const input = [left, new Float32Array(400).map((_, i) => Math.cos(i / 5))]
  const before = input.map((c) => Float32Array.from(c))
  const want = applyBrainwaveSynchronizer(
    before.map((c) => Float32Array.from(c)),
    params,
    SR,
    0,
  )
  const out = await processChain(input, SR, [{ effect: 'brainwave-synchronizer', params }], directConvolve)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.notDeepEqual(Array.from(out[0]), Array.from(before[0]))
  assert.deepEqual(Array.from(input[0]), Array.from(before[0]))
})

test("processChain starts Brainwave Synchronizer at the step's start phase", async () => {
  const settings = structuredClone(brainwaveSynchronizerDefaults)
  const input = [
    new Float32Array(400).map((_, i) => Math.sin(i / 7)),
    new Float32Array(400).map((_, i) => Math.cos(i / 5)),
  ]
  const want = applyBrainwaveSynchronizer(
    input.map((c) => Float32Array.from(c)),
    settings,
    SR,
    2.5,
  )
  const out = await processChain(
    input,
    SR,
    [{ effect: 'brainwave-synchronizer', params: { ...settings, startPhase: 2.5 } }],
    directConvolve,
  )
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
})

test('processChain runs Pitch Bender on a copy and passes its new length to the next step', async () => {
  const params = structuredClone(pitchBenderDefaults)
  const input = [
    new Float32Array(300).map((_, i) => Math.sin(i / 7)),
    new Float32Array(300).map((_, i) => Math.cos(i / 5)),
  ]
  const before = input.map((c) => Float32Array.from(c))
  const want = applyPitchBender(before, params)
  assert.notEqual(want[0].length, 300)
  const out = await processChain(input, SR, [{ effect: 'pitch-bender', params }], directConvolve)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(Array.from(input[0]), Array.from(before[0]))
  const inverted = await processChain(
    input,
    SR,
    [
      { effect: 'pitch-bender', params },
      { effect: 'normalize', params: normalize },
    ],
    directConvolve,
  )
  assert.equal(inverted[0].length, want[0].length)
})

test('processChain runs Doppler Shifter on a copy and keeps its new length', async () => {
  const params = structuredClone(dopplerShifterDefaults)
  const input = [
    new Float32Array(4000).map((_, i) => Math.sin(i / 7)),
    new Float32Array(4000).map((_, i) => Math.cos(i / 5)),
  ]
  const before = input.map((c) => Float32Array.from(c))
  const want = applyDopplerShifter(before, params, SR)
  assert.notEqual(want[0].length, 4000)
  const out = await processChain(input, SR, [{ effect: 'doppler-shifter', params }], directConvolve)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(Array.from(input[0]), Array.from(before[0]))
})

test('processChain runs Stretch on a copy with a seed from random and keeps its new length', async () => {
  const params = structuredClone(stretchDefaults)
  const input = [
    new Float32Array(6000).map((_, i) => 0.5 * Math.sin(i / 7)),
    new Float32Array(6000).map((_, i) => 0.5 * Math.cos(i / 5)),
  ]
  const before = input.map((c) => Float32Array.from(c))
  const seed = Math.floor(0.25 * 2 ** 32) >>> 0
  const want = applyStretch(before, params, SR, 0, seed).channels
  assert.notEqual(want[0].length, 6000)
  const out = await processChain(input, SR, [{ effect: 'stretch', params }], directConvolve, () => 0.25)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(Array.from(input[0]), Array.from(before[0]))
})

test('processChain gives Stretch the step start frame, matching the reference case from frame 4000', async () => {
  const { cases } = JSON.parse(readFileSync(new URL('./effects/stretch-cases.json', import.meta.url), 'utf8'))
  const c = cases.find((k: { startFrame: number; settings: { mode: string } }) => k.startFrame === 4000)
  assert.equal(c.settings.mode, 'pitch')
  const input = c.channelSpecs.map((s: { seed: number; frames: number; amp: number }) => {
    const out = new Float32Array(s.frames)
    let x = s.seed >>> 0
    for (let i = 0; i < s.frames; i++) {
      x = (x ^ (x << 13)) >>> 0
      x = (x ^ (x >>> 17)) >>> 0
      x = (x ^ (x << 5)) >>> 0
      out[i] = (((x >>> 16) - 32768) / 32768) * s.amp
    }
    return out
  })
  const params = { ...c.settings, autoDefaults: false }
  const out = await processChain(
    input,
    c.sampleRate,
    [{ effect: 'stretch', params, startFrame: 4000 }],
    directConvolve,
    () => 2 ** -32,
  )
  const expected = c.expectedBase64.map((b64: string) => {
    const buf = Buffer.from(b64, 'base64')
    return Array.from(new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)))
  })
  assert.deepEqual(
    out.map((ch) => Array.from(ch)),
    expected,
  )
  const atZero = await processChain(
    input,
    c.sampleRate,
    [{ effect: 'stretch', params }],
    directConvolve,
    () => 2 ** -32,
  )
  assert.notDeepEqual(
    atZero.map((ch) => Array.from(ch)),
    expected,
  )
})

test('processChain runs Distortion on a copy', async () => {
  const { params } = parseDistortionPreset(DISTORTION_FACTORY_PRESETS[0])
  const input = [new Float32Array(300).map((_, i) => 0.8 * Math.sin(i / 7))]
  const before = input.map((c) => Float32Array.from(c))
  const want = applyDistortion(
    before.map((c) => Float32Array.from(c)),
    params,
  )
  const out = await processChain(input, SR, [{ effect: 'distortion', params }], directConvolve)
  assert.deepEqual(Array.from(out[0]), Array.from(want[0]))
  assert.notDeepEqual(Array.from(out[0]), Array.from(before[0]))
  assert.deepEqual(Array.from(input[0]), Array.from(before[0]))
})

test('processChain runs Hiss Reduction on a copy', async () => {
  const { params } = parseHissReductionPreset(HISS_REDUCTION_FACTORY_PRESETS[0])
  const input = [0, 1].map((c) =>
    new Float32Array(9000).map((_, i) => 0.3 * Math.sin(i / (5 + c)) + 1e-4 * Math.sin(i * 1.7)),
  )
  const before = input.map((c) => Float32Array.from(c))
  const want = applyHissReduction(
    before.map((c) => Float32Array.from(c)),
    params,
    SR,
  )
  const out = await processChain(input, SR, [{ effect: 'hiss-reduction', params }], directConvolve)
  assert.deepEqual(Array.from(out[0]), Array.from(want[0]))
  assert.deepEqual(Array.from(out[1]), Array.from(want[1]))
  assert.notDeepEqual(Array.from(out[0]), Array.from(before[0]))
  assert.deepEqual(Array.from(input[0]), Array.from(before[0]))
})

const nrNoise = (i: number, c: number) => 0.01 * Math.sin(i * (1.3 + c)) + 0.008 * Math.sin(i * 2.9)

test('processChain runs Noise Reduction on a copy with the step profile', async () => {
  const settings = { ...noiseReductionDefaults, fftSize: 512, snapshots: 40 }
  const profile = captureNoiseProfile(
    [0, 1].map((c) => new Float32Array(4000).map((_, i) => nrNoise(i, c))),
    0,
    4000,
    settings,
  )
  assert.ok(profile)
  const input = [0, 1].map((c) => new Float32Array(6000).map((_, i) => 0.3 * Math.sin(i / (9 + c)) + nrNoise(i, c)))
  const before = input.map((c) => Float32Array.from(c))
  const want = before.map((c) => Float32Array.from(c))
  applyNoiseReduction(want, 0, 6000, profile, settings)
  const params = { ...settings, profile: noiseProfileToData(profile) }
  const out = await processChain(input, SR, [{ effect: 'noise-reduction', params }], directConvolve)
  assert.deepEqual(Array.from(out[0]), Array.from(want[0]))
  assert.deepEqual(Array.from(out[1]), Array.from(want[1]))
  assert.notDeepEqual(Array.from(out[0]), Array.from(before[0]))
  assert.deepEqual(Array.from(input[0]), Array.from(before[0]))
})

const convolutionStep = (impulse: { channels: 1 | 2; samples: number[] } | null): EffectStep => ({
  effect: 'convolution',
  params: { volumePercent: 100, shiftMs: 0, impulse },
})

test('a Convolution step runs its impulse, or the default impulse when it has none', async () => {
  const input = [sine(0.5, 440, 0.05), sine(0.25, 1000, 0.05)]
  const samples = [0.5, 0, 0, 0.25, 0, 0, 0, 0]
  const [l, r] = await processChain(input, SR, [convolutionStep({ channels: 2, samples })], directConvolve)
  const wantL = await applyConvolution(
    input,
    { volumePercent: 100, shiftMs: 0 },
    { channels: 2, samples: Float64Array.from(samples) },
    SR,
    directConvolve,
  )
  assert.deepEqual(Array.from(l), Array.from(wantL[0]))
  assert.deepEqual(Array.from(r), Array.from(wantL[1]))
  const [d] = await processChain([input[0]], SR, [convolutionStep(null)], directConvolve)
  const [want] = await applyConvolution(
    [input[0]],
    convolutionDefaults,
    defaultConvolutionImpulse(SR),
    SR,
    directConvolve,
  )
  assert.deepEqual(Array.from(d), Array.from(want))
})

test('a Noise step ignores its input and generates from two seeds drawn from random', async () => {
  const params = { ...noiseDefaults, durationSeconds: 0.01 }
  const draws = [0.25, 0.75]
  let i = 0
  const random = () => draws[i++ % 2]
  const out = await processChain(
    [new Float32Array(0), new Float32Array(0)],
    SR,
    [{ effect: 'noise', params }],
    directConvolve,
    random,
  )
  const want = generateNoise(params, 2, SR, { rand: 2 ** 30, lcg: 3 * 2 ** 30 })
  assert.equal(out[0].length, noiseFrames(0.01, SR))
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  const [mono] = await processChain([new Float32Array(5)], SR, [{ effect: 'noise', params }], directConvolve)
  assert.equal(mono.length, noiseFrames(0.01, SR))
})

test('a Silence step ignores its input and makes zeroed frames of the duration', async () => {
  const params = { durationSeconds: 0.01 }
  const out = await processChain(
    [new Float32Array([1, 2]), new Float32Array([3, 4])],
    SR,
    [{ effect: 'silence', params }],
    directConvolve,
  )
  assert.equal(out.length, 2)
  for (const ch of out) {
    assert.equal(ch.length, silenceFrames(0.01, SR))
    assert.ok(ch.every((v) => v === 0))
  }
  const [mono, none] = await processChain([new Float32Array(5)], SR, [{ effect: 'silence', params }], directConvolve)
  assert.equal(mono.length, silenceFrames(0.01, SR))
  assert.equal(none, undefined)
})

test('a Tones step in Generate mode ignores its input and makes the duration in frames', async () => {
  const params = { ...tonesDefaults, durationSeconds: 0.01 }
  const out = await processChain(
    [new Float32Array(3), new Float32Array(3)],
    SR,
    [{ effect: 'tones', params }],
    directConvolve,
  )
  const want = [new Float32Array(tonesFrameCount(params, SR)), new Float32Array(tonesFrameCount(params, SR))]
  applyTones(want, params, SR)
  assert.equal(out.length, 2)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  const [mono] = await processChain([new Float32Array(0)], SR, [{ effect: 'tones', params }], directConvolve)
  assert.equal(mono.length, tonesFrameCount(params, SR))
})

test('a Tones step in Modulate mode runs on the input in place', async () => {
  const params = { ...tonesDefaults, durationSeconds: 1, mode: 'modulate' as const }
  const input = Float32Array.from({ length: 64 }, () => 0.5)
  const [out] = await processChain([input.slice()], SR, [{ effect: 'tones', params }], directConvolve)
  const want = [input.slice()]
  applyTones(want, params, SR)
  assert.equal(out.length, 64)
  assert.deepEqual(Array.from(out), Array.from(want[0]))
})

test('a DTMF Signals step ignores its input and dials the string', async () => {
  const params = { ...dtmfDefaults, dialString: '12' }
  const out = await processChain(
    [new Float32Array(0), new Float32Array(0)],
    SR,
    [{ effect: 'dtmf', params }],
    directConvolve,
  )
  assert.equal(out[0].length, dtmfFrames(params, SR))
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    generateDtmf(params, 2, SR).map((c) => Array.from(c)),
  )
})

test('processChain runs Music on a copy and keeps the song’s new length', async () => {
  const notes = [
    { step: 14, duration: 4, accidental: 0, mask: 1 },
    { step: 10, duration: 6, accidental: 0, mask: 0x91 },
  ]
  const params = { ...musicDefaults, exactTune: false, notes }
  const input = [new Float32Array(2000).map((_, i) => 0.3 * Math.sin(i / 7))]
  const before = input.map((c) => Float32Array.from(c))
  const want = renderMusic(before, notes, params, SR)
  assert.notEqual(want[0].length, 2000)
  const out = await processChain(input, SR, [{ effect: 'music', params }], directConvolve, () => 0.25)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
  assert.deepEqual(Array.from(input[0]), Array.from(before[0]))
})

test('processChain seeds Music’s Constant Duration from random', async () => {
  const notes = [{ step: 12, duration: 4, accidental: 0, mask: 1 }]
  const params = { ...musicDefaults, exactTune: false, constantDuration: true, notes }
  const input = [new Float32Array(6000).map((_, i) => 0.3 * Math.sin(i / 9))]
  const seed = Math.floor(0.25 * 2 ** 32) >>> 0
  const want = renderMusic(input, notes, params, SR, stretchPitchRepitch(seed))
  const out = await processChain(input, SR, [{ effect: 'music', params }], directConvolve, () => 0.25)
  assert.deepEqual(
    out.map((c) => Array.from(c)),
    want.map((c) => Array.from(c)),
  )
})

// A selection's run, given the frames after it as `tail`, matches the first frames of a run over the whole file.
async function tailCase(make: (tail?: Float32Array[]) => EffectStep, n: number, extra: number) {
  const rate = 48000
  const whole = [0, 1].map((c) =>
    Float32Array.from({ length: n + extra }, (_, i) => 0.6 * Math.sin(i * (0.05 + c * 0.03)) * (1 + (i % 7) / 7)),
  )
  const full = await processChain(whole, rate, [make()], directConvolve)
  const tail = whole.map((ch) => ch.slice(n))
  const part = await processChain(
    whole.map((ch) => ch.slice(0, n)),
    rate,
    [make(tail)],
    directConvolve,
  )
  for (let c = 0; c < 2; c++) {
    assert.equal(part[c].length, n)
    assert.deepEqual(Array.from(part[c]), Array.from(full[c].slice(0, n)))
  }
  const bare = await processChain(
    whole.map((ch) => ch.slice(0, n)),
    rate,
    [make()],
    directConvolve,
  )
  assert.notDeepEqual(Array.from(bare[0].slice(n - 8)), Array.from(full[0].slice(n - 8, n)))
}

test('processChain reads the tail after the selection for the FFT Filter constant path', async () => {
  const params = { ...fftCurve, fftSize: 256 }
  await tailCase((tail) => ({ effect: 'fft-filter', params, tail }), 600, 400)
})

test('processChain reads the tail after the selection for Dynamics Processing, with and without band limiting', async () => {
  const loud = { ...dynamicsDefaults, points: kneePoints(-30, 4), lookaheadMs: 3 }
  await tailCase((tail) => ({ effect: 'dynamics', params: { ...loud, lowCutHz: 0, highCutHz: 24000 }, tail }), 600, 400)
  await tailCase(
    (tail) => ({ effect: 'dynamics', params: { ...loud, lowCutHz: 200, highCutHz: 8000 }, tail }),
    600,
    600,
  )
})

test('chainTailFrames is the most frames after the selection that a step reads', () => {
  const rate = 48000
  assert.equal(chainTailFrames([{ effect: 'fft-filter', params: { ...fftCurve, fftSize: 1024 } }], rate), 512)
  const dyn = { ...dynamicsDefaults, lookaheadMs: 3, lowCutHz: 0, highCutHz: 24000 }
  assert.equal(chainTailFrames([{ effect: 'dynamics', params: dyn }], rate), 144)
  const band = bandOf(rate, 200, 8000)!
  assert.equal(
    chainTailFrames([{ effect: 'dynamics', params: { ...dyn, lowCutHz: 200, highCutHz: 8000 } }], rate),
    144 + band.halfLength,
  )
  assert.equal(chainTailFrames([{ effect: 'normalize', params: normalize }], rate), 0)
})
