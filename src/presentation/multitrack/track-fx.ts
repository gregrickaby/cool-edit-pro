// Background mixing: renders each Multitrack track whose effects rack output is out of date.
// main.ts builds it with the session and a worker chain runner of its own.

import type { Multitrack } from '../../application/multitrack.ts'
import type { Channels } from '../../domain/audio.ts'
import { errorText } from '../../domain/error-text.ts'
import type { EffectStep } from '../../domain/settings.ts'

export interface TrackFxDeps {
  multitrack: Pick<Multitrack, 'staleFx' | 'renderFx'>
  runChain: (data: Channels, sampleRate: number, steps: EffectStep[]) => Promise<Channels>
  setStatus: (text: string) => void
}

/**
 * Returns the background mixing job. It renders the stale tracks one at a time, so an effect running in the Edit View
 * isn't held up, and the mix plays a track dry until its render is done. A call while a render runs gets that render,
 * which goes on until no track is out of date. A call that finishes without a render isn't kept, so the next call checks
 * the tracks again.
 */
export function createTrackFxRenderer(deps: TrackFxDeps): () => Promise<void> {
  const { multitrack, setStatus } = deps
  let job: Promise<void> | null = null
  return () => {
    if (job) return job
    let finished = false
    const run = (async () => {
      try {
        for (let stale = multitrack.staleFx(); stale.length > 0; stale = multitrack.staleFx()) {
          setStatus(`Background mixing track ${stale[0] + 1}...`)
          await multitrack.renderFx(stale[0], deps.runChain)
          setStatus('Ready.')
        }
      } catch (e) {
        setStatus(`Background mixing failed: ${errorText(e)}`)
      } finally {
        finished = true
        job = null
      }
    })()
    if (!finished) job = run
    return run
  }
}
