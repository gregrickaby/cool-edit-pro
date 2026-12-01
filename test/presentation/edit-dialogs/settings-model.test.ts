import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { dialogs } from '../../../src/presentation/cool-edit-ui.ts'
import { layoutDialog, tabDisplayRect } from '../../../src/presentation/dialog-layout.ts'
import {
  COLOR_ELEMENTS,
  COLOR_SCHEMES,
  COLOR_TOKENS,
  DEFAULT_DISPLAY_PREFS,
  applyColorScheme,
  colorSchemeString,
  colorSchemes,
  deleteColorScheme,
  saveColorScheme,
  setSelTransparency,
  colorProperties,
  elementColor,
  parseColorScheme,
  selectionColor,
  setElementColor,
  FIXED_ON_IDS,
  LIVE_LABEL_IDS,
  FRAME_ID,
  SETTINGS_TABS,
  SETTING_ID,
  defaultRange,
  greyedIds,
  keepDevice,
  parseDisplayPrefs,
  parseNumberField,
  parseUndoLevels,
  undoLimit,
  serializeDisplayPrefs,
  settingsFrame,
  settingsPageIds,
  settingsPages,
} from '../../../src/presentation/edit-dialogs/settings-model.ts'

test('the tabs follow Cool Edit and every page template exists', () => {
  assert.deepEqual(
    SETTINGS_TABS.map((t) => t.label),
    ['General', 'System', 'Colors', 'Display', 'Data', 'Multitrack'],
  )
  for (const t of SETTINGS_TABS) assert.ok(dialogs[t.page], t.page)
})

test('the frame has a tab control big enough for every page', () => {
  const frame = settingsFrame()
  const layout = layoutDialog(frame)
  const tab = layout.controls.find((c) => c.kind === 'tab')
  assert.ok(tab)
  const disp = tabDisplayRect(tab)
  for (const t of SETTINGS_TABS) {
    const page = layoutDialog(dialogs[t.page])
    assert.ok(page.width <= disp.w, `${t.page} width`)
    assert.ok(page.height <= disp.h, `${t.page} height`)
  }
  assert.ok(tab.rect.x + tab.rect.w <= layout.width)
  assert.ok(tab.rect.y + tab.rect.h <= layout.height)
})

test('the frame buttons sit inside the dialog and their ids stay off the pages', () => {
  const frame = settingsFrame()
  const layout = layoutDialog(frame)
  for (const c of layout.controls) assert.ok(c.rect.x + c.rect.w <= layout.width, String(c.id))
  const pageIds = new Set(settingsPageIds())
  for (const id of Object.values(FRAME_ID)) assert.ok(!pageIds.has(id), String(id))
})

test('the live settings are on one page each, so a lookup by id finds the right control', () => {
  for (const id of Object.values(SETTING_ID)) {
    const pages = settingsPages().filter((p) => p.controls.some((c) => c[1] === id))
    assert.equal(pages.length, 1, String(id))
  }
  for (const id of FIXED_ON_IDS) {
    const pages = settingsPages().filter((p) => p.controls.some((c) => c[1] === id))
    assert.equal(pages.length, 1, String(id))
  }
})

test('every control but the live ones is greyed', () => {
  const grey = greyedIds()
  for (const id of Object.values(SETTING_ID)) assert.ok(!grey.includes(id))
  assert.ok(grey.includes(3036))
  assert.ok(!grey.includes(65535))
  assert.equal(grey.length, settingsPageIds().length - Object.keys(SETTING_ID).length - LIVE_LABEL_IDS.length)
})

test('Use Symmetric Dithering is live and on by default', () => {
  assert.equal(SETTING_ID.symmetricDither, 3644)
  assert.ok(dialogs['app/696'].controls.some((c) => c[1] === 3644 && c[6] === 'Use Symmetric Dithering'))
  assert.equal(DEFAULT_DISPLAY_PREFS.symmetricDither, true)
})

