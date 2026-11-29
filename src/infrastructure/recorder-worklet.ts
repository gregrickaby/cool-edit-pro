// Runs in the AudioWorkletGlobalScope. Sends peak level per channel for every block,
// and the raw samples while recording. Answers { stop: n } with { stopped: n }.

declare class AudioWorkletProcessor {
  readonly port: MessagePort
  constructor(options?: unknown)
}
declare function registerProcessor(name: string, ctor: typeof AudioWorkletProcessor): void

interface RecorderOptions {
  processorOptions?: { channels?: number }
}

class RecorderProcessor extends AudioWorkletProcessor {
  recording = false
  /** Channels to report: 1 or 2. */
  readonly channels: 1 | 2

  constructor(options: RecorderOptions) {
    super()
    this.channels = options.processorOptions?.channels === 1 ? 1 : 2
    this.port.onmessage = (e: MessageEvent) => {
      this.recording = e.data === 'start'
      // Messages keep their order, so this arrives after every block recorded before the stop.
      const stop = (e.data as { stop?: unknown } | null)?.stop
      if (typeof stop === 'number') this.port.postMessage({ stopped: stop })
    }
  }

  process(inputs: Float32Array[][]): boolean {
    const input = inputs[0]
    if (!input?.length) return true
    const out = this.#match(input)
    const peaks = out.map((ch) => {
      let peak = 0
      for (let i = 0; i < ch.length; i++) {
        const a = Math.abs(ch[i])
        if (a > peak) peak = a
      }
      return peak
    })
    this.port.postMessage(this.recording ? { peaks, samples: out.map((c) => c.slice(0)) } : { peaks })
    return true
  }

  /** A mono mic feeds both sides of a stereo format. A stereo mic is averaged for a mono format. */
  #match(input: Float32Array[]): Float32Array[] {
    const [l, r = l] = input
    if (this.channels === 2) return [l, r]
    if (input.length < 2) return [l]
    const mix = new Float32Array(l.length)
    for (let i = 0; i < mix.length; i++) mix[i] = (l[i] + r[i]) / 2
    return [mix]
  }
}

registerProcessor('recorder', RecorderProcessor)
