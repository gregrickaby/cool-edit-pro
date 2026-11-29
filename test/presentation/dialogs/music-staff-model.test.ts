import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  PALETTE_ITEMS,
  STAFF_LINE_STEPS,
  applyPalette,
  chordMask,
  deleteNote,
  hitNote,
  hitPalette,
  hitStaff,
  insertNote,
  keySignature,
  ledgerSteps,
  moveNote,
  noteX,
  scrollMax,
  stepY,
  STAFF_HEIGHT_PX,
  MAX_STEP,
  visibleSlots,
} from '../../../src/presentation/dialogs/music-staff-model.ts'

const note = (step: number, duration = 4) => ({ step, duration, accidental: 0, mask: 1 })

test('staff steps sit 5 px apart, the five lines on steps 4..12', () => {
  assert.equal(stepY(0) + 5, stepY(1))
  assert.deepEqual(STAFF_LINE_STEPS, [4, 6, 8, 10, 12])
})

test('the whole staff fits the 91-unit staff box at 8 pt', () => {
  assert.equal(STAFF_HEIGHT_PX, 148)
  assert.ok(stepY(MAX_STEP) < STAFF_HEIGHT_PX)
})

test('notes take fixed 15 px slots after the key signature, shifted by the scroll', () => {
  assert.equal(noteX(0, 0), 37)
  assert.equal(noteX(2, 0), 67)
  assert.equal(noteX(2, 1), 52)
})

test('ledger lines above step 3 and below step 13', () => {
  assert.deepEqual(ledgerSteps(4), [])
  assert.deepEqual(ledgerSteps(1), [2])
  assert.deepEqual(ledgerSteps(0), [2, 0])
  assert.deepEqual(ledgerSteps(15), [14])
  assert.deepEqual(ledgerSteps(18), [14, 16, 18])
})

test('key signature: none for C, sharps in fifths up, flats in fifths down', () => {
  assert.deepEqual(keySignature(5), [])
  assert.deepEqual(keySignature(6), [{ step: 4, sharp: true, x: 8 }])
  assert.deepEqual(
    keySignature(11).map((a) => a.step),
    [4, 7, 3, 6, 2, 5],
  )
  assert.deepEqual(keySignature(4), [{ step: 8, sharp: false, x: 8 }])
  assert.deepEqual(
    keySignature(0).map((a) => a.step),
    [8, 5, 9, 6, 10],
  )
  assert.equal(keySignature(0)[4]?.x, 28)
})

test('hitStaff maps a point to a step and an insert index', () => {
  assert.deepEqual(hitStaff(40, stepY(9) + 2, 0, 3), { step: 9, index: 0 })
  assert.deepEqual(hitStaff(70, stepY(30), 0, 3), { step: 28, index: 2 })
  assert.deepEqual(hitStaff(500, stepY(5), 0, 3), { step: 5, index: 3 })
  assert.deepEqual(hitStaff(10, stepY(-4), 1, 3), { step: 0, index: 1 })
})

test('hitNote finds the note in the slot', () => {
  const notes = [note(9), note(10)]
  assert.equal(hitNote(55, 0, notes), 1)
  assert.equal(hitNote(85, 0, notes), -1)
  assert.equal(hitNote(40, 1, notes), 1)
})

test('palette: 11 notes, 4 rests, chord, sharp and flat, each mapped to the note fields', () => {
  assert.deepEqual(
    PALETTE_ITEMS.filter((p) => p.kind === 'note').map((p) => p.duration),
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  )
  assert.deepEqual(
    PALETTE_ITEMS.filter((p) => p.kind === 'rest').map((p) => p.duration),
    [11, 12, 13, 14],
  )
  const first = PALETTE_ITEMS[0]
  assert.ok(first)
  assert.equal(hitPalette(first.x + 1, first.y + 1), 0)
  assert.equal(hitPalette(-5, -5), -1)
})

test('chordMask takes 2, 3 or 4 voices of the chord', () => {
  assert.equal(chordMask(0, 3), 0x91)
  assert.equal(chordMask(0, 2), 0x11)
  assert.equal(chordMask(0, 4), 0x1091)
})

test('applyPalette inserts a note, a rest or a chord, and accidentals change the note under them', () => {
  const notes = [note(9)]
  const quarter = PALETTE_ITEMS.findIndex((p) => p.kind === 'note' && p.duration === 4)
  assert.deepEqual(applyPalette(notes, quarter, { step: 7, index: 0 }, 0x91), [note(7), note(9)])
  const rest = PALETTE_ITEMS.findIndex((p) => p.kind === 'rest' && p.duration === 13)
  assert.deepEqual(applyPalette(notes, rest, { step: 3, index: 1 }, 0x91), [note(9), note(3, 13)])
  const chord = PALETTE_ITEMS.findIndex((p) => p.kind === 'chord')
  assert.deepEqual(applyPalette(notes, chord, { step: 9, index: 1 }, 0x91)[1], {
    step: 9,
    duration: 4,
    accidental: 0,
    mask: 0x91,
  })
  const sharp = PALETTE_ITEMS.findIndex((p) => p.kind === 'sharp')
  const flat = PALETTE_ITEMS.findIndex((p) => p.kind === 'flat')
  assert.equal(applyPalette(notes, sharp, { step: 9, index: 0 }, 1)[0]?.accidental, -1)
  assert.equal(applyPalette(notes, flat, { step: 9, index: 0 }, 1)[0]?.accidental, 1)
  assert.equal(applyPalette(notes, sharp, { step: 9, index: 1 }, 1), notes)
  assert.equal(notes[0]?.accidental, 0)
})

test('insert stops at 256 notes; move and delete are immutable', () => {
  const full = Array.from({ length: 256 }, () => note(9))
  assert.equal(insertNote(full, 0, note(1)), full)
  const notes = [note(1), note(2), note(3)]
  assert.deepEqual(moveNote(notes, 0, 3, 8), [note(2), note(3), note(8)])
  assert.deepEqual(moveNote(notes, 2, 0, 5), [note(5), note(1), note(2)])
  assert.deepEqual(deleteNote(notes, 1), [note(1), note(3)])
  assert.deepEqual(notes, [note(1), note(2), note(3)])
})

test('scroll range leaves room for one empty slot after the last note', () => {
  assert.equal(visibleSlots(37 + 150), 10)
  assert.equal(scrollMax(3, 10), 0)
  assert.equal(scrollMax(12, 10), 3)
})
