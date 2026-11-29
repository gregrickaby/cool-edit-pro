import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  captureNoiseProfile,
  noiseProfileToData,
  noiseReductionDefaults,
  NOISE_REDUCTION_FFT_SIZES,
} from '../../../src/domain/effects/noise-reduction.ts'
import {
  FFT_SIZE_OPTIONS,
  NO_PROFILE_TITLE,
  PROFILE_TITLE,
  addReductionPoint,
  canGetProfile,
  captureProfile,
  flatPoints,
  hzAtX,
  levelAtY,
  moveReductionPoint,
  profileCurves,
  profileFileBytes,
  profileFits,
  readProfileBytes,
  withLoadedProfile,
  readoutText,
  removeReductionPoint,
  steps,
  thresholdAt,
  toLinearX,
  toLogX,
  withLogScale,
} from '../../../src/presentation/dialogs/nonoise.ts'

const noise = (n: number, channels: number) =>
  Array.from({ length: channels }, (_, c) =>
    new Float32Array(n).map((_v, i) => 0.01 * Math.sin(i * (1.1 + c)) + 0.006 * Math.sin(i * 2.7)),
  )

const db = (v: number) => Math.max(-120, Math.min(0, 20 * Math.log10(v)))

test('the FFT Size list is the domain sizes', () => {
  assert.deepEqual(FFT_SIZE_OPTIONS, NOISE_REDUCTION_FFT_SIZES.map(String))
})

test('Flat sets a level line from x 0 to 16383, as Cool Edit does', () => {
  assert.deepEqual(flatPoints(), [
    { x: 0, y: 1000 },
    { x: 16383, y: 1000 },
  ])
})

test('Get Profile needs a selection 129 frames longer than the FFT size', () => {
  assert.equal(canGetProfile(512 + 128, 512), false)
  assert.equal(canGetProfile(512 + 129, 512), true)
  assert.equal(canGetProfile(0, 512), false)
})

test('a captured profile is the domain capture of the selection', () => {
  const audio = noise(3000, 2)
  const s = { ...noiseReductionDefaults, fftSize: 512, snapshots: 40 }
  const got = captureProfile(audio, s)
  assert.ok(got)
  assert.deepEqual(got.profile, captureNoiseProfile(audio, 0, 3000, s))
  assert.equal(got.stereo, true)
  assert.equal(captureProfile(noise(600, 1), s), null)
  assert.equal(captureProfile(noise(3000, 1), s)?.stereo, false)
})

test('steps carry the settings and the profile as plain arrays', () => {
  const s = { ...noiseReductionDefaults, fftSize: 512, snapshots: 40 }
  const got = captureProfile(noise(3000, 2), s)
  assert.ok(got)
  const [step] = steps(s, got.profile)
  assert.equal(step.effect, 'noise-reduction')
  assert.deepEqual(step.params, { ...s, profile: noiseProfileToData(got.profile) })
  assert.notEqual(step.params.points, s.points)
})

test('the title says whether a profile is set', () => {
  assert.equal(NO_PROFILE_TITLE, 'Noise Profile: (must Load or Get profile first)')
  assert.equal(PROFILE_TITLE, 'Noise Profile: Currently Set Noise Level')
})

test('the log axis maps x as Cool Edit does and back', () => {
  // Cool Edit divides by its own ln 2, a hair over Math.LN2, so the top lands one short.
  assert.equal(toLogX(16384), 16383)
  assert.equal(toLogX(16), 0)
  assert.equal(toLogX(8), 0)
  assert.equal(toLinearX(16384), 16384)
  assert.equal(toLinearX(0), 16)
  for (const x of [100, 1000, 8000]) assert.ok(Math.abs(toLinearX(toLogX(x)) - x) <= 2)
})

test('Log Scale moves the inner points onto the other axis and keeps the ends', () => {
  const linear = {
    ...noiseReductionDefaults,
    points: [...flatPoints().slice(0, 1), { x: 1024, y: 1500 }, { x: 16383, y: 1000 }],
  }
  const log = withLogScale(linear, true)
  assert.equal(log.logScale, true)
  assert.deepEqual(log.points[0], { x: 0, y: 1000 })
  assert.deepEqual(log.points[2], { x: 16383, y: 1000 })
  assert.deepEqual(log.points[1], { x: toLogX(1024), y: 1500 })
  assert.equal(withLogScale(log, true), log)
  assert.deepEqual(withLogScale(log, false).points[1], { x: toLinearX(toLogX(1024)), y: 1500 })
})

