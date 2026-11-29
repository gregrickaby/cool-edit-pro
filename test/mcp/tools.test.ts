import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, symlinkSync, readdirSync, lstatSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { callTool, toolList } from '../../mcp/tools.ts'
import { encodeWav, decodeWav } from '../../src/infrastructure/wav.ts'
import { bundleToJson } from '../../src/domain/presets.ts'
import { normalizeDefaults } from '../../src/domain/effects/normalize.ts'

const dir = mkdtempSync(join(tmpdir(), 'cep-mcp-'))
const input = join(dir, 'in.wav')
writeFileSync(
  input,
  new Uint8Array(
    encodeWav({
      format: { sampleRate: 8000, bits: 32, channels: 2 },
      data: [Float32Array.of(0.25, -0.5, 0.125, 0), Float32Array.of(0.1, 0.2, -0.25, 0)],
    }),
  ),
)
const readWav = (p: string) => {
  const b = readFileSync(p)
  return decodeWav(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
}
const text = (r: { content: { text: string }[] }) => r.content[0].text

test('toolList names the four tools with input schemas', () => {
  assert.deepEqual(
    toolList().map((t) => t.name),
    ['list_presets', 'apply_preset', 'normalize', 'info'],
  )
  for (const t of toolList()) assert.equal(t.inputSchema.type, 'object')
})

test('info gives format, length and peak', async () => {
  const r = await callTool('info', { path: input })
  assert.equal(r.isError, undefined)
  const info = JSON.parse(text(r))
  assert.deepEqual(info, {
    sampleRate: 8000,
    bits: 32,
    channels: 2,
    frames: 4,
    seconds: 0.0005,
    peak: 0.5,
    peakDb: -6.02,
  })
})

test('list_presets has the built-in presets and standard favorites', async () => {
  const list = JSON.parse(text(await callTool('list_presets', {})))
  assert.ok(list.presets.some((p: { name: string }) => p.name === 'Rickaby (Gump - Comp)'))
  assert.ok(list.favorites.some((f: { name: string }) => f.name === 'Normalize to -3 dB'))
})

test('normalize sets the peak to the target percent', async () => {
  const out = join(dir, 'norm.wav')
  const r = await callTool('normalize', { input, output: out, percent: 50 })
  assert.equal(r.isError, undefined, text(r))
  const wav = readWav(out)
  assert.equal(wav.format.sampleRate, 8000)
  const peak = Math.max(...wav.data.flatMap((c) => Array.from(c, Math.abs)))
  assert.ok(Math.abs(peak - 0.5) < 1e-6)
})

test('apply_preset runs a standard favorite', async () => {
  const out = join(dir, 'fav.wav')
  const r = await callTool('apply_preset', { input, preset: 'Normalize to -0.1 dB', output: out })
  assert.equal(r.isError, undefined, text(r))
  const peak = Math.max(...readWav(out).data.flatMap((c) => Array.from(c, Math.abs)))
  assert.ok(Math.abs(peak - 0.988) < 1e-6)
})

test('apply_preset runs a built-in FFT preset', async () => {
  const out = join(dir, 'fft.wav')
  const r = await callTool('apply_preset', { input, preset: 'Rickaby (Gump - FFT)', output: out })
  assert.equal(r.isError, undefined, text(r))
  assert.equal(readWav(out).data[0].length, 4)
})

test('apply_preset accepts a bundle file over 16 MB and under the preset file cap', async () => {
  const bundle = join(dir, 'big.json')
  const json = bundleToJson({ presets: [], favorites: [] })
  writeFileSync(bundle, json + ' '.repeat(20 * 1024 * 1024))
  const r = await callTool('list_presets', { bundle })
  assert.equal(r.isError, undefined)
})

test('apply_preset reads a preset from a bundle file', async () => {
  const bundle = join(dir, 'mine.json')
  writeFileSync(
    bundle,
    bundleToJson({
      presets: [{ effect: 'normalize', name: 'Quarter', params: { ...normalizeDefaults, peakFraction: 0.25 } }],
      favorites: [],
    }),
  )
  const out = join(dir, 'bundle.wav')
  const r = await callTool('apply_preset', { input, preset: 'Quarter', output: out, bundle })
  assert.equal(r.isError, undefined, text(r))
  const peak = Math.max(...readWav(out).data.flatMap((c) => Array.from(c, Math.abs)))
  assert.ok(Math.abs(peak - 0.25) < 1e-6)
  const listed = JSON.parse(text(await callTool('list_presets', { bundle })))
  assert.ok(listed.presets.some((p: { name: string }) => p.name === 'Quarter'))
})

test('apply_preset reports an unknown preset', async () => {
  const r = await callTool('apply_preset', { input, preset: 'Nope', output: join(dir, 'x.wav') })
  assert.equal(r.isError, true)
  assert.match(text(r), /Nope/)
})

test('paths must be .wav or .json regular files', async () => {
  const sub = join(dir, 'folder.wav')
  mkdirSync(sub)
  assert.equal((await callTool('info', { path: sub })).isError, true)
  assert.equal((await callTool('info', { path: join(dir, 'missing.wav') })).isError, true)
  const txt = join(dir, 'a.txt')
  writeFileSync(txt, 'x')
  assert.match(text(await callTool('info', { path: txt })), /\.wav/)
  assert.equal((await callTool('normalize', { input, output: join(dir, 'out.txt'), percent: 50 })).isError, true)
  assert.equal(
    (await callTool('apply_preset', { input, preset: 'Fade In', output: join(dir, 'o.wav'), bundle: input })).isError,
    true,
  )
})

test('a symlink to a regular file is read through its target', async () => {
  const link = join(dir, 'link.wav')
  symlinkSync(input, link)
  assert.equal((await callTool('info', { path: link })).isError, undefined)
})

test('bad arguments and unknown tools are errors', async () => {
  assert.equal((await callTool('info', {})).isError, true)
  assert.equal((await callTool('normalize', { input, output: join(dir, 'n.wav'), percent: 0 })).isError, true)
  assert.equal((await callTool('rm', {})).isError, true)
})

test('an output that is the input is replaced whole, with no temp file left beside it', async () => {
  const own = mkdtempSync(join(tmpdir(), 'cep-mcp-inplace-'))
  const file = join(own, 'take.wav')
  writeFileSync(file, readFileSync(input))
  const r = await callTool('normalize', { input: file, output: file, percent: 50 })
  assert.equal(r.isError, undefined)
  assert.deepEqual(readdirSync(own), ['take.wav'])
  const peak = Math.max(...readWav(file).data.flatMap((c) => Array.from(c, Math.abs)))
  assert.ok(Math.abs(peak - 0.5) < 1e-6)
})

test('a symlinked output updates the file it points to and keeps the link', async () => {
  const own = mkdtempSync(join(tmpdir(), 'cep-mcp-link-'))
  const target = join(own, 'real.wav')
  const link = join(own, 'link.wav')
  writeFileSync(target, readFileSync(input))
  symlinkSync(target, link)
  assert.equal((await callTool('normalize', { input, output: link, percent: 50 })).isError, undefined)
  assert.equal(lstatSync(link).isSymbolicLink(), true)
  assert.deepEqual(readdirSync(own).toSorted(), ['link.wav', 'real.wav'])
})
