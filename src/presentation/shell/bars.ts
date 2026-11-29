// The level meter, the status bar, and the deck parts the Window Toggles show and hide.

import type { SampleFormat } from '../../domain/audio.ts'
import { openCheckMenu, type CheckMenuItem } from './context-menu.ts'
import {
  METER_RANGES,
  PEAK_HOLD_MS,
  clearChannel,
  meterPosition,
  meterSegments,
  newChannel,
  parseMeterOptions,
  scaleTicks,
  serializeMeterOptions,
  stepChannel,
  type ChannelState,
  type MeterOptions,
  type MeterRange,
} from './meter-model.ts'
import {
  COMMAND_PANELS,
  STATUS_FIELDS,
  formatBytes,
  formatFormat,
  formatLongTime,
  modifiersFrom,
  parseLayout,
  serializeLayout,
  toggleField,
  togglePanel,
  type FieldId,
  type Layout,
  type PanelId,
} from './status-model.ts'

const LAYOUT_KEY = 'cool-edit-pro-layout'
const METER_KEY = 'cool-edit-pro-meters'
/** A reading older than this counts as silence, so the bar falls when the audio stops. */
const STALE_MS = 120

export type LevelSource = 'monitor' | 'play' | 'record'

export interface BarsOptions {
  monitoring: () => boolean
  toggleMonitor: () => void
}

function load(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Storage can be blocked. The setting still holds for this visit.
  }
}

const byId = (id: string) => document.getElementById(id) as HTMLElement

function menuItem(id: string, label: string, checked: boolean, enabled = true, radio = false): CheckMenuItem {
  return { id, label, checked, enabled, radio }
}

interface MeterRow {
  state: ChannelState
  amp: number
  cover: HTMLElement
  peak: HTMLElement
  valley: HTMLElement
  meter: HTMLElement
  clip: HTMLButtonElement
}

/** Owns the meter bar, the status bar, and the show/hide state of the deck parts. */
export class Bars {
  #o: BarsOptions
  #layout: Layout = parseLayout(load(LAYOUT_KEY))
  #meter: MeterOptions = parseMeterOptions(load(METER_KEY))
  #rows: MeterRow[] = []
  #lastReadMs = -Infinity
  #running = false
  #sizeKey = ''
  // Shown until a file's format arrives through updateFile.
  #format: SampleFormat = { sampleRate: 48000, bits: 32, channels: 1 }

  constructor(o: BarsOptions) {
    this.#o = o
    this.#buildMeter()
    this.#bindStatus()
    this.syncPanels()
    this.setFree(null)
    this.setCursor(null)
    this.updateFile(0, this.#format)
  }

  // ---------- Window Toggles ----------

  /** Whether the deck part a Cool Edit command id shows and hides is on. False for other ids. */
  isCommandOn(commandId: number): boolean {
    const id = COMMAND_PANELS[commandId]
    return id ? this.#layout.panels[id] : false
  }

  /** Toggles a deck part by its Cool Edit command id. */
  toggleCommand(commandId: number): void {
    const id = COMMAND_PANELS[commandId]
    if (!id) return
    this.#layout = togglePanel(this.#layout, id)
    save(LAYOUT_KEY, serializeLayout(this.#layout))
    this.syncPanels()
    window.dispatchEvent(new Event('resize'))
  }

  /** Applies the layout to the page and marks the toolbar buttons and menu items that are on. */
  syncPanels(): void {
    const { panels, fields } = this.#layout
    for (const el of document.querySelectorAll<HTMLElement>('[data-panel]')) {
      el.hidden = !panels[el.dataset.panel as PanelId]
    }
    const deckParts: PanelId[] = ['transport', 'zoom', 'time', 'selview']
    byId('deck').hidden = deckParts.every((p) => !panels[p])
    for (const el of document.querySelectorAll<HTMLElement>('[data-field]')) {
      el.hidden = !fields[el.dataset.field as FieldId]
    }
    for (const el of document.querySelectorAll<HTMLElement>('[data-cmd]')) {
      const id = COMMAND_PANELS[Number(el.dataset.cmd)]
      if (!id) continue
      el.classList.toggle('on', panels[id])
      el.setAttribute('aria-pressed', String(panels[id]))
    }
  }

  // ---------- Level meter ----------

  #buildRows(count: number) {
    const rows = byId('meter-rows')
    rows.replaceChildren()
    this.#rows = []
    for (let i = 0; i < count; i++) {
      const row = document.createElement('div')
      row.className = 'meter-row'
      const meter = document.createElement('div')
      meter.className = 'meter'
      const cover = document.createElement('div')
      cover.className = 'cover'
      const peak = document.createElement('div')
      peak.className = 'peak'
      const valley = document.createElement('div')
      valley.className = 'valley'
      meter.append(cover, peak, valley)
      const clip = document.createElement('button')
      clip.type = 'button'
      clip.className = 'clip'
      clip.title = 'Clip indicator. Click to clear.'
      clip.setAttribute('aria-label', 'Clip indicator')
      clip.addEventListener('click', () => this.clearClips())
      row.append(meter, clip)
      rows.append(row)
      this.#rows.push({ state: newChannel(), amp: 0, cover, peak, valley, meter, clip })
    }
    this.#applyRange()
    this.#draw()
  }

  #buildMeter() {
    this.#buildRows(1)
    const bar = byId('meterbar')
    bar.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      openCheckMenu(e, this.#meterMenu(), (id) => this.#pickMeter(id))
    })
    bar.addEventListener('dblclick', (e) => {
      if (!(e.target as Element).closest('.clip')) this.#o.toggleMonitor()
    })
  }