test('display prefs round-trip and fall back to the defaults', () => {
  const prefs = {
    ...DEFAULT_DISPLAY_PREFS,
    liveUpdate: false,
    autoScroll: false,
    symmetricDither: false,
    gridLines: false,
    boundaryLines: false,
    mouseCursor: 'arrow' as const,
    highlightAfterPaste: true,
    undoEnabled: false,
    undoLevels: 7,
    defaultSelection: 'view' as const,
    autoScrollResume: 'abort' as const,
    customFps: 12,
    boundaryDb: -6,
    crossfadeEdits: false,
    crossfadeMs: 20,
    smoothDelete: false,
    userSchemes: [['Mine', 'WvFg=010203']] as [string, string][],
  }
  assert.deepEqual(parseDisplayPrefs(serializeDisplayPrefs(prefs)), prefs)
  assert.deepEqual(parseDisplayPrefs('{"autoScroll":false,"centerLines":true}'), {
    ...DEFAULT_DISPLAY_PREFS,
    autoScroll: false,
  })
  assert.deepEqual(parseDisplayPrefs(null), DEFAULT_DISPLAY_PREFS)
  assert.deepEqual(parseDisplayPrefs('{oops'), DEFAULT_DISPLAY_PREFS)
  assert.deepEqual(
    parseDisplayPrefs(
      '{"autoScroll":"no","mouseCursor":"hand","undoLevels":-3,"defaultSelection":"all","autoScrollResume":"x","customFps":0,"boundaryDb":3,"crossfadeEdits":1,"crossfadeMs":-1,"smoothDelete":"yes"}',
    ),
    DEFAULT_DISPLAY_PREFS,
  )
  assert.deepEqual(parseDisplayPrefs('7'), DEFAULT_DISPLAY_PREFS)
})

test('the new prefs default to what the app did before', () => {
  assert.equal(DEFAULT_DISPLAY_PREFS.gridLines, true)
  assert.equal(DEFAULT_DISPLAY_PREFS.boundaryLines, true)
  assert.equal(DEFAULT_DISPLAY_PREFS.mouseCursor, 'ibeam')
  assert.equal(DEFAULT_DISPLAY_PREFS.highlightAfterPaste, false)
  assert.equal(DEFAULT_DISPLAY_PREFS.undoEnabled, true)
  assert.equal(DEFAULT_DISPLAY_PREFS.undoLevels, 50)
})

test('Default Selection Range starts on Entire Wave, what the app did before', () => {
  assert.equal(DEFAULT_DISPLAY_PREFS.defaultSelection, 'entire')
  assert.equal(text('app/692', SETTING_ID.selectView), 'View')
  assert.equal(text('app/692', SETTING_ID.selectEntire), 'Entire Wave')
  assert.ok(!greyedIds().includes(SETTING_ID.selectView))
  assert.ok(!greyedIds().includes(SETTING_ID.selectEntire))
})

const view = () => ({ start: 10, end: 20 })

test('defaultRange gives the view with View and nothing with Entire Wave', () => {
  assert.deepEqual(defaultRange({ ...DEFAULT_DISPLAY_PREFS, defaultSelection: 'view' }, view)?.(), {
    start: 10,
    end: 20,
  })
  assert.equal(defaultRange({ ...DEFAULT_DISPLAY_PREFS, defaultSelection: 'entire' }, view), null)
})

test('undo levels read as a whole number from 1 to 999, or the old value', () => {
  assert.equal(parseUndoLevels('12', 50), 12)
  assert.equal(parseUndoLevels(' 12.7 ', 50), 12)
  assert.equal(parseUndoLevels('0', 50), 50)
  assert.equal(parseUndoLevels('5000', 50), 999)
  assert.equal(parseUndoLevels('abc', 50), 50)
})

test('the undo limit is the levels, or 0 with undo off', () => {
  assert.equal(undoLimit({ ...DEFAULT_DISPLAY_PREFS, undoLevels: 9 }), 9)
  assert.equal(undoLimit({ ...DEFAULT_DISPLAY_PREFS, undoEnabled: false }), 0)
})

const TAB = Object.fromEntries(SETTINGS_TABS.map((t, i) => [t.page, i]))
const text = (page: string, id: number) => settingsPages()[TAB[page]].controls.find((c) => c[1] === id)?.[6]

test('the new settings sit on the controls Cool Edit gives them', () => {
  assert.equal(text('app/695', SETTING_ID.gridLines), 'Show Grid Lines')
  assert.equal(text('app/695', SETTING_ID.boundaryLines), 'Show &Boundary Lines')
  assert.equal(text('app/692', SETTING_ID.cursorArrow), 'Arrow')
  assert.equal(text('app/692', SETTING_ID.cursorIBeam), 'I Beam')
  assert.equal(text('app/692', SETTING_ID.highlightAfterPaste), '&Highlight after Paste')
  assert.equal(text('app/693', SETTING_ID.undoEnabled), 'Enable &Undo')
  assert.equal(dialogs['app/693'].controls.find((c) => c[1] === SETTING_ID.undoLevels)?.[0], 'EDIT')
})

