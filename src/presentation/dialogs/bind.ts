// DOM glue the effect dialogs share: edit boxes, sliders, radio groups, and the Presets box the host draws.

import { errorText } from '../../domain/error-text.ts'
import type { DialogHandle, DialogValue } from '../dialog.ts'
import type { EffectId } from '../../domain/settings.ts'
import { sliderRange, textToValue, valueToSlider, valueToText, sliderToValue } from './common.ts'
import type { ValueSpec } from './common.ts'
import type { ParamsOf, PresetItem, PresetStore } from './types.ts'

/** A control that can redraw itself from the dialog's state. */
export interface Bound {
  refresh(): void
}

/** Binds an edit box to a number. Typing sets it live. Leaving the box rewrites the text clamped and formatted. */
export function bindNumber(
  h: DialogHandle,
  editId: number,
  spec: ValueSpec,
  get: () => number,
  set: (v: number) => void,
): Bound {
  const refresh = () => h.setValue(editId, valueToText(get(), spec))
  h.onCommand(editId, (text) => {
    const v = textToValue(String(text), spec)
    if (v !== null) set(v)
  })
  h.control(editId)?.addEventListener('blur', () => {
    refresh()
    set(get())
  })
  refresh()
  return { refresh }
}

/** Binds a scroll bar or slider and its edit box to one number, so each follows the other. */
export function bindSlider(
  h: DialogHandle,
  sliderId: number,
  editId: number,
  spec: ValueSpec,
  get: () => number,
  set: (v: number) => void,
): Bound {
  const range = sliderRange(spec)
  h.setRange(sliderId, range.min, range.max)
  const syncSlider = () => h.setValue(sliderId, valueToSlider(get(), spec, range))
  const edit = bindNumber(h, editId, spec, get, (v) => {
    set(v)
    syncSlider()
  })
  h.onCommand(sliderId, (pos) => {
    set(sliderToValue(Number(pos), spec, range))
    edit.refresh()
  })
  syncSlider()
  return {
    refresh() {
      edit.refresh()
      syncSlider()
    },
  }
}

/** Binds a check box to a boolean. */
export function bindCheck(h: DialogHandle, id: number, get: () => boolean, set: (v: boolean) => void): Bound {
  h.onCommand(id, (v) => set(Boolean(v)))
  const refresh = () => h.setValue(id, get())
  refresh()
  return { refresh }
}

/** The index of the checked radio button among `ids`, or -1. */
export function radioValue(h: DialogHandle, ids: readonly number[]): number {
  return ids.findIndex((id) => h.value(id) === true)
}

/** Checks one radio button of a group. */
export function selectRadio(h: DialogHandle, ids: readonly number[], index: number): void {
  ids.forEach((id, i) => h.setValue(id, i === index))
}

/** Runs `fn` with the index of the radio button that the user picks. */
export function onRadio(h: DialogHandle, ids: readonly number[], fn: (index: number) => void): void {
  ids.forEach((id, i) =>
    h.onCommand(id, (v) => {
      if (v === true) fn(i)
    }),
  )
}

/** Disables controls and, for edits and combos, shows a fixed text in them. */
export function lock(h: DialogHandle, ids: readonly number[], value?: DialogValue): void {
  for (const id of ids) {
    if (value !== undefined) h.setValue(id, value)
    h.setEnabled(id, false)
  }
}

/** Changes the label of a text control. */
export function setLabel(h: DialogHandle, id: number, text: string): void {
  const el = h.control(id)
  if (el) el.textContent = text
}

/** The control's box in the dialog body, as a new element that sits over it. */
export function overlayOn(h: DialogHandle, id: number, className: string): HTMLElement | null {
  const host = h.control(id)?.closest<HTMLElement>('.dlg-ctl')
  if (!host?.parentElement) return null
  const el = document.createElement('div')
  el.className = className
  for (const k of ['left', 'top', 'width', 'height'] as const) el.style[k] = host.style[k]
  host.parentElement.append(el)
  return el
}

