import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import type { Control, DialogTemplate } from '../../../src/presentation/cool-edit-ui.ts'
import { openDialog } from '../../../src/presentation/dialog.ts'
import {
  PRESETS_NOT_PORTED,
  bindRows,
  bindSlider,
  mountFactoryPresets,
  mountNamedPresets,
} from '../../../src/presentation/dialogs/bind.ts'
import { fakeWindow, installFakeDom, resetFakeDom } from '../fake-dom.ts'
import type { FakeElement } from '../fake-dom.ts'

installFakeDom()
beforeEach(resetFakeDom)

const VISIBLE = 0x10000000
const FRAME = 7
const frame: Control = ['STATIC', FRAME, 0, 0, 80, 60, '', VISIBLE | 4]
const edit: Control = ['EDIT', 9, 0, 70, 40, 12, '', VISIBLE]
const template: DialogTemplate = { caption: 'Test', w: 200, h: 120, style: 0, font: null, controls: [frame, edit] }

function open() {
  const h = openDialog(template)
  return h
}

interface Box {
  box: FakeElement
  list: FakeElement & { selectedIndex: number; disabled: boolean; options: FakeElement[] }
  add: FakeElement & { disabled: boolean }
  del: FakeElement & { disabled: boolean }
}

function parts(h: ReturnType<typeof open>): Box {
  const box = h.root.querySelector('.dlg-presets') as unknown as FakeElement
  assert.ok(box, 'the Presets box is drawn')
  const buttons = box.querySelectorAll('button') as unknown as Box['add'][]
  return {
    box,
    list: box.querySelector('select') as unknown as Box['list'],
    add: buttons.find((b) => b.textContent === 'Add') as Box['add'],
    del: buttons.find((b) => b.textContent === 'Del') as Box['del'],
  }
}

const pick = (b: Box, index: number) => {
  b.list.selectedIndex = index
  b.list.dispatch('change')
}
const names = (b: Box) => b.list.options.map((o) => o.textContent)

test('with no presets the box is empty and every control in it is off', () => {
  const h = open()
  mountNamedPresets(h, FRAME, [])
  const b = parts(h)
  assert.deepEqual(names(b), [])
  assert.equal(b.list.disabled, true)
  assert.equal(b.add.disabled, true)
  assert.equal(b.del.disabled, true)
})

test('a names-only box lists the names and says the values are unavailable when one is picked', () => {
  const h = open()
  const said: string[] = []
  mountNamedPresets(h, FRAME, [{ name: 'Hall' }, { name: 'Plate' }], { status: (m) => said.push(m) })
  const b = parts(h)
  assert.deepEqual(names(b), ['Hall', 'Plate'])
  assert.equal(b.list.disabled, false)
  assert.equal(b.add.disabled, true)
  pick(b, 1)
  assert.deepEqual(said, [PRESETS_NOT_PORTED])
})

test('picking a name with no status callback changes nothing and does not throw', () => {
  const h = open()
  mountNamedPresets(h, FRAME, [{ name: 'Hall' }])
  assert.doesNotThrow(() => pick(parts(h), 0))
})

test('a preset with apply runs it when picked, and nothing is selected or applied at first', () => {
  const h = open()
  const applied: string[] = []
  mountNamedPresets(h, FRAME, [
    { name: 'A', apply: () => applied.push('A') },
    { name: 'B', apply: () => applied.push('B') },
  ])
  const b = parts(h)
  assert.equal(b.list.selectedIndex, -1)
  pick(b, 1)
  assert.deepEqual(applied, ['B'])
})

test('initial selects a preset without applying it', () => {
  const h = open()
  const applied: string[] = []
  mountNamedPresets(h, FRAME, [{ name: 'A', apply: () => applied.push('A') }, { name: 'B' }], { initial: 'B' })
  const b = parts(h)
  assert.equal(b.list.selectedIndex, 1)
  assert.deepEqual(applied, [])
})

test('heightPx sets the box height, and hideFrame hides the template frame', () => {
  const h = open()
  mountNamedPresets(h, FRAME, [], { heightPx: 90, hideFrame: true })
  assert.equal(parts(h).box.style.height, '90px')
  const frameHost = (h.control(FRAME) as unknown as FakeElement).closest('.dlg-ctl') as FakeElement
  assert.equal(frameHost.hidden, true)
})

