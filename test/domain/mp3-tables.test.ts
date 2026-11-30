import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  ANALYSIS_WINDOW,
  BITRATE_192_INDEX,
  COUNT1_TABLE_A,
  COUNT1_TABLE_B,
  HUFFMAN_TABLES,
  MPEG1_RATES,
} from '../../src/domain/mp3-tables.ts'

/** Kraft sum of the code lengths, as an exact integer count of 2^-24 units. */
function kraft(lengths: readonly number[]): number {
  return lengths.reduce((s, l) => s + (l > 0 ? 2 ** (24 - l) : 0), 0)
}

/** Every codeword, as a bit string, must not be a prefix of another one. */
function assertPrefixFree(lengths: readonly number[], codes: readonly number[]) {
  const words = lengths.map((l, i) => codes[i]!.toString(2).padStart(l, '0'))
  for (let i = 0; i < words.length; i++) {
    assert.ok(codes[i]! < 2 ** lengths[i]!, `code ${i} fits its length`)
    for (let j = 0; j < words.length; j++) {
      if (i !== j) assert.ok(!words[j]!.startsWith(words[i]!), `code ${i} is a prefix of code ${j}`)
    }
  }
}

test('tables 4 and 14 are undefined, the other 30 exist', () => {
  assert.equal(HUFFMAN_TABLES.length, 32)
  HUFFMAN_TABLES.forEach((t, i) => assert.equal(t === null, i === 4 || i === 14, `table ${i}`))
})

test('every big_values table has the standard dimensions and linbits', () => {
  const sizes = [1, 2, 3, 3, 0, 4, 4, 6, 6, 6, 8, 8, 8, 16, 0, 16]
  const linbits = [1, 2, 3, 4, 6, 8, 10, 13]
  HUFFMAN_TABLES.forEach((t, i) => {
    if (!t) return
    const size = i < 15 ? sizes[i]! : 16
    assert.equal(t.size, size, `table ${i} size`)
    assert.equal(t.lengths.length, size * size)
    assert.equal(t.codes.length, size * size)
    const expectedLinbits = i >= 24 ? [4, 5, 6, 7, 8, 9, 11, 13][i - 24]! : i >= 16 ? linbits[i - 16]! : 0
    assert.equal(t.linbits, expectedLinbits, `table ${i} linbits`)
  })
})

test('big_values tables are prefix-free and satisfy Kraft', () => {
  const unit = 2 ** 24
  HUFFMAN_TABLES.forEach((t, i) => {
    if (!t || i === 0) return
    assertPrefixFree(t.lengths, t.codes)
    assert.ok(kraft(t.lengths) <= unit, `table ${i} Kraft sum`)
  })
})

test('the complete tables fill the code space exactly', () => {
  // Tables the standard leaves with a spare code are not listed; they stay under 1.
  for (const i of [1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 16, 24]) {
    const t = HUFFMAN_TABLES[i]!
    assert.equal(kraft(t.lengths), 2 ** 24, `table ${i}`)
  }
})

test('tables 16 to 23 share codes, as do 24 to 31', () => {
  for (let i = 17; i <= 23; i++) assert.equal(HUFFMAN_TABLES[i]!.codes, HUFFMAN_TABLES[16]!.codes)
  for (let i = 25; i <= 31; i++) assert.equal(HUFFMAN_TABLES[i]!.codes, HUFFMAN_TABLES[24]!.codes)
})

test('table 0 has one pair with no bits, table 1 matches the standard', () => {
  assert.deepEqual(HUFFMAN_TABLES[0]!.lengths, [0])
  assert.deepEqual(HUFFMAN_TABLES[1]!.lengths, [1, 3, 2, 3])
  assert.deepEqual(HUFFMAN_TABLES[1]!.codes, [0b1, 0b001, 0b01, 0b000])
})

test('count1 tables are prefix-free and complete', () => {
  for (const t of [COUNT1_TABLE_A, COUNT1_TABLE_B]) {
    assert.equal(t.lengths.length, 16)
    assertPrefixFree(t.lengths, t.codes)
    assert.equal(kraft(t.lengths), 2 ** 24)
  }
  assert.deepEqual(COUNT1_TABLE_B.lengths, Array(16).fill(4))
  assert.deepEqual(
    COUNT1_TABLE_B.codes,
    Array.from({ length: 16 }, (_, i) => 15 - i),
  )
})

test('scalefactor band edges are increasing and end at 576 long and 192 short', () => {
  assert.deepEqual(
    MPEG1_RATES.map((r) => r.rateHz),
    [44100, 48000, 32000],
  )
  assert.deepEqual(
    MPEG1_RATES.map((r) => r.code),
    [0, 1, 2],
  )
  for (const { bands } of MPEG1_RATES) {
    assert.equal(bands.long.length, 23)
    assert.equal(bands.short.length, 14)
    assert.equal(bands.long[0], 0)
    assert.equal(bands.short[0], 0)
    assert.equal(bands.long.at(-1), 576)
    assert.equal(bands.short.at(-1), 192)
    for (const edges of [bands.long, bands.short]) {
      for (let i = 1; i < edges.length; i++) assert.ok(edges[i]! > edges[i - 1]!)
    }
  }
  assert.deepEqual(MPEG1_RATES[0]!.bands.long.slice(0, 8), [0, 4, 8, 12, 16, 20, 24, 30])
})

test('the analysis window is symmetric in magnitude and peaks at index 256', () => {
  assert.equal(ANALYSIS_WINDOW.length, 512)
  assert.equal(ANALYSIS_WINDOW[0], 0)
  for (let i = 1; i < 256; i++)
    assert.equal(Math.abs(ANALYSIS_WINDOW[512 - i]!), Math.abs(ANALYSIS_WINDOW[i]!), `i=${i}`)
  let peak = 0
  for (let i = 0; i < 512; i++) if (Math.abs(ANALYSIS_WINDOW[i]!) > Math.abs(ANALYSIS_WINDOW[peak]!)) peak = i
  assert.equal(peak, 256)
  assert.ok(Math.abs(ANALYSIS_WINDOW[256]! - 1.144989014 / 32) < 1e-9)
})

test('192 kbps is bitrate index 11', () => {
  assert.equal(BITRATE_192_INDEX, 11)
})
