import { test } from 'node:test'
import assert from 'node:assert/strict'
import { audio, format, ready, settle, transport, worklets } from './transport-fakes.ts'
import type { PlaySource, Transport, TransportOptions } from '../../../src/presentation/edit-view/transport.ts'

/** A session that plays from 0 to 100 under a recording. */
const session: PlaySource = {
  sampleRate: 48000,
  context: () => ({ cursor: 0, selection: null, length: 100, view: { start: 0, end: 100 } }),
  mix: (_start, frames) => [new Float32Array(frames), new Float32Array(frames)],
}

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

/** A transport whose live hooks log each arm, start and disarm. */
function armLog() {
  const log: string[] = []
  const t = transport({
    live: {
      arm: (mode) => void log.push(`arm ${mode}`),
      disarm: () => void log.push('disarm'),
      start: () => void log.push('start'),
      push: () => {},
      end: () => {},
    },
  })
  return { t, log }
}

async function pressAndWait(t: Transport) {
  t.toggleRecord()
  await settle()
  audio.release()
  await settle()
}

test('Rec arms with the record mode before the mic is ready, and before the take starts', async () => {
  const { t, log } = armLog()
  t.setRecordMode('insert')
  t.toggleRecord()
  assert.deepEqual(log, ['arm insert'])
  await settle()
  audio.release()
  await settle()
  audio.grant()
  await settle()
  assert.deepEqual(log, ['arm insert', 'start'])
  t.stop()
})

test('Rec with the mic already open arms then starts, without disarming', async () => {
  const { t, log } = armLog()
  await ready(t)
  const opened = t.openMic()
  await settle()
  audio.grant()
  await opened
  t.toggleRecord()
  await settle()
  assert.deepEqual(log, ['arm new', 'start'])
  t.stop()
})

const cancels = [
  { name: 'Stop', cancel: (t: Transport) => t.stop() },
  { name: 'Rec again', cancel: (t: Transport) => t.toggleRecord() },
]

for (const { name, cancel } of cancels) {
  test(`${name} during the wait disarms once and never starts`, async () => {
    const { t, log } = armLog()
    await pressAndWait(t)
    cancel(t)
    assert.deepEqual(log, ['arm new', 'disarm'])
    audio.grant()
    await settle()
    assert.deepEqual(log, ['arm new', 'disarm'])
  })
}

test('a rejected mic prompt disarms once and never starts', async () => {
  const { t, log } = armLog()
  await pressAndWait(t)
  audio.reject(new Error('Permission denied'))
  await settle()
  assert.deepEqual(log, ['arm new', 'disarm'])
})

test('a mic open at another sample rate disarms once and never starts', async () => {
  const { t, log } = armLog()
  await ready(t)
  t.toggleMonitor()
  await settle()
  format.sampleRate = 22050
  t.toggleRecord()
  await settle()
  audio.grant()
  await settle()
  assert.deepEqual(log, ['arm new', 'disarm'])
})

test('a cancelled press does not disarm the press that follows it', async () => {
  const { t, log } = armLog()
  await pressAndWait(t)
  t.toggleRecord()
  t.toggleRecord()
  await settle()
  assert.deepEqual(log, ['arm new', 'disarm', 'arm new'])
  audio.grant()
  await settle()
  assert.deepEqual(log, ['arm new', 'disarm', 'arm new', 'start'])
  t.stop()
})

