import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openProcessing } from '../../../src/presentation/processing/processing-dialog.ts'
import { PROCESSING_DELAY_MS } from '../../../src/presentation/processing/processing-dialog-model.ts'
import { fakeDocument, installFakeDom, resetFakeDom } from '../fake-dom.ts'

test('Tab and a press on the backdrop keep the focus on Cancel', (t) => {
  installFakeDom()
  t.after(resetFakeDom)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const dialog = openProcessing('Mix Down', () => {})
  t.mock.timers.tick(PROCESSING_DELAY_MS)
  const overlay = fakeDocument.body.querySelector('.processing-overlay')!
  const win = overlay.querySelector('.processing')!
  let prevented = 0
  const preventDefault = () => void prevented++
  // A press on the dialog's text leaves the focus on the window itself.
  ;(win as unknown as { focus: () => void }).focus()
  win.dispatch('keydown', { key: 'Tab', preventDefault })
  assert.equal(prevented, 1)
  assert.equal(fakeDocument.activeElement, win.querySelector('.processing-cancel'))
  overlay.dispatch('pointerdown', { preventDefault })
  assert.equal(prevented, 2)
  dialog.close()
})
