// Preview and Bypass for the effect dialogs: plays the dialog's settings on the selection in a loop, and plays them
// again when a setting changes.

import type { Channels } from '../../domain/audio.ts'
import type { EffectStep } from '../../domain/settings.ts'
import type { DialogHandle } from '../dialog.ts'

/** How a dialog previews. `main.ts` builds it from the session and the transport. */
export interface PreviewPort {
  /** The selection, or the start of the file, processed with `steps`. None plays it dry. Null when there's no audio. */
  render(steps: readonly EffectStep[]): Promise<Channels | null>
  /** Plays `channels` in a loop, in place of a preview already playing. */
  play(channels: Channels): void
  /** Stops the preview playing, and the one still rendering. */
  stop(): void
}

export interface PreviewTimers {
  set(fn: () => void, ms: number): unknown
  clear(handle: unknown): void
}

/** How long settings must stay unchanged before the preview plays them. */
const SETTLE_MS = 250
const EVENTS = ['input', 'change', 'click', 'pointerup', 'keyup']

const browserTimers: PreviewTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/** What a generic preview renders and plays: a clip of any kind, from a key that names the settings. */
export interface PreviewPlayer<K, C> {
  /** Renders `key`. Null when there's nothing to play. */
  render(key: K): Promise<C | null>
  /** Plays `clip` in a loop, in place of one already playing. */
  play(clip: C): void
  /** Stops the preview playing, and the one still rendering. */
  stop(): void
}

/**
 * Makes the dialog's Preview button play `steps()` and toggle to Stop, and its Bypass box play the audio dry. While it
 * plays, any change in the dialog that changes `steps()` plays the new settings. Closing the dialog stops it.
 */
export function mountPreview(
  h: DialogHandle,
  port: PreviewPort,
  ids: { preview: number; bypass: number },
  steps: () => readonly EffectStep[],
  timers: PreviewTimers = browserTimers,
): () => void {
  return mountPreviewWith(h, port, ids, (bypass) => (bypass ? [] : steps()), timers)
}

/**
 * Preview for any player: the button renders `current(bypass)` and plays it, and while it plays, a change in the
 * dialog that changes the key (compared as JSON) plays the new one. Without a `bypass` id, `bypass` is always false.
 */
export function mountPreviewWith<K, C>(
  h: DialogHandle,
  player: PreviewPlayer<K, C>,
  ids: { preview: number; bypass?: number },
  current: (bypass: boolean) => K,
  timers: PreviewTimers = browserTimers,
): () => void {
  const button = h.control(ids.preview)
  if (!button) return () => {}
  const caption = button.textContent ?? 'Preview'
  let playing = false
  let key = ''
  let run = 0
  let timer: unknown = null

  const now = (): K => current(ids.bypass !== undefined && h.value(ids.bypass) === true)

  async function render() {
    const k = now()
    key = JSON.stringify(k)
    const mine = ++run
    const out = await player.render(k)
    if (mine !== run) return
    if (out) player.play(out)
    else halt()
  }

  function begin() {
    playing = true
    button!.textContent = 'Stop'
    render().catch(halt)
  }

  function halt() {
    if (!playing) return
    playing = false
    run++
    timers.clear(timer)
    timer = null
    button!.textContent = caption
    player.stop()
  }

  h.onCommand(ids.preview, () => (playing ? halt() : begin()))

  const changed = () => {
    if (!playing) return
    timers.clear(timer)
    timer = timers.set(() => {
      timer = null
      if (playing && JSON.stringify(now()) !== key) render().catch(halt)
    }, SETTLE_MS)
  }
  for (const type of EVENTS) h.root.addEventListener(type, changed)
  h.onClose(halt)
  return halt
}
