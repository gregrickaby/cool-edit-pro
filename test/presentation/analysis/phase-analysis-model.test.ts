import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PHASE_MODES,
  PHASE_SAMPLE_SIZES,
  phaseAxisLabels,
  phaseBlockRange,
  phasePenCss,
  formatSpinRate,
  parseSpinRate,
  phaseDrawPair,
  phaseMenuItems,
  phaseModeAfterSpinToggle,
} from '../../../src/presentation/analysis/phase-analysis-model.ts'
import { phaseAnalysisPlot } from '../../../src/domain/phase-analysis.ts'

test('the mode list is Left/Right, Mid/Side and Spin', () => {
  assert.deepEqual(
    PHASE_MODES.map((m) => m.label),
    ['Left/Right', 'Mid/Side', 'Spin'],
  )
  assert.deepEqual(
    PHASE_MODES.map((m) => m.mode),
    ['leftRight', 'midSide', 'spin'],
  )
})

test('Samples runs in powers of 2 from 128 to 65536', () => {
  assert.equal(PHASE_SAMPLE_SIZES[0], 128)
  assert.equal(PHASE_SAMPLE_SIZES.at(-1), 65536)
  assert.equal(PHASE_SAMPLE_SIZES.length, 10)
})

test('the axes read R and L, or S and M in Mid/Side', () => {
  assert.deepEqual(phaseAxisLabels('leftRight'), { x: 'R', y: 'L' })
  assert.deepEqual(phaseAxisLabels('midSide'), { x: 'S', y: 'M' })
  assert.deepEqual(phaseAxisLabels('spin', false), { x: 'R', y: 'L' })
  assert.deepEqual(phaseAxisLabels('spin', true), { x: 'S', y: 'M' })
})

test('the block range is the selection, the cursor, or the play position', () => {
  assert.deepEqual(phaseBlockRange(100, { start: 10, end: 50 }, null), { start: 10, end: 50 })
  assert.deepEqual(phaseBlockRange(100, null, null), { start: 100, end: 100 })
  assert.deepEqual(phaseBlockRange(100, { start: 10, end: 50 }, 3000), { start: 3000, end: 2999 })
})

test('a pen index wraps into the 48 colours, negative ones too', () => {
  assert.equal(phasePenCss(0), phasePenCss(48))
  assert.equal(phasePenCss(-1), phasePenCss(47))
  assert.match(phasePenCss(5), /^#[0-9a-f]{6}$/)
})

test('the spin rate reads as atof, at least 1 Hz, and shows as %g', () => {
  assert.equal(parseSpinRate('220'), 220)
  assert.equal(parseSpinRate(' 12.5 Hz'), 12.5)
  assert.equal(parseSpinRate('0.5'), 1)
  assert.equal(parseSpinRate('abc'), 1)
  assert.equal(parseSpinRate('-40'), 1)
  assert.equal(formatSpinRate(110), '110')
  assert.equal(formatSpinRate(12.5), '12.5')
  assert.equal(formatSpinRate(1234567), '1.23457e+06')
  assert.equal(formatSpinRate(1 / 3), '0.333333')
})

test('a Draw point maps through Cool Edit’s ranges, y top first', () => {
  assert.deepEqual(phaseDrawPair(100, 0, 200, 200, true), { left: 1, right: 1 })
  assert.deepEqual(phaseDrawPair(100, 100, 200, 200, true), { left: 0, right: 0 })
  assert.deepEqual(phaseDrawPair(0, 0, 200, 200, false), { left: 1, right: -1 })
  assert.deepEqual(phaseDrawPair(200, 200, 200, 200, false), { left: -1, right: 1 })
})

test('a drawn Left/Right pair plots back under the pointer', () => {
  const { left, right } = phaseDrawPair(150, 50, 200, 200, false)
  const plot = phaseAnalysisPlot(Float32Array.of(left), Float32Array.of(right), {
    mode: 'leftRight',
    normalize: false,
    spinRate: 110,
    sampleRate: 44100,
    blockStart: 0,
    width: 200,
    height: 200,
    xMin: -1,
    xMax: 1,
    yMin: -1,
    yMax: 1,
  })
  assert.deepEqual([plot.points[0], 200 - (plot.points[1] ?? 0)], [150, 50])
})

test('the right-click menu checks Allow Drawing and Spin', () => {
  assert.deepEqual(
    phaseMenuItems(true, false).map((i) => [i.id, i.checked]),
    [
      ['allow-draw', true],
      ['spin', false],
      ['spin-rate', false],
    ],
  )
})

test('Spin toggles on and off, back to the kept Mid/Side flag', () => {
  assert.equal(phaseModeAfterSpinToggle('leftRight', false), 'spin')
  assert.equal(phaseModeAfterSpinToggle('spin', true), 'midSide')
  assert.equal(phaseModeAfterSpinToggle('spin', false), 'leftRight')
})