  #applyRange() {
    const { rangeDb } = this.#meter
    const stops = meterSegments(rangeDb).map((s) => `var(--meter-${s.color}) ${s.from * 100}% ${s.to * 100}%`)
    for (const r of this.#rows) r.meter.style.background = `linear-gradient(90deg, ${stops.join(', ')})`
    const scale = byId('scale')
    scale.replaceChildren()
    for (const t of scaleTicks(rangeDb)) {
      const s = document.createElement('span')
      s.textContent = t.label
      s.style.left = `${t.fraction * 100}%`
      scale.append(s)
    }
  }

  #meterMenu(): (CheckMenuItem | '-')[] {
    const m = this.#meter
    return [
      menuItem('monitor', 'Monitor Record Level', this.#o.monitoring()),
      menuItem('show-play', 'Show on Play and Record', m.showOnPlayRecord),
      menuItem('clear-clips', 'Clear Clip Indicators', false),
      menuItem('dc', 'Adjust for DC', false, false),
      menuItem('valleys', 'Show Valleys', m.showValleys),
      '-',
      ...METER_RANGES.map((r) => menuItem(`range-${r}`, `${r}dB Range`, m.rangeDb === r, true, true)),
      '-',
      menuItem('dynamic', 'Dynamic Peaks', m.peakMode === 'dynamic', true, true),
      menuItem('static', 'Static Peaks', m.peakMode === 'static', true, true),
    ]
  }

