// Transport position math (what a play button plays, where the playhead is, how far a shuttle button moves) and mic error text.

import { errorText } from '../../domain/error-text.ts'

export type PlayMode = 'view' | 'cursor-view' | 'cursor-file' | 'entire'

export interface PlayContext {
  cursor: number
  selection: { start: number; end: number } | null
  length: number
  view: { start: number; end: number }
}

/** The Play, Play to End, and Play Looped menus. */
export const PLAY_MODES: { id: PlayMode; label: string }[] = [
  { id: 'view', label: 'Play View' },
  { id: 'cursor-view', label: 'Play from Cursor to End of View' },
  { id: 'cursor-file', label: 'Play from Cursor to End of File' },
  { id: 'entire', label: 'Play Entire File' },
]

export const LOOP_MODES: { id: PlayMode; label: string }[] = [
  { id: 'view', label: 'Loop View (or Selection)' },
  { id: 'entire', label: 'Loop Entire (or Selection)' },
]

/** The range to play in samples, or null when it's empty. A selection wins when `useSelection` is set. */
export function playRange(
  mode: PlayMode,
  ctx: PlayContext,
  useSelection: boolean,
): { from: number; to: number } | null {
  const { cursor, selection, length, view } = ctx
  let from: number
  let to: number
  if (useSelection && selection) {
    from = selection.start
    to = selection.end
  } else if (mode === 'entire') {
    from = 0
    to = length
  } else if (mode === 'view') {
    from = view.start
    to = view.end
  } else if (mode === 'cursor-view') {
    from = cursor >= view.start && cursor < view.end ? cursor : view.start
    to = view.end
  } else {
    from = selection ? selection.start : cursor >= length ? 0 : cursor
    to = length
  }
  from = Math.max(0, Math.floor(from))
  to = Math.min(length, Math.ceil(to))
  return to > from ? { from, to } : null
}

/**
 * What plays under a recording into the session: the selection, as a punch-in that stops the recording at its end,
 * or else from the cursor to the session's end. Null when nothing is left to play.
 */
export function overdubRange(ctx: PlayContext): { from: number; to: number; punch: boolean } | null {
  if (ctx.selection) return { from: ctx.selection.start, to: ctx.selection.end, punch: true }
  return ctx.cursor < ctx.length ? { from: ctx.cursor, to: ctx.length, punch: false } : null
}

/** The playhead in samples, `elapsedSamples` after playback began at `offsetSamples` into the range [from, to). */
export function playheadAt(
  elapsedSamples: number,
  from: number,
  to: number,
  offsetSamples: number,
  loop: boolean,
): number {
  const span = to - from
  const at = elapsedSamples + offsetSamples
  return from + (loop ? at % span : Math.min(span, at))
}

/** The cursor after one Rewind (`dir` -1) or Fast Forward (`dir` 1) click: a tenth of the view. */
export function shuttleCursor(cursor: number, dir: 1 | -1, viewSamples: number, length: number): number {
  const step = Math.max(1, Math.round(viewSamples / 10))
  return Math.min(length, Math.max(0, cursor + dir * step))
}

/** What Space does: stop playback, a pause or a recording, else start playing. */
export function spaceBarAction(s: { playing: boolean; paused: boolean; recording: boolean }): 'play' | 'stop' {
  return s.playing || s.paused || s.recording ? 'stop' : 'play'
}

/** iOS Safari leaves a context 'suspended' until a tap resumes it, and 'interrupted' after a call or a lock. */
export function needsResume(state: string): boolean {
  return state === 'suspended' || state === 'interrupted'
}

/**
 * The next run of frames to stream from `pos`, at most `maxFrames`, within `from` to `to`. A loop wraps back to
 * `from` at the end; otherwise null once `pos` reaches it. `next` is where the run after it starts.
 */
export function streamChunk(
  pos: number,
  from: number,
  to: number,
  loop: boolean,
  maxFrames: number,
): { start: number; frames: number; next: number } | null {
  if (to <= from) return null
  let start = pos
  if (start >= to) {
    if (!loop) return null
    start = from
  }
  const frames = Math.min(maxFrames, to - start)
  return { start, frames, next: start + frames === to && loop ? from : start + frames }
}

/** The status text for a mic that failed to open, which is never blank. */
export function micErrorText(e: unknown): string {
  const { name } = (e ?? {}) as { name?: string }
  // The device id is the only constraint the mic is asked for that can't be met.
  if (name === 'OverconstrainedError')
    return 'The selected microphone is not connected. Pick another in Options > Device Order.'
  return errorText(e) || name || 'The microphone didn’t open.'
}
