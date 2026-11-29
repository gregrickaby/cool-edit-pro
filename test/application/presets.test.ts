import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PresetLibrary, presetFileName } from '../../src/application/presets.ts'
import {
  BUNDLE_FORMAT,
  builtInBundle,
  factoryPresets,
  standardFavorites,
  parsePresetFile,
  presetToJson,
  type Preset,
} from '../../src/domain/presets.ts'
import { memoryPresetBackend } from '../../src/infrastructure/store.ts'

const norm = (name: string, peakFraction = 0.5): Preset => ({
  effect: 'normalize',
  name,
  params: { peakFraction, equalChannels: true, dcAdjust: false, dcTarget: 0, normalizeTo: true },
})

function setup() {
  let n = 0
  const downloads: { name: string; text: string }[] = []
  const lib = new PresetLibrary(
    memoryPresetBackend(),
    { download: (name, text) => downloads.push({ name, text }) },
    () => `id-${++n}`,
  )
  return { lib, downloads }
}

test('built-in presets come first and are marked built-in', async () => {
  const { lib } = setup()
  await lib.savePreset(norm('Quiet'))
  const list = await lib.presets('normalize')
  assert.deepEqual(
    list.map((p) => [p.name, p.builtIn]),
    [['Quiet', false]],
  )
  const dynamics = await lib.presets('dynamics')
  assert.equal(dynamics[0].name, 'Rickaby (Gump - Comp)')
  assert.equal(dynamics.length, 34)
  assert.ok(dynamics.every((p) => p.builtIn))
})

test('user presets are sorted by name and filtered by effect', async () => {
  const { lib } = setup()
  await lib.savePreset(norm('b'))
  await lib.savePreset(norm('A'))
  await lib.savePreset({ ...builtInBundle().presets[1], name: 'Hard' })
  assert.deepEqual(
    (await lib.presets('normalize')).filter((p) => !p.builtIn).map((p) => p.name),
    ['A', 'b'],
  )
})

test('saving under an existing name replaces that preset', async () => {
  const { lib } = setup()
  const first = await lib.savePreset(norm('Quiet', 0.5))
  const second = await lib.savePreset(norm(' Quiet ', 0.25))
  assert.equal(second.id, first.id)
  const user = (await lib.presets('normalize')).filter((p) => !p.builtIn)
  assert.deepEqual(
    user.map((p) => [p.name, p.params]),
    [['Quiet', { peakFraction: 0.25, equalChannels: true, dcAdjust: false, dcTarget: 0, normalizeTo: true }]],
  )
})

test('saving checks the settings with the file validator', async () => {
  const { lib } = setup()
  await assert.rejects(lib.savePreset(norm('Bad', -0.1)), /peakFraction/)
  await assert.rejects(lib.savePreset(norm('  ')), /name/)
})

test('built-in names and presets are protected', async () => {
  const { lib } = setup()
  await assert.rejects(lib.savePreset({ ...builtInBundle().presets[1] }), /built-in/)
  const [builtIn] = await lib.presets('dynamics')
  await assert.rejects(lib.deletePreset(builtIn.id), /built-in/)
  await assert.rejects(lib.renamePreset(builtIn.id, 'X'), /built-in/)
})

test('rename and delete a user preset', async () => {
  const { lib } = setup()
  const p = await lib.savePreset(norm('Quiet'))
  await lib.savePreset(norm('Loud'))
  await assert.rejects(lib.renamePreset(p.id, 'Loud'), /already/)
  await lib.renamePreset(p.id, 'Soft')
  assert.deepEqual(
    (await lib.presets('normalize')).map((x) => x.name),
    ['Loud', 'Soft'],
  )
  await lib.deletePreset(p.id)
  assert.deepEqual(
    (await lib.presets('normalize')).map((x) => x.name),
    ['Loud'],
  )
})

test('favorites: save, rename and delete', async () => {
  const { lib } = setup()
  const steps = [
    {
      effect: 'normalize' as const,
      params: { peakFraction: 0.9, equalChannels: true, dcAdjust: false, dcTarget: 0, normalizeTo: true },
    },
  ]
  const f = await lib.saveFavorite('Loud', steps)
  assert.deepEqual(
    (await lib.favorites()).filter((x) => !x.builtIn).map((x) => [x.name, x.builtIn]),
    [['Loud', false]],
  )
  await lib.renameFavorite(f.id, 'Louder')
  assert.ok((await lib.favorites()).some((x) => x.name === 'Louder' && !x.builtIn))
  await assert.rejects(lib.saveFavorite('X', []), /steps/)
  await lib.deleteFavorite(f.id)
  assert.ok((await lib.favorites()).every((x) => x.builtIn))
})