test('a mic reopened during the wait asks for the format fixed at Record, not the current record mode', async () => {
  const startedChannels: number[] = []
  const t = transport({
    recordFormat: (mode) => ({ sampleRate: 48000, channels: mode === 'new' ? 2 : 1, bits: 32 }),
    live: { start: (channels) => void startedChannels.push(channels), push: () => {}, end: () => {} },
  })
  await pressAndWait(t)
  t.setDevice('b')
  t.setRecordMode('insert')
  audio.reject(new Error('The first mic is busy.'))
  await settle()
  assert.deepEqual(audio.asked, ['', 'b'])
  assert.deepEqual(audio.askedChannels, [2, 2])
  audio.grant()
  await settle()
  assert.deepEqual(startedChannels, [2])
  t.stop()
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

test('a mic that fails to connect has its tracks stopped', async () => {
  const t = transport()
  await ready(t)
  const opened = t.openMic()
  await settle()
  audio.connectThrows = true
  audio.grant()
  await assert.rejects(opened, /did not connect/)
  assert.equal(audio.stopped, 1)
})

test('a device picked while the monitor open fails is opened, and each failure is reported once', async () => {
  const status: string[] = []
  const t = transport({ status: (text) => void status.push(text) })
  audio.inputs = ['a', 'b', 'c']
  await ready(t)
  t.toggleMonitor()
  await settle()
  t.setDevice('b')
  t.setDevice('c')
  audio.reject(new Error('The first mic is busy.'))
  await settle()
  assert.deepEqual(status, ['The first mic is busy.'])
  assert.deepEqual(audio.asked, ['', 'c'])
  assert.equal(t.monitoring, true)
  audio.reject(new Error('The mic c is busy.'))
  await settle()
  assert.deepEqual(status, ['The first mic is busy.', 'The mic c is busy.'])
  t.stop()
})

/** Opens the mic with no monitoring and no take. */
async function open(t: Transport) {
  const opened = t.openMic()
  await settle()
  audio.grant()
  await opened
}

/** A ready transport with mics 'a' and 'b' listed, and the status messages it reports. */
async function twoMics() {
  const status: string[] = []
  const t = transport({ status: (text) => void status.push(text) })
  audio.inputs = ['a', 'b']
  await ready(t)
  return { t, status }
}

async function monitor(t: Transport) {
  t.toggleMonitor()
  await settle()
  audio.grant()
  await settle()
}

async function fail(message: string) {
  audio.reject(new Error(message))
  await settle()
}

test('Rec asks again for a mic whose track ended, and shows why it fails', async () => {
  const { t, status } = await twoMics()
  await open(t)
  audio.tracks[0].readyState = 'ended'
  t.toggleRecord()
  await settle()
  assert.equal(audio.prompts, 2)
  await fail('The mic was unplugged.')
  assert.equal(status.at(-1), 'The mic was unplugged.')
  assert.equal(t.recording, false)
  assert.deepEqual(started(), [false])
})

for (const [name, press] of [
  [
    'a device picked before Rec, while the monitor open fails',
    async (t: Transport) => {
      t.toggleMonitor()
      await settle()
      t.setDevice('b')
      t.toggleRecord()
    },
  ],
  [
    'a device picked after Rec, while the monitor open fails',
    async (t: Transport) => {
      t.toggleMonitor()
      await settle()
      t.toggleRecord()
      t.setDevice('b')
    },
  ],
  [
    'a device picked after a cancelled Rec, whose open then fails',
    async (t: Transport) => {
      t.toggleRecord()
      await settle()
      t.stop()
      t.setDevice('b')
      t.toggleRecord()
    },
  ],
] as const) {
  test(`Rec records on ${name}`, async () => {
    const { t, status } = await twoMics()
    await press(t)
    await settle()
    await fail('The first mic is busy.')
    audio.grant()
    await settle()
    assert.deepEqual(audio.asked, ['', 'b'])
    assert.equal(t.recording, true)
    assert.deepEqual(started(), [true])
    assert.ok(status.filter((s) => s === 'The first mic is busy.').length <= 1)
    t.stop()
  })

  test(`Stop cancels Rec on ${name}`, async () => {
    const { t } = await twoMics()
    await press(t)
    await settle()
    await fail('The first mic is busy.')
    t.stop()
    audio.grant()
    await settle()
    assert.equal(t.recording, false)
    assert.equal(t.arming, false)
    assert.ok(!started().includes(true))
  })
}

test('Rec asks once for a device picked while the audio starts up, and shows why it fails', async () => {
  const status: string[] = []
  const t = transport({ status: (text) => void status.push(text) })
  t.toggleRecord()
  t.setDevice('b')
  audio.release()
  await settle()
  await fail('The mic b is busy.')
  assert.deepEqual([audio.asked, status], [['b'], ['The mic b is busy.']])
})

test('the same device picked again while its prompt is open opens the mic once', async () => {
  const t = transport()
  await ready(t)
  t.toggleMonitor()
  await settle()
  t.setDevice('')
  audio.grant()
  await settle()
  assert.equal(audio.prompts, 1)
  t.stop()
})

test('the same device picked again retries a mic that failed, while Monitor is on', async () => {
  const { t } = await twoMics()
  await monitor(t)
  t.setDevice('b')
  await settle()
  await fail('The mic b is busy.')
  t.setDevice('b')
  await settle()
  assert.equal(audio.prompts, 3)
  t.stop()
})

test('the same device picked again with Monitor off and no mic open opens nothing', async () => {
  const { t } = await twoMics()
  await open(t)
  t.setDevice('b')
  await settle()
  await fail('The mic b is busy.')
  t.setDevice('b')
  await settle()
  assert.equal(audio.prompts, 2)
})

test('Monitor after a pick during a take opens the picked mic, but not while the take runs', async () => {
  const { t } = await twoMics()
  t.toggleRecord()
  await settle()
  audio.grant()
  await settle()
  t.setDevice('b')
  t.toggleMonitor()
  await settle()
  assert.equal(audio.prompts, 1)
  worklets.onStop = (node, id) => node.send({ stopped: id })
  t.stop()
  await settle()
  await settle()
  t.toggleMonitor()
  await settle()
  assert.deepEqual(audio.asked, ['', 'b'])
  t.stop()
})

test('Monitor opens a mic whose track ended again', async () => {
  const { t } = await twoMics()
  await open(t)
  audio.tracks[0].readyState = 'ended'
  t.toggleMonitor()
  await settle()
  assert.equal(audio.prompts, 2)
  t.stop()
})

test('Monitor stays on when the pick goes back to the first device during its failing open', async () => {
  const { t } = await twoMics()
  t.toggleMonitor()
  await settle()
  t.setDevice('b')
  t.setDevice('')
  await fail('The mic is busy.')
  assert.equal(audio.prompts, 2)
  assert.equal(t.monitoring, true)
  t.stop()
})

for (const [name, failure, message] of [
  ['the audio context cannot be made', 'contextThrows', 'No audio context.'],
  ['the recorder worklet does not load', 'moduleRejects', 'The worklet did not load.'],
] as const) {
  test(`Rec with a device picked shows why when ${name}, and asks for no mic`, async () => {
    const status: string[] = []
    const t = transport({ status: (text) => void status.push(text) })
    t.setDevice('b')
    await settle()
    audio[failure] = true
    t.toggleRecord()
    await settle()
    assert.equal(status.at(-1), message)
    assert.equal(audio.prompts, 0)
    assert.equal(t.recording, false)
    assert.equal(t.arming, false)
  })
}

/** What a browser rejects with when the picked device is gone: no message. */
const gone = () => Object.assign(new Error(''), { name: 'OverconstrainedError', constraint: 'deviceId' })

const notConnected = 'The selected microphone is not connected. Pick another in Options > Device Order.'

for (const [name, press] of [
  ['Rec', async (t: Transport) => (t.setDevice('b'), t.toggleRecord())],
  ['Monitor', async (t: Transport) => (t.setDevice('b'), t.toggleMonitor())],
  [
    'a device pick',
    async (t: Transport) => {
      await monitor(t)
      t.setDevice('b')
    },
  ],
] as const) {
  test(`${name} says the picked mic is not connected, and the next Rec asks again`, async () => {
    const { t, status } = await twoMics()
    await press(t)
    await settle()
    audio.reject(gone())
    await settle()
    assert.equal(status.at(-1), notConnected)
    assert.equal(t.recording, false)
    assert.equal(t.arming, false)
    assert.ok(!started().includes(true))
    const asked = audio.prompts
    t.toggleRecord()
    await settle()
    assert.equal(audio.prompts, asked + 1)
    t.stop()
  })
}

test('a mic error with no message shows its name', async () => {
  const { t, status } = await twoMics()
  t.toggleRecord()
  await settle()
  audio.reject(Object.assign(new Error(''), { name: 'NotReadableError' }))
  await settle()
  assert.equal(status.at(-1), 'NotReadableError')
})
