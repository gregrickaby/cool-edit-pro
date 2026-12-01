import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { Audio } from '../../src/domain/audio.ts'
import { encodeFlac } from '../../src/domain/flac.ts'
import { encodeMp3File } from '../../src/domain/mp3.ts'
import { encodeDomain } from '../../src/infrastructure/domain-encode.ts'

const audio: Audio = {
  format: { sampleRate: 44100, bits: 16, channels: 1 },
  data: [Float32Array.from({ length: 4410 }, (_, i) => 0.5 * Math.sin(i / 10))],
}

test('encodeDomain sends each codec to its own encoder', () => {
  assert.deepEqual(encodeDomain(audio, 'flac'), encodeFlac(audio))
  assert.deepEqual(encodeDomain(audio, 'mp3'), encodeMp3File(audio))
})
