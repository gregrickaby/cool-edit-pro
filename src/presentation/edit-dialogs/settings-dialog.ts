// Options > Settings: Cool Edit's tabbed Settings dialog. Controls the app has no feature for stay greyed out.

import { openDialog } from '../dialog.ts'
import { SETTINGS_HELP, openHelp } from '../help-pages.ts'
import type { DialogHandle } from '../dialog.ts'
import {
  BOUNDARY_DB_RANGE,
  COLOR_ELEMENTS,
  CROSSFADE_MS_RANGE,
  CUSTOM_FPS_RANGE,
  FIXED_ON_IDS,
  FRAME_ID,
  SETTINGS_TABS,
  SETTING_ID,
  applyColorScheme,
  colorSchemes,
  deleteColorScheme,
  elementColor,
  greyedIds,
  parseColorScheme,
  parseNumberField,
  parseUndoLevels,
  saveColorScheme,
  setSelTransparency,
  settingsFrame,
  setElementColor,
  settingsPages,
  type DisplayPrefs,
} from './settings-model.ts'

export interface SettingsOptions {
  /** The prefs the dialog starts with. */
  prefs: DisplayPrefs
  /** Called with the new prefs when the user presses OK. */
  apply: (prefs: DisplayPrefs) => void
}

const DEFAULT_TRANSPARENCY = 60

