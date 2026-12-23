import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ActionName } from '../../../src/application/actions.ts'
import {
  installKeyRouting,
  routeKey,
  type ClickLike,
  type KeyLike,
  type KeyRoutingDeps,
} from '../../../src/presentation/shell/key-routing.ts'

test('routeKey in the Edit View sends each shortcut to its handler', () => {
  assert.equal(routeKey('close-menus', false), 'close-menus')
  assert.equal(routeKey('clear-selection', false), 'clear-selection')
  assert.equal(routeKey('rec', false), 'record')
  assert.equal(routeKey('play', false), 'play')
  assert.deepEqual(routeKey('delete', false), { act: 'delete' })
  assert.deepEqual(routeKey('undo', false), { act: 'undo' })
})

test('routeKey in the Multitrack View removes blocks on Delete', () => {
  assert.deepEqual(routeKey('delete', true), { act: 'remove-blocks' })
  assert.equal(routeKey('play', true), 'play')
  assert.equal(routeKey('rec', true), 'record')
})

test('routeKey in the Multitrack View ignores actions that are not its own', () => {
  assert.equal(routeKey('go-end', true), 'ignore')
  assert.equal(routeKey('clear-selection', true), 'ignore')
  assert.equal(routeKey('cut', true), 'ignore')
})

test('routeKey in the Multitrack View still closes menus', () => {
  assert.equal(routeKey('close-menus', true), 'close-menus')
})

interface FakeTarget {
  tagName: string
  type?: string
  insideDialog?: boolean
  dataset?: { effect?: string; act?: string }
  closest: (selectors: string) => unknown
  blur: () => void
}

function target(
  options: Partial<Pick<FakeTarget, 'tagName' | 'type' | 'insideDialog'>> & { effect?: string; act?: string } = {},
) {
  const log: string[] = []
  const el: FakeTarget = {
    tagName: options.tagName ?? 'DIV',
    type: options.type,
    closest: (selectors) => {
      if (selectors === '.dlg-overlay') return options.insideDialog ? {} : null
      if (selectors === '[data-effect]') return options.effect ? { dataset: { effect: options.effect } } : null
      if (selectors === 'button[data-act]') return options.act ? { dataset: { act: options.act } } : null
      return null
    },
    blur: () => void log.push('blur'),
  }
  return { el: el as unknown as EventTarget, log }
}

function setup(
  options: {
    overlay?: boolean
    multitrack?: boolean
    menusOpen?: boolean
    busy?: boolean
    transport?: Partial<KeyRoutingDeps['transport']>
  } = {},
) {
  const log: string[] = []
  const clicks: ((e: ClickLike) => void)[] = []
  const keys: ((e: KeyLike) => void)[] = []
  const deps: KeyRoutingDeps = {
    document: {
      addEventListener: (_type, listener) => void clicks.push(listener),
      querySelector: (selectors) => {
        assert.equal(selectors, '.dlg-overlay:not(.modeless)')
        return options.overlay ? {} : null
      },
    },
    window: { addEventListener: (_type, listener) => void keys.push(listener) },
    multitrackShown: () => options.multitrack ?? false,
    menusOpen: () => options.menusOpen ?? false,
    busy: () => options.busy ?? false,
    closeMenus: () => void log.push('close-menus'),
    clearSelection: () => void log.push('clear-selection'),
    transport: {
      playing: false,
      paused: false,
      recording: false,
      stop: () => void log.push('stop'),
      togglePlay: () => void log.push('toggle-play'),
      toggleRecord: () => void log.push('record'),
      ...options.transport,
    },
    act: (name: ActionName) => void log.push(`act ${name}`),
    openEffect: (name) => void log.push(`effect ${name}`),
  }
  installKeyRouting(deps)
  function press(key: string, el: EventTarget | null, mods: { metaKey?: boolean } = {}) {
    const e: KeyLike = {
      key,
      metaKey: mods.metaKey ?? false,
      ctrlKey: false,
      shiftKey: false,
      target: el,
      preventDefault: () => void log.push('preventDefault'),
    }
    for (const listener of keys) listener(e)
  }
  function click(el: EventTarget | null) {
    for (const listener of clicks) listener({ target: el })
  }
  return { log, press, click }
}

