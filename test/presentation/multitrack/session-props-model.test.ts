import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BUILT_IN_SIGNATURES, DEFAULT_METRONOME } from '../../../src/domain/metronome.ts'
import { DEFAULT_TEMPO } from '../../../src/domain/tempo.ts'
import {
  CUSTOM_SIGNATURE_ID,
  GENERAL_ID,
  METRONOME_ID,
  NOTES_ID,
  SESSION_TABS,
  TEMPO_TAB_ID,
  canDeleteSignature,
  customSignature,
  customSignaturesToJson,
  formatDescription,
  metronomeFromFields,
  offsetFromText,
  offsetText,
  parseCustomSignatures,
  renumberPages,
  sessionFrame,
  sessionId,
  sessionPages,
  signatureFields,
  signatureList,
  withSignature,
} from '../../../src/presentation/multitrack/session-props-model.ts'
import type { DialogTemplate } from '../../../src/presentation/cool-edit-ui.ts'
import { DIALOG_TEMPLATES } from '../../../src/presentation/dialog-templates.ts'

const ctx = { format: 'decimal' as const, customFps: 30, sampleRate: 48000, tempo: DEFAULT_TEMPO }

test('the tabs follow Cool Edit: General, Mixing, Tempo, Metronome, Notes', () => {
  assert.deepEqual(
    SESSION_TABS.map((t) => t.label),
    ['General', 'Mixing', 'Tempo', 'Metronome', 'Notes'],
  )
  assert.equal(sessionFrame().caption, 'Advanced Session Properties')
  for (const t of SESSION_TABS) assert.ok(DIALOG_TEMPLATES[t.page], t.page)
})

test('every id on a page is unique after renumbering, and later tabs move their repeated ids', () => {
  const ids = sessionPages().flatMap((p) => p.controls.map((c) => c[1]).filter((id) => id !== 65535))
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(sessionId('general', GENERAL_ID.offset), 3524)
  assert.equal(sessionId('metronome', METRONOME_ID.volume), 303524)
  assert.equal(sessionId('metronome', METRONOME_ID.noteLen), 303532)
  assert.equal(sessionId('notes', NOTES_ID.text), 403525)
  assert.equal(sessionId('tempo', TEMPO_TAB_ID.bpm), 3525)
})

test('renumberPages leaves unnamed controls alone', () => {
  const page: DialogTemplate = {
    caption: '',
    w: 1,
    h: 1,
    style: 0,
    font: { size: 8, face: 'MS Sans Serif' },
    controls: [['STATIC', 65535, 0, 0, 1, 1, 'x', 0]],
  }
  assert.deepEqual(renumberPages([page, page]).pages[1].controls, page.controls)
})

test('the format note names each time format', () => {
  assert.equal(formatDescription('decimal', 30), 'Decimal\n(hh:mm:ss.ddd)')
  assert.equal(formatDescription('smpte-drop', 30), 'SMPTE Drop (29.97 fps)\n(hh:mm:ss:ff)')
  assert.equal(formatDescription('smpte25', 30), 'SMPTE 25 fps\n(hh:mm:ss:ff)')
  assert.equal(formatDescription('custom', 12), 'SMPTE 12 fps\n(hh:mm:ss:ff)')
  assert.equal(formatDescription('bars', 30), 'Decimal\n(hh:mm:ss.ddd)')
})

test('the SMPTE offset round-trips through its text, and bad text keeps the old value', () => {
  const text = offsetText(3723500, ctx)
  assert.equal(offsetFromText(text, ctx, 0), 3723500)
  assert.equal(offsetFromText('soon', ctx, 42), 42)
  assert.equal(offsetFromText('', ctx, 42), 42)
  const smpte = { ...ctx, format: 'smpte30' as const }
  assert.equal(offsetFromText(offsetText(2000, smpte), smpte, 0), 2000)
})