test('settingsPages renumbers an id an earlier tab already uses, so every named id is unique', () => {
  const ids = settingsPages().flatMap((p) => p.controls.map((c) => c[1]).filter((id) => id !== 65535))
  assert.equal(new Set(ids).size, ids.length)
  assert.ok(ids.includes(3613))
  assert.ok(ids.includes(303613))
})

test('keepDevice keeps the current device when it is still listed', () => {
  const list = [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B' },
  ]
  assert.equal(keepDevice(list, 'b'), 'b')
  assert.equal(keepDevice(list, 'gone'), 'a')
  assert.equal(keepDevice(list, ''), 'a')
  assert.equal(keepDevice([], 'b'), '')
})

test('the auto-scroll resume radios, custom frame rate, boundary level and crossfade are live', () => {
  assert.equal(text('app/692', SETTING_ID.resumeAbort), 'Abort auto-scrolling until next play/record')
  assert.equal(text('app/692', SETTING_ID.resumeEnter), 'Resume auto-scrolling only after play cursor enters view')
  assert.equal(text('app/692', SETTING_ID.resumeImmediate), 'Resume auto-scrolling immediately')
  assert.equal(SETTING_ID.customFps, 3525)
  assert.equal(SETTING_ID.boundaryDb, 3251)
  assert.equal(text('app/696', SETTING_ID.crossfadeEdits), 'Smooth all edit boundaries by crossfading')
  assert.equal(SETTING_ID.crossfadeMs, 3268)
  const grey = greyedIds()
  for (const id of [2063, 2066, 3649, 3250, 3252, 3267]) assert.ok(!grey.includes(id), String(id))
})

test("the new prefs default to Cool Edit's", () => {
  assert.equal(DEFAULT_DISPLAY_PREFS.autoScrollResume, 'enter')
  assert.equal(DEFAULT_DISPLAY_PREFS.customFps, 30)
  assert.equal(DEFAULT_DISPLAY_PREFS.boundaryDb, -1)
  assert.equal(DEFAULT_DISPLAY_PREFS.crossfadeEdits, true)
  assert.equal(DEFAULT_DISPLAY_PREFS.crossfadeMs, 5)
  assert.equal(DEFAULT_DISPLAY_PREFS.smoothDelete, true)
})

test('Smooth Delete is live, and its ms box stays greyed', () => {
  assert.equal(text('app/696', SETTING_ID.smoothDelete), '&Smooth Delete and Cut boundaries over')
  const grey = greyedIds()
  assert.ok(!grey.includes(SETTING_ID.smoothDelete))
  assert.ok(grey.includes(3279))
  assert.ok(grey.includes(403280))
})

test('number fields read within their range, or the old value', () => {
  const fps = { min: 1, max: 32767, whole: true }
  assert.equal(parseNumberField('24', 30, fps), 24)
  assert.equal(parseNumberField('24.9', 30, fps), 24)
  assert.equal(parseNumberField('0', 30, fps), 30)
  assert.equal(parseNumberField('99999', 30, fps), 32767)
  assert.equal(parseNumberField('x', 30, fps), 30)
  const db = { min: -120, max: 0 }
  assert.equal(parseNumberField('-3.5', -1, db), -3.5)
  assert.equal(parseNumberField('6', -1, db), 0)
  assert.equal(parseNumberField('', -1, db), -1)
})

test('the default colors are the canvas tokens in styles.css', () => {
  const css = readFileSync(new URL('../../../public/styles.css', import.meta.url), 'utf8')
  const root = css.slice(css.indexOf(':root'), css.indexOf('}', css.indexOf(':root')))
  for (const [name, value] of colorProperties(DEFAULT_DISPLAY_PREFS.colors)) {
    const m = new RegExp(`\\s${name}:\\s*(#[0-9a-f]{6});`).exec(root)
    assert.equal(m?.[1], value, name)
  }
})