export interface PresetBoxOptions<E extends EffectId> {
  handle: DialogHandle
  /** The template's frame that marks where the Presets box goes. */
  frameId: number
  effect: E
  store: PresetStore
  /** Name of the preset to select first. Its values are already in the dialog, so they aren't applied again. */
  initial: string
  params: () => ParamsOf<E>
  /** Gets the picked preset too, for effects whose short factory presets keep some current values. */
  apply: (params: ParamsOf<E>, preset: PresetItem<ParamsOf<E>>) => void
  status: (message: string) => void
}

/** Cool Edit's Presets box: a list with Add and Del. The host draws it, so no template holds it. */
export function mountPresetBox<E extends EffectId>(o: PresetBoxOptions<E>): void {
  const box = overlayOn(o.handle, o.frameId, 'dlg-presets')
  if (!box) return
  const head = document.createElement('div')
  head.className = 'dlg-presets-head'
  const title = document.createElement('span')
  title.textContent = 'Presets'
  const add = document.createElement('button')
  add.type = 'button'
  add.textContent = 'Add'
  const del = document.createElement('button')
  del.type = 'button'
  del.textContent = 'Del'
  head.append(title, add, del)
  const list = document.createElement('select')
  list.size = 6
  list.setAttribute('aria-label', 'Presets')
  list.name = 'presets'
  box.append(head, list)

  let items: PresetItem<ParamsOf<E>>[] = []
  const selected = () => items.find((p) => p.id === list.value)
  const render = (id?: string) => {
    list.replaceChildren(...items.map((p) => new Option(p.name, p.id)))
    const pick = items.find((p) => p.id === id) ?? items[0]
    if (pick) list.value = pick.id
    del.disabled = selected()?.builtIn ?? true
  }
  const fail = (e: unknown) => o.status(errorText(e))
  const attempt = (fn: () => Promise<void>) => {
    fn().catch(fail)
  }

  list.addEventListener('change', () => {
    const p = selected()
    del.disabled = p?.builtIn ?? true
    if (p) o.apply(structuredClone(p.params), p)
  })
  add.addEventListener('click', () => {
    const name = window.prompt('Name for the new preset:')?.trim()
    if (!name) return
    attempt(async () => {
      const saved = await o.store.save(o.effect, name, structuredClone(o.params()))
      items = await o.store.list(o.effect)
      render(saved.id)
      o.status(`Saved preset “${saved.name}”.`)
    })
  })
  del.addEventListener('click', () => {
    const p = selected()
    if (!p || p.builtIn) return
    attempt(async () => {
      await o.store.remove(p.id)
      items = await o.store.list(o.effect)
      render()
      o.status(`Deleted preset “${p.name}”.`)
      const next = selected()
      if (next) o.apply(structuredClone(next.params), next)
    })
  })
  attempt(async () => {
    const all = await o.store.list(o.effect)
    if (o.handle.closed) return
    items = all
    const initial = all.find((p) => p.name === o.initial)
    render(initial?.id)
    if (!initial) {
      list.selectedIndex = -1
      del.disabled = true
    }
  })
}

/** One slider and its edit box, or an edit box alone. */
export interface Row<K extends string> {
  key: K
  edit: number
  slider?: number
}

/** Binds every row to `get` and `set`. Returns the bindings by key, so a caller can refresh the others after one changes. */
export function bindRows<K extends string>(
  h: DialogHandle,
  rows: readonly Row<K>[],
  specs: Record<K, ValueSpec>,
  get: (key: K) => number,
  set: (key: K, value: number) => void,
): Map<K, Bound> {
  const out = new Map<K, Bound>()
  for (const r of rows) {
    const read = () => get(r.key)
    const write = (v: number) => set(r.key, v)
    out.set(
      r.key,
      r.slider === undefined
        ? bindNumber(h, r.edit, specs[r.key], read, write)
        : bindSlider(h, r.slider, r.edit, specs[r.key], read, write),
    )
  }
  return out
}

/** One entry of a Presets box. Without `apply`, picking it changes nothing. */
export interface NamedPreset {
  name: string
  apply?: () => void
}

export const PRESETS_NOT_PORTED = 'Preset values for this effect aren’t available yet.'

