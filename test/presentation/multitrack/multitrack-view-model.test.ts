import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  sessionTitle,
  selectionFields,
  typedSelection,
  TRACK_PITCH,
  blockColors,
  blockLabel,
  blockRect,
  fillMenuLabel,
  fillTrackNumber,
  envelopePointAt,
  envelopePx,
  envelopeYAt,
  formatNumber,
  hlsColor,
  lanes,
  maxScroll,
  sessionExtent,
  panText,
  rulerTicksNear,
  trackAt,
  trackTop,
  volumeText,
  blockMenuRows,
  trackMenuRows,
  rulerMenuRows,
  trackPitch,
} from '../../../src/presentation/multitrack/multitrack-view-model.ts'
import { createBlock } from '../../../src/domain/multitrack.ts'

test('formatNumber prints up to 9 decimals with trailing zeros cut, as Cool Edit does', () => {
  assert.equal(formatNumber(3.4), '3.4')
  assert.equal(formatNumber(-10.1), '-10.1')
  assert.equal(formatNumber(-9), '-9')
  assert.equal(formatNumber(0), '0')
  assert.equal(formatNumber(1e-11), '0')
  assert.equal(formatNumber(2.5), '2.5')
  assert.equal(formatNumber(1 / 3), '0.333333333')
})

test('the track controls read V, then Pan 0 or L and R', () => {
  assert.equal(volumeText(-5.8), 'V -5.8')
  assert.equal(panText(0), 'Pan 0')
  assert.equal(panText(-25), 'L 25')
  assert.equal(panText(25), 'R 25')
})

test('blockLabel shows V and P only when they are off zero by more than 0.01', () => {
  const b = createBlock('a', 0, 10)
  assert.equal(blockLabel(b), '')
  assert.equal(blockLabel({ ...b, volumeDb: 2.6 }), 'V 2.6')
  assert.equal(blockLabel({ ...b, pan: -20 }), 'P -20')
  assert.equal(blockLabel({ ...b, volumeDb: -9, pan: 0.005 }), 'V -9')
  assert.equal(blockLabel({ ...b, volumeDb: 1.5, pan: 30 }), 'V 1.5, P 30')
})

test('hlsColor is HLS with hue × 1.5° and L, S out of 240, truncated as in the screenshot', () => {
  // Both read from a Cool Edit screenshot: (112, 57, 89) and (57, 85, 112).
  assert.equal(hlsColor(217, 80, 77), '#703959')
  assert.equal(hlsColor(140, 80, 77), '#395570')
  assert.equal(hlsColor(0, 240, 0), '#ffffff')
  assert.equal(hlsColor(0, 0, 0), '#000000')
})

test('blockColors follows Cool Edit: the hue normally, other shades selected, fixed greys when muted', () => {
  const n = blockColors(217, false, false)
  assert.equal(n.background, hlsColor(217, 80, 77))
  assert.equal(n.wave, hlsColor(217, 135, 62))
  assert.equal(n.line, hlsColor(217, 130, 36))
  const s = blockColors(217, true, false)
  assert.equal(s.background, hlsColor(217, 30, 235))
  assert.equal(s.wave, hlsColor(217, 182, 230))
  assert.deepEqual(blockColors(10, false, true), {
    background: '#3c3c3c',
    line: '#808080',
    wave: '#7a7a7a',
    dark: '#444444',
    mid: hlsColor(10, 90, 62),
  })
  assert.equal(blockColors(10, true, true).wave, '#d2d2d2')
})

test('tracks stack at the track pitch, scrolled by pixels', () => {
  assert.equal(TRACK_PITCH, 83)
  assert.equal(trackTop(2, 0), 166)
  assert.equal(trackTop(2, 100), 66)
  assert.equal(trackAt(0, 0, 128), 0)
  assert.equal(trackAt(83, 0, 128), 1)
  assert.equal(trackAt(10, 166, 128), 2)
  assert.equal(trackAt(-1, 0, 128), -1)
  assert.equal(trackAt(83 * 128, 0, 128), -1)
  assert.equal(trackAt(50, 0, 128, 40), 1)
})

test('blockRect places a block by the view and fills the track but its separator', () => {
  const b = createBlock('a', 100, 200)
  assert.deepEqual(blockRect(b, 1, { start: 0, spp: 2 }, 0), { x: 50, y: 83, w: 100, h: 78 })
  assert.deepEqual(blockRect(b, 0, { start: 50, spp: 1 }, 0, 40), { x: 50, y: 0, w: 200, h: 35 })
})

test('lanes split a stereo block into two halves, each ending on its dark line', () => {
  assert.deepEqual(lanes(78, 1), [{ top: 0, height: 78 }])
  assert.deepEqual(lanes(78, 2), [
    { top: 0, height: 39 },
    { top: 39, height: 39 },
  ])
})

