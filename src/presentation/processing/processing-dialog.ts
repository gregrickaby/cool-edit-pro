// The processing dialog: a small modal window titled with the effect's name, with the percent done, a progress bar,
// and Cancel. It shows only once a run has taken PROCESSING_DELAY_MS.

import { PROCESSING_DELAY_MS, clampFraction, percentText } from './processing-dialog-model.ts'

export interface ProcessingHandle {
  /** Shows the fraction done, 0..1. */
  progress(fraction: number): void
  /** Takes the dialog down, or keeps it from showing. */
  close(): void
}

/** Starts the dialog for the effect named `title`. `cancel` runs when the user presses Cancel or Escape. */
export function openProcessing(title: string, cancel: () => void): ProcessingHandle {
  let fraction = 0
  let parts: { overlay: HTMLElement; text: HTMLElement; bar: HTMLElement } | null = null
  const paint = () => {
    if (!parts) return
    parts.text.textContent = `Processing… ${percentText(fraction)}`
    parts.bar.style.width = `${clampFraction(fraction) * 100}%`
    parts.bar.parentElement?.setAttribute('aria-valuenow', String(Math.floor(clampFraction(fraction) * 100)))
  }
  const show = () => {
    const overlay = el('div', 'dlg-overlay processing-overlay')
    const win = el('div', 'dlg processing')
    win.setAttribute('role', 'dialog')
    win.setAttribute('aria-modal', 'true')
    win.setAttribute('aria-label', title)
    win.tabIndex = -1
    const head = el('div', 'dlg-title')
    head.textContent = title
    const body = el('div', 'processing-body')
    const text = el('div', 'processing-text')
    const track = el('div', 'processing-track sunken')
    track.setAttribute('role', 'progressbar')
    const bar = el('div', 'processing-bar')
    track.append(bar)
    const button = el('button', 'processing-cancel')
    button.textContent = 'Cancel'
    button.addEventListener('click', cancel)
    win.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') cancel()
      // Cancel is the only control, so Tab goes to it, also after a press on the text moved the focus off it.
      if (e.key === 'Tab') {
        e.preventDefault()
        button.focus()
      }
      e.stopPropagation()
    })
    // A press on the dimmed area would take the focus from Cancel.
    overlay.addEventListener('pointerdown', (e) => {
      if (e.target === overlay) e.preventDefault()
    })
    body.append(text, track, button)
    win.append(head, body)
    overlay.append(win)
    document.body.append(overlay)
    parts = { overlay, text, bar }
    paint()
    button.focus()
  }
  const timer = setTimeout(show, PROCESSING_DELAY_MS)
  return {
    progress(f) {
      fraction = f
      paint()
    },
    close() {
      clearTimeout(timer)
      parts?.overlay.remove()
      parts = null
    },
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  return node
}
