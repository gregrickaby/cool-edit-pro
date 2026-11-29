import type { MusicNote } from '../../domain/effects/music.ts'
import {
  FIRST_SLOT_X,
  PALETTE_ITEMS,
  PALETTE_ITEM_PX,
  PALETTE_WIDTH_PX,
  SLOT_PX,
  STAFF_HEIGHT_PX,
  STAFF_LINE_STEPS,
  applyPalette,
  deleteNote,
  hitNote,
  hitPalette,
  hitStaff,
  keySignature,
  ledgerSteps,
  moveNote,
  noteX,
  scrollMax,
  stepY,
  visibleSlots,
  type PaletteKind,
} from './music-staff-model.ts'

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

export interface MusicStaffOptions {
  key: number
  /** The voice mask the palette's chord item drops. */
  chordMask: number
}

export interface MusicStaff {
  get notes(): readonly MusicNote[]
  set notes(value: readonly MusicNote[])
  get scroll(): number
  set scroll(value: number)
  /** The largest scroll offset for the current notes and width. */
  readonly scrollMax: number
  setKey(key: number): void
  setChordMask(mask: number): void
  onChange: ((notes: readonly MusicNote[]) => void) | null
  /** Runs when the scroll range or offset changes, for the dialog's scrollbar. */
  onScroll: (() => void) | null
}

type Drag = { from: 'palette'; item: number } | { from: 'staff'; index: number }

function drawSharp(g: CanvasRenderingContext2D, x: number, y: number): void {
  g.beginPath()
  g.moveTo(x + 2, y - 6)
  g.lineTo(x + 2, y + 6)
  g.moveTo(x + 5, y - 7)
  g.lineTo(x + 5, y + 5)
  g.moveTo(x, y - 1)
  g.lineTo(x + 7, y - 3)
  g.moveTo(x, y + 3)
  g.lineTo(x + 7, y + 1)
  g.stroke()
}

function drawFlat(g: CanvasRenderingContext2D, x: number, y: number): void {
  g.beginPath()
  g.moveTo(x + 1, y - 9)
  g.lineTo(x + 1, y + 3)
  g.quadraticCurveTo(x + 7, y, x + 5, y - 2)
  g.quadraticCurveTo(x + 3, y - 3, x + 1, y - 1)
  g.stroke()
}

/** A note glyph with its head centered on (x, y), stem up, for a `MUSIC_DURATIONS` note index 0..10. */
function drawNoteGlyph(g: CanvasRenderingContext2D, x: number, y: number, duration: number): void {
  const base = [0, 0, 2, 2, 4, 4, 6, 6, 8, 8, 10][duration] ?? 4
  const dotted = duration % 2 === 1
  const hollow = base <= 2
  const flags = Math.max(0, base / 2 - 2)
  g.save()
  g.translate(x, y)
  g.beginPath()
  g.ellipse(0, 0, 4, 3, -0.35, 0, Math.PI * 2)
  if (hollow) g.stroke()
  else g.fill()
  if (base > 0) {
    g.beginPath()
    g.moveTo(3.5, -1)
    g.lineTo(3.5, -17)
    g.stroke()
    for (let f = 0; f < flags; f++) {
      g.beginPath()
      g.moveTo(3.5, -17 + f * 4)
      g.quadraticCurveTo(9, -12 + f * 4, 7, -7 + f * 4)
      g.stroke()
    }
  }
  if (dotted) {
    g.beginPath()
    g.arc(7, 1, 1.2, 0, Math.PI * 2)
    g.fill()
  }
  g.restore()
}

/** A rest glyph centered on (x, y) for a rest index 11..14 (whole, half, quarter, eighth). */
function drawRestGlyph(g: CanvasRenderingContext2D, x: number, y: number, duration: number): void {
  g.save()
  g.translate(x, y)
  if (duration === 11) g.fillRect(-4, -3, 8, 3)
  else if (duration === 12) g.fillRect(-4, 0, 8, 3)
  else if (duration === 13) {
    g.beginPath()
    g.moveTo(-1, -9)
    g.lineTo(3, -4)
    g.lineTo(-1, 0)
    g.lineTo(3, 5)
    g.quadraticCurveTo(-3, 3, 0, 9)
    g.stroke()
  } else {
    g.beginPath()
    g.arc(-2, -4, 1.6, 0, Math.PI * 2)
    g.fill()
    g.beginPath()
    g.moveTo(-2, -2.5)
    g.quadraticCurveTo(1, -2, 3, -5)
    g.lineTo(-1, 7)
    g.stroke()
  }
  g.restore()
}

