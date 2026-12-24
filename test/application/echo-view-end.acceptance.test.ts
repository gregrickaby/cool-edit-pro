import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Session } from '../../src/application/session.ts'
import { Store } from '../../src/application/store.ts'
import type { AudioFiles, ChainRunner } from '../../src/application/ports.ts'
import type { Audio, SampleFormat } from '../../src/domain/audio.ts'
import { processChain, type Convolver } from '../../src/domain/dsp.ts'
import { echoDefaults } from '../../src/domain/effects/echo.ts'
import { memoryBackend } from '../../src/infrastructure/store.ts'

const SR = 48000
const fmt: SampleFormat = { sampleRate: SR, bits: 32, channels: 1 }
const mono = (...n: number[]): Audio => ({ format: fmt, data: [new Float32Array(n)] })
const input = [0.5, 0.25, -0.5, 0.125, 0.75, 0.5, -0.25]
const echo = { ...echoDefaults, leftDelayMs: 0.02, rightDelayMs: 0.02, continueBeyondSelection: true }
const convolve: Convolver = async (samples) => samples
const runChain: ChainRunner = (data, sampleRate, steps) => processChain(data, sampleRate, steps, convolve)

function setup() {
  let n = 0
  const store = new Store(
    memoryBackend(),
    () => `id-${++n}`,
    () => n,
  )
  const files: AudioFiles = { decode: async () => mono(), download: () => {} }
  const timers = { set: () => 0, clear: () => {} }
  const session = new Session({ store, files, runChain, timers, clock: () => 0, defaultFormat: fmt })
  return { session }
}

async function runEcho(start: number, end: number, viewEnd: number) {
  const { session } = setup()
  await session.create('A', mono(...input))
  session.editor.select(start, end)
  assert.notEqual(await session.runEffect([{ effect: 'echo', params: echo }], { viewEnd }), null)
  assert.equal(session.editor.length, 7)
  assert.deepEqual(session.editor.selection, { start, end })
  const samples = Array.from(session.editor.data[0])
  session.editor.undo()
  assert.deepEqual(Array.from(session.editor.data[0]), input.map(Math.fround))
  return samples
}

test('a fractional view end within the file rounds up to a whole sample', async () => {
  const five = await runEcho(1, 3, 5)
  const six = await runEcho(1, 3, 6)
  assert.notDeepEqual(five, six)
  assert.deepEqual(await runEcho(1, 3, 5.2), six)
  assert.deepEqual(await runEcho(1, 3, 5.5), six)
})

test('a fractional view end inside the last sample runs to the end of the file', async () => {
  const six = await runEcho(1, 3, 6)
  const seven = await runEcho(1, 3, 7)
  assert.notDeepEqual(six, seven)
  assert.deepEqual(await runEcho(1, 3, 6.5), seven)
})

test('a fractional view end just past the selection end rounds up to the next whole sample', async () => {
  const three = await runEcho(1, 3, 3)
  const four = await runEcho(1, 3, 4)
  assert.notDeepEqual(three, four)
  assert.deepEqual(await runEcho(1, 3, 3.2), four)
})

test('a view end before the selection end leaves the audio after the selection untouched', async () => {
  const samples = await runEcho(1, 3, 2.5)
  const dry = input.map(Math.fround)
  assert.deepEqual(
    samples.filter((_, i) => i < 1 || i > 2),
    dry.filter((_, i) => i < 1 || i > 2),
  )
  assert.ok(samples[1] !== dry[1] || samples[2] !== dry[2])
})

test('a selection ending at the last sample has nothing to continue over at a fractional view end', async () => {
  const sixPointFive = await runEcho(5, 7, 6.5)
  const seven = await runEcho(5, 7, 7)
  assert.deepEqual(sixPointFive, seven)
  assert.deepEqual(sixPointFive.slice(0, 5), input.slice(0, 5).map(Math.fround))
})
