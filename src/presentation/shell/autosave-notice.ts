// Tells the user an autosave failed: a dialog the first time, then the status bar until a save works again.

import type { Timers } from '../../application/ports.ts'
import { errorText } from '../../domain/error-text.ts'
import type { Control, DialogTemplate } from '../cool-edit-ui.ts'
import { openDialog } from '../dialog.ts'
import type { DialogHandle } from '../dialog.ts'
import { baseUnits } from '../dialog-layout.ts'

type What = 'file' | 'session'

export interface AutosaveNoticeDeps {
  /** What failed: the open file or the multitrack session. */
  what: What
  /** True while a dialog must wait: a recording, a running effect or another modal dialog. */
  blocked: () => boolean
  /** Whether the value is still unsaved, checked before a held dialog opens. */
  pending: () => boolean
  setStatus: (msg: string) => void
  open?: (t: DialogTemplate) => DialogHandle
  /** The width of a text in px, in the dialog font. */
  measure?: Measure
  timers: Timers
}

type Measure = (text: string) => number

/** Whether a dialog must wait: a recording or the microphone opening, a running effect or another modal dialog. */
export function autosaveBlocked(state: {
  recording: boolean
  arming: boolean
  busy: boolean
  modal: boolean
}): boolean {
  return state.recording || state.arming || state.busy || state.modal
}

const RETRY_MS = 500
const WORKING_AGAIN = 'Autosave is working again. Your work is saved.'

const VISIBLE_CHILD = 0x50000000
const TAB_STOP = 0x00010000
const DEFAULT_PUSH = VISIBLE_CHILD | TAB_STOP | 1
const W = 240
const LINE = 10
const GAP = 4
const FONT = { size: 8, face: 'MS Sans Serif' }
const UNITS = baseUnits(FONT)
/** The text column in px, less 2 px so a measured line never wraps on screen. */
const TEXT_PX = ((W - 20) * UNITS.x) / 4 - 2
/** The height of a line of the 11 px dialog font at `.dlg-text`'s line height. */
const TEXT_LINE_PX = 13.2
/** Without a canvas to measure on: wide enough per character that text isn't cut off. */
const estimate: Measure = (text) => text.length * 7.5

const TEXT = {
  file: {
    status: 'Autosave failed',
    unsaved: "Your latest edits to this file aren't saved.",
    keep: 'Use File > Save As to keep a copy on your disk.',
  },
  session: {
    status: 'Session autosave failed',
    unsaved: "Your latest changes to this session aren't saved.",
    keep: 'Use File > Save Session As to keep a copy on your disk.',
  },
} as const

const storageFull = (e: unknown) => (e as { name?: unknown } | null | undefined)?.name === 'QuotaExceededError'

/** Why the save failed, on one line. */
function cause(e: unknown): string {
  return storageFull(e) ? "This browser's storage is full." : errorText(e).replace(/\s+/g, ' ').trim()
}

/** Measures on a canvas in the dialog font, or estimates where there is none. */
function canvasMeasure(): Measure {
  const ctx = globalThis.document?.createElement('canvas').getContext?.('2d')
  if (!ctx) return estimate
  const family = getComputedStyle(document.documentElement).getPropertyValue('--font-dialog')
  ctx.font = `${Math.round((FONT.size * 96) / 72)}px ${family}`
  return (text) => ctx.measureText(text).width
}

/** The number of lines `text` wraps to. A word wider than a line breaks wherever the line is full. */
function lineCount(text: string, measure: Measure): number {
  let lines = 1
  let line = ''
  for (const word of text.split(' ')) {
    const joined = line ? `${line} ${word}` : word
    if (measure(joined) <= TEXT_PX) {
      line = joined
      continue
    }
    if (line) lines++
    line = ''
    for (const char of word) {
      if (line && measure(line + char) > TEXT_PX) {
        lines++
        line = ''
      }
      line += char
    }
  }
  return lines
}

/** The dialog for a failed autosave, in dialog units. */
export function autosaveFailureTemplate(what: What, e: unknown, measure: Measure = estimate): DialogTemplate {
  const lines = [
    TEXT[what].unsaved,
    cause(e),
    TEXT[what].keep,
    ...(storageFull(e) ? ["To free space, delete files you don't need from the Files tab."] : []),
    'The app tries again after your next edit.',
  ]
  const controls: Control[] = []
  let y = 8
  for (const text of lines) {
    // A STATIC one line high doesn't wrap, so only text that needs more lines gets more height.
    const count = lineCount(text, measure)
    // The extra px covers the rounding of dialog units to px.
    const h = count === 1 ? LINE : Math.ceil(((count * TEXT_LINE_PX + 1) * 8) / UNITS.y)
    controls.push(['STATIC', 65535, 10, y, W - 20, h, text, VISIBLE_CHILD])
    y += h + GAP
  }
  const h = y + 24
  controls.push(['PUSH', 1, (W - 48) / 2, h - 20, 48, 14, 'OK', DEFAULT_PUSH])
  return { caption: 'Cool Edit Pro', w: W, h, style: 0, font: FONT, controls }
}

/**
 * The `failed` and `saved` callbacks for one autosaver. The first failure opens a dialog, held while `blocked`. Later
 * ones set the status bar until a save works.
 */
export function createAutosaveNotice(deps: AutosaveNoticeDeps): { failed(e: unknown): void; saved(): void } {
  const open = deps.open ?? ((t: DialogTemplate) => openDialog(t))
  const measure = deps.measure ?? canvasMeasure()
  let failing = false
  let latest: unknown
  let held: unknown

  const status = () => deps.setStatus(`${TEXT[deps.what].status}: ${cause(latest)}`)

  const show = () => {
    const dialog = open(autosaveFailureTemplate(deps.what, latest, measure))
    dialog.onCommand(1, () => dialog.close())
  }

  const hold = () => {
    held = deps.timers.set(() => {
      // Nothing left to save, such as after the file was closed: the next failure is a first one.
      if (!deps.pending()) failing = false
      else if (deps.blocked()) hold()
      else show()
    }, RETRY_MS)
  }

  return {
    failed(e) {
      latest = e
      if (failing) return status()
      failing = true
      if (!deps.blocked()) return show()
      status()
      hold()
    },
    saved() {
      if (!failing) return
      failing = false
      deps.timers.clear(held)
      deps.setStatus(WORKING_AGAIN)
    },
  }
}
