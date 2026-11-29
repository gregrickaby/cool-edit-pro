// Dialog templates of effects built into Cool Edit whose dialogs cool-edit-ui.ts doesn't export (it holds only the
// numbered dialogs). Structure only, as the generated templates are.

import type { DialogTemplate } from './cool-edit-ui.ts'

/** Effect Music's "Making Music" dialog (DIALOG_ID_MUSICDLG1). */
export const MUSIC_TEMPLATE: DialogTemplate = {
  caption: 'Making Music',
  w: 384,
  h: 191,
  style: 2429026496,
  font: { size: 8, face: 'MS Sans Serif' },
  controls: [
    ['STATIC', 65535, 5, 7, 37, 8, '&Song Title', 1342308352],
    ['COMBOBOX', 296, 42, 4, 130, 82, '', 1344340226],
    ['PUSH', 307, 176, 4, 40, 12, '&New Song', 1342242816],
    ['STATIC', 294, 4, 23, 262, 23, '', 1342181384],
    ['GROUP', 65535, 269, 4, 66, 42, 'Chord Type', 1342177287],
    ['COMBOBOX', 299, 275, 16, 55, 98, '', 1344471043],
    ['RADIO', 300, 275, 33, 18, 10, '2', 1342308361],
    ['RADIO', 301, 293, 33, 17, 10, '3', 1342177289],
    ['RADIO', 302, 313, 33, 16, 10, '4', 1342177289],
    ['SCROLLBAR', 129, 4, 143, 331, 10, '', 1342177280],
    ['GROUP', 65535, 4, 154, 75, 33, 'MIDI Quick Preview', 1342177287],
    ['PUSH', 309, 10, 168, 40, 12, '&Listen', 1342242816],
    ['EDIT', 310, 53, 168, 22, 12, '', 1350631552],
    ['STATIC', 65535, 87, 157, 30, 8, '&Tempo', 1342177280],
    ['EDIT', 295, 87, 168, 26, 12, '', 1350631552],
    ['STATIC', 65535, 119, 157, 28, 8, '&Key', 1342177280],
    ['COMBOBOX', 282, 119, 168, 36, 59, '', 1344339971],
    ['STATIC', 65535, 159, 158, 28, 8, '&Octave', 1342177280],
    ['COMBOBOX', 298, 159, 168, 36, 57, '', 1344339970],
    ['CHECK', 289, 247, 161, 77, 10, '&Constant Duration', 1342373891],
    ['CHECK', 297, 247, 173, 57, 10, '&Exact Tune', 1342242819],
    ['STATIC', 293, 4, 49, 331, 91, '', 1342177298],
    ['PUSH', 1, 340, 139, 40, 14, 'OK', 1342373888],
    ['PUSH', 2, 340, 156, 40, 14, 'Close', 1342242816],
    ['PUSH', 222, 340, 173, 40, 14, '&Help', 1342242816],
    ['PUSH', 116, 39, 63, 18, 10, 'Pink', 1073938432],
    ['STATIC', 292, 22, 54, 12, 8, '', 1073741833],
  ],
}

