import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FakeButton, FakeElement, installFakeDom } from '../fake-dom.ts'
import {
  Transport,
  type PlaySource,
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
 * which `grant` answers.
 */
const audio = { contexts: [] as FakeContext[], release: () => {}, grant: () => {}, prompts: 0 }

class FakeContext {
  state = 'running'
  sampleRate = 48000
  currentTime = 0
  destination = new FakeNode()
  sources: FakeSource[] = []
  gains: FakeGain[] = []
  audioWorklet = {
    addModule: () =>
      new Promise<void>((resolve) => {
        audio.release = resolve
      }),
  }
  constructor() {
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
  createMediaStreamSource = () => new FakeNode()
  createChannelSplitter = () => new FakeNode()
  createAnalyser = () => Object.assign(new FakeNode(), { fftSize: 0, getFloatTimeDomainData() {} })
  resume = async () => {}
  close = () => Promise.reject(new Error('The context is already closed.'))
}
g.AudioContext = FakeContext
g.AudioWorkletNode = class extends FakeNode {
  port = { postMessage() {}, onmessage: null }
}
const stream = { getTracks: () => [], getAudioTracks: () => [{ getSettings: () => ({}) }] }
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    mediaDevices: {
      enumerateDevices: async () => [],
      getUserMedia: () =>
        new Promise((resolve) => {
          audio.prompts++
          const before = audio.grant
          audio.grant = () => {
            before()
            resolve(stream)
          }
        }),
    },
  },
})

/** A session that plays from 0 to 100 under a recording. */
const session: PlaySource = {
  sampleRate: 48000,
  context: () => ({ cursor: 0, selection: null, length: 100, view: { start: 0, end: 100 } }),
  mix: (_start, frames) => [new Float32Array(frames), new Float32Array(frames)],
}

/** The record format, which a test can change to make Rec reopen the mic. */
const format = { channels: 1, sampleRate: 48000 }

const button = () => new FakeButton('button') as unknown as HTMLButtonElement

function transport(): Transport {
  audio.contexts = []
  audio.prompts = 0
  audio.grant = () => {}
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
  }
  return new Transport(options)
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

test('Play pressed twice while the audio starts up plays nothing, as a second press stops it', async () => {
  const t = transport()
  t.togglePlay()
  t.togglePlay()
  audio.release()
  await settle()
  assert.equal(audio.contexts[0].sources.length, 0)
  assert.equal(t.playing, false)
})

test('Stop while the audio starts up cancels the play', async () => {
  const t = transport()
  t.togglePlay()
  t.stop()
  audio.release()
  await settle()
  assert.equal(audio.contexts[0].sources.length, 0)
  assert.equal(t.playing, false)
})

test('another play button while the audio starts up plays only the newest', async () => {
  const t = transport()
  t.togglePlay()
  t.togglePlayLoop()
  audio.release()
  await settle()
  const started = audio.contexts[0].sources.filter((s) => s.started && !s.stopped)
  assert.equal(started.length, 1)
  assert.equal(started[0].loop, true)
  t.stop()
  assert.equal(started[0].stopped, true)
  assert.equal(t.playing, false)
})

test('the playback under a recording replaces a play started while the mic prompt was open', async () => {
  const t = transport()
  t.setSource(session)
  t.togglePlay()
  audio.release()
  await settle()
  t.stop()
  t.toggleRecord()
  await settle()
  t.togglePlay()
  await settle()
  audio.grant()
  await settle()
  const live = audio.contexts[0].gains.filter((n) => n.connected)
  assert.equal(live.length, 1)
  t.stop()
  await settle()
  assert.equal(t.playing, false)
})

/** Opens the audio context, so the next mic prompt is the only wait. */
async function ready(t: Transport) {
  t.togglePlay()
  audio.release()
  await settle()
  t.stop()
}

test('Stop while the mic prompt is open cancels the recording', async () => {
  const t = transport()
  await ready(t)
  t.toggleRecord()
  await settle()
  t.stop()
  audio.grant()
  await settle()
  assert.equal(t.recording, false)
})

test('Rec again while the mic prompt is open cancels the recording, and asks for the mic once', async () => {
  const t = transport()
  await ready(t)
  t.toggleRecord()
  await settle()
  t.toggleRecord()
  audio.grant()
  await settle()
  assert.equal(t.recording, false)
  assert.equal(audio.prompts, 1)
})

test('Rec after a cancelled take waits for the same mic prompt, not a second one', async () => {
  const t = transport()
  await ready(t)
  t.toggleRecord()
  await settle()
  t.stop()
  t.toggleRecord()
  await settle()
  audio.grant()
  await settle()
  assert.equal(audio.prompts, 1)
  assert.equal(t.recording, true)
  t.stop()
})

test('a device picked while Rec reopens the mic for a new format leaves the take that starts alone', async () => {
  const t = transport()
  await ready(t)
  t.toggleMonitor()
  await settle()
  audio.grant()
  await settle()
  format.channels = 2
  t.toggleRecord()
  await settle()
  t.setDevice('other')
  audio.grant()
  await settle()
  assert.equal(t.recording, true)
  assert.equal(audio.prompts, 2)
  t.stop()
})

test('Rec at another sample rate closes the old audio context, and a close that fails is ignored', async () => {
  const t = transport()
  await ready(t)
  const rejections: unknown[] = []
  const onRejection = (e: unknown) => rejections.push(e)
  process.on('unhandledRejection', onRejection)
  format.sampleRate = 44100
  t.toggleRecord()
  await settle()
  await settle()
  process.off('unhandledRejection', onRejection)
  assert.deepEqual(rejections, [])
  assert.equal(audio.contexts.length, 2)
  t.stop()
})
