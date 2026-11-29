import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  ClickLevelTracker,
  clickThresholdAt,
  clickThresholdTables,
  detectClicks,
  findClickThresholdLevels,
  type ClickThresholdSettings,
} from '../../../src/domain/effects/click-pop-detector.ts'

interface TableCase {
  name: string
  settings: ClickThresholdSettings
  detectBase64: string
  rejectBase64: string
}

interface DetectorCase {
  name: string
  sampleRate: number
  pulseTrain: boolean
  linkChannels: boolean
  inputBase64: string[]
  detectBase64: string[]
  levelBase64: string[]
}

// Stage dumps of Click/Pop Eliminator: the threshold tables,
// and the detector called directly on inputs with a zero frame before and after.
const { tables, detector }: { tables: TableCase[]; detector: DetectorCase[] } = JSON.parse(
  readFileSync(new URL('./click-pop-detector-cases.json', import.meta.url), 'utf8'),
)

const bytes = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
}
const floats = (b64: string) => new Float32Array(bytes(b64))
const doubles = (b64: string) => new Float64Array(bytes(b64))

for (const c of tables) {
  test(`threshold tables match Click/Pop Eliminator: ${c.name}`, () => {
    const t = clickThresholdTables(c.settings)
    assert.deepEqual(Array.from(t.detect), Array.from(doubles(c.detectBase64)))
    assert.deepEqual(Array.from(t.reject), Array.from(doubles(c.rejectBase64)))
  })
}

for (const c of detector) {
  test(`detector matches Click/Pop Eliminator: ${c.name}`, () => {
    const input = c.inputBase64.map((b) => floats(b).map((v) => v * 32768))
    const out = detectClicks(input, 0, input[0].length, c.sampleRate, {
      pulseTrain: c.pulseTrain,
      linkChannels: c.linkChannels,
    })
    assert.deepEqual(
      out.detect.map((d) => Array.from(d)),
      c.detectBase64.map((b) => Array.from(floats(b))),
    )
    assert.deepEqual(
      out.level.map((d) => Array.from(d)),
      c.levelBase64.map((b) => Array.from(floats(b))),
    )
  })
}

test('threshold lookup holds to the ends of the table', () => {
  const table = new Float64Array(1000).map((_, i) => i)
  assert.equal(clickThresholdAt(table, -120), 0)
  assert.equal(clickThresholdAt(table, -100), 0)
  assert.equal(clickThresholdAt(table, -50.05), 499)
  assert.equal(clickThresholdAt(table, 0), 999)
  assert.equal(clickThresholdAt(table, 12), 999)
})

test('the level tracker reads silence at its floor', () => {
  const t = new ClickLevelTracker(48000)
  t.start([new Float32Array(36)], 0, 36)
  let level = 0
  for (let i = 0; i < 10; i++) level = t.next(0, 0)
  assert.equal(Math.fround(level), -287.7489929199219)
})

test('the detector gives nothing for no frames', () => {
  const out = detectClicks([new Float32Array(0), new Float32Array(0)], 0, 0, 48000, {
    pulseTrain: true,
    linkChannels: true,
  })
  assert.deepEqual(
    out.detect.map((d) => d.length),
    [0, 0],
  )
})

test('the detector reads the frames around the range it scores', () => {
  const data = new Float32Array(40).map((_, i) => Math.sin(i) * 1000)
  const options = { pulseTrain: false, linkChannels: false }
  const inner = detectClicks([data], 10, 20, 48000, options)
  const copy = detectClicks([data.slice(9, 31)], 1, 20, 48000, options)
  assert.deepEqual(inner, copy)
})

interface LevelsCase {
  name: string
  sampleRate: number
  inputBase64: string[]
  expected: { maxDb: number; minDb: number; avgDb: number }
}

// Find Threshold Levels Only (mode 2) of Click/Pop Eliminator, on the whole input as the selection.
const levelCases: LevelsCase[] = JSON.parse(
  readFileSync(new URL('./click-pop-levels-cases.json', import.meta.url), 'utf8'),
).cases

for (const c of levelCases) {
  test(`findClickThresholdLevels matches Cool Edit: ${c.name}`, () => {
    assert.deepEqual(findClickThresholdLevels(c.inputBase64.map(floats), c.sampleRate), c.expected)
  })
}

test('findClickThresholdLevels needs two frames', () => {
  assert.equal(findClickThresholdLevels([new Float32Array(1)], 48000), null)
  assert.equal(findClickThresholdLevels([], 48000), null)
})
