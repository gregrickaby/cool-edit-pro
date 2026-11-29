// Size rules for a resizable dialog: the smallest body it keeps, and the body that fills a Picture-in-Picture window.

export interface BodySize {
  width: number
  height: number
}

const ok = (v: number, lo: number) => (Number.isFinite(v) ? Math.max(lo, Math.round(v)) : lo)

/** The body size held to its minimum and to whole pixels. */
export function clampBodySize(size: BodySize, min: BodySize): BodySize {
  return { width: ok(size.width, min.width), height: ok(size.height, min.height) }
}

/**
 * The body that fills a window of `inner` pixels, when the frame around the body (title bar, borders, padding) takes
 * `chrome` pixels. It never goes under `min`.
 */
export function popOutBodySize(inner: BodySize, chrome: BodySize, min: BodySize): BodySize {
  return clampBodySize({ width: inner.width - chrome.width, height: inner.height - chrome.height }, min)
}

/** The body size a drag of the grip gives: the size when the drag began plus the pointer's move. */
export function dragBodySize(start: BodySize, dx: number, dy: number, min: BodySize): BodySize {
  return clampBodySize({ width: start.width + dx, height: start.height + dy }, min)
}
