// The audio context, the mic and level meter, recording, and playback.

import { errorText } from '../../domain/error-text.ts'
import type { RecordMode } from '../../application/session.ts'
import type { Editor } from '../../domain/editor.ts'
import type { Channels, SampleFormat } from '../../domain/audio.ts'
import { openContextMenu } from '../shell/context-menu.ts'
import {
  LOOP_MODES,
  PLAY_MODES,
  playRange,
  needsResume,
  playheadAt,
  streamChunk,
  type PlayContext,
  type PlayMode,
  overdubRange,
  micErrorText,
} from './transport-model.ts'
import type { LevelSource } from '../shell/bars.ts'
import { keepDevice, type DeviceInfo } from '../edit-dialogs/settings-model.ts'
import { formatTime } from '../waveform.ts'

export interface TransportElements {
  rec: HTMLButtonElement
  play: HTMLButtonElement
  pause: HTMLButtonElement
  playEnd: HTMLButtonElement
  playLoop: HTMLButtonElement
  time: HTMLElement
}

export interface TransportOptions {
  elements: TransportElements
  editor: Editor
  /** Format of the mic stream, the recording context and the worklet for a record mode. */
  recordFormat: (mode: RecordMode) => SampleFormat
  workletUrl: string
  status: (message: string) => void
  /** Called with the recorded blocks (one array per channel each) after Stop. */
  recorded: (chunks: Channels[], mode: RecordMode) => Promise<void>
  /** The samples on screen. */
  view: () => { start: number; end: number }
  /** Peak amplitude per channel (1 is full scale) from the mic, or from the output while playing. */
  level: (peaks: number[], source: LevelSource) => void
  /** Called on every animation frame while recording, and when playback pauses or stops. */
  render: () => void
  /** Called on every animation frame while playing, when only the playhead moves. */
  frame: () => void
  /** Called when playing or recording starts or stops, with whether either still runs. */
  busy?: (on: boolean) => void
  /** Told about a take as it records, so the view can draw it before Stop. */
  live?: {
    /** Record was pressed for a take in this mode, before any wait for the mic. */
    arm?: (mode: RecordMode) => void
    /** An armed take ended without `start`: it was cancelled, or the mic failed. */
    disarm?: () => void
    /** A take started, in this mode, with this many channels per block. */
    start: (channels: 1 | 2, mode: RecordMode) => void
    /** A block arrived, one array per channel; also the blocks that arrive after Stop until the take is kept. */
    push: (block: Float32Array[]) => void
    /** The take ended and `recorded` has settled (or failed), before the final render. */
    end: () => void
  }
}

type PlayButton = 'play' | 'playEnd' | 'playLoop'

/** What the transport plays in place of the open file, such as the Multitrack View's live mix. */
export interface PlaySource {
  sampleRate: number
  /** The cursor, selection, length and view the play modes read. */
  context: () => PlayContext
  /** Stereo frames from `start`, mixed when called, so a change made while playing is heard a chunk later. */
  mix: (start: number, frames: number) => Float32Array[]
}

// A streamed source is mixed this many seconds at a time, and kept this far ahead of the output.
const STREAM_CHUNK_S = 0.05
const STREAM_AHEAD_S = 0.25
const STREAM_PUMP_MS = 20
/** How long a stopped take waits for the worklet's last blocks before it is kept without them. */
const TAIL_WAIT_MS = 500

/** What the recorder worklet sends: a block's peaks, with its samples while recording, or the answer to a numbered stop. */
type RecorderMessage = { peaks: number[]; samples?: Float32Array[] } | { stopped: number }

interface Paused {
  button: PlayButton
  from: number
  to: number
  at: number
  loop: boolean
}

const DEFAULT_MODES: Record<PlayButton, PlayMode> = { play: 'cursor-file', playEnd: 'cursor-view', playLoop: 'view' }