test('import adds new presets, skips exact copies, and renames clashes', async () => {
  const { lib } = setup()
  await lib.savePreset(norm('Quiet', 0.5))
  const text = JSON.stringify({
    format: BUNDLE_FORMAT,
    version: 1,
    presets: [norm('Quiet', 0.5), norm('Quiet', 0.3), norm('New'), builtInBundle().presets[1]],
    favorites: [
      { name: 'Chain', steps: [norm('x', 0.1)] },
      { name: 'Chain', steps: [norm('x', 0.1)] },
      { name: 'Chain', steps: [norm('x', 0.2)] },
    ],
  })
  assert.deepEqual(await lib.importText(text), { added: 4, skipped: 3 })
  assert.deepEqual(
    (await lib.presets('normalize')).map((x) => x.name),
    ['New', 'Quiet', 'Quiet (2)'],
  )
  assert.deepEqual(
    (await lib.favorites()).filter((x) => !x.builtIn).map((x) => x.name),
    ['Chain', 'Chain (2)'],
  )
})

test('a bad import adds nothing', async () => {
  const { lib } = setup()
  const text = JSON.stringify({ format: BUNDLE_FORMAT, version: 1, presets: [norm('Good'), norm('Bad', -1)] })
  await assert.rejects(lib.importText(text), /presets\[1\]/)
  assert.equal((await lib.presets('normalize')).length, 0)
})

test('export all downloads every preset and favorite as one bundle', async () => {
  const { lib, downloads } = setup()
  await lib.savePreset(norm('Quiet'))
  await lib.exportAll()
  assert.equal(downloads.length, 1)
  assert.equal(downloads[0].name, 'cool-edit-pro-presets.json')
  const bundle = parsePresetFile(downloads[0].text)
  assert.deepEqual(
    bundle.presets.map((p) => p.name),
    [...builtInBundle().presets.map((p) => p.name), ...factoryPresets().map((p) => p.name), 'Quiet'],
  )
  assert.deepEqual(
    bundle.favorites.map((f) => f.name),
    standardFavorites().map((f) => f.name),
  )
})

test('export one preset downloads a single-preset file', async () => {
  const { lib, downloads } = setup()
  const p = await lib.savePreset(norm('A/B: test'))
  await lib.exportPreset(p.id)
  assert.deepEqual(downloads, [{ name: 'A-B- test.json', text: presetToJson(norm('A/B: test')) }])
  assert.equal(presetFileName('x'), 'x.json')
})

test('stored version 1 FFT presets and favorites come back in Cool Edit units, and corrupt records are skipped', async () => {
  const backend = memoryPresetBackend()
  const v1 = {
    spline: false,
    points: [
      { hz: 0, y: 0.75 },
      { hz: 24000, y: 0.75 },
    ],
  }
  await backend.presets.put('p1', { id: 'p1', effect: 'fft-filter', name: 'Old', params: v1 } as never)
  await backend.presets.put('bad', { id: 'bad', effect: 'fft-filter', name: 'Bad', params: { spline: 1 } } as never)
  await backend.favorites.put('f1', { id: 'f1', name: 'Chain', steps: [{ effect: 'fft-filter', params: v1 }] } as never)
  await backend.favorites.put('fbad', { id: 'fbad', name: 'Bad', steps: [] } as never)
  const lib = new PresetLibrary(backend, { download: () => undefined }, () => 'x')
  const presets = (await lib.presets('fft-filter')).filter((p) => !p.builtIn)
  assert.deepEqual(
    presets.map((p) => p.id),
    ['p1'],
  )
  assert.deepEqual(presets[0].params, {
    mode: 'logarithmic',
    min: -15,
    max: 15,
    fftSize: 4096,
    window: 'blackman',
    logScale: false,
    spline: false,
    points: [
      { x: 0, y: 50 },
      { x: 4096, y: 50 },
    ],
  })
  const favorites = (await lib.favorites()).filter((f) => !f.builtIn)
  assert.deepEqual(
    favorites.map((f) => f.id),
    ['f1'],
  )
  assert.deepEqual(favorites[0].steps[0].params, presets[0].params)
})

test('the Amplify factory presets are built in and can’t be replaced', async () => {
  const { lib } = setup()
  const list = await lib.presets('amplify')
  assert.equal(list.length, 17)
  assert.ok(list.every((p) => p.builtIn))
  assert.equal(list[0].name, 'Fade In')
  await assert.rejects(lib.savePreset({ ...list[0], name: 'Fade In' }), /built-in preset/)
})

test('the factory FFT Filter presets are built in after the Rickaby preset and can’t be replaced', async () => {
  const { lib } = setup()
  const list = await lib.presets('fft-filter')
  assert.equal(list.length, 22)
  assert.ok(list.every((p) => p.builtIn))
  assert.equal(list[0].name, builtInBundle().presets[0].name)
  assert.ok(list.some((p) => p.name === 'OnHold EQ'))
  const onHold = list.find((p) => p.name === 'OnHold EQ')!
  await assert.rejects(lib.savePreset({ ...onHold, name: 'OnHold EQ' }), /built-in preset/)
})
