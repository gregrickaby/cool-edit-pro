// The screen a tab shows while it doesn't hold the app, or is handing it over.

import type { RefusalReason, TabState } from '../application/one-tab.ts'

export interface TabScreenView {
  /** The heading, where it isn't the page's own. */
  title?: string
  text: string
  /** `waiting`: shown but does nothing until the request ends. */
  button: 'ready' | 'waiting' | 'hidden'
}

const REFUSED: Record<Exclude<RefusalReason, 'save-failed'>, string> = {
  recording: 'The other tab is recording. Stop the recording there, then click Use Here again.',
  busy: 'The other tab is still working on something, or has a recorded script to add or clear. Finish it there, then click Use Here again.',
  starting: 'The other tab is still starting. Wait a moment, then click Use Here again.',
  moving: 'The app is already moving to another tab.',
}

/** What the screen says in `state`, or null when the screen is closed. */
export function tabScreenView(state: TabState): TabScreenView | null {
  switch (state.kind) {
    case 'opening':
    case 'active':
      return null
    case 'elsewhere':
      return {
        text: 'Only one tab can work at a time. Use Here saves the work in the other tab and moves the app to this one. The undo history and the clipboard are lost.',
        button: 'ready',
      }
    case 'asking':
      return { text: 'Asking the other tab…', button: 'waiting' }
    case 'saving':
      return { text: 'Saving in the other tab…', button: 'waiting' }
    case 'slow':
      return {
        text: "The other tab is taking a long time to save. The app moves here when it finishes. Click Use Here to ask again, or close the other tab, which loses what it hasn't saved.",
        button: 'ready',
      }
    case 'loading':
      return { text: 'Opening the app here…', button: 'waiting' }
    case 'failed':
      return {
        title: 'Cool Edit Pro couldn’t load',
        text: `Reload the page to try again. ${state.detail ?? ''}`.trim(),
        button: 'hidden',
      }
    case 'refused': {
      if (state.reason !== 'save-failed') return { text: REFUSED[state.reason], button: 'ready' }
      const why = "The other tab couldn't save its work, so the app stays there."
      return { text: state.detail ? `${why} ${state.detail}` : why, button: 'ready' }
    }
    case 'no-answer':
      return {
        text: "The other tab didn't answer. If it has a message open, answer it, then click Use Here again. If that doesn't help, close the other tab and click Use Here again.",
        button: 'ready',
      }
    case 'leaving':
      return { text: 'Moving the app to another tab…', button: 'hidden' }
  }
}

/** Wires the screen's dialog and returns the function that shows a state on it. */
export function createTabScreen(doc: Document, useHere: () => void): (state: TabState) => void {
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => doc.getElementById(id) as T
  const dialog = $<HTMLDialogElement>('tab-screen')
  const status = $('tab-screen-status')
  const button = $<HTMLButtonElement>('tab-screen-use')
  const heading = $('tab-screen-title')
  const elsewhereTitle = heading.textContent
  let needed = false

  button.addEventListener('click', () => {
    if (button.getAttribute('aria-disabled') !== 'true') useHere()
  })
  // Escape must not close the screen, also in browsers without `closedby`, or that close on a second Escape anyway.
  dialog.addEventListener('cancel', (e) => e.preventDefault())
  dialog.addEventListener('close', () => {
    if (needed && !dialog.open) dialog.showModal()
  })

  return (state) => {
    const view = tabScreenView(state)
    needed = view !== null
    if (!view) {
      if (dialog.open) dialog.close()
      return
    }
    heading.textContent = view.title ?? elsewhereTitle
    status.textContent = view.text
    button.hidden = view.button === 'hidden'
    button.setAttribute('aria-disabled', String(view.button === 'waiting'))
    // The body stays hidden while the app boots.
    doc.documentElement.classList.remove('booting')
    if (!dialog.open) dialog.showModal()
  }
}
