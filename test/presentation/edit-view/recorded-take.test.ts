import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { RecordResult } from '../../../src/application/session.ts'
import type { Audio } from '../../../src/domain/audio.ts'
import { showRecordedTake } from '../../../src/presentation/edit-view/recorded-take.ts'

const audio: Audio = { format: { sampleRate: 44100, bits: 32, channels: 1 }, data: [new Float32Array(1)] }

function show(result: RecordResult, openId: string) {
  const log: string[] = []
  showRecordedTake(result, {
    session: { openId },
    fileOpened: () => void log.push('fileOpened'),
    fit: () => void log.push('fit'),
    setStatus: (text) => void log.push(text),
    render: () => void log.push('render'),
  })
  return log
}

const inserted: RecordResult = { kind: 'inserted', lengthSamples: 66150, id: 'a', sampleRate: 44100 }
const filled: RecordResult = { kind: 'filled', name: 'Intro', lengthSamples: 66150, id: 'a', sampleRate: 44100 }
const created: RecordResult = { kind: 'created', name: 'Take 1', id: 'a', audio }
const stored: RecordResult = { kind: 'stored', name: 'Take 1', id: 'a', audio, reason: '“B” isn’t saved.' }

test('an empty result only redraws', () => {
  assert.deepEqual(show({ kind: 'empty' }, 'a'), ['render'])
})

test('an inserted take reports its length at its file’s rate', () => {
  for (const openId of ['a', 'b']) {
    assert.deepEqual(show(inserted, openId), ['Inserted 0:01.500 at the cursor.', 'render'])
  }
})

test('a filled file is fitted to the view only while it is open', () => {
  const status = 'Recorded 0:01.500 into “Intro”.'
  assert.deepEqual(show(filled, 'a'), ['fit', status, 'render'])
  assert.deepEqual(show(filled, 'b'), [status, 'render'])
})

test('a new take resets the view only while it is open', () => {
  assert.deepEqual(show(created, 'a'), ['fileOpened', 'Saved “Take 1”.', 'render'])
  assert.deepEqual(show(created, 'b'), ['Saved “Take 1”.', 'render'])
})

test('a stored take says why it did not open', () => {
  for (const openId of ['a', 'b']) {
    const log = show(stored, openId)
    assert.equal(log.length, 2)
    assert.ok(log[0].startsWith('Saved “Take 1”. '), log[0])
    assert.ok(log[0].includes('“B” isn’t saved.'), log[0])
    assert.equal(log[1], 'render')
  }
})
