// The MCP tools: read a WAV, run the domain's effect chain, and write the result. No shell, no network.
import { randomUUID } from 'node:crypto'
import { readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { errorText } from '../src/domain/error-text.ts'
import { directConvolve } from '../src/domain/convolve.ts'
import { peakOf, processChain } from '../src/domain/dsp.ts'
import { normalizeDefaults } from '../src/domain/effects/normalize.ts'
import {
  builtInBundle,
  factoryPresets,
  parsePresetFile,
  PRESET_FILE_MAX_BYTES,
  standardFavorites,
  type Bundle,
  type Favorite,
  type Preset,
} from '../src/domain/presets.ts'
import type { EffectStep } from '../src/domain/settings.ts'
import type { Audio } from '../src/domain/audio.ts'
import { decodeWav, encodeWav } from '../src/infrastructure/wav.ts'

const MAX_WAV_BYTES = 1024 ** 3
const MAX_JSON_BYTES = PRESET_FILE_MAX_BYTES

export interface Tool {
  name: string
  description: string
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required: string[] }
}

export interface ToolResult {
  content: { type: 'text'; text: string }[]
  isError?: true
}

const str = (description: string) => ({ type: 'string', description })
const bundleArg = str('Optional path to a preset bundle .json file exported from the app.')

const TOOLS: Tool[] = [
  {
    name: 'list_presets',
    description: 'Lists the built-in presets and favorites, plus those in an optional bundle file.',
    inputSchema: { type: 'object', properties: { bundle: bundleArg }, required: [] },
  },
  {
    name: 'apply_preset',
    description: 'Runs a preset or favorite, by name, on a whole WAV file and writes the result as a WAV.',
    inputSchema: {
      type: 'object',
      properties: {
        input: str('Path to the input .wav file.'),
        preset: str('Name of the preset or favorite, as list_presets shows it.'),
        output: str('Path to the output .wav file. It is overwritten.'),
        bundle: bundleArg,
      },
      required: ['input', 'preset', 'output'],
    },
  },
  {
    name: 'normalize',
    description: 'Normalizes a WAV file so its peak is the target percent of full scale, both channels equally.',
    inputSchema: {
      type: 'object',
      properties: {
        input: str('Path to the input .wav file.'),
        output: str('Path to the output .wav file. It is overwritten.'),
        percent: { type: 'number', description: 'Target peak, 0 to 100 (100 is 0 dBFS).' },
      },
      required: ['input', 'output', 'percent'],
    },
  },
  {
    name: 'info',
    description: 'Gives the format, length and peak of a WAV file.',
    inputSchema: { type: 'object', properties: { path: str('Path to the .wav file.') }, required: ['path'] },
  },
]

export function toolList(): Tool[] {
  return TOOLS
}

/** Runs a tool. Failures come back as an error result, never as a throw. */
export async function callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  try {
    const out = await run(name, args)
    return { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] }
  } catch (e) {
    return { content: [{ type: 'text', text: errorText(e) }], isError: true }
  }
}

async function run(name: string, args: Record<string, unknown>): Promise<unknown> {
  if (name === 'list_presets') {
    const { presets, favorites } = await allPresets(optionalString(args, 'bundle'))
    return {
      presets: presets.map((p) => ({ name: p.name, effect: p.effect })),
      favorites: favorites.map((f) => ({ name: f.name, effects: f.steps.map((s) => s.effect) })),
    }
  }
  if (name === 'apply_preset') {
    const wanted = requireString(args, 'preset')
    const { presets, favorites } = await allPresets(optionalString(args, 'bundle'))
    const preset = presets.find((p) => p.name === wanted)
    const favorite = favorites.find((f) => f.name === wanted)
    const steps: EffectStep[] | undefined = preset
      ? [{ effect: preset.effect, params: preset.params } as EffectStep]
      : favorite?.steps
    if (!steps) throw new Error(`No preset or favorite named “${wanted}”.`)
    return processFile(requireString(args, 'input'), requireString(args, 'output'), steps)
  }
  if (name === 'normalize') {
    const percent = args.percent
    if (typeof percent !== 'number' || !Number.isFinite(percent) || percent <= 0 || percent > 100)
      throw new Error('percent must be a number above 0 and up to 100.')
    const step: EffectStep = { effect: 'normalize', params: { ...normalizeDefaults, peakFraction: percent / 100 } }
    return processFile(requireString(args, 'input'), requireString(args, 'output'), [step])
  }
  if (name === 'info') {
    const path = requireString(args, 'path')
    return describe(decodeWav(await readChecked(path, '.wav', MAX_WAV_BYTES)))
  }
  throw new Error(`Unknown tool “${name}”.`)
}

