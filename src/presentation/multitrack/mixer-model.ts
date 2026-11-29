// The view logic of the multitrack Mixers window: its template and control ids. Cool Edit builds the window from
// dialog 641 with its own drag-edit controls, one strip per track, so the app lays out standard controls in the same
// order: name, the Hi, Mid and Lo EQ gains, pan, Mute and Solo, the volume box and the fader, then the master volume.

import type { DialogTemplate } from '../cool-edit-ui.ts'

/** The track strips shown at once. The portion bar picks the first. */
export const MIXER_STRIPS = 8

export type StripPart = 'name' | 'high' | 'mid' | 'low' | 'pan' | 'mute' | 'solo' | 'volume' | 'fader'
const PARTS: readonly StripPart[] = ['name', 'high', 'mid', 'low', 'pan', 'mute', 'solo', 'volume', 'fader']

export const MIXER_ID = { portion: 4000, master: 4001, masterBar: 4002 } as const

/** The control id of one part of strip `strip`, counted from 0. */
export const stripId = (strip: number, part: StripPart) => 4100 + strip * 10 + PARTS.indexOf(part)

const TEXT = 1342308352
const EDIT = 1350631552
const BAR = 1342242816
const CHECK = 1342242819
const STRIP_W = 34

function stripControls(i: number): DialogTemplate['controls'] {
  const x = 16 + i * STRIP_W
  return [
    ['STATIC', stripId(i, 'name'), x, 4, STRIP_W - 2, 8, '', TEXT],
    ['EDIT', stripId(i, 'high'), x, 16, 28, 12, '', EDIT],
    ['EDIT', stripId(i, 'mid'), x, 29, 28, 12, '', EDIT],
    ['EDIT', stripId(i, 'low'), x, 42, 28, 12, '', EDIT],
    ['EDIT', stripId(i, 'pan'), x, 58, 28, 12, '', EDIT],
    ['CHECK', stripId(i, 'mute'), x, 73, 16, 10, 'M', CHECK],
    ['CHECK', stripId(i, 'solo'), x + 16, 73, 16, 10, 'S', CHECK],
    ['EDIT', stripId(i, 'volume'), x, 86, 28, 12, '', EDIT],
    ['SCROLLBAR', stripId(i, 'fader'), x + 9, 101, 10, 70, '', BAR | 1],
  ]
}

const MASTER_X = 16 + MIXER_STRIPS * STRIP_W + 8

export const MIXER_TEMPLATE: DialogTemplate = {
  caption: 'Mixers',
  w: MASTER_X + 34,
  h: 190,
  style: 2194473024,
  font: { size: 8, face: 'MS Sans Serif' },
  controls: [
    ['STATIC', 65535, 4, 18, 10, 8, 'H', TEXT],
    ['STATIC', 65535, 4, 31, 10, 8, 'M', TEXT],
    ['STATIC', 65535, 4, 44, 10, 8, 'L', TEXT],
    ['STATIC', 65535, 2, 60, 14, 8, 'Pan', TEXT],
    ['STATIC', 65535, 4, 88, 10, 8, 'dB', TEXT],
    ...Array.from({ length: MIXER_STRIPS }, (_, i) => stripControls(i)).flat(),
    ['SCROLLBAR', MIXER_ID.portion, 16, 176, MIXER_STRIPS * STRIP_W - 4, 10, '', BAR],
    ['STATIC', 65535, MASTER_X, 4, 30, 8, 'Master', TEXT],
    ['EDIT', MIXER_ID.master, MASTER_X, 16, 28, 12, '', EDIT],
    ['SCROLLBAR', MIXER_ID.masterBar, MASTER_X + 9, 32, 10, 139, '', BAR | 1],
  ],
}

/** The first strip's track for a portion bar position: 0 to the last track that still fills the window. */
export function firstTrack(position: number, trackCount: number): number {
  return Math.min(Math.max(0, trackCount - MIXER_STRIPS), Math.max(0, Math.round(position)))
}