function drawPaletteItem(g: CanvasRenderingContext2D, kind: PaletteKind, duration: number, cx: number): void {
  const cy = PALETTE_ITEM_PX / 2
  if (kind === 'note') drawNoteGlyph(g, cx - 2, cy + 5, duration)
  else if (kind === 'rest') drawRestGlyph(g, cx, cy, duration)
  else if (kind === 'sharp') drawSharp(g, cx - 3, cy)
  else if (kind === 'flat') drawFlat(g, cx - 3, cy + 2)
  else {
    for (const dy of [0, -4, -8]) drawNoteGlyph(g, cx - 2, cy + 6 + dy, 4)
  }
}

function drawClef(g: CanvasRenderingContext2D): void {
  const x = 9
  g.beginPath()
  g.moveTo(x + 2, stepY(15))
  g.lineTo(x + 3, stepY(1))
  g.quadraticCurveTo(x + 9, stepY(4), x, stepY(9))
  g.quadraticCurveTo(x - 4, stepY(12), x + 3, stepY(12))
  g.quadraticCurveTo(x + 9, stepY(11), x + 4, stepY(9))
  g.quadraticCurveTo(x, stepY(10), x + 2, stepY(11))
  g.stroke()
}

function drawNote(g: CanvasRenderingContext2D, n: MusicNote, cx: number): void {
  if (n.duration >= 11) {
    drawRestGlyph(g, cx, stepY(8), n.duration)
    return
  }
  for (let bit = 0; bit < 30; bit++) {
    if (!(n.mask & (1 << bit))) continue
    const step = Math.max(0, n.step - Math.round((bit * 7) / 12))
    const y = stepY(step)
    g.beginPath()
    for (const s of ledgerSteps(step)) {
      g.moveTo(cx - 7, stepY(s) + 0.5)
      g.lineTo(cx + 7, stepY(s) + 0.5)
    }
    g.stroke()
    drawNoteGlyph(g, cx, y, n.duration)
    if (bit === 0 && n.accidental !== 0) {
      const draw = n.accidental < 0 ? drawSharp : drawFlat
      for (let k = 0; k < Math.abs(n.accidental); k++) draw(g, cx - 12 - k * 4, y)
    }
  }
}

/**
 * The Music dialog's notes palette and staff. Drag an item from the palette onto the staff to insert it (or, for a
 * sharp or flat, to change the note in that slot); drag a note along the staff to move it, or off it to delete it.
 */
