// The Edit View's and the Multitrack View's menu bars and toolbars: which commands the page handles itself, the check
// marks and radio choices the menus read when they open, and the toolbar buttons shown pressed. main.ts builds it where
// the menus come first, so every part of the page it reaches is read lazily.

import type { Multitrack } from '../../application/multitrack.ts'
import type { WaveBlock } from '../../domain/multitrack.ts'
import { buildMenuModel, buildMultitrackMenuModel, type MenuView } from './menu-model.ts'
import type { MenuBarOptions, Menus } from './menus.ts'
import type { Bars } from './bars.ts'
import type { EditDialogs } from '../edit-dialogs/edit-dialogs.ts'
import type { MultitrackDialogs } from '../multitrack/multitrack-dialogs.ts'
import type { MultitrackView } from '../multitrack/multitrack-view.ts'
import { fillMenuLabel } from '../multitrack/multitrack-view-model.ts'
import { COMMAND_PANELS } from './status-model.ts'
import { THEMES, type ThemeId } from './theme-model.ts'
import {
  DEFAULT_MULTITRACK_TOOLBAR_PREFS,
  buildMultitrackToolbarModel,
  type ToolbarGroupView,
  type ToolbarPrefs,
} from './toolbar-model.ts'
import type { Toolbars } from './toolbars.ts'
import type { Transport } from '../edit-view/transport.ts'
import type { WaveView } from '../edit-view/wave-view.ts'
import { AMP_FORMATS, TIME_FORMATS } from '../waveform.ts'
import type { EditChannelPref } from '../ui-prefs-model.ts'
import { ISSUES_URL, README_URL, REPO_URL } from '../help-pages.ts'

/** How a toolbar container is built: its view's groups and saved choices, and the view switch drawn first. */
export interface ToolbarsRequest {
  /** The id of the container the toolbars fill. */
  host: string
  changed: () => void
  local: Record<number, () => void>
  /** The Multitrack View's groups, storage key and defaults. The Edit View's when left out. */
  view?: { model: ToolbarGroupView[]; storageKey: string; defaults: ToolbarPrefs }
  /** Which view the first button switches to: the Multitrack View from the Edit View's toolbars. */
  switchTo: 'multitrack' | 'edit'
}

/** The parts of a toolbar element the pressed states use. */
export interface PressedElement {
  classList: Pick<DOMTokenList, 'toggle'>
  setAttribute: (name: string, value: string) => void
}

export interface MenuBarsDeps {
  /** Fills the menu bar with this id. */
  renderMenuBar: (barId: string, model: MenuView[], options: MenuBarOptions) => void
  createToolbars: (request: ToolbarsRequest) => Pick<Toolbars, 'render' | 'setShown' | 'openPopup'>
  /** The toolbar buttons and menu items of a Cool Edit command. */
  pressed: (commandId: number) => Iterable<PressedElement>
  /** These are lazy: the page builds them after the menus. */
  menus: () => Pick<Menus, 'close'>
  bars: () => Pick<Bars, 'toggleCommand' | 'isCommandOn' | 'syncPanels' | 'showOnPlayRecord' | 'toggleShowOnPlayRecord'>
  wave: () => Pick<WaveView, 'timeFormat' | 'ampFormat' | 'setTimeFormat' | 'setAmpFormat'>
  transport: () => Pick<Transport, 'monitoring' | 'toggleMonitor'>
  editDialogs: () => Pick<EditDialogs, 'openSettings'>
  mtDialogs: () => Pick<MultitrackDialogs, 'openDevices' | 'mixerShown' | 'trackEqShown'>
  multitrack: () => Pick<Multitrack, 'snapping' | 'rulerSnap' | 'selected' | 'currentTrack' | 'emptyTrack'>
  mtView: () => Pick<MultitrackView, 'envelopes' | 'setEnvelopes'>
  editChannel: () => EditChannelPref
  /** The theme in use, read when a menu opens. */
  theme: () => ThemeId
  setTheme: (id: ThemeId) => void
  multitrackShown: () => boolean
  updateButtons: () => void
  saveUi: () => void
  openFavorites: () => void
  openEditViewHelp: () => void
  /** Opens an outside page in a new tab. */
  openLink: (url: string) => void
}