/** Edit Tempo (dialog 206): the tempo, the song start and Extract from Selection. The Tap button and the Bars and Beats radios are hidden in Cool Edit's template. */
export const EDIT_TEMPO_TEMPLATE: DialogTemplate = {
  caption: 'Edit Tempo',
  w: 239,
  h: 159,
  style: 2429026496,
  font: { size: 8, face: 'MS Sans Serif' },
  controls: [
    ['GROUP', 65535, 4, 4, 186, 31, 'Extract from Selection', 1342177287],
    ['STATIC', 65535, 199, 58, 36, 8, 'Highlighted', 1073872898],
    ['EDIT', 3524, 99, 16, 31, 12, '', 1350631552],
    ['PUSH', 3088, 134, 16, 50, 12, 'Extract', 1342242816],
    ['GROUP', 65535, 4, 37, 186, 40, 'Offset', 1342177287],
    ['STATIC', 65535, 9, 48, 52, 8, 'Current Beat At', 1342308354],
    ['EDIT', 3528, 64, 46, 38, 12, '', 1350631552],
    ['PUSH', 3091, 106, 46, 78, 12, 'Reset 1:1 to Cursor', 1342242816],
    ['STATIC', 65535, 16, 63, 45, 8, 'Song Start', 1342308354],
    ['EDIT', 3529, 64, 61, 38, 12, '', 1350631552],
    ['STATIC', 65535, 107, 63, 10, 8, 'ms', 1342308352],
    ['GROUP', 65535, 4, 79, 186, 76, 'Tempo', 1342177287],
    ['STATIC', 65535, 7, 90, 59, 8, 'Beats per Minute', 1342308354],
    ['EDIT', 3525, 72, 88, 30, 12, '', 1350631552],
    ['STATIC', 65535, 13, 106, 54, 8, 'Beats per Bar', 1342308354],
    ['EDIT', 3526, 72, 104, 24, 12, '', 1350631552],
    ['STATIC', 65535, 18, 123, 48, 8, 'Beat Length', 1342308354],
    ['EDIT', 3530, 72, 121, 24, 12, '', 1350631552],
    ['STATIC', 65535, 7, 139, 59, 8, 'Ticks per Beat', 1342308354],
    ['EDIT', 3527, 72, 137, 30, 12, '', 1350631552],
    ['PUSH', 1, 195, 107, 40, 14, 'OK', 1342373888],
    ['PUSH', 2, 195, 124, 40, 14, 'Cancel', 1342242816],
    ['PUSH', 222, 195, 141, 40, 14, '&Help', 1342242816],
    ['PUSH', 2040, 195, 4, 40, 27, 'Tap...', 1073807360],
    ['STATIC', 65535, 124, 123, 49, 27, '2 = Half Note\r4 = Quarter\r8 = Eighth', 1342308352],
    ['STATIC', 65535, 70, 118, 27, 1, '', 1342177287],
    ['STATIC', 65535, 100, 123, 19, 8, '- - - - -', 1342308352],
    ['RADIO', 2001, 201, 33, 30, 10, 'Bars', 1073741833],
    ['RADIO', 2002, 201, 43, 34, 10, 'Beats', 1073741833],
    ['COMBOBOX', 3089, 11, 16, 81, 54, '', 1344339971],
  ],
}

/** Set Tempo by Tapping (dialog 637). */
export const TAP_TEMPO_TEMPLATE: DialogTemplate = {
  caption: 'Set Tempo by Tapping',
  w: 192,
  h: 125,
  style: 2160591040,
  font: { size: 8, face: 'MS Sans Serif' },
  controls: [
    ['PUSH', 1, 147, 107, 41, 14, 'OK', 1342242817],
    ['PUSH', 3159, 147, 90, 41, 14, 'Help', 1342242816],
    [
      'STATIC',
      65535,
      4,
      4,
      184,
      32,
      'To set the tempo, press the play button and tap the mouse button at a constant rate along to the beat into this dialog.',
      1342308352,
    ],
    ['STATIC', 65535, 55, 45, 81, 8, '* * *  T A P  H E R E  * * *', 1342308352],
    ['STATIC', 65535, 10, 102, 62, 8, 'Currently tapping at', 1342308352],
    ['EDIT', 3524, 76, 100, 27, 13, '', 1350633600],
    ['STATIC', 65535, 107, 102, 16, 8, 'BPM', 1342308352],
    ['STATIC', 65535, 4, 84, 184, 1, '', 1342181383],
  ],
}

/** Advanced Session Properties, General tab (dialog 363). */
export const SESSION_GENERAL_TEMPLATE: DialogTemplate = {
  caption: '',
  w: 245,
  h: 102,
  style: 1073741888,
  font: { size: 8, face: 'MS Sans Serif' },
  controls: [
    ['EDIT', 3524, 11, 16, 84, 18, '', 1350631552],
    ['STATIC', 3658, 101, 17, 92, 19, 'SMPTE Drop (29.97 fps)\n(hh:mm:ss:ff)', 1342308352],
    ['GROUP', 65535, 5, 4, 235, 36, 'SMPTE Start Time Offset', 1342177287],
    ['GROUP', 65535, 5, 45, 236, 32, 'Key for Voiced Loops', 1342177287],
    ['COMBOBOX', 3090, 11, 58, 54, 105, '', 1344339971],
    [
      'STATIC',
      65535,
      101,
      55,
      134,
      18,
      'If a loop has an associated key, it will be transposed to match the session key',
      1342308352,
    ],
    ['PUSH', 3088, 197, 20, 37, 14, 'Format...', 1342242816],
  ],
}