export function createMusicStaff(
  palette: HTMLCanvasElement,
  staff: HTMLCanvasElement,
  options: MusicStaffOptions,
): MusicStaff {
  let notes: readonly MusicNote[] = []
  let scroll = 0
  let key = options.key
  let chord = options.chordMask
  let drag: Drag | null = null
  let pointer: { x: number; y: number } | null = null

  const pg = palette.getContext('2d')
  const sg = staff.getContext('2d')

  const visible = () => visibleSlots(staff.width)
  const maxScroll = () => scrollMax(notes.length, visible())

  const staffPoint = (e: PointerEvent) => {
    const r = staff.getBoundingClientRect()
    return {
      x: e.clientX - r.left,
      y: e.clientY - r.top,
      inside: e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom,
    }
  }

  function drawPalette(): void {
    if (!pg) return
    palette.width = PALETTE_WIDTH_PX
    palette.height = PALETTE_ITEM_PX
    pg.fillStyle = css('--face-hi')
    pg.fillRect(0, 0, palette.width, palette.height)
    pg.strokeStyle = pg.fillStyle = css('--ink')
    pg.lineWidth = 1
    for (const p of PALETTE_ITEMS) drawPaletteItem(pg, p.kind, p.duration, p.x + PALETTE_ITEM_PX / 2)
  }

  function drawStaff(): void {
    if (!sg) return
    staff.height = STAFF_HEIGHT_PX
    const ink = css('--ink')
    sg.fillStyle = css('--face-hi')
    sg.fillRect(0, 0, staff.width, staff.height)
    sg.strokeStyle = sg.fillStyle = ink
    sg.lineWidth = 1
    sg.beginPath()
    for (const s of STAFF_LINE_STEPS) {
      sg.moveTo(0, stepY(s) + 0.5)
      sg.lineTo(staff.width, stepY(s) + 0.5)
    }
    sg.stroke()
    drawClef(sg)
    for (const a of keySignature(key)) {
      if (a.sharp) drawSharp(sg, a.x + 14, stepY(a.step))
      else drawFlat(sg, a.x + 14, stepY(a.step))
    }
    sg.save()
    sg.beginPath()
    sg.rect(FIRST_SLOT_X, 0, staff.width - FIRST_SLOT_X, staff.height)
    sg.clip()
    const last = Math.min(notes.length, scroll + visible() + 1)
    for (let i = scroll; i < last; i++) {
      const n = notes[i]
      if (n) drawNote(sg, n, noteX(i, scroll) + SLOT_PX / 2)
    }
    if (drag && pointer) {
      const hit = hitStaff(pointer.x, pointer.y, scroll, notes.length)
      sg.strokeStyle = css('--ink-muted')
      sg.beginPath()
      const x = noteX(hit.index, scroll) - 0.5
      sg.moveTo(x, stepY(STAFF_LINE_STEPS[0] ?? 4))
      sg.lineTo(x, stepY(STAFF_LINE_STEPS[STAFF_LINE_STEPS.length - 1] ?? 12))
      sg.stroke()
    }
    sg.restore()
  }

  function render(): void {
    drawStaff()
  }

  function setNotes(next: readonly MusicNote[], notify: boolean): void {
    notes = next
    scroll = Math.min(scroll, maxScroll())
    render()
    control.onScroll?.()
    if (notify) control.onChange?.(notes)
  }

  palette.addEventListener('pointerdown', (e) => {
    const r = palette.getBoundingClientRect()
    const item = hitPalette(e.clientX - r.left, e.clientY - r.top)
    if (item < 0) return
    drag = { from: 'palette', item }
    palette.setPointerCapture(e.pointerId)
  })

  staff.addEventListener('pointerdown', (e) => {
    const p = staffPoint(e)
    const index = hitNote(p.x, scroll, notes)
    if (index < 0) return
    drag = { from: 'staff', index }
    staff.setPointerCapture(e.pointerId)
  })

  const onMove = (e: PointerEvent) => {
    if (!drag) return
    const p = staffPoint(e)
    pointer = p.inside ? p : null
    render()
  }

  const onUp = (e: PointerEvent) => {
    if (!drag) return
    const d = drag
    drag = null
    pointer = null
    const p = staffPoint(e)
    if (d.from === 'palette') {
      if (!p.inside) return render()
      const next = applyPalette(notes, d.item, hitStaff(p.x, p.y, scroll, notes.length), chord)
      return next === notes ? render() : setNotes(next, true)
    }
    if (!p.inside) return setNotes(deleteNote(notes, d.index), true)
    const hit = hitStaff(p.x, p.y, scroll, notes.length)
    setNotes(moveNote(notes, d.index, hit.index, hit.step), true)
  }

  for (const el of [palette, staff]) {
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', onUp)
    el.addEventListener('pointercancel', () => {
      drag = null
      pointer = null
      render()
    })
  }

  const control: MusicStaff = {
    get notes() {
      return notes
    },
    set notes(value) {
      setNotes(value, false)
    },
    get scroll() {
      return scroll
    },
    set scroll(value) {
      scroll = Math.min(maxScroll(), Math.max(0, Math.trunc(value)))
      render()
    },
    get scrollMax() {
      return maxScroll()
    },
    setKey(value) {
      key = value
      render()
    },
    setChordMask(mask) {
      chord = mask
    },
    onChange: null,
    onScroll: null,
  }

  drawPalette()
  render()
  return control
}