test('a key press does nothing while a dialog is the target ancestor or a modal overlay exists', () => {
  const inside = setup()
  inside.press(' ', target({ insideDialog: true }).el)
  assert.deepEqual(inside.log, [])
  const modal = setup({ overlay: true })
  modal.press(' ', target().el)
  assert.deepEqual(modal.log, [])
})

test('a key press into a text field does nothing, but a checkbox lets shortcuts through', () => {
  const s = setup()
  s.press(' ', target({ tagName: 'INPUT', type: 'text' }).el)
  s.press(' ', target({ tagName: 'TEXTAREA' }).el)
  assert.deepEqual(s.log, [])
  s.press(' ', target({ tagName: 'INPUT', type: 'checkbox' }).el)
  assert.deepEqual(s.log, ['preventDefault', 'toggle-play'])
})

test('an unbound key does nothing', () => {
  const s = setup()
  s.press('q', target().el)
  assert.deepEqual(s.log, [])
})

test('Space stops while playing, paused or recording, and otherwise toggles play', () => {
  for (const state of [{ playing: true }, { paused: true }, { recording: true }]) {
    const s = setup({ transport: state })
    s.press(' ', target().el)
    assert.deepEqual(s.log, ['preventDefault', 'stop'])
  }
  const idle = setup()
  idle.press(' ', target().el)
  assert.deepEqual(idle.log, ['preventDefault', 'toggle-play'])
})

test('R records without preventDefault', () => {
  const s = setup()
  s.press('r', target().el)
  assert.deepEqual(s.log, ['record'])
})

test('Escape closes menus while one is open, and otherwise clears the selection, without preventDefault', () => {
  const open = setup({ menusOpen: true })
  open.press('Escape', target().el)
  assert.deepEqual(open.log, ['close-menus'])
  const closed = setup()
  closed.press('Escape', target().el)
  assert.deepEqual(closed.log, ['clear-selection'])
})

test('other shortcuts run their action with preventDefault', () => {
  const s = setup()
  s.press('z', target().el, { metaKey: true })
  assert.deepEqual(s.log, ['preventDefault', 'act undo'])
})

test('in the Multitrack View Delete removes blocks, other edit actions are ignored, Escape closes menus', () => {
  const del = setup({ multitrack: true })
  del.press('Delete', target().el)
  assert.deepEqual(del.log, ['preventDefault', 'act remove-blocks'])
  const home = setup({ multitrack: true })
  home.press('Home', target().el)
  assert.deepEqual(home.log, [])
  const esc = setup({ multitrack: true, menusOpen: true })
  esc.press('Escape', target().el)
  assert.deepEqual(esc.log, ['close-menus'])
})

test('a click opens a data-effect effect', () => {
  const s = setup()
  s.click(target({ effect: 'reverb' }).el)
  assert.deepEqual(s.log, ['effect reverb'])
})

test('a click runs a valid data-act action and ignores an unknown one', () => {
  const s = setup()
  s.click(target({ act: 'undo' }).el)
  assert.deepEqual(s.log, ['act undo'])
  const bad = setup()
  bad.click(target({ act: 'not-an-action' }).el)
  assert.deepEqual(bad.log, [])
})

test('a click blurs a button outside a dialog but not inside one', () => {
  const outside = target({ tagName: 'BUTTON' })
  setup().click(outside.el)
  assert.deepEqual(outside.log, ['blur'])
  const inside = target({ tagName: 'BUTTON', insideDialog: true })
  setup().click(inside.el)
  assert.deepEqual(inside.log, [])
  const notButton = target({ tagName: 'DIV' })
  setup().click(notButton.el)
  assert.deepEqual(notButton.log, [])
})

test('Space and R do nothing while the session is busy, but still stop a take', () => {
  for (const multitrack of [false, true]) {
    const s = setup({ busy: true, multitrack })
    s.press('r', target().el)
    s.press(' ', target().el)
    assert.deepEqual(s.log, ['preventDefault'])
  }
  const taking = setup({ busy: true, transport: { recording: true } })
  taking.press('r', target().el)
  assert.deepEqual(taking.log, ['record'])
})