const bindModeMenu = (
  el: HTMLElement,
  items: { id: string; label: string }[],
  get: () => string,
  set: (id: string) => void,
) =>
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    openContextMenu(
      e,
      items.map((i) => ({ ...i, enabled: true })),
      get(),
      set,
    )
  })

function setOn(b: HTMLButtonElement, on: boolean) {
  b.classList.toggle('on', on)
  b.setAttribute('aria-pressed', String(on))
}

export class Transport {
  #o: TransportOptions
  #el: TransportElements
  #ctx: AudioContext | null = null
  #micNode: AudioWorkletNode | null = null
  #stream: MediaStream | null = null
  #chunks: Float32Array[][] | null = null
  /** A stopped take still collecting the blocks the worklet sent before it saw the stop. */
  #tail: Float32Array[][] | null = null
  #tailDone: (() => void) | null = null
  /** Numbers each stop, so a late answer to an earlier take can't end this one's wait. */
  #stopId = 0
  #micFormat: SampleFormat | null = null
  /** Bumped by each Rec and by Stop, so a take still waiting for the mic doesn't start once it's cancelled. */
  #recRun = 0
  /** The format fixed at Record while a take waits for the mic, which every mic open meanwhile uses. */
  #armedFormat: SampleFormat | null = null
  /** The mic open in flight, which a second open waits for instead of asking for the mic again. */
  #opening: Promise<void> | null = null
  /** The device id of the last mic asked for, or '' for the default. */
  #askedDevice = ''
  #recStart = 0
  #player: { stop: () => void } | null = null
  #source: PlaySource | null = null
  /** Whether the recording punches in over the session's selection, so it stops when the selection's playback does. */
  #punch = false
  #preview: { src: AudioBufferSourceNode; startTime: number; offsetSeconds: number } | null = null
  // Bumped by each playPreview and stopPreview, so only the newest preview plays once its audio context is ready.
  #previewRun = 0
  /** Bumped by each play and stop, so a play still waiting for its audio context doesn't start once it's superseded. */
  #playRun = 0
  /** True while a play waits for its audio context. */
  #starting = false
  #playRate = 1
  #playFrom = 0
  #playStartTime = 0
  #playEnd = 0
  #playOffset = 0
  #playLoop = false
  #playButton: PlayButton = 'play'
  #paused: Paused | null = null
  #modes = { ...DEFAULT_MODES }
  #monitoring = false
  #analysers: AnalyserNode[] = []
  #scope: Float32Array<ArrayBuffer> | null = null
  #deviceId = ''
  #devices: DeviceInfo[] = []
  #mode: RecordMode = 'new'

  constructor(o: TransportOptions) {
    this.#o = o
    this.#el = o.elements
    this.#bindMenus()
    document.addEventListener('visibilitychange', () => {
      const c = this.#ctx
      const busy = this.#player || this.#preview || this.#chunks || this.#tail || this.#monitoring
      if (document.visibilityState === 'visible' && c && busy && needsResume(c.state)) void c.resume().catch(() => {})
    })
  }