test('every color has a token and the Waveform list keeps Cool Edit order', () => {
  assert.deepEqual(Object.keys(COLOR_TOKENS).toSorted(), Object.keys(DEFAULT_DISPLAY_PREFS.colors).toSorted())
  assert.deepEqual(
    COLOR_ELEMENTS.map((e) => e.label),
    [
      'Waveform Foreground',
      'Waveform Background',
      'Boundary Lines',
      'Center Lines',
      'Grid Lines',
      'Selection Highlight',
      'Selection Cursor',
    ],
  )
})

test('a scheme string reads as RRGGBB colors and a hex transparency', () => {
  assert.deepEqual(parseColorScheme('WvFg=0DE0FE,WvBk=000000,_Sel=FFFFFF,STWa=3C,Face=C0C0C0,Curs=FFFF00'), {
    wave: '#0de0fe',
    waveBg: '#000000',
    highlight: '#ffffff',
    transparency: 60,
    cursor: '#ffff00',
  })
  assert.equal(parseColorScheme('STWa=FFFFFFFF').transparency, -1)
  assert.deepEqual(parseColorScheme('WvFg=zz,STWa=65,Bndy=1000000'), {})
})

test('the built-in schemes follow Cool Edit and each one reads in full', () => {
  assert.equal(COLOR_SCHEMES.length, 20)
  assert.equal(COLOR_SCHEMES[0][0], '(Default Scheme)')
  assert.ok(COLOR_SCHEMES.some(([n]) => n === '3D'))
  for (const [name, values] of COLOR_SCHEMES) assert.equal(Object.keys(parseColorScheme(values)).length, 8, name)
})

test('the selection mixes the highlight over the color, or inverts it', () => {
  assert.equal(selectionColor('#000000', '#ffffff', 60), '#666666')
  assert.equal(selectionColor('#000000', '#ffffff', 0), '#ffffff')
  assert.equal(selectionColor('#204060', '#ffffff', 100), '#204060')
  assert.equal(selectionColor('#4bf3a7', '#ffffff', -1), '#b40c58')
})

test('a scheme sets its colors, keeps the rest, and mixes the selection', () => {
  const p = applyColorScheme(DEFAULT_DISPLAY_PREFS, parseColorScheme('WvFg=FFFFFF,WvBk=000000,_Sel=FF0000,STWa=32'))
  assert.equal(p.colors.wave, '#ffffff')
  assert.equal(p.colors.waveGrid, DEFAULT_DISPLAY_PREFS.colors.waveGrid)
  assert.equal(p.colors.waveSelBg, '#800000')
  assert.equal(p.colors.waveSel, '#ff8080')
  assert.equal(p.selHighlight, '#ff0000')
  assert.equal(p.selTransparency, 50)
  const inv = applyColorScheme(DEFAULT_DISPLAY_PREFS, { transparency: -1 })
  assert.equal(inv.colors.waveSelBg, '#ffffff')
})

test('an element color changes one token, and the highlight mixes the selection', () => {
  const d = DEFAULT_DISPLAY_PREFS
  const p = setElementColor(d, 'waveGrid', '#123456')
  assert.equal(p.colors.waveGrid, '#123456')
  assert.equal(p.colors.waveSelBg, d.colors.waveSelBg)
  assert.equal(elementColor(p, 'waveGrid'), '#123456')
  const h = setElementColor(d, 'highlight', '#ff0000')
  assert.equal(elementColor(h, 'highlight'), '#ff0000')
  assert.equal(h.colors.waveSelBg, selectionColor(d.colors.waveBg, '#ff0000', d.selTransparency))
  assert.equal(setElementColor(d, 'wave', 'red'), d)
})

test('saved colors read back, and bad ones give the defaults', () => {
  const p = setElementColor(applyColorScheme(DEFAULT_DISPLAY_PREFS, { transparency: -1 }), 'cursor', '#00ff00')
  assert.deepEqual(parseDisplayPrefs(serializeDisplayPrefs(p)), p)
  const bad = parseDisplayPrefs(JSON.stringify({ colors: { wave: 'red', cursor: '#ABCDEF' }, selTransparency: 101 }))
  assert.deepEqual(bad.colors, DEFAULT_DISPLAY_PREFS.colors)
  assert.equal(bad.selTransparency, DEFAULT_DISPLAY_PREFS.selTransparency)
})

test('the Colors controls the app honors are live', () => {
  const grey = greyedIds()
  for (const id of [SETTING_ID.colorScheme, SETTING_ID.colorElements, SETTING_ID.colorSwatch, SETTING_ID.changeColor])
    assert.ok(!grey.includes(id), String(id))
})

