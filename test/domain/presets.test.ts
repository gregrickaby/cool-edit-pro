import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CONVOLUTION_MAX_IMPULSE_FRAMES } from '../../src/domain/effects/convolution.ts'
import {
  BUNDLE_FORMAT,
  FORMAT_VERSION,
  PRESET_FORMAT,
  bundleToJson,
  builtInBundle,
  builtInPresetStep,
  standardFavorites,
  checkFavorite,
  checkPreset,
  factoryPresets,
  parsePresetFile,
  presetToJson,
  NOISE_PROFILE_MAX_BYTES,
  PRESET_FILE_MAX_BYTES,
  noiseProfileFileToJson,
  type NoiseProfileFile,
  readNoiseProfileFile,
  type DynamicsParams,
  type Preset,
} from '../../src/domain/presets.ts'
import { amplifyDefaults } from '../../src/domain/effects/amplify.ts'
import { fullReverbDefaults } from '../../src/domain/effects/full-reverb.ts'
import { reverbDefaults } from '../../src/domain/effects/reverb.ts'
import { sweepingPhaserDefaults } from '../../src/domain/effects/sweeping-phaser.ts'
import { dynamicEqDefaults } from '../../src/domain/effects/dynamic-eq.ts'
import { graphicPhaseShifterDefaults } from '../../src/domain/effects/graphic-phase-shifter.ts'
import { notchFilterDefaults } from '../../src/domain/effects/notch-filter.ts'
import { parametricEqualizerDefaults } from '../../src/domain/effects/parametric-equalizer.ts'
import { scientificFiltersDefaults } from '../../src/domain/effects/scientific-filters.ts'
import { CLICK_POP_ELIMINATOR_DEFAULTS } from '../../src/domain/effects/click-pop-eliminator.ts'
import { CLIP_RESTORATION_DEFAULTS } from '../../src/domain/effects/clip-restoration.ts'
import { quickverbDefaults } from '../../src/domain/effects/quickverb.ts'
import { tonesDefaults } from '../../src/domain/effects/tones.ts'
import { dtmfDefaults } from '../../src/domain/effects/dtmf.ts'
import { DYNAMICS_FACTORY_PRESETS, kneePoints } from '../../src/domain/effects/dynamics.ts'
import { compressor, fftCurve, normalize } from '../../src/domain/settings.ts'

const { name: _compName, ...compParams } = compressor
const dynamics: Preset = {
  effect: 'dynamics',
  name: 'Soft',
  params: { ...compParams, points: kneePoints(-24, 3), outputGainDb: 2 },
}

const pt = (x: number, y: number) => ({ x, y })
const json = (v: unknown) => JSON.stringify(v)
const presetFile = (p: unknown) => ({ format: PRESET_FORMAT, version: 1, ...(p as object) })

test('a single preset round-trips through JSON', () => {
  const text = presetToJson(dynamics)
  assert.deepEqual(JSON.parse(text), { format: PRESET_FORMAT, version: FORMAT_VERSION, ...dynamics })
  assert.deepEqual(parsePresetFile(text), { presets: [dynamics], favorites: [] })
})

test('a bundle round-trips through JSON', () => {
  const bundle = builtInBundle()
  const text = bundleToJson(bundle)
  assert.equal(JSON.parse(text).format, BUNDLE_FORMAT)
  assert.deepEqual(parsePresetFile(text), bundle)
})

test('the built-in bundle holds the settings.ts values without their names', () => {
  const { presets, favorites } = builtInBundle()
  const { name: fftName, ...fftParams } = fftCurve
  assert.deepEqual(presets, [
    { effect: 'fft-filter', name: fftName, params: fftParams },
    { effect: 'dynamics', name: compressor.name, params: compParams },
  ])
  assert.deepEqual(favorites, [])
})

test('the standard favorites are built in, and not part of the Rickaby bundle', () => {
  const favorites = standardFavorites()
  assert.deepEqual(
    favorites.map((f) => f.name),
    [
      'Vocal Cut',
      'Fade In',
      'Fade Out',
      'Chamber Reverb',
      'Hard Limit to -0.1 dB',
      'Normalize to -0.1 dB',
      'Normalize to -3 dB',
      'Repair DC Offset',
    ],
  )
  const step = (name: string) => favorites.find((f) => f.name === name)?.steps
  assert.deepEqual(step('Normalize to -3 dB'), [{ effect: 'normalize', params: normalize }])
  assert.deepEqual(step('Normalize to -0.1 dB'), [
    { effect: 'normalize', params: { ...normalize, peakFraction: 0.988 } },
  ])
  assert.deepEqual(step('Repair DC Offset'), [
    {
      effect: 'normalize',
      params: { peakFraction: 1, equalChannels: false, dcAdjust: true, dcTarget: 0, normalizeTo: false },
    },
  ])
  assert.deepEqual(step('Hard Limit to -0.1 dB'), [
    {
      effect: 'hard-limiting',
      params: { limitDb: -0.1, boostDb: 0, lookAheadMs: 7, releaseMs: 100, linkChannels: true },
    },
  ])
  // Cool Edit's built-in favorites hold the settings of these factory presets.
  assert.deepEqual(step('Vocal Cut'), [
    {
      effect: 'channel-mixer',
      params: {
        leftFromLeft: 1,
        leftFromRight: -1,
        rightFromLeft: -1,
        rightFromRight: 1,
        invertLeft: false,
        invertRight: true,
      },
    },
  ])
  assert.deepEqual(step('Fade In'), [
    {
      effect: 'envelope',
      params: {
        points: [
          { x: 0, y: 0 },
          { x: 250, y: 0 },
          { x: 750, y: 100 },
          { x: 1000, y: 100 },
        ],
        amplification: 1,
        spline: true,
      },
    },
  ])
  assert.deepEqual(step('Fade Out'), [
    {
      effect: 'envelope',
      params: {
        points: [
          { x: 0, y: 100 },
          { x: 250, y: 100 },
          { x: 750, y: 0 },
          { x: 1000, y: 0 },
        ],
        amplification: 1,
        spline: true,
      },
    },
  ])
  assert.deepEqual(step('Chamber Reverb'), [
    {
      effect: 'quickverb',
      params: {
        lowCutHz: 200,
        highCutHz: 6300,
        roomSize: 80,
        decayMs: 3000,
        diffusionPercent: 85,
        dryPercent: 72,
        wetPercent: 28,
      },
    },
  ])
  for (const f of favorites) assert.deepEqual(checkFavorite(structuredClone(f)), f)
  assert.notEqual(standardFavorites()[0].steps, favorites[0].steps)
  assert.deepEqual(builtInBundle().favorites, [])
})

test('public/presets/rickaby.json matches the built-in bundle', () => {
  const text = readFileSync(new URL('../../public/presets/rickaby.json', import.meta.url), 'utf8')
  assert.deepEqual(parsePresetFile(text), builtInBundle())
})

test('unknown keys are dropped at every level', () => {
  const text = json(presetFile({ ...dynamics, extra: 1, params: { ...dynamics.params, knee: 'hard' } }))
  const [p] = parsePresetFile(text).presets
  assert.deepEqual(p, dynamics)
  assert.deepEqual(Object.keys(p), ['effect', 'name', 'params'])
})

test('a __proto__ key in the file does not reach the prototype', () => {
  const text = `{"format":"${PRESET_FORMAT}","version":1,"effect":"normalize","name":"N","params":{"peakFraction":0.5,"__proto__":{"polluted":true}}}`
  const [p] = parsePresetFile(text).presets
  assert.equal(Object.getPrototypeOf(p.params), Object.prototype)
  assert.equal((p.params as unknown as Record<string, unknown>).polluted, undefined)
})

test('names are trimmed', () => {
  const [p] = parsePresetFile(json(presetFile({ ...dynamics, name: '  Soft  ' }))).presets
  assert.equal(p.name, 'Soft')
})

const bad = (k: string, v: number) => presetFile({ ...dynamics, params: { ...dynamics.params, [k]: v } })
const DEFAULT_NORMALIZE = { equalChannels: true, dcAdjust: false, dcTarget: 0, normalizeTo: true }
const norm = (peakFraction: unknown) => presetFile({ effect: 'normalize', name: 'N', params: { peakFraction } })
const bundle = (b: object) => ({ format: BUNDLE_FORMAT, version: 1, presets: [], favorites: [], ...b })
const readDynamic = (k: string, v: number) =>
  (parsePresetFile(json(bad(k, v))).presets[0].params as unknown as Record<string, number>)[k]
const rejects = (v: unknown, message: RegExp) =>
  assert.throws(() => parsePresetFile(typeof v === 'string' ? v : json(v)), { message })

test('rejects a preset file over the size cap before parsing it', () => {
  rejects(' '.repeat(PRESET_FILE_MAX_BYTES + 1), /larger than 64 MB/)
})

test('the size cap fits three presets with the longest stereo Convolution impulse', () => {
  const frames = 2 * CONVOLUTION_MAX_IMPULSE_FRAMES
  const impulse = Array.from({ length: frames }, (_, i) => Math.fround(-0.1 - (0.8 * i) / frames))
  const one = JSON.stringify(impulse).length
  assert.ok(3 * one < PRESET_FILE_MAX_BYTES, `${3 * one} >= ${PRESET_FILE_MAX_BYTES}`)
})

test('rejects text that is not JSON', () => {
  rejects('{nope', /isn’t valid JSON/)
})

test('rejects files of another format', () => {
  rejects({ format: 'something-else', version: 1 }, /isn’t a Cool Edit Pro preset file/)
  rejects([1, 2], /isn’t a Cool Edit Pro preset file/)
  rejects(null, /isn’t a Cool Edit Pro preset file/)
})

test('rejects a newer version and a bad version', () => {
  rejects(presetFile({ ...dynamics, version: FORMAT_VERSION + 1 }), /newer version/)
  rejects(presetFile({ ...dynamics, version: '1' }), /version/)
})

test('rejects an unknown effect', () => {
  rejects(presetFile({ ...dynamics, effect: 'not-an-effect' }), /effect.*not-an-effect/)
})

test('rejects bad names', () => {
  rejects(presetFile({ ...dynamics, name: '   ' }), /name/)
  rejects(presetFile({ ...dynamics, name: 3 }), /name/)
  rejects(presetFile({ ...dynamics, name: 'x'.repeat(201) }), /name/)
})

test('rejects missing, non-numeric and non-finite dynamics params', () => {
  const { jointChannels: _, ...noJoint } = dynamics.params as unknown as Record<string, unknown>
  rejects(presetFile({ ...dynamics, params: noJoint }), /params\.jointChannels/)
  rejects(presetFile({ ...dynamics, params: { ...dynamics.params, attackMs: '1' } }), /params\.attackMs/)
  rejects(presetFile({ ...dynamics, params: { ...dynamics.params, detector: 'both' } }), /params\.detector/)
  rejects(presetFile({ ...dynamics, params: { ...dynamics.params, spline: 1 } }), /params\.spline/)
  rejects(`${presetToJson(dynamics).replace('"outputGainDb": 2', '"outputGainDb": 1e999')}`, /params\.outputGainDb/)
})

test('rejects dynamics values the DSP cannot run safely', () => {
  rejects(bad('inputGainDb', 201), /params\.inputGainDb/)
  rejects(bad('lowCutHz', -1), /params\.lowCutHz/)
  rejects(bad('highCutHz', 2_000_000), /params\.highCutHz/)
})

const dyn2 = (over: object) =>
  presetFile({ ...dynamics, version: FORMAT_VERSION, params: { ...dynamics.params, ...over } })

test('rejects bad dynamics graph points', () => {
  rejects(dyn2({ points: [pt(0, 0)] }), /at least 2/)
  rejects(dyn2({ points: [pt(500, 500), pt(100, 100)] }), /points\[1\]\.x.*order/)
  rejects(dyn2({ points: [pt(0, 0), pt(1001, 5)] }), /points\[1\]\.x/)
  rejects(dyn2({ points: [pt(0, 0), pt(10, -1)] }), /points\[1\]\.y/)
  rejects(dyn2({ points: [pt(0, 0.5), pt(10, 1)] }), /points\[0\]\.y.*whole/)
})

