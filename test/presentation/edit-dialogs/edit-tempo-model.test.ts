import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_TEMPO } from '../../../src/domain/tempo.ts'
import {
  atof,
  atoi,
  beatAtEdited,
  changeUnit,
  extractFields,
  formatG,
  hasSelection,
  openingFields,
  readTempo,
  reformatBeatAt,
  resetToCursor,
  type TempoContext,
} from '../../../src/presentation/edit-dialogs/edit-tempo-model.ts'

const ctx: TempoContext = { sampleRate: 48000, selection: { start: 96000, end: 192000 }, cursor: 5 }
const open = (c: TempoContext = ctx, unit: 'beats' | 'bars' = 'beats') => openingFields(DEFAULT_TEMPO, c, unit)

test('%g keeps six digits and drops trailing zeros', () => {
  assert.equal(formatG(120), '120')
  assert.equal(formatG(83.33), '83.33')
  assert.equal(formatG(0.1 + 0.2), '0.3')
  assert.equal(formatG(1234567), '1.23457e+06')
  assert.equal(formatG(0.00001234), '1.234e-05')
  assert.equal(formatG(-2.5), '-2.5')
  assert.equal(formatG(0), '0')
  assert.equal(formatG(100000), '100000')
})

test('atof and atoi read the number at the start and give 0 for none', () => {
  assert.equal(atof(' 12.5abc'), 12.5)
  assert.equal(atof('.5'), 0.5)
  assert.equal(atof('x'), 0)
  assert.equal(atof('1e2'), 100)
  assert.equal(atoi('7.9'), 7)
  assert.equal(atoi('-3'), -3)
  assert.equal(atoi(''), 0)
})

test('the dialog opens with the file tempo, the highlighted beats and the position of the selection start', () => {
  assert.deepEqual(open(), {
    highlighted: '4',
    unit: 'beats',
    beatAt: '2:1.00',
    startMs: '0',
    bpm: '120',
    beatsPerBar: '4',
    beatLength: '4',
    ticks: '16',
  })
  assert.equal(open(ctx, 'bars').highlighted, '1')
})

test('with no selection the dialog reads the cursor and Extract is off', () => {
  const none: TempoContext = { sampleRate: 48000, selection: null, cursor: 24000 }
  assert.equal(hasSelection(none), false)
  assert.equal(hasSelection({ ...none, selection: { start: 5, end: 5 } }), false)
  assert.equal(hasSelection(ctx), true)
  const f = open(none)
  assert.equal(f.highlighted, '0')
  assert.equal(f.beatAt, '1:2.00')
})

test('Extract fits the highlighted beats to the selection and lines a bar up with it', () => {
  const f = { ...open(), highlighted: '8' }
  const out = extractFields(f, ctx)
  assert.equal(out.bpm, '240')
  assert.equal(out.startMs, '0')
  assert.equal(out.beatAt, '3:1.00')
  const bars = extractFields({ ...open(ctx, 'bars'), highlighted: '2' }, ctx)
  assert.equal(bars.bpm, '240')
  const odd = extractFields(
    { ...open(), highlighted: '3', beatsPerBar: '3' },
    { ...ctx, selection: { start: 100000, end: 196000 } },
  )
  assert.equal(odd.bpm, '90')
  assert.equal(odd.startMs, '83.33')
})

test('Extract moves the song start to the bar line before the selection', () => {
  const c: TempoContext = { sampleRate: 48000, selection: { start: 100000, end: 196000 }, cursor: 0 }
  const out = extractFields({ ...open(c), highlighted: '4' }, c)
  assert.equal(out.bpm, '120')
  assert.equal(out.startMs, '83.33')
  assert.equal(out.beatAt, '2:1.00')
})

test('changing the unit converts the count by the beats per bar', () => {
  const f = { ...open(), highlighted: '8' }
  const bars = changeUnit(f, 'bars')
  assert.deepEqual([bars.unit, bars.highlighted], ['bars', '2'])
  const back = changeUnit(bars, 'beats')
  assert.deepEqual([back.unit, back.highlighted], ['beats', '8'])
  assert.equal(changeUnit(f, 'beats'), f)
  assert.equal(changeUnit({ ...f, beatsPerBar: '0' }, 'bars').highlighted, '8')
})

test('editing the tempo shows the same frame at the new tempo', () => {
  assert.equal(reformatBeatAt({ ...open(), bpm: '60' }, ctx).beatAt, '1:3.00')
  assert.equal(reformatBeatAt({ ...open(), startMs: '500' }, ctx).beatAt, '1:4.00')
})

test('Current Beat At sets the song start so the cursor reads it', () => {
  assert.equal(beatAtEdited({ ...open(), beatAt: '1:1' }, ctx).startMs, '2000')
  assert.equal(beatAtEdited({ ...open(), beatAt: 'x' }, ctx).startMs, '0')
  assert.equal(beatAtEdited({ ...open(), beatAt: '3:1' }, ctx).startMs, '-2000')
})

test('Reset 1:1 to Cursor puts bar 1 beat 1 on the cursor and keeps the text 1:1', () => {
  const r = resetToCursor(open(), ctx)
  assert.equal(r.beatAt, '1:1')
  assert.equal(r.startMs, '2000')
  const none: TempoContext = { sampleRate: 44100, selection: null, cursor: 22050 }
  assert.equal(resetToCursor(open(none), none).startMs, '500')
})

test('OK keeps each field held to the dialog limits', () => {
  assert.deepEqual(readTempo(open()), DEFAULT_TEMPO)
  assert.deepEqual(
    readTempo({ ...open(), bpm: '9999', beatsPerBar: '0', beatLength: 'x', ticks: '1', startMs: 'abc' }),
    {
      bpm: 1280,
      beatsPerBar: 1,
      beatLength: 1,
      ticksPerBeat: 2,
      startMs: 0,
    },
  )
  assert.equal(readTempo({ ...open(), bpm: '97.5', beatsPerBar: '3.9' }).beatsPerBar, 3)
  assert.equal(readTempo({ ...open(), bpm: '97.5' }).bpm, 97.5)
})
