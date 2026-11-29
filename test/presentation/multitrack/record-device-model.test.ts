import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  RECORD_DEVICE_ID,
  deviceIndex,
  inputFromRadios,
  radiosForInput,
} from '../../../src/presentation/multitrack/record-device-model.ts'

test('radiosForInput turns on the channel and the bits radio of an input', () => {
  assert.deepEqual(radiosForInput({ channel: 'right', bits: 16 }), [RECORD_DEVICE_ID.right, RECORD_DEVICE_ID.bits16])
  assert.deepEqual(radiosForInput({ channel: 'stereo', bits: 32 }), [RECORD_DEVICE_ID.stereo, RECORD_DEVICE_ID.bits32])
})

const on = (ids: number[]) => (id: number) => ids.includes(id)

test('inputFromRadios reads the pressed radios back, stereo and 32 bits when none is on', () => {
  assert.deepEqual(inputFromRadios(on([RECORD_DEVICE_ID.left, RECORD_DEVICE_ID.bits16])), { channel: 'left', bits: 16 })
  assert.deepEqual(inputFromRadios(on([RECORD_DEVICE_ID.right, RECORD_DEVICE_ID.bits32])), {
    channel: 'right',
    bits: 32,
  })
  assert.deepEqual(inputFromRadios(on([])), { channel: 'stereo', bits: 32 })
})

test('deviceIndex finds the chosen device, or the first one for the default', () => {
  const devices = [
    { id: 'a', label: 'Mic A' },
    { id: 'b', label: 'Mic B' },
  ]
  assert.equal(deviceIndex(devices, 'b'), 1)
  assert.equal(deviceIndex(devices, ''), 0)
  assert.equal(deviceIndex(devices, 'gone'), 0)
  assert.equal(deviceIndex([], ''), -1)
})
