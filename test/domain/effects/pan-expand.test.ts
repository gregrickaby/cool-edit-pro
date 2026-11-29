import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  PAN_EXPAND_FACTORY_PRESETS,
  applyPanExpand,
  panExpandDefaults,
  parsePanExpandPreset,
  type PanExpandSettings,
} from '../../../src/domain/effects/pan-expand.ts'

interface Case {
  name: string
  sampleRate: number
  settings: PanExpandSettings
  channelsBase64: string[]
  expectedBase64: string[]
}

// Reference output of Cool Edit's Pan/Expand with its graph code.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./pan-cases.json', import.meta.url), 'utf8'))

const floats = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
}

for (const c of cases) {
  test(`matches Pan/Expand: ${c.name}`, () => {
    const data = c.channelsBase64.map(floats)
    applyPanExpand(data, c.settings)
    assert.deepEqual(
      data.map((ch) => Array.from(ch)),
      c.expectedBase64.map((b) => Array.from(floats(b))),
    )
  })
}

test('a mono file is left alone', () => {
  const data = [Float32Array.of(0.5, -0.25)]
  applyPanExpand(data, panExpandDefaults)
  assert.deepEqual(Array.from(data[0]), [0.5, -0.25])
})

test('empty audio is left alone', () => {
  const data = [new Float32Array(0), new Float32Array(0)]
  applyPanExpand(data, panExpandDefaults)
  assert.equal(data[0].length, 0)
})

test('reads the factory preset strings, with Splines optional', () => {
  assert.equal(PAN_EXPAND_FACTORY_PRESETS.length, 10)
  assert.deepEqual(parsePanExpandPreset('Pan Left to Right,3,2,0,10000,1000,0,2,0,3334,1000,3334,1,1'), {
    name: 'Pan Left to Right',
    params: {
      pan: [
        { x: 0, y: 10000 },
        { x: 1000, y: 0 },
      ],
      expand: [
        { x: 0, y: 3334 },
        { x: 1000, y: 3334 },
      ],
      panSpline: true,
      expandSpline: true,
    },
  })
  const { params } = parsePanExpandPreset('P,3,2,0,0,1000,0,2,0,0,1000,0')
  assert.equal(params.panSpline, false)
  assert.equal(params.expandSpline, false)
})

test('rejects a string that is not a Pan/Expand preset', () => {
  assert.throws(() => parsePanExpandPreset('P,3,2,0,0,1000'), /Bad Pan\/Expand preset/)
  assert.throws(() => parsePanExpandPreset('P,3,2,0,0,1000,0,2,0,x,1000,0'), /Bad Pan\/Expand preset/)
})