test('lanes gives no lane to a block whose source has no channels loaded', () => {
  assert.deepEqual(lanes(78, 0), [])
})

test('envelopePx puts y 1 at the block top and 0.5 at its middle', () => {
  assert.equal(envelopePx(1, 78), 0)
  assert.equal(envelopePx(0.5, 78), 39)
  assert.equal(envelopePx(0, 78), 76)
})

test('the view reaches the session end, or a minute when shorter; tracks scroll to the last one', () => {
  assert.equal(sessionExtent(100, 48000), 48000 * 60)
  assert.equal(sessionExtent(48000 * 90, 48000), 48000 * 90)
  assert.equal(maxScroll(128, 83, 500), 128 * 83 - 500)
  assert.equal(maxScroll(2, 83, 500), 0)
})

test('fillTrackNumber puts the 1-based current track in a menu label', () => {
  assert.equal(fillTrackNumber('Select All Blocks in Trac&k %d', 0), 'Select All Blocks in Trac&k 1')
  assert.equal(fillTrackNumber('&Split', 4), '&Split')
})

test('envelopeYAt maps a pixel down a block to y with 2 px clear at the top and bottom, held to 0..1', () => {
  assert.equal(envelopeYAt(2, 78), 1)
  assert.equal(envelopeYAt(39, 78), 0.5)
  assert.equal(envelopeYAt(76, 78), 0)
  assert.equal(envelopeYAt(-10, 78), 1)
  assert.equal(envelopeYAt(100, 78), 0)
})

test('envelopePointAt finds the nearest point within the radius, or -1', () => {
  const pts = [
    { frame: 0, y: 1 },
    { frame: 50, y: 0.5 },
    { frame: 100, y: 1 },
  ]
  const at = (x: number, y: number) =>
    envelopePointAt(
      pts,
      (f) => f,
      (v) => (1 - v) * 100,
      x,
      y,
      4,
    )
  assert.equal(at(52, 48), 1)
  assert.equal(at(1, 2), 0)
  assert.equal(at(60, 50), -1)
  assert.equal(at(98, 1), 2)
})

test('the Sel boxes show the time range, or the cursor with no end and no length', () => {
  assert.deepEqual(selectionFields({ start: 10, end: 40 }, 5), { begin: 10, end: 40, length: 30 })
  assert.deepEqual(selectionFields(null, 5), { begin: 5, end: null, length: 0 })
})

test('a time typed in a Sel box sets the range, and the cursor goes to its start', () => {
  assert.deepEqual(typedSelection('end', 90, null, 30), { range: { start: 30, end: 90 }, cursor: 30 })
  assert.deepEqual(typedSelection('length', 10, { start: 5, end: 50 }, 5), { range: { start: 5, end: 15 }, cursor: 5 })
  assert.deepEqual(typedSelection('begin', 70, null, 30), { range: null, cursor: 70 })
  assert.deepEqual(typedSelection('end', 2, { start: 5, end: 50 }, 5), { range: { start: 2, end: 5 }, cursor: 2 })
})

test('trackPitch fits eight tracks in the track area, with a floor', () => {
  assert.equal(trackPitch(664), 83)
  assert.equal(trackPitch(935), 116)
  assert.equal(trackPitch(100), 30)
  assert.equal(trackPitch(0), 83)
})

const find = (rows: ReturnType<typeof blockMenuRows>, id: string) => {
  const r = rows.find((x) => x !== '-' && x.id === id)
  assert.ok(r && r !== '-', id)
  return r
}

