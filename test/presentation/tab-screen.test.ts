import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tabScreenView } from '../../src/presentation/tab-screen.ts'

test('the screen is closed while the tab opens or holds the app', () => {
  assert.equal(tabScreenView({ kind: 'opening' }), null)
  assert.equal(tabScreenView({ kind: 'active' }), null)
})

test('each state has its text and button', () => {
  assert.deepEqual(tabScreenView({ kind: 'elsewhere' }), {
    text: 'Only one tab can work at a time. Use Here saves the work in the other tab and moves the app to this one. The undo history and the clipboard are lost.',
    button: 'ready',
  })
  assert.deepEqual(tabScreenView({ kind: 'asking' }), { text: 'Asking the other tab…', button: 'waiting' })
  assert.deepEqual(tabScreenView({ kind: 'saving' }), { text: 'Saving in the other tab…', button: 'waiting' })
  assert.deepEqual(tabScreenView({ kind: 'no-answer' }), {
    text: "The other tab didn't answer. If it has a message open, answer it, then click Use Here again. If that doesn't help, close the other tab and click Use Here again.",
    button: 'ready',
  })
  assert.deepEqual(tabScreenView({ kind: 'loading' }), { text: 'Opening the app here…', button: 'waiting' })
  assert.deepEqual(tabScreenView({ kind: 'leaving' }), { text: 'Moving the app to another tab…', button: 'hidden' })
})

const text = (state: Parameters<typeof tabScreenView>[0]) => tabScreenView(state)?.text

test('a refusal says why, with the save error when there is one', () => {
  assert.equal(
    text({ kind: 'refused', reason: 'recording' }),
    'The other tab is recording. Stop the recording there, then click Use Here again.',
  )
  assert.equal(
    text({ kind: 'refused', reason: 'busy' }),
    'The other tab is still working on something, or has a recorded script to add or clear. Finish it there, then click Use Here again.',
  )
  assert.equal(
    text({ kind: 'refused', reason: 'starting' }),
    'The other tab is still starting. Wait a moment, then click Use Here again.',
  )
  assert.equal(text({ kind: 'refused', reason: 'moving' }), 'The app is already moving to another tab.')
  assert.equal(
    text({ kind: 'refused', reason: 'save-failed', detail: 'Disk full.' }),
    "The other tab couldn't save its work, so the app stays there. Disk full.",
  )
  assert.equal(
    text({ kind: 'refused', reason: 'save-failed' }),
    "The other tab couldn't save its work, so the app stays there.",
  )
})

test('a long save keeps Use Here working, and a failed load says to reload', () => {
  assert.deepEqual(tabScreenView({ kind: 'slow' }), {
    text: "The other tab is taking a long time to save. The app moves here when it finishes. Click Use Here to ask again, or close the other tab, which loses what it hasn't saved.",
    button: 'ready',
  })
  assert.deepEqual(tabScreenView({ kind: 'failed', detail: 'No script.' }), {
    title: 'Cool Edit Pro couldn’t load',
    text: 'Reload the page to try again. No script.',
    button: 'hidden',
  })
  assert.equal(tabScreenView({ kind: 'failed' })?.text, 'Reload the page to try again.')
})