test('clamps dynamics times the way the Cool Edit dialog does', () => {
  assert.equal(readDynamic('releaseMs', -1), 0)
  assert.equal(readDynamic('detectorAttackMs', -5), 0)
  assert.equal(readDynamic('lookaheadMs', -1), 0)
  assert.equal(readDynamic('lookaheadMs', 31), 30)
  assert.equal(readDynamic('lookaheadMs', 30), 30)
})
const fft2 = (over: object) => ({
  ...presetFile({ effect: 'fft-filter', name: 'F', params: {} }),
  version: FORMAT_VERSION,
  params: { ...fftCurve, name: undefined, ...over },
})

test('rejects bad FFT settings', () => {
  rejects(fft2({ points: [pt(0, 50)] }), /at least 2/)
  rejects(fft2({ points: 'none' }), /params\.points/)
  rejects(fft2({ points: [pt(20, 50), pt(10, 50)] }), /points\[1\]\.x.*order/)
  rejects(fft2({ points: [pt(20, 50), pt(30, 101)] }), /points\[1\]\.y/)
  rejects(fft2({ points: [pt(20, 50), pt(4097, 50)] }), /points\[1\]\.x/)
  rejects(fft2({ points: [pt(20.5, 50), pt(30, 50)] }), /points\[0\]\.x.*whole/)
  rejects(fft2({ spline: 'yes' }), /params\.spline/)
  rejects(fft2({ logScale: 1 }), /params\.logScale/)
  rejects(fft2({ mode: 'linear' }), /params\.mode/)
  rejects(fft2({ window: 'kaiser' }), /params\.window/)
  rejects(fft2({ fftSize: 2049 }), /params\.fftSize/)
  rejects(fft2({ min: 'low' }), /params\.min/)
  rejects(fft2({ max: Infinity }), /params\.max/)
  rejects(fft2({ mode: 'logarithmic', max: 201 }), /params\.max/)
  const many = Array.from({ length: 1001 }, (_, i) => pt(i, 50))
  rejects(fft2({ points: many }), /at most 1000/)
})

test('accepts FFT points that share an x', () => {
  const points = [pt(20, 50), pt(20, 75)]
  const [p] = parsePresetFile(json(fft2({ points }))).presets
  assert.deepEqual((p.params as { points: unknown }).points, points)
})

test('keeps an FFT preset’s time-variable settings, and checks them', () => {
  const variable = {
    finalPoints: [pt(0, 0), pt(4096, 100)],
    transitionPoints: [pt(0, 0), pt(1000, 100)],
    morph: true,
    precision: 512,
  }
  const [p] = parsePresetFile(json(fft2({ variable }))).presets
  assert.deepEqual((p.params as { variable: unknown }).variable, variable)
  const [locked] = parsePresetFile(json(fft2({}))).presets
  assert.equal('variable' in locked.params, false)
  rejects(fft2({ variable: { ...variable, precision: 0 } }), /precision/)
  rejects(fft2({ variable: { ...variable, precision: 4097 } }), /precision/)
  rejects(fft2({ variable: { ...variable, transitionPoints: [pt(0, 0), pt(1001, 0)] } }), /x/)
  rejects(fft2({ variable: { ...variable, finalPoints: [pt(9, 0), pt(1, 0)] } }), /out of order/)
})

const v1 = (points: unknown, spline: unknown = true) =>
  presetFile({ effect: 'fft-filter', name: 'F', params: { spline, points } })

test('checkPreset reads a saved version 1 FFT preset, as stored presets are', () => {
  const stored = {
    effect: 'fft-filter',
    name: 'Old',
    params: {
      spline: false,
      points: [
        { hz: 0, y: 0.75 },
        { hz: 24000, y: 0.75 },
      ],
    },
  }
  const p = checkPreset(stored)
  assert.deepEqual(p.params, {
    mode: 'logarithmic',
    min: -15,
    max: 15,
    fftSize: 4096,
    window: 'blackman',
    logScale: false,
    spline: false,
    points: [pt(0, 50), pt(4096, 50)],
  })
})

test('rejects bad version 1 FFT curves', () => {
  rejects(v1([{ hz: 20, y: 0.5 }]), /at least 2/)
  rejects(
    v1([
      { hz: 20, y: 0.5 },
      { hz: 10, y: 0.5 },
    ]),
    /points\[1\]\.hz.*order/,
  )
  rejects(
    v1([
      { hz: 20, y: 0.5 },
      { hz: 30, y: 1.5 },
    ]),
    /points\[1\]\.y/,
  )
})

test('a version 1 FFT point at 0 or past Nyquist lands inside the graph', () => {
  const file = presetFile({
    effect: 'fft-filter',
    name: 'F',
    params: {
      spline: false,
      points: [
        { hz: 0, y: 0 },
        { hz: 30000, y: 1 },
      ],
    },
  })
  const [p] = parsePresetFile(json(file)).presets
  assert.deepEqual((p.params as { points: unknown }).points, [pt(0, 0), pt(4096, 100)])
})

test('rejects a negative normalize level but allows 0, as Cool Edit does', () => {
  rejects(norm(-0.5), /params\.peakFraction/)
  assert.equal((parsePresetFile(json(norm(0))).presets[0].params as { peakFraction: number }).peakFraction, 0)
})

test('allows a normalize level above 100%, as Cool Edit does', () => {
  assert.deepEqual(parsePresetFile(json(norm(1.5))).presets[0].params, { ...DEFAULT_NORMALIZE, peakFraction: 1.5 })
})

test('rejects bad bundles and favorites, naming where the problem is', () => {
  rejects(bundle({ presets: 'x' }), /presets/)
  rejects(bundle({ presets: [{ ...dynamics, params: {} }] }), /presets\[0\]\.params/)
  rejects(bundle({ favorites: [{ name: 'Empty', steps: [] }] }), /favorites\[0\]\.steps/)
  rejects(
    bundle({ favorites: [{ name: 'F', steps: [{ effect: 'normalize', params: { peakFraction: -1 } }] }] }),
    /favorites\[0\]\.steps\[0\]\.params\.peakFraction/,
  )
})

test('a list over its cap is refused before any item in it is read', () => {
  const steps = Array.from({ length: 51 }, () => ({ effect: 'not-an-effect' }))
  rejects(bundle({ favorites: [{ name: 'F', steps }] }), /favorites\[0\]\.steps must have 1 to 50 effects/)
  const taps = Array.from({ length: 11 }, () => ({}))
  rejects(multitapFile({ ...multitapParams, taps }), /params\.taps has more than 10 taps/)
})

test('a bundle may leave out presets or favorites', () => {
  assert.deepEqual(parsePresetFile(json({ format: BUNDLE_FORMAT, version: 1 })), { presets: [], favorites: [] })
})

test('built-in presets can be looked up by name', () => {
  const { presets } = builtInBundle()
  assert.deepEqual(builtInPresetStep('Rickaby (Gump - Comp)'), { effect: 'dynamics', params: presets[1].params })
  assert.throws(() => builtInPresetStep('Nope'), /Nope/)
})

test('a normalize preset without equalChannels loads with the default, on', () => {
  const [p] = parsePresetFile(json(norm(0.5))).presets
  assert.deepEqual(p.params, { ...DEFAULT_NORMALIZE, peakFraction: 0.5 })
})

test('a normalize preset keeps equalChannels when the file has it', () => {
  const file = presetFile({ effect: 'normalize', name: 'N', params: { peakFraction: 0.5, equalChannels: false } })
  assert.deepEqual(parsePresetFile(json(file)).presets[0].params, {
    ...DEFAULT_NORMALIZE,
    peakFraction: 0.5,
    equalChannels: false,
  })
})

test('a normalize preset keeps the DC adjust fields when the file has them', () => {
  const params = { peakFraction: 0.9, equalChannels: false, dcAdjust: true, dcTarget: -0.02, normalizeTo: false }
  const file = presetFile({ effect: 'normalize', name: 'N', params })
  assert.deepEqual(parsePresetFile(json(file)).presets[0].params, params)
})

const badNorm = (params: object) =>
  presetFile({ effect: 'normalize', name: 'N', params: { peakFraction: 0.5, ...params } })

test('rejects a DC target beyond full scale and fields that are not true or false', () => {
  rejects(badNorm({ dcTarget: 1.5 }), /dcTarget/)
  rejects(badNorm({ dcTarget: Number.NaN }), /dcTarget/)
  rejects(badNorm({ dcAdjust: 1 }), /dcAdjust/)
  rejects(badNorm({ normalizeTo: 'yes' }), /normalizeTo/)
})

const v1Dynamics = {
  thresholdDb: -20,
  ratio: 2,
  lookaheadMs: 3,
  detectorAttackMs: 1,
  detectorReleaseMs: 300,
  attackMs: 1,
  releaseMs: 150,
  inputGainDb: 0,
  outputGainDb: 0,
  jointChannels: false,
}
const oldDynamics = (over: object = {}) =>
  presetFile({ effect: 'dynamics', name: 'D', params: { ...v1Dynamics, ...over } })
const readOld = (over: object = {}) => parsePresetFile(json(oldDynamics(over))).presets[0].params as DynamicsParams

test('an old one-knee dynamics preset becomes the same preset in Cool Edit units', () => {
  assert.deepEqual(readOld(), compParams)
  const hard = readOld({ thresholdDb: -24, ratio: 3, outputGainDb: 2 })
  assert.deepEqual(hard.points, [pt(0, 0), pt(760, 760), pt(1000, 840)])
  assert.equal(hard.outputGainDb, 2)
  assert.equal(hard.detector, 'rms')
  assert.equal(hard.spline, false)
  assert.equal(hard.auto, true)
  assert.equal(hard.noiseGate, false)
  assert.equal(hard.envelopeOnly, false)
  assert.deepEqual([hard.lowCutHz, hard.highCutHz], [20, 24000])
})

test('an old dynamics preset keeps the knee at either end, ratios below 1, and a missing joint flag', () => {
  assert.deepEqual(readOld({ thresholdDb: 0 }).points, [pt(0, 0), pt(1000, 1000)])
  assert.deepEqual(readOld({ thresholdDb: -100, ratio: 4 }).points, [pt(0, 0), pt(1000, 250)])
  assert.deepEqual(readOld({ ratio: 0.5 }).points, [pt(0, 0), pt(800, 800), pt(1000, 1000)])
  const { jointChannels: _, ...noJoint } = v1Dynamics
  const [p] = parsePresetFile(json(presetFile({ effect: 'dynamics', name: 'D', params: noJoint }))).presets
  assert.equal((p.params as DynamicsParams).jointChannels, false)
})

test('an old dynamics preset is still checked: bad ratio or threshold is rejected', () => {
  rejects(oldDynamics({ ratio: 0 }), /params\.ratio/)
  rejects(oldDynamics({ thresholdDb: 'low' }), /params\.thresholdDb/)
  assert.equal(readOld({ lookaheadMs: 31 }).lookaheadMs, 30)
})

test('a new dynamics preset in a version 2 file reads back as it was written', () => {
  const [p] = parsePresetFile(presetToJson(dynamics)).presets
  assert.deepEqual(p, dynamics)
})

test('equalChannels must be true or false', () => {
  rejects(
    presetFile({ effect: 'normalize', name: 'N', params: { peakFraction: 0.5, equalChannels: 1 } }),
    /equalChannels/,
  )
})

const amplifyParams = { ...amplifyDefaults, mode: 'fade', initialLeft: 0, dcLeft: 0.05 }
const amplifyFile = (params: object) => presetFile({ effect: 'amplify', name: 'A', params })

test('an amplify preset round-trips and a new effect id needs no version bump', () => {
  const file = amplifyFile(amplifyParams)
  assert.deepEqual(parsePresetFile(json(file)).presets[0].params, amplifyParams)
  assert.equal(parsePresetFile(json({ ...file, version: 1 })).presets.length, 1)
})

test('rejects amplify fields that are missing, mistyped, or out of range', () => {
  rejects(amplifyFile({ ...amplifyParams, mode: 'wide' }), /mode/)
  rejects(amplifyFile({ ...amplifyParams, initialLeft: -1 }), /initialLeft/)
  rejects(amplifyFile({ ...amplifyParams, finalRight: 1e9 }), /finalRight/)
  rejects(amplifyFile({ ...amplifyParams, dcRight: 3 }), /dcRight/)
  rejects(amplifyFile({ ...amplifyParams, dcMode: 'both' }), /dcMode/)
  rejects(amplifyFile({ ...amplifyParams, lock: 1 }), /lock/)
  const { fadeKind: _, ...missing } = amplifyParams
  rejects(amplifyFile(missing), /fadeKind/)
})

