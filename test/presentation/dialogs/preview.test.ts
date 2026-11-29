import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import type { Control, DialogTemplate } from '../../../src/presentation/cool-edit-ui.ts'
import { openDialog } from '../../../src/presentation/dialog.ts'
import { mountPreview, mountPreviewWith, type PreviewPort } from '../../../src/presentation/dialogs/preview.ts'
import type { Channels } from '../../../src/domain/audio.ts'
import type { EffectStep } from '../../../src/domain/settings.ts'
import { installFakeDom, resetFakeDom } from '../fake-dom.ts'
import type { FakeElement } from '../fake-dom.ts'

installFakeDom()
beforeEach(resetFakeDom)

const VISIBLE = 0x10000000
const ctl = (cls: string, id: number, text: string): Control => [cls, id, 0, 0, 40, 14, text, VISIBLE]
const template: DialogTemplate = {
  caption: 'Test',
  w: 200,
  h: 100,
  style: 0,
  font: null,
  controls: [ctl('PUSH', 1, 'OK'), ctl('PUSH', 2, 'Cancel'), ctl('PUSH', 3, 'Preview'), ctl('CHECK', 9, 'Bypass')],
}

const step = (peakFraction: number): EffectStep => ({
  effect: 'normalize',
  params: { peakFraction, equalChannels: true, dcAdjust: false, dcTarget: 0, normalizeTo: true },
})

function setup() {
  const h = openDialog(template)
  const log: string[] = []
  const pending: { steps: readonly EffectStep[]; resolve: (c: Channels | null) => void }[] = []
  const port: PreviewPort = {
    render: (steps) => new Promise((resolve) => pending.push({ steps, resolve })),
    play: (c) => log.push(`play ${c[0][0]}`),
    stop: () => log.push('stop'),
  }
  let timer: (() => void) | null = null
  const timers = {
    set: (fn: () => void) => ((timer = fn), 1),
    clear: () => (timer = null),
  }
  let peak = 0.5
  mountPreview(h, port, { preview: 3, bypass: 9 }, () => [step(peak)], timers)
  const button = h.control(3) as unknown as FakeElement
  const settle = async (value: number) => {
    pending.shift()!.resolve([new Float32Array([value])])
    await Promise.resolve()
  }
  return {
    h,
    log,
    pending,
    button,
    settle,
    setPeak: (v: number) => (peak = v),
    fire: () => timer?.(),
    hasTimer: () => timer !== null,
  }
}

test('Preview renders the settings, plays them, and turns into Stop', async () => {
  const t = setup()
  t.button.click()
  assert.equal(t.button.textContent, 'Stop')
  assert.deepEqual(t.pending[0].steps, [step(0.5)])
  await t.settle(0.5)
  assert.deepEqual(t.log, ['play 0.5'])
  t.button.click()
  assert.equal(t.button.textContent, 'Preview')
  assert.deepEqual(t.log, ['play 0.5', 'stop'])
})

test('Bypass previews the dry audio', async () => {
  const t = setup()
  t.h.setValue(9, true)
  t.button.click()
  assert.deepEqual(t.pending[0].steps, [])
})

test('a changed setting re-renders after the pause, and an unchanged one does not', async () => {
  const t = setup()
  t.button.click()
  await t.settle(0.5)
  ;(t.h.root as unknown as FakeElement).dispatch('input')
  t.fire()
  assert.equal(t.pending.length, 0)
  t.setPeak(0.25)
  ;(t.h.root as unknown as FakeElement).dispatch('change')
  t.fire()
  assert.deepEqual(t.pending[0].steps, [step(0.25)])
  await t.settle(0.25)
  assert.deepEqual(t.log, ['play 0.5', 'play 0.25'])
})

test('a render that finishes after Stop or a newer render is dropped', async () => {
  const t = setup()
  t.button.click()
  t.setPeak(0.25)
  ;(t.h.root as unknown as FakeElement).dispatch('input')
  t.fire()
  await t.settle(0.5)
  await t.settle(0.25)
  assert.deepEqual(t.log, ['play 0.25'])
  t.button.click()
  t.button.click()
  t.button.click()
  await t.settle(1)
  assert.deepEqual(t.log, ['play 0.25', 'stop', 'stop'])
})

test('closing the dialog stops a preview that is playing, and only then', async () => {
  const t = setup()
  t.button.click()
  await t.settle(0.5)
  t.h.close('cancel')
  assert.deepEqual(t.log, ['play 0.5', 'stop'])
  const u = setup()
  u.h.close('close')
  assert.deepEqual(u.log, [])
})

test('nothing to play stops the preview', async () => {
  const t = setup()
  t.button.click()
  t.pending.shift()!.resolve(null)
  await Promise.resolve()
  assert.equal(t.button.textContent, 'Preview')
})

test('mountPreviewWith renders any key, and without a Bypass box never bypasses', async () => {
  const h = openDialog(template)
  const keys: string[] = []
  const played: string[] = []
  mountPreviewWith(
    h,
    {
      render: async (key: string) => (keys.push(key), key),
      play: (clip) => played.push(clip),
      stop: () => played.push('stop'),
    },
    { preview: 3 },
    (bypass) => (bypass ? 'dry' : 'wet'),
  )
  h.setValue(9, true)
  ;(h.control(3) as unknown as FakeElement).click()
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(keys, ['wet'])
  assert.deepEqual(played, ['wet'])
})