/** Advanced Session Properties, Tempo tab (dialog 780). */
export const SESSION_TEMPO_TEMPLATE: DialogTemplate = {
  caption: '',
  w: 245,
  h: 102,
  style: 1073741888,
  font: { size: 8, face: 'MS Sans Serif' },
  controls: [
    ['GROUP', 65535, 4, 4, 101, 94, 'Tempo', 1342177287],
    ['EDIT', 3525, 15, 16, 30, 12, '', 1350631552],
    ['STATIC', 65535, 47, 18, 42, 8, 'beats/minute', 1342308352],
    ['EDIT', 3526, 21, 32, 24, 12, '', 1350631552],
    ['STATIC', 65535, 48, 34, 33, 8, 'beats/bar', 1342308352],
    ['EDIT', 3532, 21, 49, 24, 12, '', 1350631552],
    ['STATIC', 65535, 47, 51, 45, 8, 'beat length', 1342308352],
    ['EDIT', 3527, 15, 65, 30, 12, '', 1350631552],
    ['STATIC', 65535, 47, 67, 35, 8, 'ticks/beat', 1342308352],
    ['GROUP', 65535, 110, 4, 131, 94, 'Offset', 1342177287],
    ['STATIC', 65535, 120, 17, 36, 8, 'Cursor At:', 1342308352],
    ['EDIT', 3528, 120, 27, 38, 12, '', 1350631552],
    ['PUSH', 3091, 161, 27, 68, 13, 'Reset 1:1 to Cursor', 1342242816],
    ['STATIC', 65535, 120, 45, 36, 8, 'Song Start:', 1342308352],
    ['EDIT', 3529, 120, 55, 38, 12, '', 1350631552],
    ['STATIC', 65535, 162, 57, 10, 8, 'ms', 1342308352],
    ['STATIC', 65535, 20, 46, 26, 1, '', 1342177287],
  ],
}

/** Advanced Session Properties, Metronome tab (dialog 781). */
export const SESSION_METRONOME_TEMPLATE: DialogTemplate = {
  caption: '',
  w: 245,
  h: 102,
  style: 1073741888,
  font: { size: 8, face: 'MS Sans Serif' },
  controls: [
    ['CHECK', 3036, 4, 4, 75, 10, '&Enable Metronome', 1342242819],
    ['STATIC', 65535, 12, 21, 33, 8, '&Sound Set', 1342308354],
    ['COMBOBOX', 3089, 50, 19, 86, 160, '', 1344340227],
    ['STATIC', 65535, 139, 10, 33, 8, 'Output &To', 1342308354],
    ['COMBOBOX', 2021, 140, 19, 101, 112, '', 1344339971],
    ['STATIC', 65535, 23, 36, 24, 8, '&Volume', 1342308352],
    ['EDIT', 3524, 50, 34, 28, 12, '', 1350631552],
    ['STATIC', 65535, 81, 36, 10, 8, 'dB', 1342308352],
    ['STATIC', 65535, 8, 51, 37, 8, 'S&ignature', 1342308354],
    ['COMBOBOX', 3090, 50, 49, 100, 107, '', 1344340227],
    ['PUSH', 3126, 154, 49, 53, 12, '&Add Custom...', 1342242816],
    ['PUSH', 3127, 212, 49, 29, 12, '&Delete', 1342242816],
    ['STATIC', 65535, 17, 73, 28, 8, '&Pattern', 1342308354],
    ['EDIT', 3530, 50, 72, 100, 12, '', 1350568064],
    ['STATIC', 65535, 49, 86, 130, 10, '1 = Down, 2  = Secondary, 3 = Regular', 1342308352],
    ['STATIC', 65535, 200, 80, 16, 8, '&Time', 1342308354],
    ['EDIT', 3531, 222, 69, 18, 12, '', 1350568064],
    ['EDIT', 3532, 222, 86, 18, 12, '', 1350568064],
    ['STATIC', 65535, 221, 83, 20, 1, '', 1342177287],
    ['STATIC', 65535, 4, 65, 237, 2, '', 1342177298],
  ],
}

/** Advanced Session Properties, Notes tab (dialog 782). */
export const SESSION_NOTES_TEMPLATE: DialogTemplate = {
  caption: '',
  w: 245,
  h: 102,
  style: 1073741888,
  font: { size: 8, face: 'MS Sans Serif' },
  controls: [['EDIT', 3525, 4, 4, 237, 94, '', 1352732740]],
}