const mixerParams = {
  leftFromLeft: 1,
  leftFromRight: -0.6,
  rightFromLeft: -0.6,
  rightFromRight: 1,
  invertLeft: false,
  invertRight: true,
}
const mixerFile = (params: object) => presetFile({ effect: 'channel-mixer', name: 'M', params })

test('a channel mixer preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(mixerFile(mixerParams))).presets[0].params, mixerParams)
})

test('rejects channel mixer fields that are missing, mistyped, or past 1000 %', () => {
  rejects(mixerFile({ ...mixerParams, leftFromRight: 11 }), /leftFromRight/)
  rejects(mixerFile({ ...mixerParams, rightFromLeft: -10.5 }), /rightFromLeft/)
  rejects(mixerFile({ ...mixerParams, invertLeft: 1 }), /invertLeft/)
  const { rightFromRight: _, ...missing } = mixerParams
  rejects(mixerFile(missing), /rightFromRight/)
})

const envelopeParams = {
  points: [
    { x: 0, y: 0 },
    { x: 500, y: 100 },
    { x: 1000, y: 20 },
  ],
  amplification: 1.5,
  spline: true,
}
const envelopeFile = (params: object) => presetFile({ effect: 'envelope', name: 'E', params })

test('an envelope preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(envelopeFile(envelopeParams))).presets[0].params, envelopeParams)
})

test('rejects envelope points off the graph or out of order, and a bad amplification', () => {
  const pts = envelopeParams.points
  rejects(envelopeFile({ ...envelopeParams, points: [pts[0], { x: 1001, y: 0 }] }), /x/)
  rejects(envelopeFile({ ...envelopeParams, points: [pts[0], { x: 500, y: 101 }] }), /y/)
  rejects(envelopeFile({ ...envelopeParams, points: [pts[1], pts[0]] }), /out of order/)
  rejects(envelopeFile({ ...envelopeParams, points: [pts[0]] }), /at least 2/)
  rejects(envelopeFile({ ...envelopeParams, amplification: 11 }), /amplification/)
  rejects(envelopeFile({ ...envelopeParams, spline: 1 }), /spline/)
})

const limitingParams = { limitDb: -0.3, boostDb: 8, lookAheadMs: 8, releaseMs: 40, linkChannels: true }
const limitingFile = (params: object) => presetFile({ effect: 'hard-limiting', name: 'L', params })

test('a Hard Limiting preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(limitingFile(limitingParams))).presets[0].params, limitingParams)
})

test('rejects Hard Limiting values outside the ranges Cool Edit clamps to', () => {
  rejects(limitingFile({ ...limitingParams, limitDb: 21 }), /limitDb/)
  rejects(limitingFile({ ...limitingParams, boostDb: -101 }), /boostDb/)
  rejects(limitingFile({ ...limitingParams, releaseMs: 1 }), /releaseMs/)
  rejects(limitingFile({ ...limitingParams, lookAheadMs: -1 }), /lookAheadMs/)
  rejects(limitingFile({ ...limitingParams, linkChannels: 1 }), /linkChannels/)
})

const panParams = {
  pan: [
    { x: 0, y: 10000 },
    { x: 1000, y: 0 },
  ],
  expand: [
    { x: 0, y: 3334 },
    { x: 1000, y: 3334 },
  ],
  panSpline: true,
  expandSpline: false,
}
const panFile = (params: object) => presetFile({ effect: 'pan-expand', name: 'P', params })

test('a Pan/Expand preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(panFile(panParams))).presets[0].params, panParams)
})

test('rejects Pan/Expand points off the graph or out of order', () => {
  rejects(panFile({ ...panParams, pan: [panParams.pan[0], { x: 1000, y: 10001 }] }), /y/)
  rejects(panFile({ ...panParams, expand: [panParams.expand[1], panParams.expand[0]] }), /out of order/)
  rejects(panFile({ ...panParams, expandSpline: 1 }), /expandSpline/)
})

const rotateParams = {
  points: [
    { x: 0, y: 7200 },
    { x: 1000, y: 0 },
  ],
  spline: false,
  invert: true,
  rangeDegrees: 90,
  loop: true,
  duration: 0.5,
  durationUnit: 'hz',
}
const rotateFile = (params: object) => presetFile({ effect: 'stereo-field-rotate', name: 'R', params })

test('a Stereo Field Rotate preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(rotateFile(rotateParams))).presets[0].params, rotateParams)
})

test('rejects a Stereo Field Rotate range, unit or duration Cool Edit does not offer', () => {
  rejects(rotateFile({ ...rotateParams, rangeDegrees: 30 }), /rangeDegrees/)
  rejects(rotateFile({ ...rotateParams, durationUnit: 'beats' }), /durationUnit/)
  rejects(rotateFile({ ...rotateParams, duration: 0 }), /duration/)
  rejects(rotateFile({ ...rotateParams, points: [{ x: 0, y: 7201 }, rotateParams.points[1]] }), /y/)
})

const chorusParams = {
  voices: 5,
  maxDelayMs: 20,
  delayRateHz: 2,
  feedback: 0.1,
  averageChannels: false,
  binauralCues: true,
  dry: 0.6,
  wet: 0.4,
  spreadMs: 50,
  fieldWidth: 0.5,
  vibratoRateHz: 1,
  vibratoDepthDb: 3,
  highQuality: false,
}
const chorusFile = (params: object) => presetFile({ effect: 'chorus', name: 'C', params })

test('a Chorus preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(chorusFile(chorusParams))).presets[0].params, chorusParams)
})

test('rejects Chorus values outside the dialog ranges', () => {
  rejects(chorusFile({ ...chorusParams, voices: 0 }), /voices/)
  rejects(chorusFile({ ...chorusParams, voices: 13 }), /voices/)
  rejects(chorusFile({ ...chorusParams, voices: 2.5 }), /voices/)
  rejects(chorusFile({ ...chorusParams, maxDelayMs: 0 }), /maxDelayMs/)
  rejects(chorusFile({ ...chorusParams, maxDelayMs: 301 }), /maxDelayMs/)
  rejects(chorusFile({ ...chorusParams, delayRateHz: 0.05 }), /delayRateHz/)
  rejects(chorusFile({ ...chorusParams, delayRateHz: 81 }), /delayRateHz/)
  rejects(chorusFile({ ...chorusParams, feedback: 1.3 }), /feedback/)
  rejects(chorusFile({ ...chorusParams, dry: -0.1 }), /dry/)
  rejects(chorusFile({ ...chorusParams, wet: 11 }), /wet/)
  rejects(chorusFile({ ...chorusParams, spreadMs: 251 }), /spreadMs/)
  rejects(chorusFile({ ...chorusParams, fieldWidth: 1.5 }), /fieldWidth/)
  rejects(chorusFile({ ...chorusParams, vibratoRateHz: 0 }), /vibratoRateHz/)
  rejects(chorusFile({ ...chorusParams, vibratoDepthDb: 21 }), /vibratoDepthDb/)
  rejects(chorusFile({ ...chorusParams, averageChannels: 1 }), /averageChannels/)
  rejects(chorusFile({ ...chorusParams, binauralCues: 'yes' }), /binauralCues/)
  rejects(chorusFile({ ...chorusParams, highQuality: null }), /highQuality/)
  rejects(chorusFile({ ...chorusParams, wet: '0.3' }), /wet/)
})

test('every Chorus factory preset passes the validator', () => {
  for (const p of factoryPresets().filter((x) => x.effect === 'chorus'))
    assert.deepEqual(parsePresetFile(json(presetFile(p))).presets[0].params, p.params)
})

const delayParams = {
  leftDelayMs: -120,
  leftMixPercent: 75,
  leftInvert: false,
  rightDelayMs: 180,
  rightMixPercent: 65,
  rightInvert: true,
}
const delayFile = (params: object) => presetFile({ effect: 'delay', name: 'D', params })

test('a Delay preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(delayFile(delayParams))).presets[0].params, delayParams)
})

test('rejects Delay values outside the dialog ranges', () => {
  rejects(delayFile({ ...delayParams, leftDelayMs: -5001 }), /leftDelayMs/)
  rejects(delayFile({ ...delayParams, rightDelayMs: 5001 }), /rightDelayMs/)
  rejects(delayFile({ ...delayParams, leftMixPercent: 101 }), /leftMixPercent/)
  rejects(delayFile({ ...delayParams, rightInvert: 1 }), /rightInvert/)
})

test('every Delay factory preset passes the validator', () => {
  for (const p of factoryPresets().filter((x) => x.effect === 'delay'))
    assert.deepEqual(parsePresetFile(json(presetFile(p))).presets[0].params, p.params)
})

const flangerParams = {
  initialDelaySeconds: 0.001,
  finalDelaySeconds: 0.005,
  stereoPhaseDegrees: 90,
  rateHz: 0.5,
  mixFraction: 0.5,
  feedbackFraction: -0.3,
  inverted: true,
  specialEfx: false,
  sinusoidal: true,
}
const flangerFile = (params: object) => presetFile({ effect: 'flanger', name: 'F', params })

test('a Flanger preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(flangerFile(flangerParams))).presets[0].params, flangerParams)
})

test('rejects Flanger values outside the dialog ranges', () => {
  rejects(flangerFile({ ...flangerParams, initialDelaySeconds: 0.21 }), /initialDelaySeconds/)
  rejects(flangerFile({ ...flangerParams, finalDelaySeconds: -0.001 }), /finalDelaySeconds/)
  rejects(flangerFile({ ...flangerParams, stereoPhaseDegrees: 361 }), /stereoPhaseDegrees/)
  rejects(flangerFile({ ...flangerParams, rateHz: Number.POSITIVE_INFINITY }), /rateHz/)
  rejects(flangerFile({ ...flangerParams, mixFraction: 1.1 }), /mixFraction/)
  rejects(flangerFile({ ...flangerParams, feedbackFraction: -1.1 }), /feedbackFraction/)
  rejects(flangerFile({ ...flangerParams, sinusoidal: 1 }), /sinusoidal/)
})

const multitapTap = {
  offsetMs: 214.3,
  delayMs: 214.3,
  feedback: 0.3851,
  allpass: false,
  channels: 'stereo',
  lowCutHz: 20,
  lowCutBoostDb: 0,
  highCutHz: 500,
  highCutBoostDb: 0,
}
const multitapParams = { dryGain: 1, unused: 1, taps: [multitapTap] }
const multitapFile = (params: object) => presetFile({ effect: 'multitap-delay', name: 'M', params })

test('a Multitap Delay preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(multitapFile(multitapParams))).presets[0].params, multitapParams)
})

test('rejects Multitap Delay values outside the dialog ranges', () => {
  const tap = (patch: object) => multitapFile({ ...multitapParams, taps: [{ ...multitapTap, ...patch }] })
  rejects(tap({ offsetMs: -1 }), /offsetMs/)
  rejects(tap({ delayMs: 10_001 }), /delayMs/)
  rejects(tap({ feedback: 2.1 }), /feedback/)
  rejects(tap({ channels: 'both' }), /channels/)
  rejects(tap({ allpass: 1 }), /allpass/)
  rejects(multitapFile({ ...multitapParams, taps: Array.from({ length: 11 }, () => ({ ...multitapTap })) }), /taps/)
  rejects(multitapFile({ ...multitapParams, dryGain: Number.NaN }), /dryGain/)
})

test('every Multitap Delay factory preset passes the validator', () => {
  for (const p of factoryPresets().filter((x) => x.effect === 'multitap-delay'))
    assert.deepEqual(parsePresetFile(json(presetFile(p))).presets[0].params, p.params)
})

test('every Flanger factory preset passes the validator', () => {
  for (const p of factoryPresets().filter((x) => x.effect === 'flanger'))
    assert.deepEqual(parsePresetFile(json(presetFile(p))).presets[0].params, p.params)
})

const dynDelayParams = {
  delayPoints: [
    { x: 0, y: 6390 },
    { x: 10000, y: 5112 },
  ],
  feedbackPoints: [
    { x: 0, y: 6036 },
    { x: 10000, y: 6036 },
  ],
  delaySpline: true,
  feedbackSpline: false,
  loop: true,
  loopHz: 0.5,
  mixPercent: 40,
  invert: false,
  maxDelayMs: 30,
  stereoOffsetMs: -5,
}
const dynDelayFile = (params: object) => presetFile({ effect: 'dynamic-delay', name: 'DD', params })