test('the transparency slider and Invert mix the selection again', () => {
  const d = DEFAULT_DISPLAY_PREFS
  const p = setSelTransparency(d, 25)
  assert.equal(p.selTransparency, 25)
  assert.equal(p.colors.waveSelBg, selectionColor(d.colors.waveBg, d.selHighlight, 25))
  assert.equal(p.colors.waveSel, selectionColor(d.colors.wave, d.selHighlight, 25))
  const inv = setSelTransparency(d, -1)
  assert.equal(inv.colors.waveSelBg, selectionColor(d.colors.waveBg, d.selHighlight, -1))
  assert.equal(setSelTransparency(d, 101), d)
  assert.equal(setSelTransparency(d, 2.5), d)
  assert.equal(SETTING_ID.selTransparency, 3560)
  assert.equal(SETTING_ID.selInvert, 3612)
  const grey = greyedIds()
  for (const id of [3560, 3612, 3647, 3232, 3233]) assert.ok(!grey.includes(id), String(id))
})

test('a scheme string holds the colors and reads back as the same prefs', () => {
  const p = setSelTransparency(setElementColor(DEFAULT_DISPLAY_PREFS, 'cursor', '#0a0b0c'), 30)
  const scheme = colorSchemeString(p)
  assert.equal(scheme, 'WvFg=84D35A,WvBk=000000,Bndy=FDFDFE,Cntr=84D35A,GrdL=002F00,_Sel=FFFFFF,Curs=0A0B0C,STWa=1E')
  assert.deepEqual(applyColorScheme(DEFAULT_DISPLAY_PREFS, parseColorScheme(scheme)), p)
  assert.match(colorSchemeString(setSelTransparency(p, -1)), /STWa=FFFFFFFF$/)
})

test("Save As adds or replaces a scheme of the user's, and Delete removes it", () => {
  const d = DEFAULT_DISPLAY_PREFS
  assert.deepEqual(d.userSchemes, [])
  const a = saveColorScheme(d, '  Night  ')
  assert.deepEqual(a.userSchemes, [['Night', colorSchemeString(d)]])
  assert.deepEqual(colorSchemes(a).at(-1), ['Night', colorSchemeString(d)])
  assert.equal(colorSchemes(a).length, COLOR_SCHEMES.length + 1)
  const b = saveColorScheme(setSelTransparency(a, 10), 'Night')
  assert.equal(b.userSchemes.length, 1)
  assert.match(b.userSchemes[0][1], /STWa=A$/)
  assert.equal(saveColorScheme(d, '(Default Scheme)'), d)
  assert.equal(saveColorScheme(d, '   '), d)
  assert.equal(saveColorScheme(d, 'x'.repeat(65)), d)
  assert.deepEqual(deleteColorScheme(b, 'Night').userSchemes, [])
  assert.equal(deleteColorScheme(b, '(Default Scheme)'), b)
})

test('saved user schemes read back, and bad ones are dropped', () => {
  const p = parseDisplayPrefs(
    JSON.stringify({
      userSchemes: [
        ['Ok', 'WvFg=010203'],
        ['', 'WvFg=1'],
        ['Bad', 7],
        'x',
        ['(Default Scheme)', 'WvFg=1'],
        ['Ok', 'WvFg=2'],
      ],
    }),
  )
  assert.deepEqual(p.userSchemes, [['Ok', 'WvFg=010203']])
  const many = Array.from({ length: 150 }, (_, i) => [`s${i}`, 'WvFg=1'])
  assert.equal(parseDisplayPrefs(JSON.stringify({ userSchemes: many })).userSchemes.length, 100)
  assert.deepEqual(parseDisplayPrefs(JSON.stringify({ userSchemes: 'no' })).userSchemes, [])
})

test('Live update during recording is live, on by default and not greyed', () => {
  assert.equal(SETTING_ID.liveUpdate, 3104)
  assert.ok(dialogs['app/692'].controls.some((c) => c[1] === 3104 && c[6] === '&Live update during recording'))
  assert.equal(DEFAULT_DISPLAY_PREFS.liveUpdate, true)
  assert.ok(!greyedIds().includes(3104))
  assert.equal(parseDisplayPrefs('{"liveUpdate":false}').liveUpdate, false)
  assert.equal(parseDisplayPrefs('{"liveUpdate":"no"}').liveUpdate, true)
})
