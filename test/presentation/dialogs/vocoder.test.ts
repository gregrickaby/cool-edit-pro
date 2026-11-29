import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  RESYNTHESIS_WINDOWS,
  VOCODER_PRESETS,
  defaultPair,
  framesFromMs,
  intervalFromWidth,
  intervalMs,
  resynthesisItems,
  setFftSize,
  setOverlays,
  widthPercent,
} from '../../../src/presentation/dialogs/vocoder.ts'
import { vocoderDefaults } from '../../../src/domain/effects/vocoder.ts'

test('the interval shows in whole ms, and an entry in ms is stored in frames', () => {
  assert.equal(intervalMs(512, 44100), 11)
  assert.equal(framesFromMs(11, 44100), 485)
})

test('Window Width is the block span over the FFT size, at most 100 %', () => {
  assert.equal(widthPercent(vocoderDefaults), 37)
  assert.equal(widthPercent({ ...vocoderDefaults, intervalFrames: 4096 }), 100)
  assert.equal(intervalFromWidth(4096, 37, 3), 505)
})

test('the Resynthesis list holds up to 5 windows, below the overlay count', () => {
  assert.deepEqual(resynthesisItems(2), [RESYNTHESIS_WINDOWS[0]])
  assert.equal(resynthesisItems(3).length, 2)
  assert.equal(resynthesisItems(50).length, 5)
})

test('fewer overlays hold the resynthesis window under them, and the interval to fft / overlays', () => {
  const s = setOverlays({ ...vocoderDefaults, resynthesisWindow: 5, overlays: 9 }, 2)
  assert.equal(s.overlays, 2)
  assert.equal(s.resynthesisWindow, 1)
  assert.equal(setOverlays(vocoderDefaults, 500).overlays, 100)
  assert.equal(setOverlays(vocoderDefaults, 100).intervalFrames, 40)
})

test('a new FFT size keeps the interval, or with Window Width keeps the width', () => {
  assert.equal(setFftSize(vocoderDefaults, 8192, false).intervalFrames, 512)
  assert.equal(setFftSize(vocoderDefaults, 8192, true).intervalFrames, intervalFromWidth(8192, 37, 3))
  assert.equal(setFftSize(vocoderDefaults, 128, false).intervalFrames, 42)
})

const w = (id: string) => ({ id, name: id, format: { sampleRate: 44100, channels: 2, bits: 32 } }) as never

test('control is the open file and process the next one', () => {
  assert.deepEqual(defaultPair([w('a'), w('b'), w('c')], 'b'), ['b', 'a'])
  assert.deepEqual(defaultPair([w('a'), w('b')], null), ['a', 'b'])
  assert.equal(defaultPair([w('a')], 'a'), null)
})

test('the factory presets come from the domain', () => {
  assert.equal(VOCODER_PRESETS.length, 5)
  assert.equal(VOCODER_PRESETS[0].name, 'For Male Voice')
  assert.equal(VOCODER_PRESETS[0].params.intervalFrames, 1235)
})