test('a Dynamic Delay preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(dynDelayFile(dynDelayParams))).presets[0].params, dynDelayParams)
})

test('rejects Dynamic Delay values outside the dialog ranges', () => {
  rejects(
    dynDelayFile({
      ...dynDelayParams,
      delayPoints: [
        { x: 0, y: 0 },
        { x: 10001, y: 0 },
      ],
    }),
    /delayPoints/,
  )
  rejects(
    dynDelayFile({
      ...dynDelayParams,
      feedbackPoints: [
        { x: 0, y: 10001 },
        { x: 1, y: 0 },
      ],
    }),
    /feedbackPoints/,
  )
  rejects(dynDelayFile({ ...dynDelayParams, delayPoints: [{ x: 0, y: 0 }] }), /delayPoints/)
  rejects(dynDelayFile({ ...dynDelayParams, mixPercent: 101 }), /mixPercent/)
  rejects(dynDelayFile({ ...dynDelayParams, maxDelayMs: 51 }), /maxDelayMs/)
  rejects(dynDelayFile({ ...dynDelayParams, stereoOffsetMs: 1001 }), /stereoOffsetMs/)
  rejects(dynDelayFile({ ...dynDelayParams, loop: 1 }), /loop/)
})

test('every Dynamic Delay factory preset passes the validator', () => {
  for (const p of factoryPresets().filter((x) => x.effect === 'dynamic-delay'))
    assert.deepEqual(parsePresetFile(json(presetFile(p))).presets[0].params, p.params)
})

const echoParams = {
  leftDecayPercent: 64,
  leftDelayMs: 283,
  leftInitialPercent: 25,
  rightDecayPercent: 50,
  rightDelayMs: 141,
  rightInitialPercent: 30,
  echoBounce: true,
  lockLeftRight: false,
  continueBeyondSelection: false,
  eqDb: [-4.3, -2.8, -1.8, -1, -0.4, -0.6, -0.6, -0.6],
}
const echoFile = (params: object) => presetFile({ effect: 'echo', name: 'E', params })

test('an Echo preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(echoFile(echoParams))).presets[0].params, echoParams)
})

test('rejects Echo values outside the dialog ranges', () => {
  rejects(echoFile({ ...echoParams, leftDecayPercent: 101 }), /leftDecayPercent/)
  rejects(echoFile({ ...echoParams, rightInitialPercent: -1 }), /rightInitialPercent/)
  rejects(echoFile({ ...echoParams, rightDelayMs: 20001 }), /rightDelayMs/)
  rejects(echoFile({ ...echoParams, eqDb: [0, 0, 0] }), /eqDb/)
  rejects(echoFile({ ...echoParams, eqDb: [0, 0, 0, 0, 0, 0, 0, 16] }), /eqDb/)
  rejects(echoFile({ ...echoParams, echoBounce: 1 }), /echoBounce/)
})

test('every Echo factory preset passes the validator', () => {
  for (const p of factoryPresets().filter((x) => x.effect === 'echo'))
    assert.deepEqual(parsePresetFile(json(presetFile(p))).presets[0].params, p.params)
})

const chamberParams = {
  intensity: 0.4,
  echoes: 15000,
  widthFt: 50,
  lengthFt: 50,
  heightFt: 10,
  sourceLeftFt: [22, 5, 6],
  sourceRightFt: [25, 5, 5.5],
  micLeftFt: [5, 30, 2],
  micRightFt: [45, 40, 3],
  damping: { left: 1, right: 1, front: 1, back: 1, ceiling: 0.5, floor: 0.2 },
  mixLeftRight: true,
  dampingFrequencyHz: 11000,
}
const chamberFile = (params: object) => presetFile({ effect: 'echo-chamber', name: 'C', params })

test('an Echo Chamber preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(chamberFile(chamberParams))).presets[0].params, chamberParams)
})

test('rejects Echo Chamber values outside the dialog ranges', () => {
  rejects(chamberFile({ ...chamberParams, intensity: -0.1 }), /intensity/)
  rejects(chamberFile({ ...chamberParams, echoes: 500001 }), /echoes/)
  rejects(chamberFile({ ...chamberParams, echoes: 1.5 }), /echoes/)
  rejects(chamberFile({ ...chamberParams, widthFt: 0 }), /widthFt/)
  rejects(chamberFile({ ...chamberParams, heightFt: 10001 }), /heightFt/)
  rejects(chamberFile({ ...chamberParams, micLeftFt: [1, 2] }), /micLeftFt/)
  rejects(chamberFile({ ...chamberParams, sourceRightFt: [1, -1, 2] }), /sourceRightFt/)
  rejects(chamberFile({ ...chamberParams, damping: { ...chamberParams.damping, floor: -1 } }), /floor/)
  rejects(chamberFile({ ...chamberParams, dampingFrequencyHz: 19 }), /dampingFrequencyHz/)
  rejects(chamberFile({ ...chamberParams, mixLeftRight: 1 }), /mixLeftRight/)
})

test('every Echo Chamber factory preset passes the validator', () => {
  for (const p of factoryPresets().filter((x) => x.effect === 'echo-chamber'))
    assert.deepEqual(parsePresetFile(json(presetFile(p))).presets[0].params, p.params)
})

const fullReverbFile = (params: object) => presetFile({ effect: 'full-reverb', name: 'R', params })

test('a Full Reverb preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(fullReverbFile(fullReverbDefaults))).presets[0].params, fullReverbDefaults)
})

test('rejects Full Reverb values outside the dialog ranges', () => {
  rejects(fullReverbFile({ ...fullReverbDefaults, totalLengthMs: 10001 }), /totalLengthMs/)
  rejects(fullReverbFile({ ...fullReverbDefaults, roomSizeM3: 0 }), /roomSizeM3/)
  rejects(fullReverbFile({ ...fullReverbDefaults, leftRightPercent: 101 }), /leftRightPercent/)
  rejects(fullReverbFile({ ...fullReverbDefaults, midBandQ: 0 }), /midBandQ/)
  rejects(fullReverbFile({ ...fullReverbDefaults, combine: 1 }), /combine/)
})

test('every Full Reverb factory preset passes the validator', () => {
  for (const p of factoryPresets().filter((x) => x.effect === 'full-reverb'))
    assert.deepEqual(parsePresetFile(json(presetFile(p))).presets[0].params, p.params)
})

const quickverbFile = (params: object) => presetFile({ effect: 'quickverb', name: 'Q', params })

test('a QuickVerb preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(quickverbFile(quickverbDefaults))).presets[0].params, quickverbDefaults)
})

test('rejects QuickVerb values outside the edit box clamps', () => {
  rejects(quickverbFile({ ...quickverbDefaults, roomSize: 0 }), /roomSize/)
  rejects(quickverbFile({ ...quickverbDefaults, decayMs: 6001 }), /decayMs/)
  rejects(quickverbFile({ ...quickverbDefaults, lowCutHz: 19 }), /lowCutHz/)
  rejects(quickverbFile({ ...quickverbDefaults, highCutHz: 20001 }), /highCutHz/)
  rejects(quickverbFile({ ...quickverbDefaults, wetPercent: 101 }), /wetPercent/)
})

test('every QuickVerb factory preset passes the validator', () => {
  for (const p of factoryPresets().filter((x) => x.effect === 'quickverb'))
    assert.deepEqual(parsePresetFile(json(presetFile(p))).presets[0].params, p.params)
})

const sweeperFile = (params: object) => presetFile({ effect: 'sweeping-phaser', name: 'S', params })

test('a Sweeping Phaser preset round-trips', () => {
  const params = { ...sweepingPhaserDefaults, sweep: 'steppedLog', lowPass: true, stepping: true, sweepGainDb: 36.1 }
  assert.deepEqual(parsePresetFile(json(sweeperFile(params))).presets[0].params, params)
})

test('rejects Sweeping Phaser values outside the dialog ranges', () => {
  rejects(sweeperFile({ ...sweepingPhaserDefaults, sweepGainDb: 101 }), /sweepGainDb/)
  rejects(sweeperFile({ ...sweepingPhaserDefaults, resonanceQ: -1 }), /resonanceQ/)
  rejects(sweeperFile({ ...sweepingPhaserDefaults, centerHz: 0 }), /centerHz/)
  rejects(sweeperFile({ ...sweepingPhaserDefaults, depth: 101 }), /depth/)
  rejects(sweeperFile({ ...sweepingPhaserDefaults, rateHz: -0.1 }), /rateHz/)
  rejects(sweeperFile({ ...sweepingPhaserDefaults, masterGainDb: -101 }), /masterGainDb/)
  rejects(sweeperFile({ ...sweepingPhaserDefaults, steppingHz: 0.4 }), /steppingHz/)
  rejects(sweeperFile({ ...sweepingPhaserDefaults, stereoPhaseDegrees: 361 }), /stereoPhaseDegrees/)
  rejects(sweeperFile({ ...sweepingPhaserDefaults, sweep: 'stepped' }), /sweep/)
  rejects(sweeperFile({ ...sweepingPhaserDefaults, sinusoidal: 1 }), /sinusoidal/)
  rejects(sweeperFile({ ...sweepingPhaserDefaults, lowPass: 'no' }), /lowPass/)
  rejects(sweeperFile({ ...sweepingPhaserDefaults, stepping: null }), /stepping/)
})

test('every Sweeping Phaser factory preset passes the validator', () => {
  for (const p of factoryPresets().filter((x) => x.effect === 'sweeping-phaser'))
    assert.deepEqual(parsePresetFile(json(presetFile(p))).presets[0].params, p.params)
})

const dynEqFile = (params: object) => presetFile({ effect: 'dynamic-eq', name: 'DQ', params })

test('a Dynamic EQ preset round-trips', () => {
  const params = {
    ...dynamicEqDefaults,
    filterType: 'highPass',
    loop: true,
    loopPeriod: 12.5,
    loopUnit: 'cycles',
    stopBandDb: -12,
  }
  assert.deepEqual(parsePresetFile(json(dynEqFile(params))).presets[0].params, params)
})

const two = (y: number) => [
  { x: 0, y },
  { x: 1000, y },
]

test('rejects Dynamic EQ values outside the dialog ranges', () => {
  rejects(dynEqFile({ ...dynamicEqDefaults, gainPoints: two(10001) }), /gainPoints/)
  rejects(
    dynEqFile({
      ...dynamicEqDefaults,
      frequencyPoints: [
        { x: 0, y: 0 },
        { x: 1001, y: 0 },
      ],
    }),
    /frequencyPoints/,
  )
  rejects(dynEqFile({ ...dynamicEqDefaults, qPoints: [{ x: 0, y: 0 }] }), /qPoints/)
  rejects(dynEqFile({ ...dynamicEqDefaults, filterType: 'notch' }), /filterType/)
  rejects(dynEqFile({ ...dynamicEqDefaults, loopUnit: 'bars' }), /loopUnit/)
  rejects(dynEqFile({ ...dynamicEqDefaults, loopPeriod: 0.001 }), /loopPeriod/)
  rejects(dynEqFile({ ...dynamicEqDefaults, loopPeriod: 2e7 }), /loopPeriod/)
  rejects(dynEqFile({ ...dynamicEqDefaults, stopBandDb: 'x' }), /stopBandDb/)
  rejects(dynEqFile({ ...dynamicEqDefaults, qSpline: 1 }), /qSpline/)
})

test('every Dynamic EQ factory preset passes the validator', () => {
  for (const p of factoryPresets().filter((x) => x.effect === 'dynamic-eq'))
    assert.deepEqual(parsePresetFile(json(presetFile(p))).presets[0].params, p.params)
})

const shifterFile = (params: object) => presetFile({ effect: 'graphic-phase-shifter', name: 'GPS', params })

test('a Graphic Phase Shifter preset round-trips', () => {
  const params = {
    ...graphicPhaseShifterDefaults,
    fftSize: 8192,
    points: [
      { x: 0, y: 900 },
      { x: 2000, y: 3600 },
      { x: 4096, y: 0 },
    ],
    logScale: false,
    spline: true,
    minDegrees: -180,
    maxDegrees: 180,
    channel: 'both',
  }
  assert.deepEqual(parsePresetFile(json(shifterFile(params))).presets[0].params, params)
})

