import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  FREQUENCY_DB_BOTTOM,
  FREQUENCY_DB_TOP,
  HOLD_COLOURS,
  clipboardHeader,
  colorrefToCss,
  columnDb,
  dbAtY,
  dominantReadout,
  holdButtonColours,
  hoverBin,
  hoverReadout,
  noteLabel,
  spectrumPalette,
  formatG,
  shownSpectra,
  viewStyle,
  frequencyClipboardText,
  frequencyRange,
  frequencyViewModes,
  hzAtX,
  windowLabel,
  xOfHz,
  yOfDb,
} from '../../../src/presentation/analysis/frequency-analysis-model.ts'

test('the view list has three modes for mono and five for stereo, with Cool Edit’s values', () => {
  assert.deepEqual(
    frequencyViewModes(1).map((m) => m.value),
    [2, 3, 1],
  )
  assert.deepEqual(
    frequencyViewModes(2).map((m) => m.value),
    [2, 11, 3, 9, 1],
  )
  assert.deepEqual(
    frequencyViewModes(2).map((m) => m.label),
    ['Lines', 'Area (Left on top)', 'Area (Right on top)', 'Bars (Left on top)', 'Bars (Right on top)'],
  )
  assert.deepEqual(
    frequencyViewModes(1).map((m) => m.label),
    ['Lines', 'Area', 'Bars'],
  )
})

test('the window list reads as in Cool Edit', () => {
  assert.equal(windowLabel('welch'), 'Welch (Gaussian)')
  assert.equal(windowLabel('blackmann-harris'), 'Blackmann-Harris')
})

test('the linear axis runs from 0 Hz to Nyquist', () => {
  assert.deepEqual(frequencyRange(true, 48000, 1024), { min: 0, max: 24000 })
})

test('the log axis starts at the bin width, or 10 Hz when that is under 10', () => {
  assert.deepEqual(frequencyRange(false, 48000, 1024), { min: 46.875, max: 24000 })
  assert.deepEqual(frequencyRange(false, 48000, 65536), { min: 10, max: 24000 })
  assert.deepEqual(frequencyRange(false, 4000, 65536), { min: 10, max: 2000 })
})

test('hzAtX and xOfHz invert each other on both axes', () => {
  const lin = { min: 0, max: 24000 }
  assert.equal(hzAtX(50, 100, lin, true), 12000)
  assert.equal(xOfHz(12000, 100, lin, true), 50)
  const log = { min: 10, max: 10000 }
  assert.ok(Math.abs(hzAtX(50, 100, log, false) - 316.2277) < 1e-3)
  assert.ok(Math.abs(xOfHz(1000, 100, log, false) - 66.6667) < 1e-3)
})

test('a column over several bins takes the highest one', () => {
  const db = Float32Array.from([-10, -50, -20, -5, -60, -70, -80, -90])
  assert.equal(columnDb(db, 16, 16, 1, 4), -5)
  assert.equal(columnDb(db, 16, 16, 4, 6), -60)
})

test('a column narrower than a bin interpolates between the bins on each side', () => {
  const db = Float32Array.from([-10, -20, -30, -40])
  assert.equal(columnDb(db, 8, 8, 1.25, 1.75), -25)
  assert.equal(columnDb(db, 8, 8, 3.5, 3.75), -40)
})

test('the dB scale runs from +12 at the top to -128 at the bottom', () => {
  assert.equal(FREQUENCY_DB_TOP, 12)
  assert.equal(FREQUENCY_DB_BOTTOM, -128)
  assert.equal(yOfDb(12, 140), 0)
  assert.equal(yOfDb(-128, 140), 140)
  assert.equal(yOfDb(-58, 140), 70)
})

test('the clipboard header follows the channels and the edit channel', () => {
  assert.equal(clipboardHeader(2, 'both'), 'Freq\tLeft\tRight')
  assert.equal(clipboardHeader(1, 'both'), 'Freq\tMono')
  assert.equal(clipboardHeader(2, 'left'), 'Freq\tMono (left)')
  assert.equal(clipboardHeader(2, 'right'), 'Freq\tMono (right)')
})

test('the clipboard text has a row per bin: Hz, then each channel’s dB', () => {
  const text = frequencyClipboardText(
    [Float32Array.from([-1, -2.5]), Float32Array.from([-3, -4])],
    8,
    4,
    'Freq\tLeft\tRight',
  )
  assert.equal(text, 'Freq\tLeft\tRight\r\n0\t-1\t-3\r\n2\t-2.5\t-4\r\n')
})

test('COLORREFs keep red in the low byte', () => {
  assert.equal(colorrefToCss(0x0000ff), '#ff0000')
  assert.equal(colorrefToCss(0x80ff80), '#80ff80')
  assert.equal(colorrefToCss(0xff8080), '#8080ff')
  assert.equal(HOLD_COLOURS.length, 4)
})

