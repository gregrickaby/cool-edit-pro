import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { audio, format, ready, settle, transport, worklets } from './transport-fakes.ts'
import type { Transport, TransportOptions } from '../../../src/presentation/edit-view/transport.ts'
import type { LevelSource } from '../../../src/presentation/shell/bars.ts'

/** How many times each worklet node was told to start, oldest node first. */
const starts = () => worklets.nodes.map((n) => n.sent.filter((m) => m === 'start').length)

/** A transport with its audio context open and three mics listed, with the status messages and levels it reports. */
async function setup(t: TestContext, extra: Partial<TransportOptions> = {}) {
  const status: string[] = []
  const levels: [number[], LevelSource][] = []
  const tp = transport({
    status: (text) => void status.push(text),
    level: (peaks, source) => {
      if (source !== 'play') levels.push([peaks, source])
    },
    ...extra,
  })
  audio.inputs = ['a', 'b', 'c']
  const { channels, sampleRate } = format
  t.after(async () => {
    tp.stop()
    await settle()
    Object.assign(format, { channels, sampleRate })
  })
  await ready(tp)
  return { tp, status, levels }
}

async function grant() {
  audio.grant()
  await settle()
}

async function reject(message: string) {
  audio.reject(new Error(message))
  await settle()
}

async function openFirstMic(tp: Transport) {
  const opened = tp.openMic()
  await settle()
  await grant()
  await opened
}

/** Opens the mic, then picks 'b', whose prompt fails. */
async function failToPick(tp: Transport) {
  await openFirstMic(tp)
  tp.setDevice('b')
  await settle()
  await reject('The mic b is busy.')
}

async function pressRecord(tp: Transport) {
  tp.toggleRecord()
  await settle()
}

/** Stops the take, with the worklet answering the stop at once. */
async function finishTake(tp: Transport) {
  worklets.onStop = (node, id) => node.send({ stopped: id })
  tp.stop()
  await settle()
  await settle()
  assert.equal(tp.recording, false)
}

test('Rec after a picked mic fails to open asks for that mic again and records on it', async (t) => {
  const { tp, status } = await setup(t)
  await failToPick(tp)
  assert.ok(status.includes('The mic b is busy.'))

  await pressRecord(tp)
  assert.equal(audio.prompts, 3, 'Rec asks for the mic again')
  assert.equal(audio.asked.at(-1), 'b')
  assert.equal(tp.recording, false)
  assert.deepEqual(starts(), [0])

  await grant()
  assert.equal(tp.recording, true)
  assert.deepEqual(starts(), [0, 1])
})

test('Rec after a picked mic fails to connect asks for the mic again and records on the newest node', async (t) => {
  const { tp, status } = await setup(t)
  await openFirstMic(tp)
  tp.setDevice('b')
  await settle()
  audio.connectThrows = true
  await grant()
  assert.ok(status.includes('The source did not connect.'))

  await pressRecord(tp)
  assert.equal(audio.prompts, 3, 'Rec asks for the mic again')
  await grant()
  assert.equal(tp.recording, true)
  assert.deepEqual(starts(), [...Array<number>(worklets.nodes.length - 1).fill(0), 1])
})

test('a device picked while Rec waits for the mic is used by the next take', async (t) => {
  const { tp } = await setup(t)
  await pressRecord(tp)
  tp.setDevice('b')
  await grant()
  assert.equal(tp.recording, true)
  assert.equal(audio.prompts, 1)
  assert.deepEqual(starts(), [1])
  await finishTake(tp)

  await pressRecord(tp)
  assert.equal(audio.prompts, 2, 'the next take asks for the picked mic')
  assert.equal(audio.asked.at(-1), 'b')
  await grant()
  assert.equal(tp.recording, true)
  assert.deepEqual(starts(), [1, 1])
})

test('a device picked during a take is used by the next take', async (t) => {
  const { tp } = await setup(t)
  await pressRecord(tp)
  await grant()
  tp.setDevice('b')
  await settle()
  assert.equal(tp.recording, true)
  assert.equal(audio.prompts, 1)
  assert.deepEqual(starts(), [1])
  await finishTake(tp)

  await pressRecord(tp)
  assert.equal(audio.prompts, 2, 'the next take asks for the picked mic')
  assert.equal(audio.asked.at(-1), 'b')
  await grant()
  assert.equal(tp.recording, true)
  assert.deepEqual(starts(), [1, 1])
})

test('a Rec whose mic prompt fails records nothing, and the next Rec asks again', async (t) => {
  const { tp, status } = await setup(t)
  await failToPick(tp)

  await pressRecord(tp)
  assert.equal(audio.prompts, 3, 'Rec asks for the mic again')
  await reject('The mic b was unplugged.')
  assert.equal(status.at(-1), 'The mic b was unplugged.')
  assert.equal(tp.recording, false)
  assert.equal(tp.arming, false)
  assert.deepEqual(starts(), [0])

  await pressRecord(tp)
  assert.equal(audio.prompts, 4)
  assert.equal(audio.asked.at(-1), 'b')
  await grant()
  assert.equal(tp.recording, true)
  assert.deepEqual(starts(), [0, 1])
})

test('Stop cancels a Rec that asks again for a mic that failed', async (t) => {
  const { tp } = await setup(t)
  await failToPick(tp)

  await pressRecord(tp)
  assert.equal(audio.prompts, 3, 'Rec asks for the mic again')
  tp.stop()
  await grant()
  assert.equal(tp.recording, false)
  assert.equal(tp.arming, false)
  assert.equal(audio.prompts, 3)
  assert.ok(starts().every((n) => n === 0))
})

test('monitoring moves to the next device picked after one fails to open', async (t) => {
  const { tp, levels } = await setup(t)
  tp.toggleMonitor()
  await settle()
  await grant()
  tp.setDevice('b')
  await settle()
  await reject('The mic b is busy.')

  tp.setDevice('c')
  await settle()
  assert.equal(audio.prompts, 3)
  assert.equal(audio.asked.at(-1), 'c')
  await grant()
  assert.equal(worklets.nodes.length, 2)
  worklets.nodes[1].send({ peaks: [0.5] })
  assert.deepEqual(levels, [[[0.5], 'monitor']])
})

test('Stop cancels a Rec for another format pressed during the monitor open, with one prompt in all', async (t) => {
  const { tp } = await setup(t)
  tp.toggleMonitor()
  await settle()
  format.channels = 2
  await pressRecord(tp)
  tp.stop()
  await grant()
  assert.equal(audio.prompts, 1)
  assert.equal(tp.recording, false)
  assert.equal(tp.arming, false)
  assert.deepEqual(starts(), [0])
})
