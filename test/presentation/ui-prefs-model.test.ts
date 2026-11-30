import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultUiPrefs, parseUiPrefs, serializeUiPrefs, type UiPrefs } from '../../src/presentation/ui-prefs-model.ts'

const changed: UiPrefs = {
  envelopes: { volume: true, pan: true, edit: true },
  snapping: { blocks: false, rulerCoarse: false, rulerFine: true },
  editChannel: 'left',
  organizerTab: 'effects',
  frequency: { fftSize: 4096, window: 'hamming', referenceDb: -6, linearView: false, view: 3, advanced: true },
  phase: { mode: 'midSide', normalize: true, samples: 2048, spinRate: 55, midSide: true },
  theme: 'dark',
}

test('the theme defaults to classic and keeps only a known id', () => {
  assert.equal(defaultUiPrefs.theme, 'classic')
  assert.equal(parseUiPrefs('{}').theme, 'classic')
  assert.equal(parseUiPrefs('{"theme":"neon"}').theme, 'classic')
  assert.equal(parseUiPrefs('{"theme":7}').theme, 'classic')
  for (const theme of ['classic', 'modern', 'dark'] as const)
    assert.equal(parseUiPrefs(serializeUiPrefs({ ...defaultUiPrefs, theme })).theme, theme)
})

test('missing, empty and malformed text give the defaults', () => {
  for (const text of [null, '', '{', 'null', '[]', '42', '"x"']) assert.deepEqual(parseUiPrefs(text), defaultUiPrefs)
})

test('the defaults keep envelopes off and Snap to Blocks on', () => {
  assert.deepEqual(defaultUiPrefs.envelopes, { volume: false, pan: false, edit: false })
  assert.deepEqual(defaultUiPrefs.snapping, { blocks: true, rulerCoarse: false, rulerFine: false })
})

test('a saved set of choices comes back the same', () => {
  assert.deepEqual(parseUiPrefs(serializeUiPrefs(changed)), changed)
})

test('each bad field falls back alone and the rest is kept', () => {
  const text = JSON.stringify({
    envelopes: { volume: 'yes', pan: true },
    snapping: { blocks: 0 },
    editChannel: 'middle',
    organizerTab: 'effects',
    frequency: { fftSize: 'big', window: 'nope', view: 1.5, advanced: true },
    phase: { mode: 'spiral', samples: null, normalize: true },
  })
  const p = parseUiPrefs(text)
  assert.equal(p.envelopes.volume, false)
  assert.equal(p.envelopes.pan, true)
  assert.equal(p.snapping.blocks, true)
  assert.equal(p.editChannel, 'both')
  assert.equal(p.organizerTab, 'effects')
  assert.equal(p.frequency.fftSize, defaultUiPrefs.frequency.fftSize)
  assert.equal(p.frequency.window, defaultUiPrefs.frequency.window)
  assert.equal(p.frequency.view, 2)
  assert.equal(p.frequency.advanced, true)
  assert.equal(p.phase.mode, 'leftRight')
  assert.equal(p.phase.samples, 512)
  assert.equal(p.phase.normalize, true)
})

test('coarse and fine ruler snapping never load together', () => {
  const p = parseUiPrefs(JSON.stringify({ snapping: { rulerCoarse: true, rulerFine: true } }))
  assert.deepEqual([p.snapping.rulerCoarse, p.snapping.rulerFine], [true, false])
})

test('out of range numbers are held to their limits', () => {
  const p = parseUiPrefs(JSON.stringify({ phase: { samples: 10_000_000, spinRate: -4 }, frequency: { view: 99 } }))
  assert.equal(p.phase.samples, 65536)
  assert.equal(p.phase.spinRate, 1)
  assert.equal(p.frequency.view, 2)
})
