// File > Close's prompt: save the file, or the selected files, before they're removed, remove it without saving, or keep it open.

import type { Control, DialogTemplate } from '../cool-edit-ui.ts'
import { openDialog } from '../dialog.ts'
import type { DialogHandle } from '../dialog.ts'

export const CLOSE_PROMPT_ID = { yes: 6, no: 7, cancel: 2 } as const

export type CloseChoice = 'save' | 'discard' | 'cancel'

const VISIBLE_CHILD = 0x50000000
const TAB_STOP = 0x00010000
const PUSH = VISIBLE_CHILD | TAB_STOP
const DEFAULT_PUSH = PUSH | 1
const W = 220
const H = 62

/** The most file names the prompt for several files lists before "and N more". */
const MAX_NAMES = 5
const LINE = 10

/** The prompt as a dialog template, in dialog units. Several names ask once for all of them. */
export function closePromptTemplate(names: string | readonly string[]): DialogTemplate {
  const list = typeof names === 'string' ? [names] : names
  const lines =
    list.length === 1
      ? [`Save “${list[0]}” before closing?`, 'Closing removes it from this browser.']
      : [
          `Save these ${list.length} files before closing?`,
          ...list.slice(0, MAX_NAMES).map((n) => `“${n}”`),
          ...(list.length > MAX_NAMES ? [`and ${list.length - MAX_NAMES} more`] : []),
          'Closing removes them from this browser.',
        ]
  const h = H + (lines.length - 2) * LINE
  const controls: Control[] = [
    ...lines.map((text, i): Control => ['STATIC', 65535, 10, 8 + i * LINE, W - 20, LINE, text, VISIBLE_CHILD]),
    ['PUSH', CLOSE_PROMPT_ID.yes, W - 166, h - 20, 48, 14, '&Yes', DEFAULT_PUSH],
    ['PUSH', CLOSE_PROMPT_ID.no, W - 112, h - 20, 48, 14, '&No', PUSH],
    ['PUSH', CLOSE_PROMPT_ID.cancel, W - 58, h - 20, 48, 14, 'Cancel', PUSH],
  ]
  return { caption: 'Cool Edit Pro', w: W, h, style: 0, font: { size: 8, face: 'MS Sans Serif' }, controls }
}

/** Asks whether to save `names` before closing them. Escape, the close box and Cancel all answer 'cancel'. */
export function askBeforeClose(
  names: string | readonly string[],
  open: (t: DialogTemplate) => DialogHandle = (t) => openDialog(t),
): Promise<CloseChoice> {
  return new Promise((resolve) => {
    const h = open(closePromptTemplate(names))
    let choice: CloseChoice = 'cancel'
    h.onClose(() => resolve(choice))
    const answer = (c: CloseChoice) => () => {
      choice = c
      h.close('close')
    }
    h.onCommand(CLOSE_PROMPT_ID.yes, answer('save'))
    h.onCommand(CLOSE_PROMPT_ID.no, answer('discard'))
  })
}