test('rejects Graphic Phase Shifter values outside the dialog ranges', () => {
  const d = graphicPhaseShifterDefaults
  rejects(shifterFile({ ...d, fftSize: 512 }), /fftSize/)
  rejects(shifterFile({ ...d, points: [{ x: 0, y: 0 }] }), /points/)
  rejects(
    shifterFile({
      ...d,
      points: [
        { x: 0, y: 3601 },
        { x: 4096, y: 0 },
      ],
    }),
    /points/,
  )
  rejects(
    shifterFile({
      ...d,
      points: [
        { x: 10, y: 0 },
        { x: 4096, y: 0 },
      ],
    }),
    /points/,
  )
  rejects(
    shifterFile({
      ...d,
      points: [
        { x: 0, y: 0 },
        { x: 4000, y: 0 },
      ],
    }),
    /points/,
  )
  rejects(shifterFile({ ...d, logScale: 1 }), /logScale/)
  rejects(shifterFile({ ...d, spline: 'yes' }), /spline/)
  rejects(shifterFile({ ...d, minDegrees: 'x' }), /minDegrees/)
  rejects(shifterFile({ ...d, maxDegrees: null }), /maxDegrees/)
  rejects(shifterFile({ ...d, channel: 'mid' }), /channel/)
})

test('every Graphic Phase Shifter factory preset passes the validator', () => {
  for (const p of factoryPresets().filter((x) => x.effect === 'graphic-phase-shifter'))
    assert.deepEqual(parsePresetFile(json(presetFile(p))).presets[0].params, p.params)
})

const notchFile = (params: object) => presetFile({ effect: 'notch-filter', name: 'NF', params })

test('a Notch Filter preset round-trips', () => {
  const params = {
    ...structuredClone(notchFilterDefaults),
    fixAttenuation: true,
    fixedAttenuationDb: -12.5,
    dtmfLower: true,
    dtmfLowerAttenuationDb: 40,
    dtmfUpper: true,
    dtmfUpperAttenuationDb: 20,
    width: 'superNarrow',
  }
  assert.deepEqual(parsePresetFile(json(notchFile(params))).presets[0].params, params)
})

test('rejects Notch Filter values outside sane limits', () => {
  const d = notchFilterDefaults
  const tone = (t: object) => ({ ...d, tones: [{ ...d.tones[0], ...t }, ...d.tones.slice(1)] })
  rejects(notchFile({ ...d, tones: d.tones.slice(1) }), /tones/)
  rejects(notchFile(tone({ enabled: 1 })), /enabled/)
  rejects(notchFile(tone({ frequencyHz: 0 })), /frequencyHz/)
  rejects(notchFile(tone({ frequencyHz: 2e6 })), /frequencyHz/)
  rejects(notchFile(tone({ attenuationDb: 2e6 })), /attenuationDb/)
  rejects(notchFile(tone({ attenuationDb: 'x' })), /attenuationDb/)
  rejects(notchFile({ ...d, fixAttenuation: 'no' }), /fixAttenuation/)
  rejects(notchFile({ ...d, fixedAttenuationDb: Number.NaN }), /fixedAttenuationDb/)
  rejects(notchFile({ ...d, dtmfLower: null }), /dtmfLower/)
  rejects(notchFile({ ...d, dtmfLowerAttenuationDb: -2e6 }), /dtmfLowerAttenuationDb/)
  rejects(notchFile({ ...d, dtmfUpper: 0 }), /dtmfUpper/)
  rejects(notchFile({ ...d, dtmfUpperAttenuationDb: '3' }), /dtmfUpperAttenuationDb/)
  rejects(notchFile({ ...d, width: 'wide' }), /width/)
})

test('every Notch Filter factory preset passes the validator', () => {
  for (const p of factoryPresets().filter((x) => x.effect === 'notch-filter'))
    assert.deepEqual(parsePresetFile(json(presetFile(p))).presets[0].params, p.params)
})

const paraFile = (params: object) => presetFile({ effect: 'parametric-equalizer', name: 'PE', params })

test('a Parametric Equalizer preset round-trips', () => {
  const params = structuredClone(parametricEqualizerDefaults)
  params.constantQ = false
  params.lowShelfDb = -6.5
  params.bands[2] = { enabled: true, frequencyHz: 1234.5, width: 80, gainDb: 9 }
  params.masterGainDb = -1
  assert.deepEqual(parsePresetFile(json(paraFile(params))).presets[0].params, params)
})

test('rejects Parametric Equalizer values outside sane limits', () => {
  const d = parametricEqualizerDefaults
  const band = (b: object) => ({ ...d, bands: [{ ...d.bands[0], ...b }, ...d.bands.slice(1)] })
  rejects(paraFile({ ...d, bands: d.bands.slice(1) }), /bands/)
  rejects(paraFile(band({ enabled: 1 })), /enabled/)
  rejects(paraFile(band({ frequencyHz: -1 })), /frequencyHz/)
  rejects(paraFile(band({ width: 2e6 })), /width/)
  rejects(paraFile(band({ gainDb: 'x' })), /gainDb/)
  rejects(paraFile({ ...d, constantQ: 'yes' }), /constantQ/)
  rejects(paraFile({ ...d, lowShelfHz: -1 }), /lowShelfHz/)
  rejects(paraFile({ ...d, lowShelfDb: Number.NaN }), /lowShelfDb/)
  rejects(paraFile({ ...d, highShelfHz: 2e6 }), /highShelfHz/)
  rejects(paraFile({ ...d, highShelfDb: -2e6 }), /highShelfDb/)
  rejects(paraFile({ ...d, masterGainDb: null }), /masterGainDb/)
})

test('every Parametric Equalizer factory preset passes the validator', () => {
  for (const p of factoryPresets().filter((x) => x.effect === 'parametric-equalizer'))
    assert.deepEqual(parsePresetFile(json(presetFile(p))).presets[0].params, p.params)
})

const sciFile = (params: object) => presetFile({ effect: 'scientific-filters', name: 'SF', params })

test('a Scientific Filters preset round-trips', () => {
  const params = structuredClone(scientificFiltersDefaults)
  params.type = 'chebyshev2'
  params.mode = 'bandStop'
  params.order = 40
  params.fixedOrder = false
  params.edgeFractions = [0.01, 0.02, 0.03, 0.04]
  params.gainLeft = 1.41254
  params.showDelay = false
  assert.deepEqual(parsePresetFile(json(sciFile(params))).presets[0].params, params)
})

test('rejects Scientific Filters values outside sane limits', () => {
  const d = scientificFiltersDefaults
  rejects(sciFile({ ...d, type: 'elliptic' }), /type/)
  rejects(sciFile({ ...d, mode: 'allPass' }), /mode/)
  rejects(sciFile({ ...d, order: 0 }), /order/)
  rejects(sciFile({ ...d, order: 201 }), /order/)
  rejects(sciFile({ ...d, order: 2.5 }), /order/)
  rejects(sciFile({ ...d, fixedOrder: 1 }), /fixedOrder/)
  rejects(sciFile({ ...d, stopAttenuationDb: Number.NaN }), /stopAttenuationDb/)
  rejects(sciFile({ ...d, edgeFractions: [0.1, 0.2, 0.3] }), /edgeFractions/)
  rejects(sciFile({ ...d, edgeFractions: [0, 0.2, 0.3, 0.4] }), /edgeFractions/)
  rejects(sciFile({ ...d, edgeFractions: [0.1, 0.2, 0.3, 0.5] }), /edgeFractions/)
  rejects(sciFile({ ...d, passRippleDb: 'x' }), /passRippleDb/)
  rejects(sciFile({ ...d, gainLeft: null }), /gainLeft/)
  rejects(sciFile({ ...d, gainRight: 2e6 }), /gainRight/)
  rejects(sciFile({ ...d, graphFloorDb: Infinity }), /graphFloorDb/)
  rejects(sciFile({ ...d, showDelay: 'yes' }), /showDelay/)
})

test('every Scientific Filters factory preset passes the validator', () => {
  for (const p of factoryPresets().filter((x) => x.effect === 'scientific-filters'))
    assert.deepEqual(parsePresetFile(json(presetFile(p))).presets[0].params, p.params)
})

const clickFile = (params: object) => presetFile({ effect: 'click-pop-eliminator', name: 'CP', params })

test('a Click/Pop Eliminator preset round-trips', () => {
  const params = structuredClone(CLICK_POP_ELIMINATOR_DEFAULTS)
  params.fftAuto = false
  params.fftSize = 96
  params.smoothCrackle = false
  params.keepOnlyClicks = true
  params.linkChannels = true
  params.passes = 3
  params.minThresholdDb = -70.5
  assert.deepEqual(parsePresetFile(json(clickFile(params))).presets[0].params, params)
})

test('a Click/Pop Eliminator reject of -1 takes its detect value', () => {
  const params = { ...CLICK_POP_ELIMINATOR_DEFAULTS, maxReject: -1, avgReject: -1, minReject: -1 }
  const got = parsePresetFile(json(clickFile(params))).presets[0].params as typeof params
  assert.deepEqual([got.maxReject, got.avgReject, got.minReject], [30, 15, 12])
})

test('rejects Click/Pop Eliminator values outside the dialog limits', () => {
  const d = CLICK_POP_ELIMINATOR_DEFAULTS
  rejects(clickFile({ ...d, maxDetect: 0 }), /maxDetect/)
  rejects(clickFile({ ...d, avgDetect: 151 }), /avgDetect/)
  rejects(clickFile({ ...d, minDetect: 'x' }), /minDetect/)
  rejects(clickFile({ ...d, maxReject: -2 }), /maxReject/)
  rejects(clickFile({ ...d, avgReject: Number.NaN }), /avgReject/)
  rejects(clickFile({ ...d, minReject: 200 }), /minReject/)
  rejects(clickFile({ ...d, maxThresholdDb: 11 }), /maxThresholdDb/)
  rejects(clickFile({ ...d, avgThresholdDb: -121 }), /avgThresholdDb/)
  rejects(clickFile({ ...d, minThresholdDb: null }), /minThresholdDb/)
  rejects(clickFile({ ...d, fftSize: 7 }), /fftSize/)
  rejects(clickFile({ ...d, fftSize: 4097 }), /fftSize/)
  rejects(clickFile({ ...d, fftSize: 32.5 }), /fftSize/)
  rejects(clickFile({ ...d, fftAuto: 1 }), /fftAuto/)
  rejects(clickFile({ ...d, popOversamples: 301 }), /popOversamples/)
  rejects(clickFile({ ...d, runSize: -1 }), /runSize/)
  rejects(clickFile({ ...d, secondLevel: 'yes' }), /secondLevel/)
  rejects(clickFile({ ...d, multiplePass: null }), /multiplePass/)
  rejects(clickFile({ ...d, passes: 0 }), /passes/)
  rejects(clickFile({ ...d, passes: 33 }), /passes/)
  rejects(clickFile({ ...d, bigPops: 0 }), /bigPops/)
  rejects(clickFile({ ...d, bigPopsLevel: 29 }), /bigPopsLevel/)
  rejects(clickFile({ ...d, smoothCrackle: 'no' }), /smoothCrackle/)
  rejects(clickFile({ ...d, sensitivity: 3 }), /sensitivity/)
  rejects(clickFile({ ...d, discrimination: 101 }), /discrimination/)
  rejects(clickFile({ ...d, pulseTrain: 1 }), /pulseTrain/)
  rejects(clickFile({ ...d, linkChannels: undefined }), /linkChannels/)
  rejects(clickFile({ ...d, keepOnlyClicks: 0 }), /keepOnlyClicks/)
})

test('every Click/Pop Eliminator factory preset passes the validator', () => {
  for (const p of factoryPresets().filter((x) => x.effect === 'click-pop-eliminator'))
    assert.deepEqual(parsePresetFile(json(presetFile(p))).presets[0].params, p.params)
})

const clipFile = (params: object) => presetFile({ effect: 'clip-restoration', name: 'CR', params })

test('a Clip Restoration preset round-trips', () => {
  const params = { fftSize: 64, minRunSize: 3, attenuationDb: -6.5, useFft: true, overheadPercent: 2.5 }
  assert.deepEqual(parsePresetFile(json(clipFile(params))).presets[0].params, params)
})

