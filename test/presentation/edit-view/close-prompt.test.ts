import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  CLOSE_PROMPT_ID,
  askBeforeClose,
  closePromptTemplate,
} from '../../../src/presentation/edit-view/close-prompt.ts'
import { installFakeDom, resetFakeDom } from '../fake-dom.ts'
import { openDialog } from '../../../src/presentation/dialog.ts'

installFakeDom()
beforeEach(resetFakeDom)

test('the prompt names the file and has Yes, No and Cancel, with Yes the default', () => {
  const t = closePromptTemplate('Take 1')
  const texts = t.controls.map((c) => c[6])
  assert.ok(texts.some((s) => s.includes('“Take 1”')))
  const push = t.controls.filter((c) => c[0] === 'PUSH')
  assert.deepEqual(
    push.map((c) => [c[1], c[6]]),
    [
      [CLOSE_PROMPT_ID.yes, '&Yes'],
      [CLOSE_PROMPT_ID.no, '&No'],
      [CLOSE_PROMPT_ID.cancel, 'Cancel'],
    ],
  )
  assert.equal(push[0][7] & 0xf, 1)
})

for (const [id, want] of [
  [CLOSE_PROMPT_ID.yes, 'save'],
  [CLOSE_PROMPT_ID.no, 'discard'],
  [CLOSE_PROMPT_ID.cancel, 'cancel'],
] as const) {
  test(`pressing ${want} resolves to ${want} and closes the prompt`, async () => {
    let handle: ReturnType<typeof openDialog> | null = null
    const answer = askBeforeClose('A', (t) => (handle = openDialog(t)))
    const h = handle as ReturnType<typeof openDialog> | null
    assert.ok(h)
    const btn = h.control(id)
    assert.ok(btn)
    ;(btn as unknown as { click(): void }).click()
    assert.equal(await answer, want)
    assert.equal(h.closed, true)
  })
}