export interface NamedPresetsOptions {
  /** Height of the box in px. Defaults to the frame's. */
  heightPx?: number
  /** Hides the template's frame, so only the host's box shows. */
  hideFrame?: boolean
  /** Where messages go. Picking a preset that has no `apply` says the values aren't available. */
  status?: (message: string) => void
  /** Name of the preset to select first. Its values are already in the dialog, so they aren't applied again. */
  initial?: string
  /** Turns Add and Del on. Presets the user adds last until the dialog closes. `capture` reads the dialog's values and returns what applies them later. */
  session?: { capture: () => () => void }
}

/** Cool Edit's Presets box for effects whose presets aren't stored: empty, names only, or factory presets that apply values. */
export function mountNamedPresets(
  h: DialogHandle,
  frameId: number,
  presets: readonly NamedPreset[],
  o: NamedPresetsOptions = {},
): void {
  const box = overlayOn(h, frameId, 'dlg-presets')
  if (!box) return
  if (o.heightPx) box.style.height = `${o.heightPx}px`
  if (o.hideFrame) h.setVisible(frameId, false)
  const head = document.createElement('div')
  head.className = 'dlg-presets-head'
  const title = document.createElement('span')
  title.textContent = 'Presets'
  const add = document.createElement('button')
  add.type = 'button'
  add.textContent = 'Add'
  add.disabled = !o.session
  const del = document.createElement('button')
  del.type = 'button'
  del.textContent = 'Del'
  del.disabled = true
  head.append(title, add, del)
  const list = document.createElement('select')
  list.size = 6
  list.disabled = presets.length === 0 && !o.session
  list.setAttribute('aria-label', 'Presets')
  list.name = 'presets'
  box.append(head, list)

  const items: (NamedPreset & { builtIn: boolean })[] = presets.map((p) => ({ ...p, builtIn: true }))
  const selected = () => items[list.selectedIndex]
  const syncDel = () => {
    del.disabled = !o.session || (selected()?.builtIn ?? true)
  }
  const render = (name?: string) => {
    list.replaceChildren(...items.map((p, i) => new Option(p.name, String(i))))
    const at = items.findIndex((p) => p.name === name)
    list.selectedIndex = at >= 0 ? at : name !== undefined && items.length ? 0 : -1
    syncDel()
  }
  list.addEventListener('change', () => {
    syncDel()
    const p = selected()
    if (!p) return
    if (p.apply) p.apply()
    else o.status?.(PRESETS_NOT_PORTED)
  })
  const session = o.session
  if (session) {
    add.addEventListener('click', () => {
      const name = window.prompt('Name for the new preset:')?.trim()
      if (!name) return
      const at = items.findIndex((p) => p.name === name)
      if (at >= 0 && items[at].builtIn) {
        o.status?.(`“${name}” is a built-in preset. Pick another name.`)
        return
      }
      const entry = { name, apply: session.capture(), builtIn: false }
      if (at >= 0) items[at] = entry
      else items.push(entry)
      render(name)
      o.status?.(`Saved preset “${name}”.`)
    })
    del.addEventListener('click', () => {
      const p = selected()
      if (!p || p.builtIn) return
      items.splice(items.indexOf(p), 1)
      render('')
      o.status?.(`Deleted preset “${p.name}”.`)
      selected()?.apply?.()
    })
  }
  render(o.initial)
}

/** A factory preset: a name and the effect's whole settings. */
export interface FactoryPreset<P> {
  name: string
  params: P
}

export interface FactoryPresetOptions<P> {
  handle: DialogHandle
  /** The template's frame that marks where the Presets box goes. */
  frameId: number
  presets: readonly FactoryPreset<P>[]
  /** Name of the preset to select first. Its values are already in the dialog. */
  initial: string
  get: () => P
  apply: (params: P) => void
  status: (message: string) => void
}

/** The Presets box for an effect with factory presets. The user's own Add and Del last until the dialog closes. */
export function mountFactoryPresets<P>(o: FactoryPresetOptions<P>): void {
  mountNamedPresets(
    o.handle,
    o.frameId,
    o.presets.map((p) => ({ name: p.name, apply: () => o.apply(structuredClone(p.params)) })),
    {
      status: o.status,
      initial: o.initial,
      session: {
        capture() {
          const saved = structuredClone(o.get())
          return () => o.apply(structuredClone(saved))
        },
      },
    },
  )
}
