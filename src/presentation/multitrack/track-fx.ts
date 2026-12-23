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
 * isn't held up, and the mix plays a track dry until its render is done. A track whose render fails is left out of date
 * and the others still render. A call while a job runs gets that job, which then tries the failed tracks once more after
 * the rest, so an edit made meanwhile is picked up. A call that finishes without a render isn't kept, so the next call
 * checks the tracks again.
 */
export function createTrackFxRenderer(deps: TrackFxDeps): () => Promise<void> {
  const { multitrack, setStatus } = deps
  let job: Promise<void> | null = null
  let calledAgain = false
  return () => {
    if (job) {
      calledAgain = true
      return job
    }
    calledAgain = false
    let finished = false
    const run = (async () => {
      const failed = new Map<number, string>()
      try {
        for (;;) {
          const stale = multitrack.staleFx()
          const index = stale.find((i) => !failed.has(i))
          if (index === undefined) {
            if (stale.length > 0 && calledAgain) {
              calledAgain = false
              failed.clear()
              continue
            }
            // A failed track that lost its rack during the job is no longer stale, so its failure is dropped.
            if (failed.size > 0) setStatus(outcome([...failed].filter(([i]) => stale.includes(i)).map(([, e]) => e)))
            break
          }
          setStatus(`Background mixing track ${index + 1}...`)
          try {
            await multitrack.renderFx(index, deps.runChain)
          } catch (e) {
            failed.set(index, errorText(e))
          }
          setStatus(outcome([...failed.values()]))
        }
      } catch (e) {
        setStatus(outcome([errorText(e)]))
      } finally {
        finished = true
        job = null
      }
    })()
    if (!finished) job = run
    return run
  }
}

/** The status line after a render: the last of `errors`, or ready when there are none. */
function outcome(errors: string[]): string {
  return errors.length > 0 ? `Background mixing failed: ${errors.at(-1)}` : 'Ready.'
}
