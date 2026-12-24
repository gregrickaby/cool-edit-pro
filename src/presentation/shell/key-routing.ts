// Page-wide input routing: a click on a menu or toolbar button runs its action or effect, and a key press runs
// the shortcut it names. `routeKey` decides what a key does; `installKeyRouting` wires the page's listeners to the
// callbacks main.ts passes in.

import { ACTION_NAMES, type ActionName } from '../../application/actions.ts'
import { shortcut, takesTyping, type KeyInput, type Shortcut } from './keyboard.ts'
import { MULTITRACK_ACTIONS } from './menu-model.ts'
import { spaceBarAction } from '../edit-view/transport-model.ts'

/** What a shortcut does: the act it runs, or one of the cases the page handles itself. */
export type KeyRoute = 'ignore' | 'close-menus' | 'clear-selection' | 'record' | 'play' | { act: ActionName }

/** What the shortcut `name` does in the Edit View or, with `multitrackShown`, the Multitrack View. */
export function routeKey(name: Shortcut, multitrackShown: boolean): KeyRoute {
  if (multitrackShown && name === 'delete') return { act: 'remove-blocks' }
  if (multitrackShown && name !== 'close-menus' && !MULTITRACK_ACTIONS.has(name as ActionName)) return 'ignore'
  if (name === 'close-menus' || name === 'clear-selection') return name
  if (name === 'rec') return 'record'
  if (name === 'play') return 'play'
  return { act: name }
}

export interface ClickLike {
  target: EventTarget | null
}

export interface KeyLike extends KeyInput {
  target: EventTarget | null
  preventDefault: () => void
}

export interface KeyRoutingDeps {
  document: {
    addEventListener: (type: 'click', listener: (e: ClickLike) => void) => void
    querySelector: (selectors: string) => unknown
  }
  window: { addEventListener: (type: 'keydown', listener: (e: KeyLike) => void) => void }
  multitrackShown: () => boolean
  menusOpen: () => boolean
  /** True while an effect, a mixdown or a converting insert holds the session: Space and R then only stop a take. */
  busy: () => boolean
  closeMenus: () => void
  clearSelection: () => void
  transport: {
    playing: boolean
    paused: boolean
    recording: boolean
    stop: () => void
    togglePlay: () => void
    toggleRecord: () => void
  }
  act: (name: ActionName) => void
  openEffect: (name: string) => void
}

interface ClickTarget {
  closest: (selectors: string) => { dataset: DOMStringMap } | null
}

interface KeyTarget {
  closest: (selectors: string) => unknown
  tagName: string
  type?: string
}

export function installKeyRouting(deps: KeyRoutingDeps): void {
  // One listener covers the menus and the toolbars, which the user can redraw at any time.
  deps.document.addEventListener('click', (e) => {
    const target = e.target as unknown as ClickTarget
    const effect = target.closest('[data-effect]')?.dataset.effect
    if (effect) deps.openEffect(effect)
    const name = target.closest('button[data-act]')?.dataset.act as ActionName | undefined
    if (name && ACTION_NAMES.includes(name)) deps.act(name)
  })

  // Buttons drop focus after a click, so Space always means play/stop.
  deps.document.addEventListener('click', (e) => {
    const target = e.target as unknown as (ClickTarget & { tagName: string; blur: () => void }) | null
    if (target?.tagName === 'BUTTON' && !target.closest('.dlg-overlay')) target.blur()
  })

  deps.window.addEventListener('keydown', (e) => {
    const target = e.target as unknown as KeyTarget
    // A modal dialog holds the keys even when a click on its backdrop left the focus on the page.
    if (target.closest('.dlg-overlay') || deps.document.querySelector('.dlg-overlay:not(.modeless)')) return
    if (takesTyping(target.tagName, target.tagName === 'INPUT' ? (target.type ?? '') : '')) return
    const name = shortcut(e, deps.menusOpen())
    if (!name) return
    const route = routeKey(name, deps.multitrackShown())
    if (route === 'ignore') return
    if ((route === 'record' || route === 'play') && deps.busy() && !deps.transport.recording) {
      if (route === 'play') e.preventDefault()
      return
    }
    if (route === 'close-menus') deps.closeMenus()
    else if (route === 'clear-selection') deps.clearSelection()
    // Space and R go straight to the transport, without act().
    else if (route === 'record') deps.transport.toggleRecord()
    else if (route === 'play') {
      e.preventDefault()
      if (spaceBarAction(deps.transport) === 'stop') deps.transport.stop()
      else deps.transport.togglePlay()
    } else {
      e.preventDefault()
      deps.act(route.act)
    }
  })
}
