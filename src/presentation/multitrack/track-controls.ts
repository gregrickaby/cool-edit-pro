// The Multitrack View's track controls: one module per track with its name, Record, Solo and Mute, volume, pan, the
// output and record devices, Lock and FX. The column scrolls with the tracks.

import type { Multitrack } from '../../application/multitrack.ts'
import { MAX_TRACK_NAME } from '../../domain/multitrack.ts'
import { panText, volumeText } from './multitrack-view-model.ts'

export interface TrackControlsOptions {
  multitrack: Multitrack
  /** The column's scrolling list. */
  list: HTMLElement
  /** True while an effect, a mixdown or a converting insert holds the session; the controls then change nothing. */
  busy: () => boolean
  /** Called after a control changes a track, or a click makes one current. */
  changed: () => void
  /** The track's Rec button: opens the Recording Device dialog for track `index`. */
  recordDevice: (index: number) => void
  /** Called with the track when its FX button is clicked. */
  effectsRack: (index: number) => void
  /** Called with the track (already current) when its control module is right-clicked, outside the name box. */
  trackMenu: (e: MouseEvent, index: number) => void
}

interface Row {
  el: HTMLElement
  name: HTMLInputElement
  armed: HTMLButtonElement
  solo: HTMLButtonElement
  mute: HTMLButtonElement
  volume: HTMLOutputElement
  pan: HTMLOutputElement
  fx: HTMLButtonElement
}

function button(text: string, className: string, title: string, enabled = false): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = className
  b.textContent = text
  b.title = title
  b.disabled = !enabled
  return b
}

function box(className: string, name: string): HTMLOutputElement {
  const o = document.createElement('output')
  o.className = `mt-box ${className}`
  o.name = name
  return o
}

export class TrackControls {
  readonly #m: Multitrack
  readonly #list: HTMLElement
  readonly #busy: () => boolean
  readonly #changed: () => void
  readonly #recordDevice: (index: number) => void
  readonly #effectsRack: (index: number) => void
  readonly #trackMenu: (e: MouseEvent, index: number) => void
  readonly #rows: Row[] = []

  constructor(o: TrackControlsOptions) {
    this.#m = o.multitrack
    this.#list = o.list
    this.#busy = o.busy
    this.#changed = o.changed
    this.#recordDevice = o.recordDevice
    this.#effectsRack = o.effectsRack
    this.#trackMenu = o.trackMenu
    this.#list.replaceChildren(...this.#m.session.tracks.map((_, i) => this.#row(i)))
    this.update()
  }

  #row(i: number): HTMLElement {
    const track = () => this.#m.session.tracks[i]
    const el = document.createElement('div')
    el.className = 'mt-track'
    const name = document.createElement('input')
    name.className = 'mt-name'
    name.name = `track-${i + 1}-name`
    name.autocomplete = 'off'
    name.spellcheck = false
    name.maxLength = MAX_TRACK_NAME
    name.setAttribute('aria-label', `Track ${i + 1} name`)
    name.addEventListener('change', () => {
      if (this.#busy()) return void (name.value = track().name)
      track().name = name.value
      this.#changed()
    })
    const armed = button('R', 'mt-r', 'Record Arm', true)
    const solo = button('S', 'mt-s', 'Solo', true)
    const mute = button('M', 'mt-m', 'Mute', true)
    const toggle = (b: HTMLButtonElement, key: 'armed' | 'solo' | 'mute') =>
      b.addEventListener('click', () => {
        if (this.#busy()) return
        track()[key] = !track()[key]
        this.update()
        this.#changed()
      })
    toggle(armed, 'armed')
    toggle(solo, 'solo')
    toggle(mute, 'mute')
    const rsm = document.createElement('div')
    rsm.className = 'mt-rsm'
    rsm.append(armed, solo, mute)
    const rec = button('Rec 1', 'mt-dev', 'Record Device', true)
    rec.addEventListener('click', () => {
      if (!this.#busy()) this.#recordDevice(i)
    })
    const fx = button('FX', 'mt-lock', 'Effects Rack', true)
    fx.addEventListener('click', () => {
      if (!this.#busy()) this.#effectsRack(i)
    })
    const volume = box('mt-vol', `track-${i + 1}-volume`)
    const pan = box('mt-pan', `track-${i + 1}-pan`)
    el.append(
      name,
      rsm,
      volume,
      button('Out 1', 'mt-dev', 'Playback Device'),
      pan,
      rec,
      button('Lock', 'mt-lock mt-lock-btn', 'Lock for Play Only'),
      fx,
    )
    el.addEventListener('pointerdown', () => {
      if (this.#busy() || this.#m.currentTrack === i) return
      this.#m.currentTrack = i
      this.update()
      this.#changed()
    })
    el.addEventListener('contextmenu', (e) => {
      if (e.target === name) return
      e.preventDefault()
      this.#trackMenu(e, i)
    })
    this.#rows.push({ el, name, armed, solo, mute, volume, pan, fx })
    return el
  }

  /** Shows each track's settings and marks the current one. */
  update(): void {
    this.#m.session.tracks.forEach((t, i) => {
      const r = this.#rows[i]
      if (document.activeElement !== r.name) r.name.value = t.name
      r.armed.setAttribute('aria-pressed', String(t.armed))
      r.solo.setAttribute('aria-pressed', String(t.solo))
      r.mute.setAttribute('aria-pressed', String(t.mute))
      r.volume.value = volumeText(t.volumeDb)
      r.pan.value = panText(t.pan)
      r.fx.textContent = t.fx?.length ? `FX ${t.fx.length}` : 'FX'
      r.el.classList.toggle('current', i === this.#m.currentTrack)
    })
  }

  /** Sets each track module's height, with its separator, to match the tracks. */
  setPitch(px: number): void {
    this.#list.style.setProperty('--mt-pitch', `${px}px`)
  }

  /** Moves the column up by `px`, as the tracks scroll. */
  setScroll(px: number): void {
    this.#list.style.transform = `translateY(${-px}px)`
  }
}