test('blockMenuRows names the block edits, checks Mute and Lock when all have them, and greys what cannot run', () => {
  const b = { ...createBlock('a', 0, 10), mute: true }
  const one = blockMenuRows([b], false)
  assert.equal(find(one, 'mute-blocks').label, 'Mute Block')
  assert.equal(find(one, 'mute-blocks').checked, true)
  assert.equal(find(one, 'lock-blocks').checked, false)
  assert.equal(find(one, 'lock-play-only').label, 'Lock for Play Only')
  assert.equal(find(one, 'lock-play-only').enabled, true)
  assert.equal(find(one, 'lock-play-only').checked, false)
  assert.equal(find(blockMenuRows([{ ...b, playOnly: true }], false), 'lock-play-only').checked, true)
  assert.equal(find(one, 'trim-blocks').enabled, false)
  assert.equal(find(one, 'adjust-boundaries').enabled, false)
  for (const id of ['crossfade-linear', 'crossfade-sine', 'crossfade-log-in', 'crossfade-log-out'])
    assert.equal(find(one, id).enabled, false, id)
  assert.equal(find(one, 'full-blocks').enabled, true)
  assert.ok(!one.some((r) => r !== '-' && r.id === 'align-left-blocks'))
  assert.equal(find(one, 'wave-block-props').enabled, true)
  assert.equal(find(one, 'merge-split').label, 'Merge/Rejoin Split')
  assert.equal(find(one, 'merge-split').enabled, true)
  const two = blockMenuRows([b, createBlock('a', 20, 10)], true)
  assert.equal(find(two, 'mute-blocks').label, 'Mute Blocks')
  assert.equal(find(two, 'mute-blocks').checked, false)
  assert.equal(find(two, 'cut-blocks').enabled, true)
  assert.equal(find(two, 'crossfade').enabled, false)
  assert.equal(find(two, 'crossfade-linear').label, 'Linear')
  assert.equal(find(two, 'crossfade-log-out').label, 'Logarithmic Out')
  for (const id of ['crossfade-linear', 'crossfade-sine', 'crossfade-log-in', 'crossfade-log-out'])
    assert.equal(find(two, id).enabled, true, id)
  assert.equal(find(two, 'align-left-blocks').enabled, true)
  assert.equal(find(two, 'align-right-blocks').enabled, true)
  assert.equal(find(two, 'wave-block-props').enabled, false)
  assert.equal(find(one, 'group-blocks').label, 'Group Blocks')
  assert.equal(find(one, 'group-blocks').enabled, false)
  assert.equal(find(two, 'group-blocks').enabled, true)
  assert.equal(find(two, 'group-blocks').checked, false)
  const grouped = blockMenuRows(
    [
      { ...b, group: 4 },
      { ...createBlock('a', 20, 10), group: 4 },
    ],
    false,
  )
  assert.equal(find(grouped, 'group-blocks').checked, true)
  assert.equal(find(two, 'merge-split').enabled, false)
  assert.equal(find(two, 'remove-blocks').label, 'Remove Blocks')
  assert.ok(blockMenuRows([], true).every((r) => r === '-' || !r.enabled))
})

test('fillMenuLabel fills Mix Down to Empty Track with the empty track and other labels with the current one', () => {
  assert.equal(fillMenuLabel('Mix Down to Empty Track %d (&Bounce)', 0, 3), 'Mix Down to Empty Track 4 (&Bounce)')
  assert.equal(fillMenuLabel('Mix Down to Empty Track %d (&Bounce)', 0, -1), 'Mix Down to Empty Track 0 (&Bounce)')
  assert.equal(fillMenuLabel('Select All Blocks in Trac&k %d', 4, 0), 'Select All Blocks in Trac&k 5')
})

test('trackMenuRows turns the Bounce rows on with blocks to mix', () => {
  const rows = trackMenuRows({ mute: false, solo: false, armed: false }, false, { all: true, selected: false })
  const on = (id: string) => rows.some((r) => r !== '-' && r.id === id && r.enabled)
  assert.equal(on('bounce-all'), true)
  assert.equal(on('bounce-all-mono'), true)
  assert.equal(on('bounce-selected'), false)
  assert.equal(on('bounce-selected-mono'), false)
})

test('trackMenuRows checks Mute, Solo and Arm from the track and greys what is not built', () => {
  const rows = trackMenuRows({ mute: true, solo: false, armed: true }, false)
  const get = (label: string) => {
    const r = rows.find((x) => x !== '-' && x.label === label)
    assert.ok(r && r !== '-', label)
    return r
  }
  assert.equal(get('Mute Track').checked, true)
  assert.equal(get('Solo Track').checked, false)
  assert.equal(get('Arm Track for Record').checked, true)
  assert.equal(get('Solo Current Track Only').checked, false)
  assert.equal(
    trackMenuRows({ mute: false, solo: true, armed: false }, true).some(
      (r) => r !== '-' && r.id === 'track-solo-only' && r.checked,
    ),
    true,
  )
  for (const l of [
    'Mix Down to Track (Bounce)',
    'All Waves',
    'Selected Waves (Mono)',
    'Effects Settings...',
    'Playback Device...',
    'Insert/Delete Time...',
  ])
    assert.equal(get(l).enabled, false, l)
  for (const l of [
    'Track Volume...',
    'Track Pan...',
    'Rack Settings...',
    'Recording Device...',
    'Track Equalizer...',
    'Track Properties...',
    'Select All Blocks in Track',
  ])
    assert.equal(get(l).enabled, true, l)
  assert.equal(get('Track Volume...').id, 'track-info')
})