/** Advanced Session Properties, Mixing tab (dialog 783). */
export const SESSION_MIXING_TEMPLATE: DialogTemplate = {
  caption: '',
  w: 245,
  h: 102,
  style: 1073741888,
  font: { size: 8, face: 'MS Sans Serif' },
  controls: [
    ['STATIC', 65535, 4, 4, 38, 8, 'Pre-Mixing:', 1342308354],
    ['RADIO', 3426, 44, 4, 122, 10, '16-bit', 1342373897],
    ['RADIO', 3427, 44, 14, 126, 10, '32-bit', 1342177289],
    ['STATIC', 65535, 4, 30, 38, 8, 'Panning:', 1342308354],
    ['RADIO', 3518, 44, 30, 171, 10, 'L/R Cut Logarithmic', 1342373897],
    ['RADIO', 3519, 44, 40, 169, 10, 'Equal-power Sinusoidal', 1342177289],
    ['STATIC', 65535, 4, 56, 38, 8, 'Master Vol:', 1342308354],
    ['RADIO', 3520, 45, 56, 171, 10, 'Pre-Bus FX', 1342373897],
    ['RADIO', 3521, 45, 66, 171, 10, 'Post-Bus FX (end of signal chain)', 1342177289],
    ['PUSH', 3088, 176, 4, 65, 14, 'Set As Default', 1342242816],
  ],
}

/** Customize Metronome Time Signature (dialog 723). */
export const CUSTOM_SIGNATURE_TEMPLATE: DialogTemplate = {
  caption: 'Customize Metronome Time Signature',
  w: 213,
  h: 142,
  style: 2429026496,
  font: { size: 8, face: 'MS Sans Serif' },
  controls: [
    ['STATIC', 65535, 4, 6, 21, 8, '&Name', 1342308354],
    ['EDIT', 3531, 29, 4, 135, 13, '', 1350631552],
    ['GROUP', 65535, 4, 21, 161, 64, '&Pattern', 1342177287],
    ['EDIT', 3530, 10, 32, 149, 13, '', 1350631552],
    ['STATIC', 65535, 10, 47, 71, 8, 'For pattern string, use:', 1342308352],
    [
      'STATIC',
      65535,
      84,
      47,
      75,
      35,
      '0  for No Beat\n1  for Down Beat\n2  for Secondary Beat\n3  for Regular Beat',
      1342308352,
    ],
    ['GROUP', 65535, 4, 87, 161, 51, '&Time Signature', 1342177287],
    ['STATIC', 65535, 36, 100, 32, 8, '&beats/bar', 1342308354],
    ['EDIT', 3526, 10, 98, 23, 13, '', 1350631552],
    ['STATIC', 65535, 36, 121, 120, 8, 'beat &length (4=quarter, 8=eighth, etc.)', 1342308354],
    ['EDIT', 3527, 10, 119, 23, 13, '', 1350631552],
    ['PUSH', 1, 169, 90, 40, 14, '&Add', 1342373888],
    ['PUSH', 2, 169, 107, 40, 14, '&Cancel', 1342242816],
    ['PUSH', 222, 169, 124, 40, 14, '&Help', 1342242816],
    ['STATIC', 65535, 123, 4, 34, 8, 'Base Note', 1073872898],
    ['STATIC', 65535, 27, 4, 121, 8, '(2 = Half, 4 = Quarter, 8 = Eighth, etc.)', 1073872896],
    ['STATIC', 65535, 9, 114, 25, 1, '', 1342177287],
  ],
}

/** Effect name to its key in `DIALOG_TEMPLATES`. */
export const EFFECT_DIALOG_TEMPLATES: Record<string, string> = { Music: 'app/MUSICDLG1' }

export const DIALOG_TEMPLATES: Record<string, DialogTemplate> = {
  'app/MUSICDLG1': MUSIC_TEMPLATE,
  'app/206': EDIT_TEMPO_TEMPLATE,
  'app/637': TAP_TEMPO_TEMPLATE,
  'app/363': SESSION_GENERAL_TEMPLATE,
  'app/780': SESSION_TEMPO_TEMPLATE,
  'app/781': SESSION_METRONOME_TEMPLATE,
  'app/782': SESSION_NOTES_TEMPLATE,
  'app/783': SESSION_MIXING_TEMPLATE,
  'app/723': CUSTOM_SIGNATURE_TEMPLATE,
}
