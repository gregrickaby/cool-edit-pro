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
  sampleRate: number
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
  constructor(options?: { sampleRate?: number }) {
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
  createMediaStreamSource = () => new FakeNode()
  createChannelSplitter = () => new FakeNode()
  createAnalyser = () => Object.assign(new FakeNode(), { fftSize: 0, getFloatTimeDomainData() {} })
  resume = async () => {}
  close = () => Promise.reject(new Error('The context is already closed.'))
}
g.AudioContext = FakeContext
/** The worklet nodes made, with the messages each was sent; `onStop` runs when a node is told to stop. */
const worklets = { nodes: [] as FakeWorklet[], onStop: (_node: FakeWorklet, _id: number) => {} }

class FakeWorklet extends FakeNode {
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

function transport(extra: Partial<TransportOptions> = {}): Transport {
  worklets.nodes = []
  worklets.onStop = () => {}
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
    frame: () => {},
    ...extra,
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

/** Turns monitoring on for a mono mic, then presses Rec for stereo while that prompt is still open. */
async function recordStereoWhileMonoOpens(t: Transport) {
  await ready(t)
  t.toggleMonitor()
  await settle()
  format.channels = 2
  t.toggleRecord()
  await settle()
  audio.grant()
  await settle()
}

test('Rec during a mic open for another format opens the mic again, and records in the new format', async () => {
  const { log, options } = liveLog()
  const t = transport(options)
  await recordStereoWhileMonoOpens(t)
  assert.equal(t.recording, false)
  assert.equal(t.arming, true)
  audio.grant()
  await settle()
  assert.equal(audio.prompts, 2)
  assert.equal(t.recording, true)
  assert.deepEqual(
    log.filter((l) => l.startsWith('start')),
    ['start 2 new'],
  )
  t.stop()
})

test('Stop while the mic opens a second time cancels the recording', async () => {
  const t = transport()
  await recordStereoWhileMonoOpens(t)
  t.stop()
  audio.grant()
  await settle()
  assert.equal(audio.prompts, 2)
  assert.equal(t.recording, false)
  assert.equal(t.arming, false)
})

/** Opens the mic by monitoring, picks another device, then presses Rec while that device is still opening. */
async function recordWhilePickedDeviceOpens(t: Transport) {
  await ready(t)
  t.toggleMonitor()
  await settle()
  audio.grant()
  await settle()
  t.setDevice('other')
  await settle()
  t.toggleRecord()
  await settle()
}

/** Picks another device and presses Rec while the monitoring open is in flight, then answers that first prompt. */
async function recordWithPickQueuedBehindMonitor(t: Transport) {
  await ready(t)
  t.toggleMonitor()
  await settle()
  t.setDevice('other')
  t.toggleRecord()
  await settle()
  audio.grant()
  await settle()
}

const started = () => worklets.nodes.map((n) => n.sent.includes('start'))

for (const [name, press] of [
  ['while a picked device opens', recordWhilePickedDeviceOpens],
  ['with a device picked during the monitor open', recordWithPickQueuedBehindMonitor],
] as const) {
  test(`Rec ${name} records on the new mic`, async () => {
    const t = transport()
    await press(t)
    assert.equal(t.recording, false)
    audio.grant()
    await settle()
    assert.equal(audio.prompts, 2)
    assert.equal(t.recording, true)
    assert.deepEqual(started(), [false, true])
    t.stop()
  })

  test(`Stop cancels a Rec pressed ${name}`, async () => {
    const t = transport()
    await press(t)
    t.stop()
    audio.grant()
    await settle()
    assert.equal(t.recording, false)
    assert.equal(t.arming, false)
    assert.deepEqual(started(), [false, false])
  })
}

test('Stop during the monitor open cancels a Rec with a device picked behind it', async () => {
  const t = transport()
  await ready(t)
  t.toggleMonitor()
  await settle()
  t.setDevice('other')
  t.toggleRecord()
  await settle()
  t.stop()
  audio.grant()
  await settle()
  audio.grant()
  await settle()
  assert.equal(t.recording, false)
  assert.equal(t.arming, false)
})

test('Rec during a monitor open in the record format asks for the mic once', async () => {
  const t = transport()
  await ready(t)
  t.toggleMonitor()
  await settle()
  t.toggleRecord()
  await settle()
  audio.grant()
  await settle()
  assert.equal(audio.prompts, 1)
  assert.equal(t.recording, true)
  t.stop()
})

test('Rec during a mic open at another sample rate records nothing until it is pressed again', async () => {
  const status: string[] = []
  const t = transport({ status: (text) => void status.push(text) })
  await ready(t)
  t.toggleMonitor()
  await settle()
  format.sampleRate = 22050
  t.toggleRecord()
  await settle()
  audio.grant()
  await settle()
  assert.equal(t.recording, false)
  assert.equal(t.arming, false)
  assert.equal(audio.prompts, 1)
  assert.equal(status.at(-1), 'The mic opened at another sample rate. Press Record again.')

  t.toggleRecord()
  await settle()
  audio.release()
  await settle()
  audio.grant()
  await settle()
  assert.equal(t.recording, true)
  assert.equal(audio.prompts, 2)
  assert.equal(audio.contexts.at(-1)?.sampleRate, 22050)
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

/** A live hook that logs each call, with `renders` interleaved by the transport's own render calls. */
function liveLog() {
  const log: string[] = []
  const blocks: Float32Array[][] = []
  return {
    log,
    blocks,
    options: {
      live: {
        start: (channels: 1 | 2, mode: string) => log.push(`start ${channels} ${mode}`),
        push: (block: Float32Array[]) => {
          blocks.push(block)
          log.push('push')
        },
        end: () => log.push('end'),
      },
      render: () => log.push('render'),
    } satisfies Partial<TransportOptions>,
  }
}

const block = (v: number) => [new Float32Array([v])]

/** Records one take: Rec, `during` blocks, Stop, then `after` blocks before the worklet answers. */
async function take(t: Transport, during: unknown[], after: unknown[] = []) {
  t.toggleRecord()
  await settle()
  audio.release()
  await settle()
  audio.grant()
  await settle()
  const node = worklets.nodes[0]
  during.forEach((d) => node.send(d))
  worklets.onStop = (n, id) => {
    after.forEach((d) => n.send(d))
    n.send({ stopped: id })
  }
  t.stop()
  await settle()
}

test('Rec tells the live hook the take started, with the mic channels and the record mode', async () => {
  const { log, options } = liveLog()
  const t = transport(options)
  format.channels = 2
  t.setRecordMode('new')
  t.toggleRecord()
  await settle()
  audio.release()
  await settle()
  audio.grant()
  await settle()
  assert.equal(log.filter((l) => l.startsWith('start')).join(), 'start 2 new')
})

test('each recorded block reaches the live hook in order, the tail after Stop too, and a peaks-only message not', async () => {
  const { blocks, options } = liveLog()
  const t = transport(options)
  await take(
    t,
    [{ peaks: [0.1], samples: block(1) }, { peaks: [0.2] }, { peaks: [0.3], samples: block(2) }],
    [{ peaks: [0.4], samples: block(3) }, { peaks: [0.5] }],
  )
  assert.deepEqual(
    blocks.map((b) => b[0][0]),
    [1, 2, 3],
  )
})

test('the live hook ends once, after recorded settles and before the last render', async () => {
  const { log, options } = liveLog()
  const t = transport({
    ...options,
    recorded: async () => {
      log.push('recorded')
    },
  })
  await take(t, [{ peaks: [0], samples: block(1) }])
  assert.equal(log.filter((l) => l === 'end').length, 1)
  assert.ok(log.indexOf('recorded') < log.indexOf('end'))
  assert.equal(log.lastIndexOf('render'), log.length - 1)
  assert.equal(log.at(-2), 'end')
})

test('the live hook ends once when recorded rejects', async () => {
  const { log, options } = liveLog()
  const t = transport({
    ...options,
    recorded: async () => {
      throw new Error('no')
    },
  })
  await take(t, [{ peaks: [0], samples: block(1) }])
  assert.equal(log.filter((l) => l === 'end').length, 1)
})

test('the live hook ends once for a take with no blocks', async () => {
  const { log, options } = liveLog()
  const t = transport(options)
  await take(t, [])
  assert.equal(log.filter((l) => l === 'end').length, 1)
  assert.equal(log.filter((l) => l === 'push').length, 0)
})

test('recording works without a live hook', async () => {
  let kept = 0
  const t = transport({
    recorded: async (chunks) => {
      kept = chunks.length
    },
  })
  await take(t, [{ peaks: [0], samples: block(1) }])
  assert.equal(kept, 1)
  assert.equal(t.recording, false)
})

test('arming is true only while Rec waits on the mic prompt', async () => {
  const t = transport()
  await ready(t)
  assert.equal(t.arming, false)
  t.toggleRecord()
  await settle()
  assert.equal(t.arming, true)
  t.stop()
  assert.equal(t.arming, false)
  audio.grant()
  await settle()
})

test('a playback tick calls frame, and Stop calls render', async () => {
  const calls: string[] = []
  const t = transport({ frame: () => calls.push('frame'), render: () => calls.push('render') })
  t.togglePlay()
  audio.release()
  await settle()
  assert.deepEqual(calls, ['frame'])
  t.stop()
  assert.deepEqual(calls, ['frame', 'render'])
})
