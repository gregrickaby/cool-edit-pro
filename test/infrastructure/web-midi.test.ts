import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createWebMidi } from '../../src/infrastructure/web-midi.ts'

const output = (name: string) => ({
  name,
  sent: [] as number[][],
  send(d: number[]) {
    this.sent.push(d)
  },
})

test('without requestMIDIAccess it is unavailable and open rejects', async () => {
  const midi = createWebMidi({})
  assert.equal(midi.available, false)
  await assert.rejects(midi.open(), /no Web MIDI/)
})

test('open gives the first output', async () => {
  const a = output('a')
  const b = output('b')
  const midi = createWebMidi({
    requestMIDIAccess: async () => ({
      outputs: new Map([
        ['1', a],
        ['2', b],
      ]),
    }),
  })
  assert.equal(midi.available, true)
  const out = await midi.open()
  out.send([1, 2])
  assert.deepEqual(a.sent, [[1, 2]])
})

test('open rejects with a readable message when access is refused', async () => {
  const midi = createWebMidi({
    requestMIDIAccess: async () => {
      throw new Error('SecurityError')
    },
  })
  await assert.rejects(midi.open(), /refused/)
})

test('open rejects when there is no output device', async () => {
  const midi = createWebMidi({ requestMIDIAccess: async () => ({ outputs: new Map() }) })
  await assert.rejects(midi.open(), /No MIDI output device/)
})
