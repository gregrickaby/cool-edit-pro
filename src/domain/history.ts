export interface HistoryOptions<T> {
  // Most undo steps kept.
  limit?: number
  // Most bytes kept across all states, when `sizeOf` is given. The current state is always kept.
  maxBytes?: number
  sizeOf?: (state: T) => number
}

// Linear undo/redo stack of steps, such as patches, rather than whole states. Each step is kept until it falls past
// `limit` or the byte budget. Past the byte budget the newest step is always kept; a limit of 0 keeps none.
export class UndoStack<T> {
  #done: T[] = []
  #undone: T[] = []
  #limit: number
  #maxBytes: number
  #sizeOf: (step: T) => number
  #bytes = 0

  constructor(opts: HistoryOptions<T> = {}) {
    this.#limit = opts.limit ?? 50
    this.#maxBytes = opts.maxBytes ?? Infinity
    this.#sizeOf = opts.sizeOf ?? (() => 0)
  }

  /** Bytes held by every step, done and undone, as `sizeOf` counts them. */
  get bytes(): number {
    return this.#bytes
  }

  get canUndo(): boolean {
    return this.#done.length > 0
  }

  get canRedo(): boolean {
    return this.#undone.length > 0
  }

  /** Sets the most undo steps kept, dropping the oldest past it. 0 keeps none. */
  setLimit(limit: number): void {
    this.#limit = Math.max(0, Math.floor(limit))
    this.#trim()
  }

  push(step: T): void {
    for (const s of this.#undone) this.#bytes -= this.#sizeOf(s)
    this.#undone = []
    this.#done.push(step)
    this.#bytes += this.#sizeOf(step)
    this.#trim()
  }

  #trim(): void {
    while (this.#done.length > this.#limit || (this.#bytes > this.#maxBytes && this.#done.length > 1)) {
      this.#bytes -= this.#sizeOf(this.#done.shift()!)
    }
  }

  /** The step to take back, now moved to the redo side. */
  undo(): T | undefined {
    const step = this.#done.pop()
    if (step !== undefined) this.#undone.push(step)
    return step
  }

  /** The step to apply again. */
  redo(): T | undefined {
    const step = this.#undone.pop()
    if (step !== undefined) this.#done.push(step)
    return step
  }

  reset(): void {
    this.#done = []
    this.#undone = []
    this.#bytes = 0
  }
}
