// A prerendered page runs before the user sees it, and the browser holds its lock requests until then.

/** What `whenActivated` reads of the document. `prerendering` is missing where the browser never prerenders. */
export interface PrerenderDocument {
  readonly prerendering?: boolean
  addEventListener(type: 'prerenderingchange', listener: () => void, options: { once: true }): void
}

/** Calls `run` now, or once a prerendered page is shown. */
export function whenActivated(doc: PrerenderDocument, run: () => void): void {
  if (doc.prerendering) doc.addEventListener('prerenderingchange', run, { once: true })
  else run()
}