/** Opens the Settings dialog. */
export function openSettings(o: SettingsOptions): DialogHandle {
  const h = openDialog(settingsFrame(), {
    tabs: settingsPages().map((page, i) => ({ label: SETTINGS_TABS[i].label, page })),
    disabled: greyedIds(),
  })
  h.onHelp(() => openHelp(SETTINGS_HELP))
  const p = o.prefs
  for (const id of FIXED_ON_IDS) h.setValue(id, true)
  h.setValue(SETTING_ID.liveUpdate, p.liveUpdate)
  h.setValue(SETTING_ID.autoScroll, p.autoScroll)
  h.setValue(SETTING_ID.centerLines, p.centerLines)
  h.setValue(SETTING_ID.symmetricDither, p.symmetricDither)
  h.setValue(SETTING_ID.gridLines, p.gridLines)
  h.setValue(SETTING_ID.boundaryLines, p.boundaryLines)
  h.setValue(SETTING_ID.cursorArrow, p.mouseCursor === 'arrow')
  h.setValue(SETTING_ID.cursorIBeam, p.mouseCursor === 'ibeam')
  h.setValue(SETTING_ID.highlightAfterPaste, p.highlightAfterPaste)
  h.setValue(SETTING_ID.selectView, p.defaultSelection === 'view')
  h.setValue(SETTING_ID.selectEntire, p.defaultSelection === 'entire')
  h.setValue(SETTING_ID.undoEnabled, p.undoEnabled)
  h.setValue(SETTING_ID.undoLevels, String(p.undoLevels))
  h.setValue(SETTING_ID.resumeAbort, p.autoScrollResume === 'abort')
  h.setValue(SETTING_ID.resumeEnter, p.autoScrollResume === 'enter')
  h.setValue(SETTING_ID.resumeImmediate, p.autoScrollResume === 'immediate')
  h.setValue(SETTING_ID.customFps, String(p.customFps))
  h.setValue(SETTING_ID.boundaryDb, String(p.boundaryDb))
  h.setValue(SETTING_ID.crossfadeEdits, p.crossfadeEdits)
  h.setValue(SETTING_ID.smoothDelete, p.smoothDelete)
  h.setValue(SETTING_ID.crossfadeMs, String(p.crossfadeMs))
  const syncUndo = () => h.setEnabled(SETTING_ID.undoLevels, h.value(SETTING_ID.undoEnabled) === true)
  syncUndo()
  h.onCommand(SETTING_ID.undoEnabled, syncUndo)
  const resumeIds = [SETTING_ID.resumeAbort, SETTING_ID.resumeEnter, SETTING_ID.resumeImmediate]
  const syncResume = () => {
    for (const id of resumeIds) h.setEnabled(id, h.value(SETTING_ID.autoScroll) === true)
  }
  syncResume()
  h.onCommand(SETTING_ID.autoScroll, syncResume)
  const syncCrossfade = () => h.setEnabled(SETTING_ID.crossfadeMs, h.value(SETTING_ID.crossfadeEdits) === true)
  syncCrossfade()
  h.onCommand(SETTING_ID.crossfadeEdits, syncCrossfade)
  let colors = p
  const picker = colorPicker(h)
  const elementList = h.control(SETTING_ID.colorElements)
  const element = () =>
    COLOR_ELEMENTS[elementList instanceof HTMLSelectElement ? elementList.selectedIndex : 0] ?? COLOR_ELEMENTS[0]
  const showColor = () => {
    if (picker) picker.value = elementColor(colors, element().key)
  }
  h.setOptions(
    SETTING_ID.colorElements,
    COLOR_ELEMENTS.map((e) => e.label),
    0,
  )
  const isUserScheme = (name: unknown) => colors.userSchemes.some(([n]) => n === name)
  const listSchemes = (selected: string | null) => {
    const names = colorSchemes(colors).map(([name]) => name)
    h.setOptions(SETTING_ID.colorScheme, names, selected === null ? -1 : names.indexOf(selected))
    h.setEnabled(SETTING_ID.deleteScheme, isUserScheme(selected))
  }
  let lastTransparency = p.selTransparency < 0 ? DEFAULT_TRANSPARENCY : p.selTransparency
  const showTransparency = () => {
    const inverted = colors.selTransparency < 0
    if (!inverted) lastTransparency = colors.selTransparency
    h.setValue(SETTING_ID.selTransparency, lastTransparency)
    h.setValue(SETTING_ID.selInvert, inverted)
    h.setEnabled(SETTING_ID.selTransparency, !inverted)
  }
  h.setRange(SETTING_ID.selTransparency, 0, 100)
  h.setVisible(SETTING_ID.selInvert, true)
  listSchemes(null)
  showColor()
  showTransparency()
  h.onCommand(SETTING_ID.colorElements, showColor)
  h.onCommand(SETTING_ID.colorScheme, (name) => {
    const scheme = colorSchemes(colors).find(([n]) => n === name)
    h.setEnabled(SETTING_ID.deleteScheme, isUserScheme(name))
    if (!scheme) return
    colors = applyColorScheme(colors, parseColorScheme(scheme[1]))
    showColor()
    showTransparency()
  })
  h.onCommand(SETTING_ID.selTransparency, (v) => {
    colors = setSelTransparency(colors, Number(v))
  })
  h.onCommand(SETTING_ID.selInvert, (on) => {
    colors = setSelTransparency(colors, on === true ? -1 : lastTransparency)
    showTransparency()
  })
  h.onCommand(SETTING_ID.saveScheme, () => {
    const name = window.prompt('Name for the color scheme:')?.trim()
    if (!name) return
    const next = saveColorScheme(colors, name)
    if (next === colors) return
    colors = next
    listSchemes(name)
  })
  h.onCommand(SETTING_ID.deleteScheme, () => {
    const name = h.value(SETTING_ID.colorScheme)
    if (typeof name !== 'string' || !isUserScheme(name)) return
    colors = deleteColorScheme(colors, name)
    listSchemes(null)
  })
  picker?.addEventListener('input', () => {
    colors = setElementColor(colors, element().key, picker.value)
  })
  h.onCommand(SETTING_ID.changeColor, () => picker?.click())
  const field = (id: number) => String(h.value(id))
  h.onCommand(FRAME_ID.ok, () => {
    const on = (id: number) => h.value(id) === true
    o.apply({
      liveUpdate: on(SETTING_ID.liveUpdate),
      autoScroll: on(SETTING_ID.autoScroll),
      centerLines: on(SETTING_ID.centerLines),
      symmetricDither: on(SETTING_ID.symmetricDither),
      gridLines: on(SETTING_ID.gridLines),
      boundaryLines: on(SETTING_ID.boundaryLines),
      mouseCursor: on(SETTING_ID.cursorArrow) ? 'arrow' : 'ibeam',
      highlightAfterPaste: on(SETTING_ID.highlightAfterPaste),
      undoEnabled: on(SETTING_ID.undoEnabled),
      undoLevels: parseUndoLevels(String(h.value(SETTING_ID.undoLevels)), p.undoLevels),
      defaultSelection: on(SETTING_ID.selectEntire) ? 'entire' : 'view',
      autoScrollResume: on(SETTING_ID.resumeAbort) ? 'abort' : on(SETTING_ID.resumeImmediate) ? 'immediate' : 'enter',
      customFps: parseNumberField(field(SETTING_ID.customFps), p.customFps, CUSTOM_FPS_RANGE),
      boundaryDb: parseNumberField(field(SETTING_ID.boundaryDb), p.boundaryDb, BOUNDARY_DB_RANGE),
      crossfadeEdits: on(SETTING_ID.crossfadeEdits),
      smoothDelete: on(SETTING_ID.smoothDelete),
      crossfadeMs: parseNumberField(field(SETTING_ID.crossfadeMs), p.crossfadeMs, CROSSFADE_MS_RANGE),
      colors: colors.colors,
      selHighlight: colors.selHighlight,
      selTransparency: colors.selTransparency,
      userSchemes: colors.userSchemes,
    })
    h.close()
  })
  return h
}

/** Puts a color input in the Colors tab's swatch, so the swatch shows the element's color and opens the picker. */
function colorPicker(h: DialogHandle): HTMLInputElement | null {
  const host = h.control(SETTING_ID.colorSwatch)?.parentElement
  if (!host) return null
  const input = document.createElement('input')
  input.type = 'color'
  input.name = 'color'
  input.setAttribute('aria-label', 'Color')
  host.classList.add('color-swatch')
  host.append(input)
  return input
}
