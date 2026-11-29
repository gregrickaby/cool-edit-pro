import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  ECHO_FACTORY_PRESETS,
  ECHO_TOO_SHORT,
  applyEcho,
  echoDefaults,
  parseEchoPreset,
  type EchoSettings,
} from '../../../src/domain/effects/echo.ts'

interface ChannelSpec {
  seed: number
  frames: number
  amp: number
}

interface Case {
  name: string
  sampleRate: number
  settings: EchoSettings & { selectionEndFrame?: number; viewEndFrame?: number }
  channelSpecs: ChannelSpec[]
  expectedBase64: string[]
}

// Reference output of Echo. Inputs come from the same xorshift32 generator, so only outputs are stored.
const { cases }: { cases: Case[] } = JSON.parse(readFileSync(new URL('./echo-cases.json', import.meta.url), 'utf8'))

const floats = (b64: string) => {
  const buf = Buffer.from(b64, 'base64')
  return Array.from(new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)))
}

/** xorshift32 noise in 1/32768 steps. Every value is exact in float32. */
function generate(s: ChannelSpec): Float32Array {
  const out = new Float32Array(s.frames)
  let x = s.seed >>> 0
  for (let i = 0; i < s.frames; i++) {
    x = (x ^ (x << 13)) >>> 0
    x = (x ^ (x >>> 17)) >>> 0
    x = (x ^ (x << 5)) >>> 0
    out[i] = (((x >>> 16) - 32768) / 32768) * s.amp
  }
  return out
}

const settingsOf = (s: Case['settings']): EchoSettings => {
  const { selectionEndFrame: _a, viewEndFrame: _b, ...rest } = s
  return rest
}

for (const c of cases) {
  test(`matches Echo: ${c.name}`, () => {
    const data = c.channelSpecs.map(generate)
    const n = data[0].length
    // The host selects [0, selectionEndFrame]; Continue runs on to the view end, cut at the end of the file.
    const selection = (c.settings.selectionEndFrame ?? n - 1) + 1
    const total = c.settings.continueBeyondSelection
      ? Math.max(selection, (c.settings.viewEndFrame ?? 0) + 1)
      : selection
    const run = data.map((ch) => ch.subarray(0, Math.min(total, n)))
    applyEcho(run, settingsOf(c.settings), c.sampleRate, selection)
    assert.deepEqual(
      data.map((ch) => Array.from(ch)),
      c.expectedBase64.map(floats),
    )
  })
}

test('a run shorter than the longest delay is refused and leaves the audio alone', () => {
  const data = [Float32Array.of(0.5, -0.25, 0.125), Float32Array.of(0.25, 0.5, -0.5)]
  const p = { ...echoDefaults, leftDelayMs: 0.01, rightDelayMs: 1 }
  assert.throws(() => applyEcho(data, p, 48000), { message: ECHO_TOO_SHORT })
  assert.deepEqual(
    data.map((ch) => Array.from(ch)),
    [
      [0.5, -0.25, 0.125],
      [0.25, 0.5, -0.5],
    ],
  )
  const mono = [Float32Array.of(0.5, -0.25, 0.125)]
  assert.throws(() => applyEcho(mono, p, 48000), { message: ECHO_TOO_SHORT })
  assert.deepEqual(Array.from(mono[0]), [0.5, -0.25, 0.125])
})

test('Lock leaves the right delay out of the length check', () => {
  const p = { ...echoDefaults, leftDelayMs: 0.01, rightDelayMs: 1, lockLeftRight: true }
  assert.doesNotThrow(() => applyEcho([Float32Array.of(0.5, -0.25, 0.125)], p, 48000))
})

test('a run as long as the longest delay is processed', () => {
  const p = { ...echoDefaults, leftDelayMs: 0.01, rightDelayMs: 0.0625 }
  assert.doesNotThrow(() => applyEcho([new Float32Array(3), new Float32Array(3)], p, 48000))
})

test('empty audio and three channels are left alone', () => {
  const empty = [new Float32Array(0), new Float32Array(0)]
  assert.equal(applyEcho(empty, echoDefaults, 48000), empty)
  const three = [Float32Array.of(0.5, -0.25), Float32Array.of(0.25, 0.5), Float32Array.of(0.125, 0.75)]
  applyEcho(three, { ...echoDefaults, leftDelayMs: 0, rightDelayMs: 0 }, 48000)
  assert.deepEqual(
    three.map((ch) => Array.from(ch)),
    [
      [0.5, -0.25],
      [0.25, 0.5],
      [0.125, 0.75],
    ],
  )
})

test('reads the factory preset strings', () => {
  assert.equal(ECHO_FACTORY_PRESETS.length, 20)
  for (const text of ECHO_FACTORY_PRESETS) parseEchoPreset(text)
  const { name, params } = parseEchoPreset(ECHO_FACTORY_PRESETS[0])
  assert.equal(name, 'Auditorium')
  assert.deepEqual(params, {
    leftDecayPercent: 41,
    leftDelayMs: 98,
    leftInitialPercent: 100,
    rightDecayPercent: 41,
    rightDelayMs: 98,
    rightInitialPercent: 100,
    echoBounce: false,
    lockLeftRight: false,
    continueBeyondSelection: false,
    eqDb: [-0.2, 0, -1.4, -2.8, -5.3, -1.2, -7.2, -1.6],
  })
  const whispers = parseEchoPreset('Stereo Whispers,3,97,380,50,40,1,0,-9.9,-12.5,-15,-15,-15,-15,-15,97,180')
  assert.equal(whispers.params.echoBounce, true)
  assert.equal(whispers.params.rightDelayMs, 180)
  assert.equal(parseEchoPreset(`${ECHO_FACTORY_PRESETS[0]},45,205,1`).params.lockLeftRight, true)
})

test('the presets match the reference cases', () => {
  for (const text of ECHO_FACTORY_PRESETS) {
    const { name, params } = parseEchoPreset(text)
    const c = cases.find((k) => k.name === name || k.name === `${name}, 8 kHz`)
    assert.deepEqual(params, c && settingsOf(c.settings))
  }
})

test('rejects a string that is not an Echo preset', () => {
  assert.throws(() => parseEchoPreset('Tunnel,3,26,60,0,23,60,0'), /Bad Echo preset/)
  assert.throws(() => parseEchoPreset('Small Room,3,50,10,100,100,0,0,0,0,0,x,0,0,0'), /Bad Echo preset/)
  assert.throws(() => parseEchoPreset(',3,50,10,100,100,0,0,0,0,0,0,0,0,0'), /Bad Echo preset/)
  assert.throws(() => parseEchoPreset('Small Room,3,50,10,100,100,0,0,0,0,0,0,0,0,0,45'), /Bad Echo preset/)
})