export interface MenuBars {
  toolbars: Pick<Toolbars, 'render' | 'setShown' | 'openPopup'>
  toolbarsMt: Pick<Toolbars, 'render' | 'setShown' | 'openPopup'>
  /** Shows the envelope and snapping toggles' toolbar buttons pressed or not. */
  syncEnvelopeButtons: () => void
  /** Shows the Edit Left, Right or Both button of the channel being edited pressed. */
  syncEditChannelButtons: () => void
  /** Runs a snapping change, then shows the buttons and saves the toggles. */
  toggleSnap: (change: () => void) => void
}

export function createMenuBars(deps: MenuBarsDeps): MenuBars {
  const closeMenus = () => deps.menus().close()
  // The View menu items and Window Toggles buttons that show and hide deck parts.
  const toggles: Record<number, () => void> = {}
  for (const id of Object.keys(COMMAND_PANELS).map(Number)) {
    toggles[id] = () => {
      closeMenus()
      deps.bars().toggleCommand(id)
    }
  }
  // The View menu's check marks and ruler formats. They're read when a menu opens, after `wave` and `bars` exist.
  const viewChecks: Record<number, () => boolean> = { 374: () => !deps.multitrackShown() }
  for (const id of Object.keys(COMMAND_PANELS).map(Number)) viewChecks[id] = () => deps.bars().isCommandOn(id)
  const formatRadios: Record<number, () => boolean> = {}
  const formatItems: Record<number, () => void> = {}
  for (const f of TIME_FORMATS) {
    formatRadios[f.command] = () => deps.wave().timeFormat === f.id
    if (f.enabled)
      formatItems[f.command] = () => {
        closeMenus()
        deps.wave().setTimeFormat(f.id)
      }
  }
  for (const f of AMP_FORMATS) {
    formatRadios[f.command] = () => deps.wave().ampFormat === f.id
    if (f.enabled)
      formatItems[f.command] = () => {
        closeMenus()
        deps.wave().setAmpFormat(f.id)
      }
  }
  // The View > Theme items, shared by both bars.
  const themeRadios: Record<number, () => boolean> = {}
  const themeItems: Record<number, () => void> = {}
  for (const t of THEMES) {
    themeRadios[t.commandId] = () => deps.theme() === t.id
    themeItems[t.commandId] = () => {
      closeMenus()
      // Setting a theme resets the wave colors, so the checked one leaves them as the user set them.
      if (deps.theme() !== t.id) deps.setTheme(t.id)
    }
  }
  // The Options items both views share: the meter toggles, Settings and Device Order.
  const optionChecks: Record<number, () => boolean> = {
    5030: () => deps.transport().monitoring,
    644: () => deps.bars().showOnPlayRecord,
  }
  const helpItems: Record<number, () => void> = {
    541: () => {
      closeMenus()
      deps.openEditViewHelp()
    },
    663: () => {
      closeMenus()
      deps.openLink(ISSUES_URL)
    },
    848: () => {
      closeMenus()
      deps.openLink(README_URL)
    },
    661: () => {
      closeMenus()
      deps.openLink(REPO_URL)
    },
  }
  const optionItems: Record<number, () => void> = {
    5030: () => {
      closeMenus()
      deps.transport().toggleMonitor()
    },
    644: () => {
      closeMenus()
      deps.bars().toggleShowOnPlayRecord()
    },
    5040: () => {
      closeMenus()
      deps.editDialogs().openSettings()
    },
    687: () => {
      closeMenus()
      void deps.mtDialogs().openDevices()
    },
  }
  deps.renderMenuBar('menubar', buildMenuModel(), {
    checks: { ...viewChecks, ...optionChecks },
    radios: { ...formatRadios, ...themeRadios },
    local: {
      ...toggles,
      ...formatItems,
      ...themeItems,
      ...optionItems,
      ...helpItems,
      374: closeMenus,
      550: () => {
        closeMenus()
        toolbars.openPopup()
      },
      357: () => {
        closeMenus()
        deps.openFavorites()
      },
    },
  })
  const toolbarsChanged = () => {
    deps.updateButtons()
    deps.bars().syncPanels()
    if (deps.multitrackShown()) syncEnvelopeButtons()
    else syncEditChannelButtons()
  }
  const toolbars = deps.createToolbars({
    host: 'toolbars',
    changed: toolbarsChanged,
    local: toggles,
    switchTo: 'multitrack',
  })
  toolbars.render()

  // The snapping toggles' check states, with the envelope toggles'.
  const snapChecks: Record<number, () => boolean> = {
    487: () => deps.multitrack().snapping.blocks,
    488: () => deps.multitrack().snapping.rulerCoarse,
    486: () => deps.multitrack().snapping.rulerFine,
    3435: () => deps.multitrack().rulerSnap !== null,
  }

  // The Multitrack View's envelope toggles: Show Pan Envelopes, Show Volume Envelopes and Enable Envelope Editing.
  const envelopeCommands = { 482: 'pan', 483: 'volume', 484: 'edit' } as const
  const envelopeToggles: Record<number, () => void> = {}
  const envelopeChecks: Record<number, () => boolean> = { ...snapChecks }
  for (const [id, key] of Object.entries(envelopeCommands)) {
    envelopeChecks[Number(id)] = () => deps.mtView().envelopes[key]
    envelopeToggles[Number(id)] = () => {
      closeMenus()
      const view = deps.mtView()
      view.setEnvelopes({ [key]: !view.envelopes[key] })
      syncEnvelopeButtons()
      deps.saveUi()
    }
  }
  function toggleSnap(change: () => void) {
    change()
    syncEnvelopeButtons()
    deps.saveUi()
  }
  /** Shows each command's toolbar buttons pressed or not. */
  function syncPressed(checks: Record<number, () => boolean>) {
    for (const [id, check] of Object.entries(checks)) {
      for (const el of deps.pressed(Number(id))) {
        el.classList.toggle('on', check())
        el.setAttribute('aria-pressed', String(check()))
      }
    }
  }
  function syncEnvelopeButtons() {
    syncPressed(envelopeChecks)
  }
  function syncEditChannelButtons() {
    syncPressed({
      341: () => deps.editChannel() === 'left',
      342: () => deps.editChannel() === 'right',
      340: () => deps.editChannel() === 'both',
    })
  }

  // The Multitrack View's menu bar and toolbars, shown in place of the Edit View's.
  // The selected blocks' Mute, Lock in Time and Lock for Play Only, checked when every selected block has it.
  const everySelected = (has: (b: WaveBlock) => boolean) => () => {
    const { selected } = deps.multitrack()
    return selected.length > 0 && selected.every(has)
  }
  deps.renderMenuBar('menubar-mt', buildMultitrackMenuModel(), {
    checks: {
      ...viewChecks,
      ...optionChecks,
      ...envelopeChecks,
      447: everySelected((b) => b.mute),
      403: everySelected((b) => b.locked),
      534: everySelected((b) => b.playOnly),
      697: () => deps.mtDialogs().mixerShown(),
      732: () => deps.mtDialogs().trackEqShown(),
    },
    radios: { ...formatRadios, ...themeRadios },
    local: {
      ...toggles,
      ...formatItems,
      ...themeItems,
      ...optionItems,
      ...helpItems,
      ...envelopeToggles,
      551: () => {
        closeMenus()
        toolbarsMt.openPopup()
      },
    },
    fill: (text) => {
      const mt = deps.multitrack()
      return fillMenuLabel(text, mt.currentTrack, mt.emptyTrack())
    },
  })
  const toolbarsMt = deps.createToolbars({
    host: 'toolbars-mt',
    changed: toolbarsChanged,
    local: { ...toggles, ...envelopeToggles },
    view: {
      model: buildMultitrackToolbarModel(),
      storageKey: 'cool-edit-pro-toolbars-mt',
      defaults: DEFAULT_MULTITRACK_TOOLBAR_PREFS,
    },
    switchTo: 'edit',
  })
  toolbarsMt.setShown(false)

  return { toolbars, toolbarsMt, syncEnvelopeButtons, syncEditChannelButtons, toggleSnap }
}
