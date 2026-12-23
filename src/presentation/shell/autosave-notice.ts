// Tells the user an autosave failed: a dialog the first time, then the status bar until a save works again.

import type { Timers } from '../../application/ports.ts'
import { errorText } from '../../domain/error-text.ts'
import type { Control, DialogTemplate } from '../cool-edit-ui.ts'
import { openDialog } from '../dialog.ts'
import type { DialogHandle } from '../dialog.ts'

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
  timers: Timers
}

const RETRY_MS = 500
const WORKING_AGAIN = 'Autosave is working again. Your work is saved.'

const VISIBLE_CHILD = 0x50000000
const TAB_STOP = 0x00010000
const DEFAULT_PUSH = VISIBLE_CHILD | TAB_STOP | 1
const W = 240
const LINE = 10
const GAP = 4
/** A low estimate of the characters that fit on one line of the text, so none is cut off. */
const LINE_CHARS = 44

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

/** The number of lines `text` wraps to. A word longer than a line takes as many as it needs. */
function lineCount(text: string): number {
  let lines = 1
  let used = 0
  for (const word of text.split(' ')) {
    const next = used ? used + 1 + word.length : word.length
    if (next <= LINE_CHARS) {
      used = next
      continue
    }
    if (used) lines++
    lines += Math.ceil(word.length / LINE_CHARS) - 1
    used = word.length % LINE_CHARS || LINE_CHARS
  }
  return lines
}

/** The dialog for a failed autosave, in dialog units. */
export function autosaveFailureTemplate(what: What, e: unknown): DialogTemplate {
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
    const h = lineCount(text) * LINE
    controls.push(['STATIC', 65535, 10, y, W - 20, h, text, VISIBLE_CHILD])
    y += h + GAP
  }
  const h = y + 24
  controls.push(['PUSH', 1, (W - 48) / 2, h - 20, 48, 14, 'OK', DEFAULT_PUSH])
  return { caption: 'Cool Edit Pro', w: W, h, style: 0, font: { size: 8, face: 'MS Sans Serif' }, controls }
}

/**
 * The `failed` and `saved` callbacks for one autosaver. The first failure opens a dialog, held while `blocked`. Later
 * ones set the status bar until a save works.
 */
export function createAutosaveNotice(deps: AutosaveNoticeDeps): { failed(e: unknown): void; saved(): void } {
  const open = deps.open ?? ((t: DialogTemplate) => openDialog(t))
  let failing = false
  let latest: unknown
  let held: unknown

  const status = () => deps.setStatus(`${TEXT[deps.what].status}: ${cause(latest)}`)

  const show = () => {
    const dialog = open(autosaveFailureTemplate(deps.what, latest))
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