test('the signature list holds the built-ins, the custom ones, then the session own when unlisted', () => {
  const custom = [{ name: 'Waltz', pattern: '1 3 3', beatsPerBar: 3, noteLen: 4 }]
  assert.equal(signatureList([], DEFAULT_METRONOME).length, BUILT_IN_SIGNATURES.length)
  assert.equal(signatureList(custom, DEFAULT_METRONOME).at(-1)?.name, 'Waltz')
  const own = signatureList(custom, { ...DEFAULT_METRONOME, signature: 'Mine', pattern: '1 2 3', noteLen: 8 })
  assert.deepEqual(own.at(-1), { name: 'Mine', pattern: '1 2 3', beatsPerBar: 3, noteLen: 8 })
  assert.deepEqual(signatureFields(BUILT_IN_SIGNATURES[5]), { pattern: '1 3 3 2 3 3', beats: '6', noteLen: '8' })
})

test('only a custom signature can be deleted', () => {
  const custom = [{ name: 'Waltz', pattern: '1 3 3', beatsPerBar: 3, noteLen: 4 }]
  assert.equal(canDeleteSignature('Waltz', custom), true)
  assert.equal(canDeleteSignature('4/4 time', custom), false)
  assert.equal(canDeleteSignature('Other', custom), false)
})

test('OK reads the metronome fields as Cool Edit does, holding them to their limits', () => {
  const f = {
    enabled: true,
    soundSet: 2,
    outDev: 1,
    volume: '-12.5 dB',
    signature: '3/4 time',
    pattern: '1 3 3',
    noteLen: '8',
  }
  assert.deepEqual(metronomeFromFields(f, DEFAULT_METRONOME), {
    enabled: true,
    soundSet: 2,
    outDev: 1,
    volumeDb: -12.5,
    signature: '3/4 time',
    pattern: '1 3 3',
    noteLen: 8,
  })
  assert.equal(metronomeFromFields({ ...f, noteLen: 'x' }, DEFAULT_METRONOME).noteLen, 4)
  assert.equal(metronomeFromFields({ ...f, volume: '-900' }, DEFAULT_METRONOME).volumeDb, -100)
})

test('Add Custom checks the name, the pattern and the numbers', () => {
  const ok = { name: ' Waltz ', pattern: '1 3 3', beatsPerBar: '3', noteLen: '4' }
  assert.deepEqual(customSignature(ok, []), {
    signature: { name: 'Waltz', pattern: '1 3 3', beatsPerBar: 3, noteLen: 4 },
  })
  const error = (patch: object) => 'error' in customSignature({ ...ok, ...patch }, [])
  assert.ok(error({ name: '' }))
  assert.ok(error({ name: 'a~b' }))
  assert.ok(error({ name: '4/4 TIME' }))
  assert.ok(error({ pattern: '' }))
  assert.ok(error({ pattern: '1 4' }))
  assert.ok(error({ pattern: '   ' }))
  assert.ok(error({ beatsPerBar: '0' }))
  assert.ok(error({ noteLen: '65' }))
  assert.ok(CUSTOM_SIGNATURE_ID.name)
})

test('a custom signature of the same name replaces the old one', () => {
  const a = { name: 'Waltz', pattern: '1 3 3', beatsPerBar: 3, noteLen: 4 }
  assert.deepEqual(withSignature([a], { ...a, pattern: '1 2 3' }), [{ ...a, pattern: '1 2 3' }])
  assert.equal(withSignature([a], { ...a, name: 'Other' }).length, 2)
})

test('custom signatures survive their stored text, and bad entries are dropped', () => {
  const a = { name: 'Waltz', pattern: '1 3 3', beatsPerBar: 3, noteLen: 4 }
  assert.deepEqual(parseCustomSignatures(customSignaturesToJson([a])), [a])
  assert.deepEqual(parseCustomSignatures(null), [])
  assert.deepEqual(parseCustomSignatures('{'), [])
  assert.deepEqual(parseCustomSignatures('{"a":1}'), [])
  assert.deepEqual(parseCustomSignatures(JSON.stringify([a, { name: 5 }, { ...a, pattern: '9' }, null])), [a])
})
