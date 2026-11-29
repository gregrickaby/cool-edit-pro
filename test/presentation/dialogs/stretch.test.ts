import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  OVERLAP_SPEC,
  RATIO_SPEC,
  SLIDER_SPEC,
  TRANSPOSE_LABELS,
  autoDefaults,
  describeStretch,
  lengthFor,
  ratioForLength,
  ratioForTranspose,
  stretchPreviewSteps,
  stretchSteps,
  transposeLabel,
} from '../../../src/presentation/dialogs/stretch.ts'
import { applyStretch, stretchDefaults, type StretchSettings } from '../../../src/domain/effects/stretch.ts'

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`)

test('the ratio box, slider and overlap limits match the dialog', () => {
  assert.deepEqual([RATIO_SPEC.min, RATIO_SPEC.max], [2, 5000])
  assert.deepEqual([SLIDER_SPEC.min, SLIDER_SPEC.max], [10, 400])
  assert.deepEqual([OVERLAP_SPEC.min, OVERLAP_SPEC.max], [0, 5000])
})

test('the Length box is the length applyStretch gives at that ratio', () => {
  const frames = 9600
  const x = new Float32Array(frames).map((_, i) => 0.5 * Math.sin(i / 9))
  for (const mode of ['time', 'resample'] as const)
    for (const ratio of [0.5, 1.37, 2.2]) {
      const p: StretchSettings = { ...stretchDefaults, mode, gliding: true, finalRatio: 3 }
      const want = applyStretch([x], { ...p, initialRatio: ratio, finalRatio: ratio, gliding: false }, 48000).frames
      close(lengthFor(p, ratio, frames, 48000), want / 48000)
    }
  assert.equal(lengthFor({ ...stretchDefaults, mode: 'pitch' }, 0.5, frames, 48000), frames / 48000)
  assert.equal(lengthFor(stretchDefaults, 2, frames, 0), 0)
})

test('a typed length sets the ratio by mode', () => {
  close(ratioForLength('time', 5, 10) ?? 0, 2)
  close(ratioForLength('resample', 5, 10) ?? 0, 0.5)
  assert.equal(ratioForLength('pitch', 5, 10), null)
  assert.equal(ratioForLength('time', 0, 10), null)
  assert.equal(ratioForLength('time', 5, 0), null)
})

test('transpose is a whole number of semitones and maps back to a ratio', () => {
  assert.equal(transposeLabel(2 ** (-4 / 12)), '+4')
  assert.equal(transposeLabel(2 ** (5 / 12)), '-5')
  assert.equal(transposeLabel(1), 'none')
  assert.equal(transposeLabel(0.7), 'none')
  close(ratioForTranspose('+4') ?? 0, 2 ** (-4 / 12))
  assert.equal(ratioForTranspose('none'), 1)
  assert.equal(ratioForTranspose('nope'), null)
  assert.ok(TRANSPOSE_LABELS.includes('+12') && TRANSPOSE_LABELS.includes('-12'))
})

test('the description is Cool Edit text for the mode and the side of 100 %', () => {
  assert.equal(describeStretch('time', 2.2), 'Faster Tempo')
  assert.equal(describeStretch('time', 0.5), 'Slower Tempo')
  assert.equal(describeStretch('time', 1), 'Tempo Unchanged')
  assert.equal(describeStretch('pitch', 0.5), 'Higher Pitch')
  assert.equal(describeStretch('pitch', 2), 'Lower Pitch')
  assert.equal(describeStretch('pitch', 1), 'Pitch Unchanged')
  assert.equal(describeStretch('resample', 0.5), 'Compress Wave')
  assert.equal(describeStretch('resample', 2), 'Stretch Wave')
  assert.equal(describeStretch('resample', 1), 'Unchanged')
})

test('appropriate defaults follow the mean ratio', () => {
  assert.deepEqual(autoDefaults({ ...stretchDefaults, initialRatio: 2.2, gliding: false }), {
    spliceHz: 66,
    overlap: 0.33,
  })
  assert.deepEqual(autoDefaults({ ...stretchDefaults, initialRatio: 1, finalRatio: 1 }), {
    spliceHz: 48,
    overlap: 0.29,
  })
  // Gliding reads the mean of the two ratios; without it the final ratio is ignored.
  const glide = { ...stretchDefaults, initialRatio: 0.5, finalRatio: 1.5 }
  assert.deepEqual(
    autoDefaults({ ...glide, gliding: true }),
    autoDefaults({ ...glide, initialRatio: 1, gliding: false }),
  )
  assert.equal(autoDefaults({ ...stretchDefaults, initialRatio: 12 }).overlap, 0.8)
})

test('OK runs the settings; Preview runs them as a pitch shift', () => {
  const p: StretchSettings = { ...stretchDefaults, mode: 'resample', finalRatio: 9 }
  const [step] = stretchSteps(p)
  assert.equal(step.effect, 'stretch')
  if (step.effect !== 'stretch') return
  assert.equal(step.params.mode, 'resample')
  assert.equal(step.params.finalRatio, p.initialRatio)
  const [preview] = stretchPreviewSteps(p)
  assert.ok(preview.effect === 'stretch' && preview.params.mode === 'pitch')
})