test('the frequency at an x follows the scale', () => {
  assert.equal(hzAtX(0, 24000, false), 0)
  assert.equal(hzAtX(16384, 24000, false), 24000)
  assert.equal(hzAtX(16384, 24000, true), 24000)
  assert.equal(hzAtX(0, 24000, true), (16 / 16384) * 24000)
})

test('the level at a y adds to the Noise Reduction Level', () => {
  assert.equal(levelAtY(1000, 80), 80)
  assert.equal(levelAtY(2000, 80), 180)
  assert.equal(levelAtY(0, 80), -20)
  assert.equal(readoutText({ x: 8192, y: 1500 }, 24000, false, 100), '12000 Hz, 150 %')
})

test('the threshold runs through min, rms and max', () => {
  assert.equal(thresholdAt(0, 1, 2, 4), 1)
  assert.ok(Math.abs(thresholdAt(1, 1, 2, 4) - 4) < 1e-12)
  assert.ok(thresholdAt(0.5, 1, 2, 4) > 1 && thresholdAt(0.5, 1, 2, 4) < 4)
  assert.equal(thresholdAt(-5, 1, 2, 4), 0)
})

test('the profile plot draws the threshold and the rms of the channel viewed, in dB', () => {
  const s = { ...noiseReductionDefaults, fftSize: 512, snapshots: 40 }
  const got = captureProfile(noise(3000, 2), s)
  assert.ok(got)
  const left = profileCurves(got.profile, 0, s)
  const right = profileCurves(got.profile, 1, s)
  assert.equal(left.rms.length, 255)
  assert.notDeepEqual(left.rms, right.rms)
  for (const p of [...left.rms, ...left.threshold]) assert.ok(p.y >= -120 && p.y <= 0)
  const lower = profileCurves(got.profile, 0, { ...s, levelPercent: 0 })
  const k = 40
  assert.ok(Math.abs(lower.threshold[k - 1].y - db(got.profile.channels[0].min[k])) < 1e-9)
  assert.ok(Math.abs(left.threshold[k - 1].y - db(got.profile.channels[0].max[k])) < 1e-9)
  assert.equal(left.rms[0].x, 16383 / 256)
})

test('the end points keep their x and every point stays on the graph', () => {
  const p = flatPoints()
  assert.deepEqual(moveReductionPoint(p, 0, { x: 500, y: 2500 }).points[0], { x: 0, y: 2000 })
  assert.deepEqual(moveReductionPoint(p, 1, { x: 500, y: -1 }).points[1], { x: 16383, y: 0 })
})

test('points can be added between the ends and removed, but the ends stay', () => {
  const added = addReductionPoint(flatPoints(), { x: 6000.4, y: 1200.6 })
  assert.equal(added.index, 1)
  assert.deepEqual(added.points[1], { x: 6000, y: 1201 })
  assert.equal(addReductionPoint(flatPoints(), { x: 16383, y: 900 }).index, -1)
  assert.equal(removeReductionPoint(added.points, 1).length, 2)
  assert.equal(removeReductionPoint(added.points, 0).length, 3)
})

test('Save Profile writes a file Load Profile reads back', () => {
  const s = { ...noiseReductionDefaults, fftSize: 1024, snapshots: 40 }
  const got = captureProfile(noise(4000, 2), s)
  assert.ok(got)
  const file = readProfileBytes(profileFileBytes(got.profile, true, 44100))
  assert.throws(() => readProfileBytes(new Uint8Array([0xff])), /valid JSON/)
  assert.deepEqual(file, { sampleRate: 44100, fftSize: 1024, stereo: true, profile: noiseProfileToData(got.profile) })
})

test('a loaded profile switches the FFT size and holds Precision to it', () => {
  const file = { sampleRate: 48000, fftSize: 512, stereo: false, profile: { fftSize: 512, count: 1, channels: [] } }
  const s = withLoadedProfile({ ...noiseReductionDefaults, fftSize: 4096, precision: 700 }, file as never)
  assert.equal(s.fftSize, 512)
  assert.equal(s.precision, 512)
})

const fileOf = (sampleRate: number, stereo: boolean) => ({ sampleRate, stereo }) as never

test('a loaded profile needs the same rate and no more channels than the file', () => {
  const file = fileOf
  assert.equal(profileFits(file(48000, false), 48000, 1), true)
  assert.equal(profileFits(file(48000, true), 48000, 2), true)
  assert.equal(profileFits(file(48000, true), 48000, 1), false)
  assert.equal(profileFits(file(44100, false), 48000, 2), false)
})
