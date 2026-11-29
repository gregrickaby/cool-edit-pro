// The busy cursor: an hourglass over the whole page while an effect or a preview is processing. Processing can block
// the page, so the cursor is set and painted before the work starts.

export interface BusyRoot {
  classList: { toggle(name: string, on: boolean): void }
}

/** Waits until the browser has painted, or 50 ms when it doesn't paint (a hidden tab). */
export function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    const fallback = setTimeout(resolve, 50)
    requestAnimationFrame(() =>
      setTimeout(() => {
        clearTimeout(fallback)
        resolve()
      }, 0),
    )
  })
}

/**
 * Returns a wrapper that puts the `busy` class on `root` (the hourglass in `styles.css`), waits for `paint`, runs the
 * work, and takes the class off when no wrapped work is left running.
 */
export function createBusy(root: BusyRoot, paint: () => Promise<void> = nextPaint) {
  let running = 0
  return async function busy<T>(work: () => Promise<T>): Promise<T> {
    if (running++ === 0) root.classList.toggle('busy', true)
    try {
      await paint()
      return await work()
    } finally {
      if (--running === 0) root.classList.toggle('busy', false)
    }
  }
}
