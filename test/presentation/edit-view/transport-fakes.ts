import { FakeButton, FakeElement, installFakeDom } from '../fake-dom.ts'
import {
  Transport,
  type TransportElements,
  type TransportOptions,
} from '../../../src/presentation/edit-view/transport.ts'
import type { Editor } from '../../../src/domain/editor.ts'

installFakeDom()
const g = globalThis as Record<string, unknown>
g.requestAnimationFrame = () => 0
Object.assign(g.window as object, { setTimeout, clearTimeout })

class FakeNode {
  connect(): void {}
  disconnect(): void {}
}

class FakeGain extends FakeNode {
  connected = true
  disconnect(): void {
    this.connected = false
  }
}

class FakeSource extends FakeNode {
  buffer: unknown = null
  loop = false
  onended: (() => void) | null = null
  started = false
  stopped = false
  start(): void {
    this.started = true
  }
  stop(): void {
    this.stopped = true
  }
}

/**
 * The audio contexts made, a hold on the first worklet load, which `release` lets finish, and a hold on the mic prompt,
 * which `grant` answers and `reject` fails. `asked` lists the device id of each prompt ('' for the default), `inputs` the
 * devices listed, `stopped` counts the mic tracks stopped, `tracks` holds each
 * prompt's mic track, and `connectThrows` makes the next mic source fail to connect. `contextThrows` and
 * `moduleRejects` fail the next audio context and worklet load.
 */
export const audio = {
  contexts: [] as FakeContext[],
  release: () => {},
  grant: () => {},
  reject: (_error: Error) => {},
  prompts: 0,
  asked: [] as string[],
  askedChannels: [] as number[],
  inputs: [] as string[],
  connectThrows: false,
  contextThrows: false,
  moduleRejects: false,
  stopped: 0,
  tracks: [] as { readyState: string }[],
}

class FakeContext {
  state = 'running'
  sampleRate: number
  currentTime = 0
  destination = new FakeNode()
  sources: FakeSource[] = []
  gains: FakeGain[] = []
  audioWorklet = {
    addModule: () =>
      new Promise<void>((resolve, reject) => {
        if (audio.moduleRejects) {
          audio.moduleRejects = false
          return reject(new Error('The worklet did not load.'))
        }
        audio.release = resolve
      }),
  }
  constructor(options?: { sampleRate?: number }) {
    if (audio.contextThrows) {
      audio.contextThrows = false
      throw new Error('No audio context.')
    }
    this.sampleRate = options?.sampleRate ?? 48000
    audio.contexts.push(this)
  }
  createBuffer = () => ({ copyToChannel() {} })
  createBufferSource = () => {
    const s = new FakeSource()
    this.sources.push(s)
    return s
  }
  createGain = () => {
    const n = new FakeGain()
    this.gains.push(n)
    return n
  }
  createMediaStreamSource = () =>
    Object.assign(new FakeNode(), {
      connect: () => {
        if (!audio.connectThrows) return
        audio.connectThrows = false
        throw new Error('The source did not connect.')
      },
    })
  createChannelSplitter = () => new FakeNode()
  createAnalyser = () => Object.assign(new FakeNode(), { fftSize: 0, getFloatTimeDomainData() {} })
  resume = async () => {}
  close = () => Promise.reject(new Error('The context is already closed.'))
}
g.AudioContext = FakeContext
/** The worklet nodes made, with the messages each was sent; `onStop` runs when a node is told to stop. */
export const worklets = { nodes: [] as FakeWorklet[], onStop: (_node: FakeWorklet, _id: number) => {} }

export class FakeWorklet extends FakeNode {
  sent: unknown[] = []
  port = {
    postMessage: (message: unknown) => {
      this.sent.push(message)
      if (typeof message === 'object' && message && 'stop' in message) worklets.onStop(this, message.stop as number)
    },
    onmessage: null as ((e: { data: unknown }) => void) | null,
  }
  constructor() {
    super()
    worklets.nodes.push(this)
  }
  send(data: unknown): void {
    this.port.onmessage?.({ data })
  }
}
g.AudioWorkletNode = FakeWorklet
/** A mic stream with one live track of its own. */
function micStream() {
  const track = { readyState: 'live', getSettings: () => ({}), stop: () => void audio.stopped++ }
  audio.tracks.push(track)
  return { getTracks: () => [track], getAudioTracks: () => [track] }
}
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    mediaDevices: {
      enumerateDevices: async () => audio.inputs.map((deviceId) => ({ kind: 'audioinput', deviceId, label: deviceId })),
      getUserMedia: (constraints: { audio: { deviceId?: { exact: string }; channelCount: number } }) =>
        new Promise((resolve, reject) => {
          audio.prompts++
          const stream = micStream()
          audio.asked.push(constraints.audio.deviceId?.exact ?? '')
          audio.askedChannels.push(constraints.audio.channelCount)
          const rejectBefore = audio.reject
          audio.reject = (error) => {
            rejectBefore(error)
            reject(error)
          }
          const before = audio.grant
          audio.grant = () => {
            before()
            resolve(stream)
          }
        }),
    },
  },
})

/** The record format, which a test can change to make Rec reopen the mic. */
export const format = { channels: 1, sampleRate: 48000 }

const button = () => new FakeButton('button') as unknown as HTMLButtonElement

export function transport(extra: Partial<TransportOptions> = {}): Transport {
  worklets.nodes = []
  worklets.onStop = () => {}
  audio.contexts = []
  audio.prompts = 0
  audio.grant = () => {}
  audio.reject = () => {}
  audio.asked = []
  audio.askedChannels = []
  audio.inputs = []
  audio.contextThrows = false
  audio.moduleRejects = false
  audio.connectThrows = false
  audio.stopped = 0
  audio.tracks = []
  format.channels = 1
  format.sampleRate = 48000
  const elements: TransportElements = {
    rec: button(),
    play: button(),
    pause: button(),
    playEnd: button(),
    playLoop: button(),
    time: new FakeElement('span') as unknown as HTMLElement,
  }
  const editor = {
    cursor: 0,
    selection: null,
    length: 100,
    format: { sampleRate: 48000, channels: 1, bitDepth: 16 },
    data: [new Float32Array(100)],
  } as unknown as Editor
  const options: TransportOptions = {
    elements,
    editor,
    recordFormat: () => ({ sampleRate: format.sampleRate, channels: format.channels, bitDepth: 16 }) as never,
    workletUrl: 'worklet.js',
    status: () => {},
    recorded: async () => {},
    view: () => ({ start: 0, end: 100 }),
    level: () => {},
    render: () => {},
    frame: () => {},
    ...extra,
  }
  return new Transport(options)
}

export const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/** Opens the audio context, so the next mic prompt is the only wait. */
export async function ready(t: Transport) {
  t.togglePlay()
  audio.release()
  await settle()
  t.stop()
}