test('rejects Clip Restoration values outside the limits the effect holds them to', () => {
  const d = CLIP_RESTORATION_DEFAULTS
  rejects(clipFile({ ...d, fftSize: 7 }), /fftSize/)
  rejects(clipFile({ ...d, fftSize: 129 }), /fftSize/)
  rejects(clipFile({ ...d, fftSize: 32.5 }), /fftSize/)
  rejects(clipFile({ ...d, minRunSize: 0 }), /minRunSize/)
  rejects(clipFile({ ...d, minRunSize: 21 }), /minRunSize/)
  rejects(clipFile({ ...d, attenuationDb: -101 }), /attenuationDb/)
  rejects(clipFile({ ...d, attenuationDb: Number.NaN }), /attenuationDb/)
  rejects(clipFile({ ...d, useFft: 1 }), /useFft/)
  rejects(clipFile({ ...d, overheadPercent: -1 }), /overheadPercent/)
  rejects(clipFile({ ...d, overheadPercent: 51 }), /overheadPercent/)
})

test('every Clip Restoration factory preset passes the validator', () => {
  const clip = factoryPresets().filter((x) => x.effect === 'clip-restoration')
  assert.deepEqual(
    clip.map((p) => p.name),
    ['Restore Normal', 'Restore Lightly Clipped', 'Restore Heavily Clipped'],
  )
  for (const p of clip) assert.deepEqual(parsePresetFile(json(presetFile(p))).presets[0].params, p.params)
})

test('the factory presets are Amplify, Channel Mixer, Envelope, Hard Limiting, Pan/Expand, Stereo Field Rotate, Chorus, Delay, Dynamic Delay, Echo, Echo Chamber, Flanger, Multitap Delay, Full Reverb, QuickVerb, Reverb, Sweeping Phaser, Dynamic EQ, Graphic Phase Shifter, Notch Filter, Parametric Equalizer, Scientific Filters, Click/Pop Eliminator, Clip Restoration, Tones, DTMF Signals, Dynamics and constant-filter FFT Filter presets kept out of the Rickaby bundle', () => {
  const presets = factoryPresets()
  assert.equal(presets.filter((p) => p.effect === 'envelope').length, 14)
  assert.equal(presets.filter((p) => p.effect === 'channel-mixer').length, 14)
  assert.equal(presets.filter((p) => p.effect === 'hard-limiting').length, 3)
  assert.equal(presets.filter((p) => p.effect === 'pan-expand').length, 10)
  assert.equal(presets.filter((p) => p.effect === 'stereo-field-rotate').length, 5)
  assert.equal(presets.filter((p) => p.effect === 'chorus').length, 19)
  assert.equal(presets.filter((p) => p.effect === 'delay').length, 21)
  assert.equal(presets.filter((p) => p.effect === 'dynamic-delay').length, 7)
  assert.equal(presets.filter((p) => p.effect === 'echo').length, 20)
  const amplify = presets.filter((p) => p.effect === 'amplify')
  const filter = presets.filter((p) => p.effect === 'fft-filter')
  const dynamicsPresets = presets.filter((p) => p.effect === 'dynamics')
  assert.equal(amplify.length, 17)
  assert.equal(filter.length, 21)
  assert.equal(dynamicsPresets.length, DYNAMICS_FACTORY_PRESETS.length)
  assert.equal(presets.filter((p) => p.effect === 'echo-chamber').length, 8)
  assert.equal(presets.filter((p) => p.effect === 'flanger').length, 20)
  assert.equal(presets.filter((p) => p.effect === 'multitap-delay').length, 10)
  assert.equal(presets.filter((p) => p.effect === 'full-reverb').length, 27)
  assert.equal(presets.filter((p) => p.effect === 'quickverb').length, 9)
  assert.equal(presets.filter((p) => p.effect === 'reverb').length, 15)
  assert.equal(presets.filter((p) => p.effect === 'sweeping-phaser').length, 31)
  assert.equal(presets.filter((p) => p.effect === 'dynamic-eq').length, 11)
  assert.equal(presets.filter((p) => p.effect === 'graphic-phase-shifter').length, 6)
  assert.equal(presets.filter((p) => p.effect === 'notch-filter').length, 7)
  assert.equal(presets.filter((p) => p.effect === 'parametric-equalizer').length, 18)
  assert.equal(presets.filter((p) => p.effect === 'scientific-filters').length, 7)
  assert.equal(presets.filter((p) => p.effect === 'click-pop-eliminator').length, 4)
  assert.equal(presets.filter((p) => p.effect === 'clip-restoration').length, 3)
  assert.equal(presets.filter((p) => p.effect === 'pitch-bender').length, 5)
  assert.equal(presets.filter((p) => p.effect === 'distortion').length, 25)
  assert.equal(presets.filter((p) => p.effect === 'hiss-reduction').length, 3)
  assert.equal(presets.filter((p) => p.effect === 'tones').length, 4)
  assert.equal(presets.filter((p) => p.effect === 'dtmf').length, 1)
  assert.equal(presets.filter((p) => p.effect === 'doppler-shifter').length, 14)
  assert.equal(presets.filter((p) => p.effect === 'stretch').length, 11)
  assert.equal(presets.length, 426)
  assert.equal(new Set(presets.map((p) => `${p.effect}/${p.name}`)).size, presets.length)
  assert.deepEqual(amplify.map((p) => p.name).slice(0, 2), ['Fade In', 'Fade Out'])
  const slide = filter.find((p) => p.name === 'Inharmonic Resonance Slide')
  assert.ok(slide && 'variable' in slide.params && slide.params.variable)
  assert.ok(builtInBundle().presets.every((p) => p.effect !== 'amplify'))
  assert.ok(!builtInBundle().presets.some((p) => filter.some((f) => f.name === p.name)))
  assert.deepEqual(parsePresetFile(bundleToJson({ presets, favorites: [] })).presets, presets)
})

const factoryByName = (n: string) => factoryPresets().find((p) => p.name === n)!

test('factory dynamics presets keep their values through checkPreset', () => {
  const vocal = checkPreset(JSON.parse(JSON.stringify(factoryByName('VocalComp, -24, +12dB, Fast'))))
  const v = vocal.params as DynamicsParams
  assert.deepEqual(v.points, [pt(0, 0), pt(62, 0), pt(760, 880), pt(1000, 924)])
  assert.deepEqual([v.attackMs, v.releaseMs, v.outputGainDb, v.detectorAttackMs], [1, 250, 0, 0.5])
  const deEsser = checkPreset(JSON.parse(JSON.stringify(factoryByName('De-Esser Medium')))).params as DynamicsParams
  assert.deepEqual(
    [deEsser.detector, deEsser.lowCutHz, deEsser.highCutHz, deEsser.lookaheadMs],
    ['peak', 4000, 12000, 2],
  )
  const old = factoryByName('Noise Gate @ 10dB').params as DynamicsParams
  assert.deepEqual([old.lookaheadMs, old.detectorReleaseMs, old.highCutHz], [3, 300, 24000])
})

test('factory FFT Filter presets keep their values through checkPreset', () => {
  const onHold = checkPreset(JSON.parse(JSON.stringify(factoryByName('OnHold 400-->4k'))))
  assert.equal(onHold.effect, 'fft-filter')
  const p = onHold.params as { logScale: boolean; fftSize: number; points: { x: number; y: number }[] }
  assert.equal(p.logScale, true)
  assert.equal(p.fftSize, 2048)
  assert.deepEqual(
    p.points.map((q) => q.x),
    [0, 1780, 1781, 3094, 3095, 4096],
  )
  const shallow = checkPreset(JSON.parse(JSON.stringify(factoryByName('Underwater- Shallow'))))
  const s = shallow.params as { min: number; max: number; fftSize: number; spline: boolean }
  assert.deepEqual([s.min, s.max, s.fftSize, s.spline], [0, 200, 8192, true])
})

const reverbFile = (params: object) => presetFile({ effect: 'reverb', name: 'R', params })

test('a reverb preset file round-trips and bad values are rejected', () => {
  assert.deepEqual(parsePresetFile(json(reverbFile(reverbDefaults))).presets[0].params, reverbDefaults)
  rejects(reverbFile({ ...reverbDefaults, totalLengthMs: 10001 }), /totalLengthMs/)
  rejects(reverbFile({ ...reverbDefaults, attackTimeMs: -1 }), /attackTimeMs/)
  rejects(reverbFile({ ...reverbDefaults, hfAbsorptionMs: 5 }), /hfAbsorptionMs/)
  rejects(reverbFile({ ...reverbDefaults, perception: 201 }), /perception/)
  rejects(reverbFile({ ...reverbDefaults, dryPercent: 201 }), /dryPercent/)
  rejects(reverbFile({ ...reverbDefaults, wetPercent: 501 }), /wetPercent/)
  rejects(reverbFile({ ...reverbDefaults, combine: 1 }), /combine/)
})

test('every factory reverb preset passes the validator', () => {
  for (const p of factoryPresets().filter((x) => x.effect === 'reverb'))
    assert.deepEqual(parsePresetFile(json(reverbFile(p.params))).presets[0].params, p.params)
})

const brainwaveParams = {
  points: [
    { x: 0, y: 0 },
    { x: 400, y: 70 },
    { x: 1000, y: 100 },
  ],
  spline: true,
  smoothWaves: false,
  highFrequencyHz: 12.5,
  highIntensity: 80,
  highCentering: -20,
  lowFrequencyHz: 4,
  lowIntensity: 30,
  lowCentering: 100,
}
const brainwaveFile = (params: object) => presetFile({ effect: 'brainwave-synchronizer', name: 'B', params })

test('a Brainwave Synchronizer preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(brainwaveFile(brainwaveParams))).presets[0].params, brainwaveParams)
})

test('rejects Brainwave Synchronizer settings past the dialog limits', () => {
  rejects(brainwaveFile({ ...brainwaveParams, highFrequencyHz: 30.01 }), /highFrequencyHz/)
  rejects(brainwaveFile({ ...brainwaveParams, lowFrequencyHz: 0 }), /lowFrequencyHz/)
  rejects(brainwaveFile({ ...brainwaveParams, highIntensity: 101 }), /highIntensity/)
  rejects(brainwaveFile({ ...brainwaveParams, lowCentering: -101 }), /lowCentering/)
  rejects(brainwaveFile({ ...brainwaveParams, points: [{ x: 0, y: 101 }, brainwaveParams.points[2]] }), /y/)
  rejects(
    brainwaveFile({
      ...brainwaveParams,
      points: [
        { x: 1001, y: 0 },
        { x: 1002, y: 0 },
      ],
    }),
    /x/,
  )
  rejects(brainwaveFile({ ...brainwaveParams, smoothWaves: 1 }), /smoothWaves/)
})

const benderParams = {
  points: [
    { x: 0, y: 1000 },
    { x: 900, y: 1500 },
    { x: 2000, y: 0 },
  ],
  spline: false,
  quality: 3,
  rangeMode: 'bpm',
  rangeSemitones: 12,
  bpmRange: 60,
  baseBpm: 98.5,
}
const benderFile = (params: object) => presetFile({ effect: 'pitch-bender', name: 'P', params })

test('a Pitch Bender preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(benderFile(benderParams))).presets[0].params, benderParams)
})

test('rejects Pitch Bender settings past the dialog limits', () => {
  rejects(benderFile({ ...benderParams, quality: 6 }), /quality/)
  rejects(benderFile({ ...benderParams, quality: 1.5 }), /quality/)
  rejects(benderFile({ ...benderParams, rangeMode: 'hz' }), /rangeMode/)
  rejects(benderFile({ ...benderParams, rangeSemitones: 0 }), /rangeSemitones/)
  rejects(benderFile({ ...benderParams, rangeSemitones: 61 }), /rangeSemitones/)
  rejects(benderFile({ ...benderParams, bpmRange: 801 }), /bpmRange/)
  rejects(benderFile({ ...benderParams, baseBpm: 11.9 }), /baseBpm/)
  rejects(benderFile({ ...benderParams, baseBpm: Infinity }), /baseBpm/)
  rejects(benderFile({ ...benderParams, points: [{ x: 0, y: 2001 }, benderParams.points[2]] }), /y/)
  rejects(
    benderFile({
      ...benderParams,
      points: [
        { x: 2001, y: 0 },
        { x: 2002, y: 0 },
      ],
    }),
    /x/,
  )
  rejects(benderFile({ ...benderParams, points: [benderParams.points[2], benderParams.points[0]] }), /order/)
  rejects(benderFile({ ...benderParams, points: Array.from({ length: 5000 }, () => ({ x: 0, y: 0 })) }), /at most/)
  rejects(benderFile({ ...benderParams, spline: 1 }), /spline/)
})

