// File > Close's prompt: save the file before it's removed, remove it without saving, or keep it open.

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

/** The prompt as a dialog template, in dialog units. */
export function closePromptTemplate(name: string): DialogTemplate {
  const controls: Control[] = [
    ['STATIC', 65535, 10, 8, W - 20, 10, `Save “${name}” before closing?`, VISIBLE_CHILD],
    ['STATIC', 65535, 10, 20, W - 20, 10, 'Closing removes it from this browser.', VISIBLE_CHILD],
    ['PUSH', CLOSE_PROMPT_ID.yes, W - 166, H - 20, 48, 14, '&Yes', DEFAULT_PUSH],
    ['PUSH', CLOSE_PROMPT_ID.no, W - 112, H - 20, 48, 14, '&No', PUSH],
    ['PUSH', CLOSE_PROMPT_ID.cancel, W - 58, H - 20, 48, 14, 'Cancel', PUSH],
  ]
  return { caption: 'Cool Edit Pro', w: W, h: H, style: 0, font: { size: 8, face: 'MS Sans Serif' }, controls }
}

/** Asks whether to save `name` before closing it. Escape, the close box and Cancel all answer 'cancel'. */
export function askBeforeClose(
  name: string,
  open: (t: DialogTemplate) => DialogHandle = (t) => openDialog(t),
): Promise<CloseChoice> {
  return new Promise((resolve) => {
    const h = open(closePromptTemplate(name))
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
