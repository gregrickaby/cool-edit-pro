import { test } from 'node:test'
import assert from 'node:assert/strict'
import { whenActivated } from '../../src/infrastructure/activation.ts'

/** A document whose activation the test fires. */
function fakeDocument(prerendering?: boolean) {
  const listeners: { run: () => void; once: boolean }[] = []
  return {
    prerendering,
    addEventListener: (type: 'prerenderingchange', run: () => void, options: { once: true }) => {
      assert.equal(type, 'prerenderingchange')
      listeners.push({ run, once: options.once })
    },
    listeners,
  }
}

test('a page on screen runs at once', () => {
  for (const prerendering of [false, undefined]) {
    const doc = fakeDocument(prerendering)
    let runs = 0
    whenActivated(doc, () => runs++)
    assert.equal(runs, 1)
    assert.equal(doc.listeners.length, 0)
  }
})

test('a prerendered page runs once it is activated', () => {
  const doc = fakeDocument(true)
  let runs = 0
  whenActivated(doc, () => runs++)
  assert.equal(runs, 0)
  assert.equal(doc.listeners.length, 1)
  assert.equal(doc.listeners[0].once, true)
  doc.listeners[0].run()
  assert.equal(runs, 1)
})
