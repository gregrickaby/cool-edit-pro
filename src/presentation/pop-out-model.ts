// Pure logic for moving a modeless window into an OS window: its size, the root theme to copy, and the one-at-a-time rule.

const MIN_POP_OUT_PX = 120

const fit = (n: number) => Math.max(MIN_POP_OUT_PX, Number.isFinite(n) ? Math.ceil(n) : MIN_POP_OUT_PX)

/** The size to ask for: the window's box, rounded up, with a floor so a collapsed box still opens. */
export function popOutSize(box: { width: number; height: number }): { width: number; height: number } {
  return { width: fit(box.width), height: fit(box.height) }
}

/** The custom properties (`--name`) set on a style declaration, as [name, value] pairs in order. */
export function customProperties(style: {
  readonly length: number
  item(index: number): string
  getPropertyValue(name: string): string
}): [string, string][] {
  const out: [string, string][] = []
  for (let i = 0; i < style.length; i++) {
    const name = style.item(i)
    if (name.startsWith('--')) out.push([name, style.getPropertyValue(name)])
  }
  return out
}

interface StyleReader {
  readonly length: number
  item(index: number): string
  getPropertyValue(name: string): string
}

/** The part of a document root `copyRootTheme` reads. */
export interface ThemeRootSource {
  getAttribute(name: string): string | null
  readonly style: StyleReader
}

/** The part of a document root `copyRootTheme` writes. */
export interface ThemeRootTarget {
  setAttribute(name: string, value: string): void
  removeAttribute(name: string): void
  readonly style: StyleReader & {
    setProperty(name: string, value: string): void
    removeProperty(name: string): string | void
  }
}

/** Makes `target`'s `data-theme` and custom properties match `source`'s, removing the ones `source` lacks. */
export function copyRootTheme(source: ThemeRootSource, target: ThemeRootTarget): void {
  const theme = source.getAttribute('data-theme')
  if (theme === null) target.removeAttribute('data-theme')
  else target.setAttribute('data-theme', theme)
  const wanted = customProperties(source.style)
  const keep = new Set(wanted.map(([name]) => name))
  for (const [name] of customProperties(target.style)) {
    if (!keep.has(name)) target.style.removeProperty(name)
  }
  for (const [name, value] of wanted) target.style.setProperty(name, value)
}

export interface PopOutSlot {
  /** Moves the window that is popped out, if any, back in. */
  release(): void
  /** Records `popIn` as the window that is popped out. */
  hold(popIn: () => void): void
  /** Forgets `popIn`, if it is the one held. */
  drop(popIn: () => void): void
  readonly held: boolean
}

/** The browser allows one Picture-in-Picture window, so only one dialog can be popped out. */
export function createPopOutSlot(): PopOutSlot {
  let current: (() => void) | null = null
  return {
    release() {
      const fn = current
      current = null
      fn?.()
    },
    hold(popIn) {
      current = popIn
    },
    drop(popIn) {
      if (current === popIn) current = null
    },
    get held() {
      return current !== null
    },
  }
}