async function allPresets(bundlePath: string | undefined): Promise<Bundle> {
  const own = builtInBundle()
  let extra: Bundle = { presets: [], favorites: [] }
  if (bundlePath !== undefined) {
    const buf = await readChecked(bundlePath, '.json', MAX_JSON_BYTES)
    extra = parsePresetFile(new TextDecoder().decode(buf))
  }
  const presets: Preset[] = [...extra.presets, ...own.presets, ...factoryPresets()]
  const favorites: Favorite[] = [...extra.favorites, ...own.favorites, ...standardFavorites()]
  return { presets, favorites }
}

async function processFile(input: string, output: string, steps: readonly EffectStep[]) {
  const outPath = await checkOutput(output)
  const audio = decodeWav(await readChecked(input, '.wav', MAX_WAV_BYTES))
  const data = await processChain(audio.data, audio.format.sampleRate, steps, directConvolve)
  const result = { format: audio.format, data }
  await writeWhole(outPath, new Uint8Array(encodeWav(result)))
  return { output: outPath, ...describe(result) }
}

function describe(audio: Audio) {
  const { sampleRate, bits, channels } = audio.format
  const frames = audio.data[0]?.length ?? 0
  const peak = Math.max(0, ...audio.data.map(peakOf))
  const peakDb = peak > 0 ? Math.round(20 * Math.log10(peak) * 100) / 100 : null
  return { sampleRate, bits, channels, frames, seconds: frames / sampleRate, peak, peakDb }
}

function requireString(args: Record<string, unknown>, key: string): string {
  const v = args[key]
  if (typeof v !== 'string' || v === '') throw new Error(`${key} must be a non-empty string.`)
  return v
}

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  return args[key] === undefined ? undefined : requireString(args, key)
}

function checkExtension(path: string, ext: '.wav' | '.json'): string {
  const full = resolve(path)
  if (extname(full).toLowerCase() !== ext) throw new Error(`${path} must be a ${ext} file.`)
  return full
}

/** Reads a regular file with this extension, up to `max` bytes. */
async function readChecked(path: string, ext: '.wav' | '.json', max: number): Promise<ArrayBuffer> {
  const full = checkExtension(path, ext)
  const info = await stat(full).catch(() => null)
  if (!info?.isFile()) throw new Error(`${path} isn’t a file.`)
  if (info.size > max) throw new Error(`${path} is larger than ${max} bytes.`)
  const b = await readFile(full)
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}

/**
 * Writes to a temp file beside the target, then renames it over the target, so a failed write never leaves the old
 * file half overwritten, even when the output is the input. A symlinked output updates the file it points to.
 */
async function writeWhole(path: string, bytes: Uint8Array): Promise<void> {
  const target = await realpath(path).catch(() => path)
  const temp = `${target}.${randomUUID()}.tmp`
  try {
    await writeFile(temp, bytes, { flag: 'wx' })
    await rename(temp, target)
  } catch (e) {
    await rm(temp, { force: true })
    throw e
  }
}

/** An output path: a .wav that is either missing or a regular file. */
async function checkOutput(path: string): Promise<string> {
  const full = checkExtension(path, '.wav')
  const info = await stat(full).catch(() => null)
  if (info && !info.isFile()) throw new Error(`${path} isn’t a file.`)
  return full
}
