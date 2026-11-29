import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { autoFindClickLevels, type ClickAutoFoundLevels } from '../../../src/domain/effects/click-pop-autofind.ts'
import {
  CLICK_POP_ELIMINATOR_DEFAULTS,
  type ClickPopEliminatorSettings,
} from '../../../src/domain/effects/click-pop-eliminator.ts'

interface AutoFindCase {
  name: string
  sampleRate: number
  inputBase64: string[]
  expected: ClickAutoFoundLevels
  settings?: Partial<ClickPopEliminatorSettings>
  tileFrames?: number
}

const floats = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
}

/** The input repeated end to end up to `frames`, as the generator builds long cases. */
const tile = (x: Float32Array, frames: number) => Float32Array.from({ length: frames }, (_, i) => x[i % x.length])

// Auto Find All Levels (mode 3) of Click/Pop Eliminator, with the default settings and the whole input as the selection.
const cases: AutoFindCase[] = JSON.parse(
  readFileSync(new URL('./click-pop-autofind-cases.json', import.meta.url), 'utf8'),
).cases

for (const c of cases) {
  test(`autoFindClickLevels matches Cool Edit: ${c.name}`, () => {
    const input = c.inputBase64.map(floats).map((x) => (c.tileFrames ? tile(x, c.tileFrames) : x))
    const got = autoFindClickLevels(input, c.sampleRate, { ...CLICK_POP_ELIMINATOR_DEFAULTS, ...c.settings })
    assert.deepEqual(got, c.expected)
  })
}
