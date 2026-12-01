// The view logic of Batch Process (Cool Edit's dialog 131): its control ids, the source list, which buttons are
// enabled, the output formats, the Format Options rows and the status line at the end of a run.

import type { AudioCodec } from '../../application/audio-codec.ts'
import type { BatchSummary } from '../../application/batch-run.ts'
import type { SampleFormat } from '../../domain/audio.ts'
import { describeFormat } from '../edit-dialogs/convert-type-model.ts'

export const BATCH_ID = {
  script: 230,
  list: 3065,
  add: 3088,
  remove: 2020,
  folder: 1020,
  browse: 2040,
  template: 3524,
  format: 3089,
  options: 3339,
  changeOptions: 3126,
  scan: 3127,
  disableUndo: 3037,
  overwrite: 3036,
  openRaw: 2043,
  help: 222,
  close: 2,
  begin: 1,
  hint: 3097,
} as const

/** The app has no per-format options, keeps no undo for a file it closes, and doesn't open raw PCM. */
export const BATCH_ALWAYS_DISABLED = [BATCH_ID.changeOptions, BATCH_ID.disableUndo, BATCH_ID.openRaw]

export const BATCH_MAX_FILES = 1000
export const BATCH_AUDIO_ACCEPT = 'audio/*,.wav,.mp3,.ogg,.opus,.m4a,.aac,.flac,.aif,.aiff'
export const DOWNLOADS_TEXT = 'Downloads'

/** An output format: its combo label, its file extension, and its encoder, or null for WAV. */
export interface BatchFormat {
  label: string
  ext: string
  codec: AudioCodec | null
}

const WAV: BatchFormat = { label: 'Windows PCM (*.wav)', ext: 'wav', codec: null }
const ENCODED: readonly BatchFormat[] = [
  { label: 'Ogg Opus (*.opus)', ext: 'opus', codec: 'opus' },
  { label: 'M4A AAC (*.m4a)', ext: 'm4a', codec: 'aac' },
  { label: 'FLAC (*.flac)', ext: 'flac', codec: 'flac' },
  { label: 'MP3 (*.mp3)', ext: 'mp3', codec: 'mp3' },
]

/** The Output Format choices: WAV, then each encoded format the browser can encode. */
export function batchFormats(supported: readonly AudioCodec[]): BatchFormat[] {
  return [WAV, ...ENCODED.filter((f) => f.codec !== null && supported.includes(f.codec))]
}

export function scriptLineText(title: string): string {
  return `The script “${title}” runs on each file in the list.`
}

export function sourceRows(files: readonly { name: string }[]): string[] {
  return files.map((f) => f.name)
}

/** The list with `picked` added after it, as many as fit under `max`, and how many didn't fit. */
export function addSources<T>(
  current: readonly T[],
  picked: readonly T[],
  max = BATCH_MAX_FILES,
): { files: T[]; dropped: number } {
  const room = Math.max(0, max - current.length)
  return { files: [...current, ...picked.slice(0, room)], dropped: Math.max(0, picked.length - room) }
}

export function capText(dropped: number, max = BATCH_MAX_FILES): string {
  return `The list holds ${max} files at most, so ${dropped} ${dropped === 1 ? 'was' : 'were'} not added.`
}

/** The list without the rows at `selected`. */
export function removeRows<T>(files: readonly T[], selected: readonly number[]): T[] {
  const drop = new Set(selected)
  return files.filter((_, i) => !drop.has(i))
}

export interface BatchState {
  /** How many files the list holds. */
  files: number
  selectedRows: number
  /** Whether the browser can write to a folder. */
  folders: boolean
  folderPicked: boolean
}

export interface BatchEnabled {
  begin: boolean
  remove: boolean
  scan: boolean
  browse: boolean
}

export function batchEnabled(s: BatchState): BatchEnabled {
  return {
    begin: s.files > 0 && (s.folderPicked || !s.folders),
    remove: s.selectedRows > 0,
    scan: s.files > 0,
    browse: s.folders,
  }
}

/** The Folder field: the picked folder's name, or Downloads where each file downloads instead. */
export function folderText(folderName: string | null, folders: boolean): string {
  return folders ? (folderName ?? '') : DOWNLOADS_TEXT
}

/** One source as Scan List read it: its format, or null when it couldn't be decoded. */
export interface ScanResult {
  name: string
  format: SampleFormat | null
}

/** The Format Options rows: each source format once, in the order first seen, with its count, then each failure. */
export function formatRows(results: readonly ScanResult[]): string[] {
  const counts = new Map<string, number>()
  const failed: string[] = []
  for (const r of results) {
    if (r.format === null) failed.push(`Can’t read ${r.name}`)
    else {
      const key = describeFormat(r.format)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  const rows = [...counts].map(([key, n]) => `${key}: ${n} ${n === 1 ? 'file' : 'files'}`)
  return [...rows, ...failed]
}

const NAMED_FAILURES = 3

/** The first three of `items` and a count of the rest. */
function nameSome(items: string[]): string {
  const named = items.slice(0, NAMED_FAILURES)
  const rest = items.length - named.length
  if (rest > 0) named.push(`and ${rest} more`)
  return named.join('; ')
}

/** The status line after a run. */
export function batchStatus(summary: BatchSummary, cancelled: boolean): string {
  const { saved, skipped, failed, unclosed } = summary
  const head = `Batch ${cancelled ? 'cancelled' : 'done'}: ${saved.length} saved, ${skipped.length} skipped, ${failed.length} failed`
  const open = unclosed.length > 0 ? ` ${unclosed.length} left open: ${nameSome(unclosed)}.` : ''
  if (failed.length === 0) return `${head}.${open}`
  return `${head} (${nameSome(failed.map((f) => `${f.name}: ${f.reason.replace(/\.$/, '')}`))}).${open}`
}
