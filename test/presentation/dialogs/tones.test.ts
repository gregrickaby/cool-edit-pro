import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  FLAVORS,
  PREVIEW_MAX_SECONDS,
  VOLUME_SPEC,
  applyLock,
  copyInitialToFinal,
  flavorInfo,
  initialTones,
  keepUnsaved,
  setFlavor,
  toggleMode,
  tonesPreviewStep,
  tonesStep,
  volumeLabel,
} from '../../../src/presentation/dialogs/tones.ts'
import { parseTonesPreset, tonesDefaults } from '../../../src/domain/effects/tones.ts'
import { sliderRange, valueToSlider } from '../../../src/presentation/dialogs/common.ts'

test('the dialog opens on the defaults, with the selection as the duration', () => {
  assert.deepEqual(initialTones(null), tonesDefaults)
  assert.equal(initialTones(2.5).durationSeconds, 2.5)
  assert.equal(initialTones(null, { ...tonesDefaults, mode: 'mix' }).mode, 'generate')
  assert.equal(initialTones(1, { ...tonesDefaults, mode: 'mix' }).mode, 'mix')
})

test('each flavor names its characteristic and has a default in range', () => {
  assert.deepEqual([...FLAVORS], ['Sine', 'Triangle/Sawtooth', 'Square', 'Inv Sine'])
  assert.equal(flavorInfo('triangle').heading, 'Centering')
  assert.equal(flavorInfo('triangle').default, 50)
  assert.equal(flavorInfo('square').heading, 'Duty Cycle')
  assert.match(flavorInfo('square').help, /50% = pure square/)
  for (const f of ['sine', 'triangle', 'square', 'inverseSine'] as const) {
    const info = flavorInfo(f)
    assert.ok(info.default >= info.spec.min && info.default <= info.spec.max)
  }
})

test('a new flavor resets the initial and final characteristic', () => {
  const s = setFlavor(tonesDefaults, 'square')
  assert.equal(s.flavor, 'square')
  assert.equal(s.characteristic, 50)
  assert.equal(s.final.characteristic, 50)
})

test('locking makes the final settings match the initial ones', () => {
  const edited = { ...tonesDefaults, locked: false, baseHz: 100, final: { ...tonesDefaults.final, baseHz: 900 } }
  assert.equal(applyLock(edited).final.baseHz, 900)
  assert.equal(applyLock({ ...edited, locked: true }).final.baseHz, 100)
  assert.equal(copyInitialToFinal(edited).final.baseHz, 100)
})

test('the mode boxes act as one choice', () => {
  assert.equal(toggleMode('generate', 'modulate', true), 'modulate')
  assert.equal(toggleMode('modulate', 'mix', true), 'mix')
  assert.equal(toggleMode('mix', 'mix', false), 'generate')
  assert.equal(toggleMode('mix', 'modulate', false), 'mix')
})

test('a built-in preset keeps the settings its string lacks', () => {
  const bell = parseTonesPreset(
    'Bell,3,0,220,2,1.5,0.68,0.68,15,1,0.28,0.14,0.22,0.39,1,0,0,0,0,0,220,1,181338112,2,0,1,1.02,0.98,4,7,1,1.05,1.03,4.02,7,0',
  ).params
  const current = { ...tonesDefaults, durationSeconds: 3, startPhaseDeg: 90, dcOffsetPercent: 5, logSweep: true }
  const s = keepUnsaved(current, bell)
  assert.equal(s.baseHz, 220)
  assert.equal(s.durationSeconds, 3)
  assert.equal(s.startPhaseDeg, 90)
  assert.equal(s.dcOffsetPercent, 5)
  assert.equal(s.logSweep, true)
})

test('OK runs the locked settings, and Preview cuts a generated tone to 30 s', () => {
  const s = { ...tonesDefaults, baseHz: 300, durationSeconds: 100 }
  const step = tonesStep(s)
  assert.equal(step.effect, 'tones')
  if (step.effect !== 'tones') return
  assert.equal(step.params.final.baseHz, 300)
  assert.equal(step.params.durationSeconds, 100)
  const preview = tonesPreviewStep(s)
  if (preview.effect !== 'tones') return
  assert.equal(preview.params.durationSeconds, PREVIEW_MAX_SECONDS)
  const modulate = tonesPreviewStep({ ...s, mode: 'modulate' })
  if (modulate.effect !== 'tones') return
  assert.equal(modulate.params.durationSeconds, 100)
})

test('the volume sliders run from 0 to -80 dB, and labels cut to one decimal', () => {
  assert.deepEqual([VOLUME_SPEC.min, VOLUME_SPEC.max], [-80, 0])
  assert.equal(volumeLabel(-3.35), '-3.3')
  assert.equal(volumeLabel(0), '0')
})

test('the volume sliders step 0.1 dB', () => {
  const bar = sliderRange(VOLUME_SPEC)
  assert.deepEqual(bar, { min: -800, max: 0 })
  assert.equal(valueToSlider(-6, VOLUME_SPEC, bar), -60)
})
