import { test } from 'node:test'
import assert from 'node:assert/strict'
import { autosaveBlocked, autosaveFailureTemplate } from '../../../src/presentation/shell/autosave-notice.ts'
import { layoutDialog } from '../../../src/presentation/dialog-layout.ts'

test('the dialog waits for a recording, the microphone opening, a running effect and a modal dialog', () => {
  const idle = { recording: false, arming: false, busy: false, modal: false }
  assert.equal(autosaveBlocked(idle), false)
  for (const key of ['recording', 'arming', 'busy', 'modal'] as const)
    assert.equal(autosaveBlocked({ ...idle, [key]: true }), true, key)
})

/** Every character 6 px wide, so the 330 px text column holds 54 on one line. */
const measure = (text: string) => text.length * 6

/** The px height of the static that shows the cause. */
function causeHeight(cause: string): number {
  const layout = layoutDialog(autosaveFailureTemplate('file', new Error(cause), measure))
  return layout.controls.filter((c) => c.kind === 'text')[1].rect.h
}

/** An 11 px font at line height 1.2. */
const TEXT_LINE_PX = 13.2

for (const [name, cause, lines] of [
  ['a line that fits', 'x'.repeat(50), 1],
  ['two words that wrap', `${'x'.repeat(40)} ${'y'.repeat(40)}`, 2],
  ['a word longer than a line', 'x'.repeat(150), 3],
  ['a very long cause', Array.from({ length: 220 }, () => 'word').join(' '), 20],
] as const) {
  test(`${name} gets the height of its wrapped text and under a line more`, () => {
    const h = causeHeight(cause)
    assert.ok(h >= lines * TEXT_LINE_PX, `${h} px clips ${lines} lines`)
    assert.ok(h < (lines + 1) * TEXT_LINE_PX, `${h} px is over a line too tall for ${lines} lines`)
  })
}

test('a failure that is not a full store leaves out the Files tab line', () => {
  for (const what of ['file', 'session'] as const) {
    const lines = autosaveFailureTemplate(what, new Error('The write was aborted.')).controls.map((c) => c[6])
    assert.ok(
      lines.every((line) => !line.includes('To free space') && !line.includes('Files tab')),
      `${what}: ${lines.join(' | ')}`,
    )
  }
})