  #busy(): void {
    this.#o.busy?.(this.playing || this.recording)
  }

  get playing(): boolean {
    return this.#player !== null
  }

  get recording(): boolean {
    return this.#chunks !== null || this.#tail !== null
  }

  /** True while Rec waits for the mic, before the take starts. */
  get arming(): boolean {
    return this.#armedFormat !== null
  }

  /** True while the mic level shows on the meters without recording. */
  get monitoring(): boolean {
    return this.#monitoring
  }

  /** Options > Monitor Record Level: shows the mic level on the meters until Stop. */
  toggleMonitor(): void {
    if (this.#monitoring) {
      this.#monitoring = false
      this.#o.status('Stopped monitoring the record level.')
      return
    }
    this.#monitoring = true
    // A running take keeps its mic.
    const ready = this.recording || this.#micOpen() ? Promise.resolve() : this.openMic()
    ready
      .then(() => this.#o.status('Monitoring the record level. Press Stop to quit.'))
      .catch((e: unknown) => {
        // An open already in flight is for a device picked during this one.
        if (!this.#opening) this.#monitoring = false
        this.#o.status(micErrorText(e))
      })
  }

  /** The recording devices from the last `listDevices()`. */
  get devices(): readonly DeviceInfo[] {
    return this.#devices
  }

  /** The chosen recording device's id, or '' for the browser's default. */
  get deviceId(): string {
    return this.#deviceId
  }

  /** Where a recording goes. */
  get recordMode(): RecordMode {
    return this.#mode
  }

  setRecordMode(mode: RecordMode): void {
    this.#mode = mode
  }

  /**
   * Picks a recording device. An open mic, or Monitor with none open, switches to it now, or once the open in flight
   * settles. During a take, the next Record opens it. Picking the same device again does nothing while a mic is open
   * or opening.
   */
  setDevice(id: string): void {
    if (id === this.#deviceId && (this.#micOpen() || this.#opening)) return
    this.#deviceId = id
    const reopen = async () => {
      if (this.recording) this.#micFormat = null
      // An open started since the one waited for is already for this device.
      else if (!this.#opening && (this.#micNode || this.#monitoring)) await this.openMic()
    }
    // The open in flight is reported by whoever started it.
    void (this.#opening?.then(reopen, reopen) ?? reopen()).catch((e: unknown) => this.#o.status(micErrorText(e)))
  }

  get paused(): boolean {
    return this.#paused !== null
  }

  /** The playback position in samples, or null when stopped. */
  playhead(): number | null {
    if (this.#paused) return this.#paused.at
    if (!this.#player || !this.#ctx) return null
    const elapsed = Math.max(0, this.#ctx.currentTime - this.#playStartTime) * this.#playRate
    return playheadAt(elapsed, this.#playFrom, this.#playEnd, this.#playOffset, this.#playLoop)
  }

  /** Plays `source` in place of the open file from now on, or the file again with null. Stops what is playing. */
  setSource(source: PlaySource | null): void {
    this.stopPlayback()
    this.#source = source
  }

  /** Play: stops if playing, otherwise plays the selection or from the cursor. */
  togglePlay(): void {
    this.#toggle('play')
  }

  /** Play to End: plays to the end of the view, then stops. */
  togglePlayEnd(): void {
    this.#toggle('playEnd')
  }

  /** Play Looped: repeats the selection or the view until stopped. */
  togglePlayLoop(): void {
    this.#toggle('playLoop')
  }

  #toggle(button: PlayButton) {
    if (this.#player || this.#paused || this.#starting) {
      const same = this.#playButton === button
      this.stopPlayback()
      if (same) return
    }
    void this.#startPlayback(button).catch((e: unknown) => this.#o.status(errorText(e)))
  }

  /** Pauses playback, or continues it. Recording can't pause. */
  pause(): void {
    if (this.#paused) {
      const p = this.#paused
      this.#paused = null
      setOn(this.#el.pause, false)
      this.#el.pause.title = 'Pause'
      void this.#play(p.button, p.from, p.to, p.at - p.from, p.loop).catch((e: unknown) => this.#o.status(errorText(e)))
      return
    }
    if (!this.#player) return
    const at = this.playhead() ?? this.#playFrom
    const paused = { button: this.#playButton, from: this.#playFrom, to: this.#playEnd, at, loop: this.#playLoop }
    this.#haltSource()
    this.#paused = paused
    setOn(this.#el.pause, true)
    this.#el.pause.title = 'Continue'
    this.#o.render()
  }

  /** Starts recording, or stops it. A take still waiting for the mic is cancelled. */
  toggleRecord(): void {
    if (this.arming) return this.#cancelArming()
    const p = this.#chunks ? this.#stopRecording() : this.#startRecording()
    p.catch((e: unknown) => this.#o.status(micErrorText(e)))
  }

  /** Stops recording if it's on, or a take waiting for the mic, otherwise playback. */
  stop(): void {
    this.#monitoring = false
    if (this.arming) this.#cancelArming()
    if (this.#chunks) this.toggleRecord()
    else this.stopPlayback()
  }

  #cancelArming() {
    this.#recRun++
    this.#armedFormat = null
    this.#o.live?.disarm?.()
  }

  /**
   * Plays an effect dialog's Preview in a loop. It replaces a preview already playing and picks up where that one was,
   * so a changed setting is heard in place. Normal playback stops.
   */
  async playPreview(channels: Channels, sampleRate: number): Promise<void> {
    this.stopPlayback()
    const frames = channels[0]?.length ?? 0
    if (!frames) return this.stopPreview()
    const run = ++this.#previewRun
    const c = await this.#audio(sampleRate)
    if (run !== this.#previewRun) return
    const buf = c.createBuffer(channels.length, frames, sampleRate)
    channels.forEach((d, ch) => buf.copyToChannel(d as Float32Array<ArrayBuffer>, ch))
    const old = this.#preview
    const at = old ? (old.offsetSeconds + c.currentTime - old.startTime) % buf.duration : 0
    this.stopPreview()
    const src = c.createBufferSource()
    src.buffer = buf
    src.loop = true
    src.connect(c.destination)
    src.start(0, at)
    this.#preview = { src, startTime: c.currentTime, offsetSeconds: at }
  }

  stopPreview(): void {
    this.#previewRun++
    const p = this.#preview
    this.#preview = null
    p?.src.stop()
  }

  stopPlayback(): void {
    this.#playRun++
    this.#starting = false
    const wasPaused = this.#paused !== null
    this.#paused = null
    setOn(this.#el.pause, false)
    this.#el.pause.title = 'Pause'
    if (!this.#player && !wasPaused) return
    this.#haltSource()
    this.#o.render()
    if (this.#punch && this.#chunks) void this.#stopRecording().catch((e: unknown) => this.#o.status(errorText(e)))
  }

  #haltSource() {
    const p = this.#player
    this.#player = null
    this.#analysers = []
    p?.stop()
    this.#busy()
    for (const b of ['play', 'playEnd', 'playLoop'] as const) setOn(this.#el[b], false)
  }

  #bindMenus() {
    const el = this.#el
    bindModeMenu(
      el.play,
      PLAY_MODES,
      () => this.#modes.play,
      (id) => (this.#modes.play = id as PlayMode),
    )
    bindModeMenu(
      el.playEnd,
      PLAY_MODES,
      () => this.#modes.playEnd,
      (id) => (this.#modes.playEnd = id as PlayMode),
    )
    bindModeMenu(
      el.playLoop,
      LOOP_MODES,
      () => this.#modes.playLoop,
      (id) => (this.#modes.playLoop = id as PlayMode),
    )
    el.rec.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      openContextMenu(
        e,
        [
          { id: 'instant', label: 'Instant Record', enabled: true },
          { id: 'timed', label: 'Timed Record', enabled: false },
        ],
        'instant',
        () => {},
      )
    })
  }

  async listDevices(): Promise<void> {
    const found = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput')
    this.#devices = found.map((d) => ({ id: d.deviceId, label: d.label || 'Microphone' }))
    this.#deviceId = keepDevice(this.#devices, this.#deviceId)
  }

  /**
   * Opens the chosen mic in the armed take's format, else the current record format, or waits for the open already in
   * flight.
   */
  openMic(): Promise<void> {
    this.#opening ??= this.#openMic().finally(() => (this.#opening = null))
    return this.#opening
  }

  async #openMic(): Promise<void> {
    // Set here for a failure before the prompt, and again at the prompt for a device picked in between.
    this.#askedDevice = this.#deviceId
    const format = this.#armedFormat ?? this.#o.recordFormat(this.#mode)
    if (this.#ctx && this.#ctx.sampleRate !== format.sampleRate) this.#closeContext()
    const c = await this.#audio(format.sampleRate)
    this.#dropMic()
    this.#askedDevice = this.#deviceId
    this.#stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: this.#deviceId ? { exact: this.#deviceId } : undefined,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: format.channels,
        sampleRate: format.sampleRate,
      },
    })
    let node: AudioWorkletNode
    try {
      node = new AudioWorkletNode(c, 'recorder', {
        channelCount: format.channels,
        channelCountMode: 'explicit',
        processorOptions: { channels: format.channels },
      })
      c.createMediaStreamSource(this.#stream).connect(node)
    } catch (e) {
      this.#dropMic()
      throw e
    }
    this.#micNode = node
    this.#micFormat = format
    node.port.onmessage = ({ data }: MessageEvent<RecorderMessage>) => {
      if ('stopped' in data) return data.stopped === this.#stopId ? this.#tailDone?.() : undefined
      if (this.#chunks) this.#o.level(data.peaks, 'record')
      else if (this.#monitoring) this.#o.level(data.peaks, 'monitor')
      const take = this.#chunks ?? this.#tail
      if (data.samples && take) {
        take.push(data.samples)
        this.#o.live?.push(data.samples)
      }
    }
    await this.listDevices()
    const rate = this.#stream.getAudioTracks()[0].getSettings().sampleRate
    this.#o.status(`Mic ready${rate ? ` at ${rate} Hz` : ''}.`)
  }

  /** The context's rate is fixed when it's made, so a recording at another rate needs a new one. */
  #closeContext() {
    this.stopPlayback()
    this.#dropMic()
    void this.#ctx?.close().catch(() => {})
    this.#ctx = null
  }

  /** Stops the mic's tracks and disconnects its node. */
  #dropMic() {
    this.#stream?.getTracks().forEach((t) => t.stop())
    this.#micNode?.disconnect()
    this.#stream = null
    this.#micNode = null
    this.#micFormat = null
  }

  async #audio(sampleRate: number = this.#ctx?.sampleRate ?? this.#o.recordFormat(this.#mode).sampleRate) {
    // resume() is called before any await, so it runs inside the tap that started play or record, as iOS requires.
    const c = this.#ctx ?? new AudioContext({ sampleRate, latencyHint: 'interactive' })
    const resumed = needsResume(c.state) ? c.resume() : Promise.resolve()
    if (!this.#ctx) {
      this.#ctx = c
      await c.audioWorklet.addModule(this.#o.workletUrl)
    }
    await resumed
    return c
  }

  /** Whether a mic is open: a node, its format, and a track that hasn't ended. */
  #micOpen(): boolean {
    const track = this.#stream?.getAudioTracks()[0]
    return !!this.#micNode && !!this.#micFormat && track?.readyState !== 'ended'
  }

  /** Whether there is no mic open in `want`'s rate and channels. */
  #micDiffers(want: SampleFormat): boolean {
    const have = this.#micFormat
    return !this.#micOpen() || have?.sampleRate !== want.sampleRate || have.channels !== want.channels
  }

  async #startRecording() {
    if (this.#tail) return
    this.stopPlayback()
    this.stopPreview()
    const want = this.#o.recordFormat(this.#mode)
    const waits = this.#opening !== null || this.#micDiffers(want)
    const run = ++this.#recRun
    this.#armedFormat = waits ? want : null
    this.#o.live?.arm?.(this.#mode)
    if (waits) {
      let ready = false
      try {
        try {
          await this.openMic()
        } catch (e) {
          // A device picked since that open asked for its mic is still to be tried.
          if (!this.#opening && this.#askedDevice === this.#deviceId) throw e
        }
        // The open waited for may have been in flight already, for another format or device, with a picked device's
        // open queued behind it. Only the channels or a picked device can be put right here: a new rate needs a new
        // audio context, which iOS resumes only inside a tap.
        const sameRate = (this.#micFormat?.sampleRate ?? this.#ctx?.sampleRate) === want.sampleRate
        if (run === this.#recRun && sameRate && (this.#opening || this.#micDiffers(want))) await this.openMic()
        if (run !== this.#recRun) return
        if (this.#micFormat?.sampleRate !== want.sampleRate) {
          return this.#o.status('The mic opened at another sample rate. Press Record again.')
        }
        ready = true
      } finally {
        // A cancelled press was disarmed by `#cancelArming`, and a newer press may be armed by now.
        if (run === this.#recRun) {
          this.#armedFormat = null
          if (!ready) this.#o.live?.disarm?.()
        }
      }
    }
    this.#chunks = []
    this.#o.live?.start(this.#micFormat!.channels, this.#mode)
    this.#busy()
    this.#micNode!.port.postMessage('start')
    this.#recStart = performance.now()
    setOn(this.#el.rec, true)
    this.#el.time.classList.add('rec')
    this.#tickRecording()
    const under = this.#source && overdubRange(this.#source.context())
    this.#punch = under?.punch ?? false
    if (under) await this.#play('play', under.from, under.to, 0, false)
  }

  #tickRecording = () => {
    if (!this.#chunks) return
    this.#el.time.textContent = formatTime((performance.now() - this.#recStart) / 1000)
    this.#o.render()
    requestAnimationFrame(this.#tickRecording)
  }

  async #stopRecording() {
    if (!this.#chunks || !this.#micNode) return
    const parts = this.#chunks
    this.#chunks = null
    this.#tail = parts
    const drained = new Promise<void>((resolve) => {
      this.#tailDone = resolve
      setTimeout(resolve, TAIL_WAIT_MS)
    })
    this.#micNode.port.postMessage({ stop: ++this.#stopId })
    this.#busy()
    this.#punch = false
    if (this.#source) this.stopPlayback()
    setOn(this.#el.rec, false)
    this.#el.time.classList.remove('rec')
    await drained
    this.#tailDone = null
    try {
      await this.#o.recorded(parts, this.#mode)
    } finally {
      this.#tail = null
      this.#busy()
      this.#o.live?.end()
      this.#o.render()
    }
  }

  async #startPlayback(button: PlayButton) {
    const { editor } = this.#o
    const context = this.#source?.context() ?? {
      cursor: editor.cursor,
      selection: editor.selection,
      length: editor.length,
      view: this.#o.view(),
    }
    const range = playRange(this.#modes[button], context, button !== 'playEnd')
    if (!range) return
    await this.#play(button, range.from, range.to, 0, button === 'playLoop')
  }

  async #play(button: PlayButton, from: number, to: number, offsetSamples: number, loop: boolean) {
    this.stopPreview()
    const source = this.#source
    const sampleRate = source?.sampleRate ?? this.#o.editor.format.sampleRate
    const run = ++this.#playRun
    this.#starting = true
    this.#playButton = button
    let c: AudioContext
    try {
      c = await this.#audio()
    } finally {
      if (run === this.#playRun) this.#starting = false
    }
    if (run !== this.#playRun) return
    if (this.#player) this.#haltSource()
    const started = source
      ? this.#startStream(c, source, from, to, offsetSamples, loop)
      : this.#startBuffer(c, from, to, offsetSamples, loop)
    this.#player = started.player
    this.#busy()
    this.#playRate = sampleRate
    this.#playFrom = from
    this.#playEnd = to
    this.#playOffset = offsetSamples
    this.#playLoop = loop
    this.#playButton = button
    this.#playStartTime = started.startTime
    setOn(this.#el[button], true)
    this.#tickPlayback()
  }

  /** Taps `node`'s channels for the output meters. */
  #meter(c: AudioContext, node: AudioNode, channels: number) {
    const splitter = c.createChannelSplitter(channels)
    node.connect(splitter)
    this.#analysers = Array.from({ length: channels }, (_, ch) => {
      const analyser = c.createAnalyser()
      analyser.fftSize = 1024
      splitter.connect(analyser, ch)
      return analyser
    })
    this.#scope = new Float32Array(1024)
  }

  /** Plays the open file's frames from `from` to `to` as one buffer. */
  #startBuffer(c: AudioContext, from: number, to: number, offsetSamples: number, loop: boolean) {
    const { editor } = this.#o
    const { channels, sampleRate } = editor.format
    const buf = c.createBuffer(channels, to - from, sampleRate)
    for (let ch = 0; ch < channels; ch++) {
      buf.copyToChannel(editor.data[ch].subarray(from, to) as Float32Array<ArrayBuffer>, ch)
    }
    const src = c.createBufferSource()
    src.buffer = buf
    src.loop = loop
    src.connect(c.destination)
    this.#meter(c, src, channels)
    const player = {
      stop: () => {
        src.onended = null
        src.stop()
      },
    }
    src.onended = () => {
      if (this.#player === player) this.stopPlayback()
    }
    src.start(0, offsetSamples / sampleRate)
    return { player, startTime: c.currentTime }
  }

  /**
   * Plays `source` from `from` to `to` as short buffers mixed just ahead of the output, so the mix follows changes
   * made while it plays. A late timer, as in a hidden tab, restarts the queue at the current time.
   */
  #startStream(c: AudioContext, source: PlaySource, from: number, to: number, offsetSamples: number, loop: boolean) {
    const rate = source.sampleRate
    const out = c.createGain()
    out.connect(c.destination)
    this.#meter(c, out, 2)
    const nodes = new Set<AudioBufferSourceNode>()
    const chunkFrames = Math.max(1, Math.round(rate * STREAM_CHUNK_S))
    let pos = from + offsetSamples
    let when = c.currentTime + 0.02
    let endAt: number | null = null
    let timer = 0
    const stop = () => {
      clearTimeout(timer)
      for (const n of nodes) n.stop()
      nodes.clear()
      out.disconnect()
    }
    const player = { stop }
    const startTime = when
    const pump = () => {
      if (this.#player !== player) return
      if (when < c.currentTime) {
        this.#playStartTime += c.currentTime + 0.02 - when
        when = c.currentTime + 0.02
      }
      while (endAt === null && when < c.currentTime + STREAM_AHEAD_S) {
        const run = streamChunk(pos, from, to, loop, chunkFrames)
        if (!run) {
          endAt = when
          break
        }
        const data = source.mix(run.start, run.frames)
        const buf = c.createBuffer(2, run.frames, rate)
        for (let ch = 0; ch < 2; ch++) buf.copyToChannel(data[ch] as Float32Array<ArrayBuffer>, ch)
        const n = c.createBufferSource()
        n.buffer = buf
        n.connect(out)
        n.onended = () => nodes.delete(n)
        n.start(when)
        nodes.add(n)
        when += run.frames / rate
        pos = run.next
      }
      if (endAt !== null && c.currentTime >= endAt) {
        this.stopPlayback()
        return
      }
      timer = window.setTimeout(pump, STREAM_PUMP_MS)
    }
    // The first chunks are queued once `#play` has made this the player.
    timer = window.setTimeout(pump, 0)
    return { player, startTime }
  }

  #tickPlayback = () => {
    if (!this.#player) return
    this.#readOutputLevel()
    this.#o.frame()
    requestAnimationFrame(this.#tickPlayback)
  }

  #readOutputLevel() {
    const scope = this.#scope
    if (!scope || !this.#analysers.length) return
    const peaks = this.#analysers.map((analyser) => {
      analyser.getFloatTimeDomainData(scope)
      let peak = 0
      for (const v of scope) peak = Math.max(peak, Math.abs(v))
      return peak
    })
    this.#o.level(peaks, 'play')
  }
}