const dopplerParams = {
  quality: 3,
  distanceM: 200,
  velocityMps: 50,
  angleDeg: 275,
  frontM: 25,
  rightM: -4,
  circular: false,
  volumeByDistance: true,
  volumeByDirection: false,
}
const dopplerFile = (params: object) => presetFile({ effect: 'doppler-shifter', name: 'P', params })

test('a Doppler Shifter preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(dopplerFile(dopplerParams))).presets[0].params, dopplerParams)
})

test('rejects Doppler Shifter settings past the limits', () => {
  rejects(dopplerFile({ ...dopplerParams, quality: 6 }), /quality/)
  rejects(dopplerFile({ ...dopplerParams, quality: 1.5 }), /quality/)
  rejects(dopplerFile({ ...dopplerParams, distanceM: 0 }), /distanceM/)
  rejects(dopplerFile({ ...dopplerParams, velocityMps: 356 }), /velocityMps/)
  rejects(dopplerFile({ ...dopplerParams, angleDeg: 361 }), /angleDeg/)
  rejects(dopplerFile({ ...dopplerParams, frontM: Infinity }), /frontM/)
  rejects(dopplerFile({ ...dopplerParams, rightM: -10001 }), /rightM/)
  rejects(dopplerFile({ ...dopplerParams, circular: 1 }), /circular/)
})

test('every factory Doppler Shifter preset passes the validator', () => {
  const presets = factoryPresets().filter((x) => x.effect === 'doppler-shifter')
  assert.equal(presets.length, 14)
  for (const p of presets) assert.deepEqual(parsePresetFile(json(dopplerFile(p.params))).presets[0].params, p.params)
})

const stretchParams = {
  initialRatio: 1.43,
  finalRatio: 0.7,
  gliding: true,
  mode: 'pitch',
  precision: 'medium',
  spliceHz: 52,
  overlap: 0.34,
  autoDefaults: false,
}
const stretchFile = (params: object) => presetFile({ effect: 'stretch', name: 'P', params })

test('a Stretch preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(stretchFile(stretchParams))).presets[0].params, stretchParams)
})

test('rejects Stretch settings past the limits', () => {
  rejects(stretchFile({ ...stretchParams, initialRatio: 0.01 }), /initialRatio/)
  rejects(stretchFile({ ...stretchParams, finalRatio: 51 }), /finalRatio/)
  rejects(stretchFile({ ...stretchParams, mode: 'warp' }), /mode/)
  rejects(stretchFile({ ...stretchParams, precision: 'max' }), /precision/)
  rejects(stretchFile({ ...stretchParams, spliceHz: 4 }), /spliceHz/)
  rejects(stretchFile({ ...stretchParams, spliceHz: 1001 }), /spliceHz/)
  rejects(stretchFile({ ...stretchParams, overlap: 51 }), /overlap/)
  rejects(stretchFile({ ...stretchParams, overlap: NaN }), /overlap/)
  rejects(stretchFile({ ...stretchParams, gliding: 1 }), /gliding/)
  rejects(stretchFile({ ...stretchParams, autoDefaults: 'yes' }), /autoDefaults/)
})

test('every factory Stretch preset passes the validator', () => {
  const presets = factoryPresets().filter((x) => x.effect === 'stretch')
  assert.equal(presets.length, 11)
  for (const p of presets) assert.deepEqual(parsePresetFile(json(stretchFile(p.params))).presets[0].params, p.params)
})

test('every factory Pitch Bender preset passes the validator', () => {
  for (const p of factoryPresets().filter((x) => x.effect === 'pitch-bender'))
    assert.deepEqual(parsePresetFile(json(benderFile(p.params))).presets[0].params, p.params)
})

const distortionParams = {
  positive: [
    { x: 0, y: 0 },
    { x: 1638, y: 2560 },
    { x: 4096, y: 3925 },
  ],
  symmetric: false,
  negative: [
    { x: 0, y: 0 },
    { x: 4096, y: 4096 },
  ],
  positiveSpline: true,
  negativeSpline: false,
}
const distortionFile = (params: object) => presetFile({ effect: 'distortion', name: 'D', params })

test('a Distortion preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(distortionFile(distortionParams))).presets[0].params, distortionParams)
})

test('rejects Distortion settings past the graph limits', () => {
  const line = distortionParams.negative
  rejects(distortionFile({ ...distortionParams, positive: [{ x: 0, y: 4097 }, line[1]] }), /y/)
  rejects(distortionFile({ ...distortionParams, negative: [{ x: -1, y: 0 }, line[1]] }), /x/)
  rejects(distortionFile({ ...distortionParams, negative: [{ x: 0.5, y: 0 }, line[1]] }), /x/)
  rejects(distortionFile({ ...distortionParams, positive: [line[1], line[0]] }), /order/)
  rejects(distortionFile({ ...distortionParams, positive: [line[0]] }), /at least 2/)
  rejects(
    distortionFile({ ...distortionParams, negative: Array.from({ length: 5000 }, () => ({ x: 0, y: 0 })) }),
    /at most/,
  )
  rejects(distortionFile({ ...distortionParams, symmetric: 1 }), /symmetric/)
  rejects(distortionFile({ ...distortionParams, positiveSpline: 'yes' }), /positiveSpline/)
  rejects(distortionFile({ ...distortionParams, negativeSpline: null }), /negativeSpline/)
})

test('every factory Distortion preset passes the validator', () => {
  for (const p of factoryPresets().filter((x) => x.effect === 'distortion'))
    assert.deepEqual(parsePresetFile(json(distortionFile(p.params))).presets[0].params, p.params)
})

const hissFloor = [
  { x: 0, y: 5000 },
  { x: 2000, y: 4000 },
  { x: 4096, y: 5000 },
]
const hissParams = {
  noiseFloorAdjustDb: 8,
  fftSize: 4096,
  precisionFactor: 5,
  transitionWidthDb: 7,
  keepOnlyHiss: false,
  reduceByDb: 24,
  spectralDecayPercent: 65,
  leftFloor: hissFloor,
  rightFloor: hissFloor,
  noiseFloorPoints: 14,
}
const hissFile = (params: object) => presetFile({ effect: 'hiss-reduction', name: 'H', params })

test('a Hiss Reduction preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(hissFile(hissParams))).presets[0].params, hissParams)
})

test('rejects Hiss Reduction settings past their limits', () => {
  rejects(hissFile({ ...hissParams, noiseFloorAdjustDb: 41 }), /noiseFloorAdjustDb/)
  rejects(hissFile({ ...hissParams, fftSize: 4000 }), /fftSize/)
  rejects(hissFile({ ...hissParams, precisionFactor: 2 }), /precisionFactor/)
  rejects(hissFile({ ...hissParams, fftSize: 512, precisionFactor: 513 }), /precisionFactor/)
  rejects(hissFile({ ...hissParams, precisionFactor: 4.5 }), /precisionFactor/)
  rejects(hissFile({ ...hissParams, transitionWidthDb: 0.4 }), /transitionWidthDb/)
  rejects(hissFile({ ...hissParams, reduceByDb: -1 }), /reduceByDb/)
  rejects(hissFile({ ...hissParams, reduceByDb: 201 }), /reduceByDb/)
  rejects(hissFile({ ...hissParams, spectralDecayPercent: 101 }), /spectralDecayPercent/)
  rejects(hissFile({ ...hissParams, keepOnlyHiss: 1 }), /keepOnlyHiss/)
  rejects(hissFile({ ...hissParams, noiseFloorPoints: 2 }), /noiseFloorPoints/)
  rejects(hissFile({ ...hissParams, noiseFloorPoints: 51 }), /noiseFloorPoints/)
  rejects(hissFile({ ...hissParams, leftFloor: [{ x: 0, y: 8001 }, hissFloor[2]] }), /y/)
  rejects(hissFile({ ...hissParams, rightFloor: [{ x: 5, y: 0 }, hissFloor[2]] }), /must be 0/)
  rejects(hissFile({ ...hissParams, rightFloor: [hissFloor[0], { x: 4000, y: 0 }] }), /must be 4096/)
  rejects(hissFile({ ...hissParams, leftFloor: [hissFloor[0], hissFloor[2], hissFloor[1]] }), /order/)
  rejects(hissFile({ ...hissParams, leftFloor: [hissFloor[0]] }), /at least 2/)
  rejects(hissFile({ ...hissParams, leftFloor: Array.from({ length: 5000 }, () => ({ x: 0, y: 0 })) }), /at most/)
})

test('every factory Hiss Reduction preset passes the validator', () => {
  for (const p of factoryPresets().filter((x) => x.effect === 'hiss-reduction'))
    assert.deepEqual(parsePresetFile(json(hissFile(p.params))).presets[0].params, p.params)
})

const nrBins = (v: number) => Array.from({ length: 256 }, (_, i) => v + i * 1e-6)
const nrChannel = { min: nrBins(0.001), max: nrBins(0.003), rms: nrBins(0.002) }
const nrParams = {
  levelPercent: 80,
  fftSize: 512,
  snapshots: 300,
  precision: 7,
  reduceByDb: 40,
  smoothingAmount: 1,
  transitionWidthDb: 3,
  spectralDecayPercent: 65,
  keepOnlyNoise: false,
  logScale: true,
  points: [
    { x: 0, y: 1000 },
    { x: 8000, y: 1400 },
    { x: 16383, y: 1000 },
  ],
  profile: { fftSize: 512, count: 120, channels: [nrChannel, nrChannel] },
}
const nrFile = (params: object) => presetFile({ effect: 'noise-reduction', name: 'N', params })

test('a Noise Reduction step round-trips with its profile', () => {
  assert.deepEqual(parsePresetFile(json(nrFile(nrParams))).presets[0].params, nrParams)
})

test('rejects Noise Reduction settings past their limits', () => {
  rejects(nrFile({ ...nrParams, levelPercent: 101 }), /levelPercent/)
  rejects(nrFile({ ...nrParams, fftSize: 4000 }), /fftSize/)
  rejects(nrFile({ ...nrParams, snapshots: 7 }), /snapshots/)
  rejects(nrFile({ ...nrParams, precision: 2 }), /precision/)
  rejects(nrFile({ ...nrParams, precision: 513 }), /precision/)
  rejects(nrFile({ ...nrParams, reduceByDb: 0.5 }), /reduceByDb/)
  rejects(nrFile({ ...nrParams, smoothingAmount: -1 }), /smoothingAmount/)
  rejects(nrFile({ ...nrParams, transitionWidthDb: 201 }), /transitionWidthDb/)
  rejects(nrFile({ ...nrParams, spectralDecayPercent: 101 }), /spectralDecayPercent/)
  rejects(nrFile({ ...nrParams, keepOnlyNoise: 1 }), /keepOnlyNoise/)
  rejects(
    nrFile({
      ...nrParams,
      points: [
        { x: 5, y: 1000 },
        { x: 16384, y: 1000 },
      ],
    }),
    /points\[0\]\.x/,
  )
  rejects(
    nrFile({
      ...nrParams,
      points: [
        { x: 0, y: 1000 },
        { x: 9000, y: 1000 },
      ],
    }),
    /points\[1\]\.x/,
  )
  rejects(
    nrFile({
      ...nrParams,
      points: [
        { x: 0, y: 2001 },
        { x: 16384, y: 1000 },
      ],
    }),
    /points\[0\]\.y/,
  )
})

test('rejects a Noise Reduction profile of the wrong size or values', () => {
  const profile = (p: object) => nrFile({ ...nrParams, profile: { ...nrParams.profile, ...p } })
  rejects(nrFile({ ...nrParams, profile: undefined }), /profile/)
  rejects(profile({ fftSize: 1024 }), /profile\.fftSize/)
  rejects(profile({ count: 70000 }), /profile\.count/)
  rejects(profile({ channels: [nrChannel] }), /profile\.channels/)
  rejects(profile({ channels: [nrChannel, { ...nrChannel, rms: nrBins(0).slice(1) }] }), /channels\[1\]\.rms/)
  rejects(profile({ channels: [{ ...nrChannel, min: [...nrBins(0).slice(1), -1] }, nrChannel] }), /min\[255\]/)
  rejects(profile({ channels: [{ ...nrChannel, max: [...nrBins(0).slice(1), 1e7] }, nrChannel] }), /max\[255\]/)
  rejects(profile({ channels: [nrChannel, { ...nrChannel, max: 'x' }] }), /channels\[1\]\.max/)
})

