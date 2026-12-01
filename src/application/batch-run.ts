// Batch Process: runs one script on many files, one after another. Each file opens as the current wave, the script
// runs on it, and the result is saved under its output name, then the file closes again.

import { errorText } from '../domain/error-text.ts'
import { abortable, type AbortSignalLike } from './ports.ts'
import type { ScriptPlayResult } from './script-player.ts'

/** A file to run on: its name, and the name to save it as, or null when the template gives it none. */
export interface BatchSource {
  name: string
  output: string | null
}

/** What the script did, with the message it stopped with when it failed. */
export type BatchPlayResult = ScriptPlayResult & { reason?: string }

export interface BatchDeps<S extends BatchSource = BatchSource> {
  /** Decodes the source and opens it as the current wave. */
  open(source: S): Promise<void>
  /** Runs the script on the open wave. */
  play(): Promise<BatchPlayResult>
  /** Stops the running script before its next step. */
  stop(): void
  /** Whether a file of this name would be replaced. */
  exists(name: string): Promise<boolean>
  /**
   * Encodes the open wave and writes or downloads it under `name`. Rejects with an AbortError when `signal` aborts the
   * encode. Each save gets a fresh signal, so listeners it adds don't outlive the file.
   */
  save(name: string, signal: AbortSignalLike): Promise<void>
  /** Removes the file `open` made. */
  close(): Promise<void>
  /** Called before each file, with its index from 0. */
  progress(index: number, total: number, name: string): void
}

export interface BatchSummary {
  /** The output names saved. */
  saved: string[]
  /** The sources whose output name already existed. */
  skipped: string[]
  failed: { name: string; reason: string }[]
  /** The sources whose file was processed but couldn't be closed afterwards, so it stays open. */
  unclosed: string[]
}

const NO_NAME = 'The Output Filename Template gives no usable name for this file.'
const SCRIPT_FAILED = 'The script did not finish.'
const SAME_NAME = 'Another file in this batch has the same output name.'

/**
 * Runs the script on each source in turn. A failure is recorded and the batch goes on to the next file, as is a file
 * that couldn't be closed. An abort stops the running script and ends the batch before the next file; the file it stopped
 * in isn't counted.
 */
export async function runBatch<S extends BatchSource>(
  sources: readonly S[],
  deps: BatchDeps<S>,
  signal: AbortSignalLike,
): Promise<BatchSummary> {
  const summary: BatchSummary = { saved: [], skipped: [], failed: [], unclosed: [] }
  let saving: ReturnType<typeof abortable> | null = null
  signal.addEventListener('abort', () => {
    deps.stop()
    saving?.abort()
  })
  const used = new Set<string>()
  for (const [i, source] of sources.entries()) {
    if (signal.aborted) break
    deps.progress(i, sources.length, source.name)
    const fail = (reason: string) => summary.failed.push({ name: source.name, reason })
    const { output } = source
    if (output === null) {
      fail(NO_NAME)
      continue
    }
    const key = output.toLowerCase()
    if (used.has(key)) {
      fail(SAME_NAME)
      continue
    }
    used.add(key)
    try {
      if (await deps.exists(output)) {
        summary.skipped.push(source.name)
        continue
      }
      await deps.open(source)
    } catch (e) {
      fail(errorText(e))
      continue
    }
    try {
      if (signal.aborted) break
      const result = await deps.play()
      if (signal.aborted) break
      if (!result.ok) fail(result.reason ?? SCRIPT_FAILED)
      else {
        saving = abortable()
        try {
          await deps.save(output, saving.signal)
        } finally {
          saving = null
        }
        summary.saved.push(output)
      }
    } catch (e) {
      if (signal.aborted && e instanceof Error && e.name === 'AbortError') break
      fail(errorText(e))
    } finally {
      await deps.close().catch(() => summary.unclosed.push(source.name))
    }
  }
  return summary
}
