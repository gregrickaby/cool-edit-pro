import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  COMMAND_PANELS,
  DEFAULT_LAYOUT,
  STATUS_FIELDS,
  formatBytes,
  formatCursorData,
  formatFormat,
  formatLongTime,
  parseLayout,
  serializeLayout,
  toggleField,
  modifiersFrom,
  togglePanel,
} from '../../../src/presentation/shell/status-model.ts'

test('status fields come in the help page order', () => {
  assert.deepEqual(
    STATUS_FIELDS.map((f) => f.id),
    ['cursor', 'format', 'size-k', 'size-time', 'free-k', 'free-time', 'modifiers'],
  )
})

test('by default the status bar shows what the screenshot shows', () => {
  assert.deepEqual(
    STATUS_FIELDS.filter((f) => DEFAULT_LAYOUT.fields[f.id]).map((f) => f.id),
    ['cursor', 'format', 'size-k', 'free-k'],
  )
})

test('formatFormat reads like Cool Edit: rate, bits, channels', () => {
  assert.equal(formatFormat(48000, 32, 1), '48000 · 32-bit · Mono')
  assert.equal(formatFormat(44100, 16, 2), '44100 · 16-bit · Stereo')
})

test('formatBytes uses K below 1 MB, then MB and GB with two decimals', () => {
  assert.equal(formatBytes(0), '0 K')
  assert.equal(formatBytes(315392), '308 K')
  assert.equal(formatBytes(44068905), '42.03 MB')
  assert.equal(formatBytes(6.1 * 1024 ** 3), '6.10 GB')
})

test('formatLongTime shows unbounded minutes, seconds and milliseconds', () => {
  assert.equal(formatLongTime(0), '0:00.000')
  assert.equal(formatLongTime(1.247), '0:01.247')
  assert.equal(formatLongTime(680 * 60 + 44.736), '680:44.736')
})

test('formatCursorData: channel, dB and h:mm:ss:cc, or no channel for mono', () => {
  assert.equal(formatCursorData(0.5, 177.49, 'R'), 'R: -6dB @ 0:02:57:49')
  assert.equal(formatCursorData(0.5, 0.242), '-6dB @ 0:00:00:24')
  assert.equal(formatCursorData(0, 3661.5), '-inf dB @ 1:01:01:50')
})

test('togglePanel and toggleField flip one entry and leave the rest', () => {
  const a = togglePanel(DEFAULT_LAYOUT, 'meters')
  assert.equal(a.panels.meters, false)
  assert.equal(a.panels.status, true)
  assert.equal(togglePanel(a, 'meters').panels.meters, true)
  const b = toggleField(DEFAULT_LAYOUT, 'modifiers')
  assert.equal(b.fields.modifiers, true)
  assert.equal(DEFAULT_LAYOUT.fields.modifiers, false)
})

test('modifiersFrom tracks ctrl, shift and alt', () => {
  const m = modifiersFrom({ ctrl: false, shift: false, alt: false }, { ctrlKey: true, shiftKey: false, altKey: true })
  assert.deepEqual(m, { ctrl: true, shift: false, alt: true })
})

test('command ids map to the panels they toggle', () => {
  assert.equal(COMMAND_PANELS[728], 'transport')
  assert.equal(COMMAND_PANELS[734], 'zoom')
  assert.equal(COMMAND_PANELS[729], 'time')
  assert.equal(COMMAND_PANELS[730], 'selview')
  assert.equal(COMMAND_PANELS[469], 'meters')
  assert.equal(COMMAND_PANELS[468], 'status')
})

test('layout round-trips, and malformed input gives the default', () => {
  const l = togglePanel(toggleField(DEFAULT_LAYOUT, 'free-time'), 'zoom')
  assert.deepEqual(parseLayout(serializeLayout(l)), l)
  assert.deepEqual(parseLayout(null), DEFAULT_LAYOUT)
  assert.deepEqual(parseLayout('[1]'), DEFAULT_LAYOUT)
  assert.deepEqual(parseLayout('{bad'), DEFAULT_LAYOUT)
  assert.deepEqual(parseLayout('{"panels":{"zoom":false},"fields":{"nope":true}}').panels.zoom, false)
})