test('a view value draws as lines, area or bars, with 8 for left on top', () => {
  assert.deepEqual(viewStyle(2), { kind: 'lines', leftOnTop: false })
  assert.deepEqual(viewStyle(11), { kind: 'area', leftOnTop: true })
  assert.deepEqual(viewStyle(1), { kind: 'bars', leftOnTop: false })
  assert.deepEqual(viewStyle(9), { kind: 'bars', leftOnTop: true })
})

test('dbAtY inverts yOfDb', () => {
  assert.equal(dbAtY(70, 140), -58)
})

test('editing one channel of a stereo file shows only that spectrum', () => {
  assert.deepEqual(shownSpectra(['L', 'R'], 'right'), ['R'])
  assert.deepEqual(shownSpectra(['L', 'R'], 'both'), ['L', 'R'])
  assert.deepEqual(shownSpectra(['M'], 'left'), ['M'])
})

test('formatG matches printf %7.5g', () => {
  assert.equal(formatG(440.0992580379462, 7, 5), '  440.1')
  assert.equal(formatG(1234.6509550795067, 7, 5), ' 1234.7')
  assert.equal(formatG(0, 7, 5), '      0')
  assert.equal(formatG(123456.7, 7, 5), '1.2346e+05')
  assert.equal(formatG(99999.7, 7, 5), '  1e+05')
  assert.equal(formatG(0.000012345, 7, 5), '1.2345e-05')
  assert.equal(formatG(16.35, 7, 5), '  16.35')
})

test('the loudest-frequency line follows the channels and the edited side', () => {
  assert.equal(dominantReadout([440], 1, 'both'), '    440 Hz (A4 +0)')
  assert.equal(dominantReadout([440, 153.41], 2, 'both'), 'L=    440 Hz (A4 +0), R= 153.41 Hz (D#3 -24)')
  assert.equal(dominantReadout([440, 153.41], 2, 'left'), 'L=    440 Hz (A4 +0)')
  assert.equal(dominantReadout([440, 153.41], 2, 'right'), 'R= 153.41 Hz (D#3 -24)')
  assert.equal(dominantReadout([0], 1, 'both'), '      0 Hz ()')
  assert.equal(dominantReadout([112.51, 112.51], 2, 'both'), 'L= 112.51 Hz (A2 +39), R= 112.51 Hz (A2 +39)')
})

test('the note label keeps the cents and follows the edited channel', () => {
  assert.equal(noteLabel([112.51, 440], 2, 'both'), 'A2 +39')
  assert.equal(noteLabel([112.51, 440], 2, 'right'), 'A4 +0')
  assert.equal(noteLabel([440], 1, 'both'), 'A4 +0')
  assert.equal(noteLabel([1], 1, 'both'), '')
})

test('the hover readout names the loudest bin near the pointer, with Cool Edit’s formats', () => {
  const l = new Float32Array(1024).fill(-120)
  const r = new Float32Array(1024).fill(-120)
  l[1023] = -112.2
  r[1023] = -112.2
  const range = frequencyRange(true, 44100, 2048)
  assert.equal(hoverBin([l, r], 799, 800, range, true, 44100, 2048), 1023)
  assert.equal(hoverReadout(1023, [l, r], 44100, 2048, 2, 'both'), ' 22028 Hz, L=-112.2 dB, R=-112.2 dB')
  assert.equal(hoverReadout(1023, [l], 44100, 2048, 2, 'left'), ' 22028 Hz, L=-112.2 dB')
  assert.equal(hoverReadout(1023, [r], 44100, 2048, 2, 'right'), ' 22028 Hz, R=-112.2 dB')
  assert.equal(hoverReadout(1023, [l], 44100, 2048, 1, 'both'), ' 22028 Hz, -112.2 dB')
})

test('the hold buttons use the four hold colours, pale up and strong down', () => {
  assert.deepEqual(holdButtonColours(0), { up: '#80ff80', down: '#32ff32' })
  assert.deepEqual(holdButtonColours(1), { up: '#ff8080', down: '#ff3232' })
  assert.deepEqual(holdButtonColours(2), { up: '#8080ff', down: '#3232ff' })
  assert.deepEqual(holdButtonColours(3), { up: '#f0f080', down: '#f0f032' })
})

test('a spectrum palette keeps the line colour and darkens the fill', () => {
  assert.deepEqual(spectrumPalette('#ff00ff'), { line: '#ff00ff', fill: '#730073' })
  assert.deepEqual(spectrumPalette('red'), { line: 'red', fill: 'red' })
})
