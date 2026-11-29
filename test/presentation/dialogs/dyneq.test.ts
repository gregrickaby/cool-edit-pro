import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DYNAMIC_EQ_FACTORY_PRESETS, dynamicEqDefaults } from '../../../src/domain/effects/dynamic-eq.ts'
import {
  FLAT_Y,
  LOOP_UNITS,
  PERIOD_LIMITS,
  addGraphPoint,
  changeLoopUnit,
  flatGraph,
  frequencyHzAt,
  frequencyYForHz,
  gainDbAt,
  gainYForDb,
  graphSeconds,
  moveGraphPoint,
  openingPeriod,
  periodFromText,
  periodText,
  presetHasStopBand,
  qAt,
  qYFor,
  qEditable,
  removeGraphPoint,
  steps,
  withPreset,
} from '../../../src/presentation/dialogs/dyneq.ts'

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`)

test('gain runs -40..+40 dB over the graph, 0 dB in the middle', () => {
  assert.equal(gainDbAt(0), -40)
  assert.equal(gainDbAt(10000), 40)
  assert.equal(gainDbAt(5000), 0)
  near(gainYForDb(gainDbAt(6390)), 6390)
})

test('frequency runs from 20 Hz to half the rate on a log scale', () => {
  near(frequencyHzAt(0, 48000), 20)
  near(frequencyHzAt(10000, 48000), 24000)
  near(frequencyHzAt(0, 8000), 8)
  near(frequencyYForHz(frequencyHzAt(5563, 44100), 44100), 5563, 1e-6)
  assert.ok(frequencyHzAt(5000, 48000) > 600 && frequencyHzAt(5000, 48000) < 800)
})

test('Q runs from 0.2 to 30 on a log scale', () => {
  near(qAt(0), 0.2)
  near(qAt(10000), 30)
  near(qYFor(qAt(4060)), 4060, 1e-6)
})

test('the Flat buttons set 0 dB gain, and frequency and Q at 2000', () => {
  assert.deepEqual(FLAT_Y, { gain: 5000, frequency: 2000, q: 2000 })
  assert.deepEqual(flatGraph(2000), [
    { x: 0, y: 2000 },
    { x: 1000, y: 2000 },
  ])
})

test('graph points stay whole units in 0..1000 by 0..10000, with both ends kept', () => {
  const pts = flatGraph(5000)
  const added = addGraphPoint(pts, { x: 250.4, y: 12000 })
  assert.deepEqual(added.points[1], { x: 250, y: 10000 })
  assert.equal(addGraphPoint(pts, { x: 1000, y: 10 }).index, -1)
  const moved = moveGraphPoint(added.points, 0, { x: 300, y: -5 })
  assert.deepEqual(moved.points[0], { x: 0, y: 0 })
  assert.deepEqual(removeGraphPoint(added.points, 0), added.points)
  assert.equal(removeGraphPoint(added.points, 1).length, 2)
})

test('the loop box shows seconds, Hz, BPM or cycles, rounded to 4 places', () => {
  assert.deepEqual(LOOP_UNITS, ['Period (sec)', 'Frequency (Hz)', 'Tempo (bpm)', 'Total Cycles'])
  assert.equal(periodText(4.093, 'seconds'), '4.093')
  assert.equal(periodText(4.093, 'hertz'), '0.2443')
  assert.equal(periodText(4.093, 'beats'), '14.6592')
  assert.equal(periodText(2.5, 'cycles'), '2.5')
  assert.equal(periodText(0.123456, 'seconds'), '0.1235')
})

test('a typed loop value is held to its unit range and stored as seconds, or cycles', () => {
  assert.deepEqual(PERIOD_LIMITS.hertz, { min: 1e-7, max: 100 })
  assert.deepEqual(PERIOD_LIMITS.beats, { min: 6e-6, max: 6000 })
  assert.equal(periodFromText('2', 'seconds'), 2)
  assert.equal(periodFromText('4', 'hertz'), 0.25)
  assert.equal(periodFromText('120', 'beats'), 0.5)
  assert.equal(periodFromText('3', 'cycles'), 3)
  assert.equal(periodFromText('0', 'seconds'), 0.01)
  assert.equal(periodFromText('500', 'hertz'), 0.01)
  assert.equal(periodFromText('9000', 'beats'), 0.01)
  assert.equal(periodFromText('2e7', 'cycles'), 1e7)
  assert.equal(periodFromText('abc', 'seconds'), null)
})

test('changing the unit converts through the rounded text, and to or from cycles through the selection', () => {
  assert.equal(changeLoopUnit(4.093, 'seconds', 'hertz', 10), 1 / 0.2443)
  assert.equal(changeLoopUnit(4, 'seconds', 'beats', 10), 60 / 15)
  assert.equal(changeLoopUnit(2, 'seconds', 'cycles', 10), 5)
  assert.equal(changeLoopUnit(4, 'cycles', 'seconds', 10), 2.5)
  assert.equal(changeLoopUnit(4, 'cycles', 'hertz', 10), 1 / 0.4)
  assert.equal(changeLoopUnit(4, 'seconds', 'seconds', 10), 4)
})

test('the dialog opens a period of 0 as the selection, held to 0.01..1e7', () => {
  assert.equal(openingPeriod(0, 12), 12)
  assert.equal(openingPeriod(0.001, 12), 0.01)
  assert.equal(openingPeriod(3e7, 12), 1e7)
  assert.equal(openingPeriod(4.093, 12), 4.093)
})

test('the graphs span the selection, one period, or the selection over the cycles when looping', () => {
  const p = { ...dynamicEqDefaults, loopPeriod: 2 }
  assert.equal(graphSeconds(p, 10), 10)
  assert.equal(graphSeconds({ ...p, loop: true }, 10), 2)
  assert.equal(graphSeconds({ ...p, loop: true, loopUnit: 'hertz' }, 10), 2)
  assert.equal(graphSeconds({ ...p, loop: true, loopUnit: 'cycles' }, 10), 5)
})

test('only Band Pass edits the Q graph', () => {
  assert.equal(qEditable('bandPass'), true)
  assert.equal(qEditable('lowPass'), false)
  assert.equal(qEditable('highPass'), false)
})

test('OK and Preview run one Dynamic EQ step on a copy', () => {
  const p = structuredClone(dynamicEqDefaults)
  const s = steps(p)
  assert.equal(s.length, 1)
  assert.equal(s[0].effect, 'dynamic-eq')
  assert.deepEqual(s[0].params, p)
  assert.notEqual(s[0].params, p)
})

test('7 of the factory strings have no stop band', () => {
  assert.equal(DYNAMIC_EQ_FACTORY_PRESETS.filter((t) => !presetHasStopBand(t)).length, 7)
  assert.equal(presetHasStopBand(DYNAMIC_EQ_FACTORY_PRESETS[0]), true)
})

test('a factory preset without a stop band keeps the current one; others set it', () => {
  const current = { ...dynamicEqDefaults, stopBandDb: -12 }
  const loaded = { ...dynamicEqDefaults, filterType: 'lowPass' as const, stopBandDb: -30 }
  const short = DYNAMIC_EQ_FACTORY_PRESETS.find((t) => !presetHasStopBand(t))!.split(',')[0]
  const full = DYNAMIC_EQ_FACTORY_PRESETS.find((t) => presetHasStopBand(t))!.split(',')[0]
  assert.equal(withPreset(current, loaded, { name: short, builtIn: true }).stopBandDb, -12)
  assert.equal(withPreset(current, loaded, { name: short, builtIn: true }).filterType, 'lowPass')
  assert.equal(withPreset(current, loaded, { name: full, builtIn: true }).stopBandDb, -30)
  assert.equal(withPreset(current, loaded, { name: short, builtIn: false }).stopBandDb, -30)
  assert.equal(withPreset(current, loaded).stopBandDb, -30)
})
