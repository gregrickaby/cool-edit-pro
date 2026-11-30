// Document Picture-in-Picture plumbing: opens an OS window and moves one element into it. An app addition.

import { copyRootTheme, popOutSize } from './pop-out-model.ts'

/** What a window gives a dialog that draws on its own: the frame clock and the pixel ratio. */
export type FrameHost = Pick<Window, 'requestAnimationFrame' | 'cancelAnimationFrame' | 'devicePixelRatio'>

/** The part of a Picture-in-Picture window the app uses. */
export interface PopOutWindow extends FrameHost {
  readonly document: Document
  /** The window's size, which a resizable dialog fills. */
  readonly innerWidth?: number
  readonly innerHeight?: number
  addEventListener(type: 'pagehide' | 'resize', fn: () => void): void
  removeEventListener(type: 'pagehide' | 'resize', fn: () => void): void
  close(): void
}

/** The part of `window` the app uses. Where `documentPictureInPicture` is missing, nothing pops out. */
export interface PopOutHost {
  readonly documentPictureInPicture?: {
    requestWindow(options: { width: number; height: number }): Promise<PopOutWindow>
  }
}

export interface PopOut {
  readonly window: PopOutWindow
  /** Closes the OS window without running the hide callback. */
  close(): void
}

export function popOutAvailable(host: PopOutHost): boolean {
  return typeof host.documentPictureInPicture?.requestWindow === 'function'
}

/**
 * Opens an OS window as big as `el`, copies the page's style sheets and the root's theme into it and keeps it in step,
 * and moves `el` there. `onHide` runs when the user closes the window. Null where the API is missing.
 */
export async function popOut(
  host: PopOutHost,
  source: Document,
  el: HTMLElement,
  caption: string,
  onHide: () => void,
): Promise<PopOut | null> {
  const api = host.documentPictureInPicture
  if (!api) return null
  const box = el.getBoundingClientRect()
  const pip = await api.requestWindow(popOutSize({ width: box.width, height: box.height }))
  const doc = pip.document
  doc.title = caption
  for (const sheet of source.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')) {
    const link = doc.createElement('link')
    link.rel = 'stylesheet'
    link.href = sheet.href
    doc.head.append(link)
  }
  const sync = () => copyRootTheme(source.documentElement, doc.documentElement)
  sync()
  const Observer = (source.defaultView as { MutationObserver?: typeof MutationObserver } | null)?.MutationObserver
  const observer = Observer ? new Observer(sync) : null
  observer?.observe(source.documentElement, { attributes: true, attributeFilter: ['style', 'data-theme'] })
  doc.body.style.margin = '0'
  doc.body.append(el)
  const hidden = () => {
    pip.removeEventListener('pagehide', hidden)
    observer?.disconnect()
    onHide()
  }
  pip.addEventListener('pagehide', hidden)
  return {
    window: pip,
    close() {
      pip.removeEventListener('pagehide', hidden)
      observer?.disconnect()
      pip.close()
    },
  }
}