test('the frame stays shown without hideFrame', () => {
  const h = open()
  mountNamedPresets(h, FRAME, [])
  const frameHost = (h.control(FRAME) as unknown as FakeElement).closest('.dlg-ctl') as FakeElement
  assert.equal(frameHost.hidden, false)
})

test('a session box adds a preset that applies the values captured at Add time', () => {
  const h = open()
  let value = 1
  const said: string[] = []
  mountNamedPresets(h, FRAME, [{ name: 'Factory', apply: () => (value = 0) }], {
    initial: 'Factory',
    status: (m) => said.push(m),
    session: {
      capture() {
        const saved = value
        return () => (value = saved)
      },
    },
  })
  const b = parts(h)
  assert.equal(b.add.disabled, false)
  assert.equal(b.del.disabled, true)
  value = 5
  fakeWindow.prompt = () => ' Mine '
  b.add.click()
  assert.deepEqual(names(b), ['Factory', 'Mine'])
  assert.equal(b.list.selectedIndex, 1)
  assert.equal(b.del.disabled, false)
  assert.deepEqual(said, ['Saved preset “Mine”.'])
  pick(b, 0)
  assert.equal(value, 0)
  pick(b, 1)
  assert.equal(value, 5)
})

test('a session box refuses a name that a built-in preset has, and ignores a cancelled prompt', () => {
  const h = open()
  const said: string[] = []
  mountNamedPresets(h, FRAME, [{ name: 'Factory' }], {
    status: (m) => said.push(m),
    session: { capture: () => () => {} },
  })
  const b = parts(h)
  fakeWindow.prompt = () => 'Factory'
  b.add.click()
  fakeWindow.prompt = () => null
  b.add.click()
  assert.deepEqual(names(b), ['Factory'])
  assert.deepEqual(said, ['“Factory” is a built-in preset. Pick another name.'])
})

test('Del removes only a preset the user added, then applies the first one', () => {
  const h = open()
  let applied = ''
  mountNamedPresets(h, FRAME, [{ name: 'Factory', apply: () => (applied = 'Factory') }], {
    initial: 'Factory',
    session: { capture: () => () => (applied = 'Mine') },
  })
  const b = parts(h)
  b.del.click()
  assert.deepEqual(names(b), ['Factory'])
  fakeWindow.prompt = () => 'Mine'
  b.add.click()
  assert.equal(b.del.disabled, false)
  b.del.click()
  assert.deepEqual(names(b), ['Factory'])
  assert.equal(applied, 'Factory')
  assert.equal(b.del.disabled, true)
})

test('mountFactoryPresets applies a copy of the preset values', () => {
  const h = open()
  let current = { n: 1 }
  const presets = [{ name: 'Fast', params: { n: 9 } }]
  mountFactoryPresets({
    handle: h,
    frameId: FRAME,
    presets,
    initial: 'Fast',
    get: () => current,
    apply: (p) => (current = p),
    status: () => {},
  })
  const b = parts(h)
  assert.equal(b.list.selectedIndex, 0)
  pick(b, 0)
  assert.deepEqual(current, { n: 9 })
  assert.notEqual(current, presets[0].params)
})

test('bindRows ties each row to its edit box', () => {
  const h = open()
  const values = { a: 2 }
  const bound = bindRows(
    h,
    [{ key: 'a', edit: 9 }],
    { a: { min: 0, max: 10, decimals: 1 } },
    (k) => values[k],
    (k, v) => {
      values[k] = v
    },
  )
  assert.equal(h.value(9), '2')
  const box = h.control(9) as unknown as FakeElement & { value: string }
  box.value = '7.25'
  box.dispatch('input')
  assert.equal(values.a, 7.3)
  values.a = 4
  bound.get('a')?.refresh()
  assert.equal(h.value(9), '4')
})

test('bindSlider sets the slider range from the spec and maps positions in field units', () => {
  const bar: Control = ['SCROLLBAR', 11, 0, 90, 100, 10, '', VISIBLE]
  const h = openDialog({ ...template, controls: [frame, edit, bar] })
  let v = 250
  bindSlider(
    h,
    11,
    9,
    { min: -5000, max: 5000, decimals: 3 },
    () => v,
    (n) => (v = n),
  )
  const input = h.control(11) as unknown as FakeElement & { min: string; max: string; value: string }
  assert.equal(input.min, '-5000')
  assert.equal(input.max, '5000')
  assert.equal(input.value, '250')
  input.value = '-1'
  input.dispatch('input')
  assert.equal(v, -1)
})