  #pickMeter(id: string) {
    let m = this.#meter
    if (id === 'monitor') return this.#o.toggleMonitor()
    if (id === 'clear-clips') return this.clearClips()
    if (id === 'show-play') m = { ...m, showOnPlayRecord: !m.showOnPlayRecord }
    else if (id === 'valleys') m = { ...m, showValleys: !m.showValleys }
    else if (id === 'dynamic' || id === 'static') m = { ...m, peakMode: id }
    else if (id.startsWith('range-')) m = { ...m, rangeDb: Number(id.slice(6)) as MeterRange }
    else return
    this.#meter = m
    save(METER_KEY, serializeMeterOptions(m))
    this.#applyRange()
    this.#draw()
  }

  /** Options > Show Levels on Play and Record. */
  toggleShowOnPlayRecord(): void {
    this.#pickMeter('show-play')
  }

  get showOnPlayRecord(): boolean {
    return this.#meter.showOnPlayRecord
  }

  /** Resets the clip lights and peak markers. */
  clearClips(): void {
    for (const r of this.#rows) r.state = clearChannel(r.state)
    this.#draw()
  }

  /** Feeds one peak amplitude (1 is full scale) per channel. Playback and recording readings follow the Show option. */
  pushLevel(peaks: number[], source: LevelSource): void {
    if (source !== 'monitor' && !this.#meter.showOnPlayRecord) return
    if (peaks.length !== this.#rows.length && peaks.length > 0) this.#buildRows(peaks.length)
    this.#rows.forEach((r, i) => (r.amp = peaks[i] ?? peaks[0] ?? 0))
    this.#lastReadMs = performance.now()
    if (!this.#running) {
      this.#running = true
      requestAnimationFrame(this.#frame)
    }
  }

  #frame = () => {
    const now = performance.now()
    const fresh = now - this.#lastReadMs < STALE_MS
    for (const r of this.#rows) r.state = stepChannel(r.state, fresh ? r.amp : 0, now, this.#meter.peakMode)
    this.#draw()
    if (now - this.#lastReadMs < PEAK_HOLD_MS + STALE_MS * 2) requestAnimationFrame(this.#frame)
    else this.#running = false
  }

  #draw() {
    const { rangeDb, showValleys } = this.#meter
    for (const r of this.#rows) {
      const s = r.state
      r.cover.style.width = `${(1 - meterPosition(s.level, rangeDb)) * 100}%`
      r.peak.hidden = s.peak <= 0
      r.peak.style.left = `${meterPosition(s.peak, rangeDb) * 100}%`
      r.valley.hidden = !showValleys || s.valley === null || s.valley <= 0
      r.valley.style.left = `${meterPosition(s.valley ?? 0, rangeDb) * 100}%`
      r.clip.classList.toggle('lit', s.clipped)
    }
  }

  // ---------- Status bar ----------

  #field(id: FieldId): HTMLElement {
    return byId(id === 'size-time' ? 'len' : `st-${id}`)
  }

  #bindStatus() {
    const bar = byId('statusbar')
    bar.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      const items: (CheckMenuItem | '-')[] = [
        ...STATUS_FIELDS.map((f) => ({
          id: f.id,
          label: f.label,
          checked: this.#layout.fields[f.id],
          enabled: true,
        })),
        '-',
        { id: 'hide', label: 'Hide', checked: false, enabled: true },
      ]
      openCheckMenu(e, items, (id) => {
        if (id === 'hide') return this.toggleCommand(468)
        this.#layout = toggleField(this.#layout, id as FieldId)
        save(LAYOUT_KEY, serializeLayout(this.#layout))
        this.syncPanels()
      })
    })
    const keys = () => {
      const down = { ctrl: false, shift: false, alt: false }
      return (e: KeyboardEvent | null) => {
        const m = e ? modifiersFrom(down, e) : down
        for (const b of this.#field('modifiers').querySelectorAll<HTMLElement>('b[data-key]')) {
          b.classList.toggle('on', m[b.dataset.key as keyof typeof m])
        }
      }
    }
    const show = keys()
    window.addEventListener('keydown', show)
    window.addEventListener('keyup', show)
    window.addEventListener('blur', () => show(null))
  }

  /** The Sample Format field. */
  setFormat(format: SampleFormat): void {
    this.#field('format').textContent = formatFormat(format.sampleRate, format.bits, format.channels)
    const rows = Math.max(1, format.channels)
    if (!this.#running && rows !== this.#rows.length) this.#buildRows(rows)
  }

  /** The Sample Format and File Size (K) fields, from the open file's length in samples and its format. */
  updateFile(lengthSamples: number, format: SampleFormat): void {
    const { sampleRate, bits, channels } = format
    const key = `${lengthSamples}/${sampleRate}/${bits}/${channels}`
    if (key === this.#sizeKey) return
    this.#sizeKey = key
    this.#format = format
    this.setFormat(format)
    this.#field('size-k').textContent = formatBytes(lengthSamples * (bits / 8) * channels)
  }

  /** Data Under Cursor. Null clears it. */
  setCursor(text: string | null): void {
    const el = this.#field('cursor')
    el.textContent = text ?? '—'
    el.classList.toggle('dim', text === null)
  }

  /** Free space in bytes, or null when the browser can't say. */
  setFree(bytes: number | null): void {
    const k = this.#field('free-k')
    const t = this.#field('free-time')
    const { sampleRate, bits, channels } = this.#format
    const bytesPerSecond = sampleRate * (bits / 8) * channels
    k.textContent = bytes === null ? '— free' : `${formatBytes(bytes)} free`
    t.textContent = bytes === null ? '— free' : `${formatLongTime(bytes / bytesPerSecond)} free`
    k.classList.toggle('dim', bytes === null)
    t.classList.toggle('dim', bytes === null)
  }
}