const utf8 = (text: string) => new TextEncoder().encode(text)
const nrProfileFile: NoiseProfileFile = {
  sampleRate: 48000,
  fftSize: 512,
  stereo: true,
  profile: nrParams.profile as NoiseProfileFile['profile'],
}

test('a noise profile file round-trips', () => {
  assert.deepEqual(readNoiseProfileFile(noiseProfileFileToJson(nrProfileFile)), nrProfileFile)
})

const profileBins = () => Array.from({ length: 12000 }, (_, i) => Math.PI * 1e-3 * (1 + i / 7) + 1 / 3)

test('the largest noise profile fits under the byte cap', () => {
  const bins = profileBins
  const ch = () => ({ min: bins(), max: bins(), rms: bins() })
  const file = {
    sampleRate: 48000,
    fftSize: 24000,
    stereo: true,
    profile: { fftSize: 24000, count: 65535, channels: [ch(), ch()] },
  }
  const text = noiseProfileFileToJson(file as NoiseProfileFile)
  assert.ok(utf8(text).byteLength < NOISE_PROFILE_MAX_BYTES)
  assert.equal(readNoiseProfileFile(text).fftSize, 24000)
})

const badProfileFile = (o: object, re: RegExp) =>
  assert.throws(
    () =>
      readNoiseProfileFile(
        JSON.stringify({ format: 'cool-edit-pro-noise-profile', version: 1, ...nrProfileFile, ...o }),
      ),
    re,
  )

test('rejects a bad noise profile file', () => {
  assert.throws(() => readNoiseProfileFile(' '.repeat(NOISE_PROFILE_MAX_BYTES + 1)), /larger/)
  assert.throws(() => readNoiseProfileFile('{'), /valid JSON/)
  assert.throws(() => readNoiseProfileFile('{"format":"x"}'), /noise profile/)
  badProfileFile({ version: 2 }, /version/)
  badProfileFile({ fftSize: 500 }, /fftSize/)
  badProfileFile({ sampleRate: 0 }, /sampleRate/)
  badProfileFile({ stereo: 'yes' }, /stereo/)
  badProfileFile({ fftSize: 1024 }, /profile\.fftSize/)
  badProfileFile({ profile: { ...nrParams.profile, channels: [nrChannel] } }, /profile\.channels/)
})

const convParams = { volumePercent: 80, shiftMs: -2.5, impulse: { channels: 2, samples: [1, 0.5, 0, -0.25] } }
const convFile = (params: object) => presetFile({ effect: 'convolution', name: 'C', params })

test('a Convolution step round-trips with its impulse, or with none', () => {
  assert.deepEqual(parsePresetFile(json(convFile(convParams))).presets[0].params, convParams)
  const none = { ...convParams, impulse: null }
  assert.deepEqual(parsePresetFile(json(convFile(none))).presets[0].params, none)
})

test('rejects a bad Convolution impulse', () => {
  const imp = (o: object) => convFile({ ...convParams, impulse: { ...convParams.impulse, ...o } })
  rejects(convFile({ ...convParams, volumePercent: 'x' }), /volumePercent/)
  rejects(convFile({ ...convParams, shiftMs: 1e9 }), /shiftMs/)
  rejects(convFile({ ...convParams, impulse: undefined }), /impulse/)
  rejects(imp({ channels: 3 }), /impulse\.channels/)
  rejects(imp({ samples: [1, 2, 3] }), /impulse\.samples/)
  rejects(imp({ samples: [1, 'x'] }), /samples\[1\]/)
  rejects(imp({ samples: [1, Infinity] }), /samples\[1\]/)
  rejects(imp({ channels: 1, samples: Array.from({ length: 0x66666 + 1 }, () => 0) }), /impulse\.samples/)
})

const noiseParams = { color: 'pink', style: 'inverse', intensity: 12.5, durationSeconds: 2, spatialDelayUs: 500 }
const noiseFile = (params: object) => presetFile({ effect: 'noise', name: 'N', params })

test('a Noise step round-trips', () => {
  assert.deepEqual(parsePresetFile(json(noiseFile(noiseParams))).presets[0].params, noiseParams)
})

test('rejects bad Noise settings', () => {
  rejects(noiseFile({ ...noiseParams, color: 'blue' }), /color/)
  rejects(noiseFile({ ...noiseParams, style: 'wide' }), /style/)
  rejects(noiseFile({ ...noiseParams, intensity: 0.5 }), /intensity/)
  rejects(noiseFile({ ...noiseParams, intensity: 1001 }), /intensity/)
  rejects(noiseFile({ ...noiseParams, durationSeconds: 3601 }), /durationSeconds/)
  rejects(noiseFile({ ...noiseParams, durationSeconds: -1 }), /durationSeconds/)
  rejects(noiseFile({ ...noiseParams, spatialDelayUs: 5001 }), /spatialDelayUs/)
})

const tonesFile = (params: object) => presetFile({ effect: 'tones', name: 'T', params })

test('a Tones step round-trips, and every factory Tones preset passes the validator', () => {
  const params = { ...tonesDefaults, mode: 'mix', durationSeconds: 2 }
  assert.deepEqual(parsePresetFile(json(tonesFile(params))).presets[0].params, params)
  const factory = factoryPresets().filter((x) => x.effect === 'tones')
  assert.deepEqual(
    factory.map((p) => p.name),
    ['A 440 (default)', 'Bell', 'Chord', 'Out Of Control'],
  )
  for (const p of factory) assert.deepEqual(parsePresetFile(json(tonesFile(p.params))).presets[0].params, p.params)
})

test('rejects bad Tones settings', () => {
  rejects(tonesFile({ ...tonesDefaults, durationSeconds: 3601 }), /durationSeconds/)
  rejects(tonesFile({ ...tonesDefaults, amplitudes: [1, 0, 0, 0] }), /amplitudes/)
  rejects(tonesFile({ ...tonesDefaults, amplitudes: [2, 0, 0, 0, 0] }), /amplitudes/)
  rejects(tonesFile({ ...tonesDefaults, volumeLeftDb: -81 }), /volumeLeftDb/)
  rejects(tonesFile({ ...tonesDefaults, flavor: 'saw' }), /flavor/)
  rejects(tonesFile({ ...tonesDefaults, mode: 'add' }), /mode/)
  rejects(tonesFile({ ...tonesDefaults, final: { ...tonesDefaults.final, baseHz: -1 } }), /final\.baseHz/)
})

const dtmfFile = (params: object) => presetFile({ effect: 'dtmf', name: 'D', params })

test('a DTMF Signals step round-trips, and the factory preset passes the validator', () => {
  const params = { ...dtmfDefaults, dialString: '555-1212', signals: 'custom' }
  assert.deepEqual(parsePresetFile(json(dtmfFile(params))).presets[0].params, params)
  const factory = factoryPresets().filter((x) => x.effect === 'dtmf')
  assert.deepEqual(
    factory.map((p) => p.name),
    ['Syntrillium Software'],
  )
  for (const p of factory) assert.deepEqual(parsePresetFile(json(dtmfFile(p.params))).presets[0].params, p.params)
})

test('rejects bad DTMF Signals settings', () => {
  rejects(dtmfFile({ ...dtmfDefaults, dialString: '1'.repeat(256) }), /dialString/)
  rejects(dtmfFile({ ...dtmfDefaults, pauseCharacter: '' }), /pauseCharacter/)
  rejects(dtmfFile({ ...dtmfDefaults, toneSeconds: 11 }), /toneSeconds/)
  rejects(dtmfFile({ ...dtmfDefaults, lowHz: [697, 770, 852] }), /lowHz/)
  rejects(dtmfFile({ ...dtmfDefaults, highHz: [1209, 1336, 1477, 50001] }), /highHz/)
  rejects(dtmfFile({ ...dtmfDefaults, signals: 'pulse' }), /signals/)
})

const bundleText = (b: object) => JSON.stringify({ format: BUNDLE_FORMAT, version: FORMAT_VERSION, ...b })

test('a bundle with too many presets or favorites is refused', () => {
  const preset = JSON.parse(presetToJson({ effect: 'normalize', name: 'N', params: normalize }))
  const presets = Array.from({ length: 10_001 }, () => ({ effect: preset.effect, name: 'N', params: preset.params }))
  const favorite = { name: 'F', steps: [{ effect: preset.effect, params: preset.params }] }
  assert.throws(
    () => parsePresetFile(bundleText({ presets })),
    /Bad preset file: presets must have at most 10000 items/,
  )
  const favorites = Array.from({ length: 1001 }, () => favorite)
  assert.throws(
    () => parsePresetFile(bundleText({ favorites })),
    /Bad preset file: favorites must have at most 1000 items/,
  )
  assert.equal(
    parsePresetFile(bundleText({ presets: presets.slice(1), favorites: favorites.slice(1) })).presets.length,
    10_000,
  )
})

const musicParams = {
  key: 9,
  tempo: 120,
  octave: -1,
  exactTune: false,
  constantDuration: true,
  chordType: 3,
  chordVoices: 4,
  notes: [
    { step: 14, duration: 4, accidental: 0, mask: 1 },
    { step: 3, duration: 12, accidental: -1, mask: 0x91 },
  ],
}
const musicFile = (params: object) => presetFile({ effect: 'music', name: 'P', params })
const note = { step: 14, duration: 4, accidental: 0, mask: 1 }

test('a Music preset round-trips', () => {
  assert.deepEqual(parsePresetFile(json(musicFile(musicParams))).presets[0].params, musicParams)
})

test('rejects Music settings past the limits', () => {
  rejects(musicFile({ ...musicParams, key: 12 }), /key/)
  rejects(musicFile({ ...musicParams, tempo: 0 }), /tempo/)
  rejects(musicFile({ ...musicParams, tempo: 10000 }), /tempo/)
  rejects(musicFile({ ...musicParams, octave: 4 }), /octave/)
  rejects(musicFile({ ...musicParams, exactTune: 1 }), /exactTune/)
  rejects(musicFile({ ...musicParams, constantDuration: 'no' }), /constantDuration/)
  rejects(musicFile({ ...musicParams, chordType: 11 }), /chordType/)
  rejects(musicFile({ ...musicParams, chordVoices: 1 }), /chordVoices/)
  rejects(musicFile({ ...musicParams, notes: 'abc' }), /notes/)
  rejects(musicFile({ ...musicParams, notes: [{ ...note, step: -1 }] }), /step/)
  rejects(musicFile({ ...musicParams, notes: [{ ...note, step: 29 }] }), /step/)
  rejects(musicFile({ ...musicParams, notes: [{ ...note, duration: 15 }] }), /duration/)
  rejects(musicFile({ ...musicParams, notes: [{ ...note, accidental: 3 }] }), /accidental/)
  rejects(musicFile({ ...musicParams, notes: [{ ...note, mask: 2 ** 30 }] }), /mask/)
  rejects(musicFile({ ...musicParams, notes: [{ ...note, mask: 0.5 }] }), /mask/)
  rejects(musicFile({ ...musicParams, notes: Array.from({ length: 257 }, () => note) }), /notes/)
})

test('accepts a Music song of 256 notes and none', () => {
  const full = { ...musicParams, notes: Array.from({ length: 256 }, () => note) }
  assert.equal((parsePresetFile(json(musicFile(full))).presets[0].params as { notes: unknown[] }).notes.length, 256)
  assert.deepEqual(
    (parsePresetFile(json(musicFile({ ...musicParams, notes: [] }))).presets[0].params as { notes: unknown[] }).notes,
    [],
  )
})

test('every factory Music song passes the validator', () => {
  const presets = factoryPresets().filter((x) => x.effect === 'music')
  assert.deepEqual(
    presets.map((p) => p.name),
    ['Twinkle, Twinkle', 'BossaNova', 'Bach'],
  )
  for (const p of presets) assert.deepEqual(parsePresetFile(json(musicFile(p.params))).presets[0].params, p.params)
})