test('rulerTicksNear gives the major ticks, or with fine the minor ticks, either side of a frame', () => {
  assert.deepEqual(rulerTicksNear(130, 100, 'coarse'), [100, 200])
  assert.deepEqual(rulerTicksNear(130, 100, 'fine'), [100, 150])
  assert.deepEqual(rulerTicksNear(160, 100, 'fine'), [150, 200])
  assert.deepEqual(rulerTicksNear(100, 100, 'coarse'), [100, 200])
  assert.deepEqual(rulerTicksNear(0, 7.5, 'coarse'), [0, 8])
  assert.deepEqual(rulerTicksNear(-30, 100, 'coarse'), [0, 100])
  assert.deepEqual(rulerTicksNear(10, 0, 'coarse'), [])
})

test('rulerTicksNear counts the ticks from the origin, the song start in Bars and Beats', () => {
  assert.deepEqual(rulerTicksNear(130, 100, 'coarse', 30), [130, 230])
  assert.deepEqual(rulerTicksNear(129, 100, 'coarse', 30), [30, 130])
  assert.deepEqual(rulerTicksNear(10, 100, 'coarse', 30), [30, 130])
  assert.deepEqual(rulerTicksNear(10, 100, 'fine', 30), [30, 80])
})

test('rulerMenuRows lists the formats, snapping and zooming after Cool Edit’s HRuler menu', () => {
  const snapping = { blocks: true, rulerCoarse: false, rulerFine: true }
  const rows = rulerMenuRows('samples', snapping, true)
  const items = rows.filter((r) => r !== '-')
  assert.deepEqual(
    items.map((r) => r.label),
    [
      'Display Time Format',
      'Decimal (mm:ss.ddd)',
      'Compact Disc 75 fps',
      'SMPTE 30 fps',
      'SMPTE Drop (29.97 fps)',
      'SMPTE 29.97 fps',
      'SMPTE 25 fps (EBU)',
      'SMPTE 24 fps (Film)',
      'Samples',
      'Bars and Beats',
      'Custom Frames (mm:ss:ff)',
      'Snapping',
      'Snap to Cues',
      'Snap to Ruler (Coarse)',
      'Snap to Ruler (Fine)',
      'Snap to Blocks',
      'Snap to Loop Endpoints',
      'Snap to Frames (Always)',
      'Zooming',
      'Zoom In',
      'Zoom Out',
      'Zoom Full',
      'Zoom to Selection',
      'Zoom In to Left',
      'Zoom In to Right',
      'Edit Tempo...',
      'Define Custom Frames...',
    ],
  )
  assert.equal(rows.at(-3), '-')
  const get = (id: string) => items.find((r) => r.id === id)
  assert.deepEqual(get('format:samples'), {
    id: 'format:samples',
    label: 'Samples',
    enabled: true,
    checked: true,
    radio: true,
  })
  assert.equal(get('format:decimal')?.checked, false)
  assert.equal(get('format:bars')?.enabled, true)
  assert.equal(get('edit-tempo')?.enabled, true)
  assert.equal(get('define-custom-frames')?.enabled, false)
  assert.equal(get('format:smpte-drop')?.enabled, false)
  assert.equal(get('format:custom')?.enabled, true)
  assert.equal(get('snap-blocks')?.checked, true)
  assert.equal(get('snap-ruler-coarse')?.checked, false)
  assert.equal(get('snap-ruler-fine')?.checked, true)
  assert.equal(get('snap-blocks')?.enabled, true)
  assert.equal(get('snap-cues')?.enabled, false)
  assert.equal(get('snap-loop')?.enabled, false)
  assert.equal(get('snap-frames')?.enabled, false)
  for (const label of ['Display Time Format', 'Snapping', 'Zooming'])
    assert.equal(items.find((r) => r.label === label)?.enabled, false)
  assert.equal(get('zoom-in')?.enabled, true)
  assert.equal(get('zoom-fit')?.enabled, true)
  assert.equal(get('zoom-sel')?.enabled, true)
  assert.equal(get('edit-tempo')?.enabled, true)
  assert.equal(get('define-custom-frames')?.enabled, false)
})

test('rulerMenuRows greys the zooms that need a time range when there is none', () => {
  const items = rulerMenuRows('decimal', { blocks: false, rulerCoarse: false, rulerFine: false }, false).filter(
    (r) => r !== '-',
  )
  for (const id of ['zoom-sel', 'zoom-left', 'zoom-right']) assert.equal(items.find((r) => r.id === id)?.enabled, false)
  assert.equal(items.find((r) => r.id === 'zoom-out')?.enabled, true)
})

test('sessionTitle names the session without its .ses, or Untitled', () => {
  assert.equal(sessionTitle('My Session.ses'), 'My Session')
  assert.equal(sessionTitle('Song.SES'), 'Song')
  assert.equal(sessionTitle(undefined), 'Untitled')
})
