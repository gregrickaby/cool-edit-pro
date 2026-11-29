import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseRulerFormats,
  touchView,
  serializeRulerFormats,
  laneCursor,
  laneLayout,
  laneZoneAt,
  highlightedChannels,
  MIN_SPP,
  fitView,
  clampView,
  xToSample,
  sampleToX,
  zoomAt,
  scrollBy,
  computePeaks,
  tickStep,
  formatTime,
  visibleRange,
  ampTicks,
  meterFraction,
  formatTimeAs,
  formatLengthAs,
  barsTickStep,
  timeTickOrigin,
  rulerLabel,
  autoScrollHeld,
  boundaryLevel,
  timeTickStepSamples,
  ampAxisTicks,
  ampCenterLabel,
  overviewThumb,
  overviewStartAt,
  TIME_FORMATS,
  AMP_FORMATS,
  MAX_AMP_ZOOM,
  edgeView,
  editSelection,
  parseTimeAs,
  stepAmpZoom,
  viewFromRange,
  visibleAmpTicks,
} from '../../src/presentation/waveform.ts'

test('fitView shows the whole buffer', () => {
  assert.deepEqual(fitView(48000, 1000), { start: 0, spp: 48 })
  assert.deepEqual(fitView(10, 1000), { start: 0, spp: 1 })
  assert.deepEqual(fitView(0, 1000), { start: 0, spp: 1 })
})

test('x and sample positions convert both ways', () => {
  const v = { start: 100, spp: 4 }
  assert.equal(xToSample(v, 10), 140)
  assert.equal(sampleToX(v, 140), 10)
})

test('zoomAt keeps the sample under the mouse fixed', () => {
  const v = zoomAt({ start: 0, spp: 48 }, 0.5, 500, 48000, 1000)
  assert.equal(v.spp, 24)
  assert.equal(xToSample(v, 500), 24000)
})

test('zoom is limited to one screen of audio and MIN_SPP', () => {
  assert.deepEqual(zoomAt({ start: 0, spp: 48 }, 4, 500, 48000, 1000), { start: 0, spp: 48 })
  assert.equal(zoomAt({ start: 0, spp: 1 }, 1e-6, 0, 48000, 1000).spp, MIN_SPP)
})

test('clampView keeps the view inside the buffer', () => {
  assert.deepEqual(clampView({ start: -50, spp: 10 }, 48000, 1000), { start: 0, spp: 10 })
  assert.deepEqual(clampView({ start: 47000, spp: 10 }, 48000, 1000), { start: 38000, spp: 10 })
})

test('scrollBy moves by pixels and clamps', () => {
  assert.equal(scrollBy({ start: 0, spp: 10 }, 50, 48000, 1000).start, 500)
  assert.equal(scrollBy({ start: 0, spp: 10 }, -50, 48000, 1000).start, 0)
})

test('computePeaks gives min and max per pixel', () => {
  const s = new Float32Array([0.1, -0.5, 0.3, 0.9, -0.2, 0])
  const p = computePeaks(s, { start: 0, spp: 2 }, 4)
  assert.deepEqual(
    Array.from(p).map((x) => Math.round(x * 10) / 10),
    [-0.5, 0.1, 0.3, 0.9, -0.2, 0, 0, 0],
  )
})

test('computePeaks repeats samples when zoomed past one sample per pixel', () => {
  const p = computePeaks(new Float32Array([0.5, -0.5]), { start: 0, spp: 0.5 }, 4)
  assert.deepEqual(Array.from(p), [0.5, 0.5, 0.5, 0.5, -0.5, -0.5, -0.5, -0.5])
})

test('tickStep picks a round step at least minPx apart', () => {
  assert.equal(tickStep(48, 48000, 80), 0.1)
  assert.equal(tickStep(4800, 48000, 80), 10)
  assert.equal(tickStep(0.1, 48000, 80), 0.001)
})

test('formatTime prints m:ss.mmm', () => {
  assert.equal(formatTime(0), '0:00.000')
  assert.equal(formatTime(61.25), '1:01.250')
  assert.equal(formatTime(5.9999), '0:06.000')
})

test('visibleRange gives the samples on screen, clamped to the buffer', () => {
  assert.deepEqual(visibleRange({ start: 100, spp: 10 }, 48000, 1000), { start: 100, end: 10100 })
  assert.deepEqual(visibleRange({ start: 0, spp: 1 }, 500, 1000), { start: 0, end: 500 })
  assert.deepEqual(visibleRange({ start: 0, spp: 1 }, 0, 1000), { start: 0, end: 0 })
})

test('ampTicks returns dB marks with their amplitude, spaced at least minPx apart', () => {
  const ticks = ampTicks(200, 16)
  assert.deepEqual(
    ticks.map((t) => t.db),
    [0, -3, -6, -9, -12, -18],
  )
  assert.equal(ticks[0].amp, 1)
  assert.ok(Math.abs(ticks[2].amp - 0.501) < 0.001)
  assert.deepEqual(
    ampTicks(40, 16).map((t) => t.db),
    [0, -6],
  )
})

test('meterFraction maps dBFS onto the meter, clamped to 0..1', () => {
  assert.equal(meterFraction(0), 1)
  assert.equal(meterFraction(-36), 0.5)
  assert.equal(meterFraction(-100), 0)
  assert.equal(meterFraction(6), 1)
  assert.equal(meterFraction(-30, 60), 0.5)
})

test('formatTimeAs formats decimal, samples and frame rates', () => {
  const sr = 48000
  assert.equal(formatTimeAs('decimal', 90.5 * sr, sr), '1:30.500')
  assert.equal(formatTimeAs('samples', 12345, sr), '12345')
  assert.equal(formatTimeAs('cd75', 85.5 * sr, sr), '1:25:37')
  assert.equal(formatTimeAs('smpte30', 1.5 * sr, sr), '0:01:15')
  assert.equal(formatTimeAs('smpte25', 61 * sr, sr), '1:01:00')
  assert.equal(formatTimeAs('smpte24', 0.5 * sr, sr), '0:00:12')
})

test('time and amplitude format lists name what is implemented', () => {
  const on = TIME_FORMATS.filter((f) => f.enabled).map((f) => f.id)
  assert.deepEqual(on, ['decimal', 'cd75', 'smpte30', 'smpte25', 'smpte24', 'samples', 'bars', 'custom'])
  assert.equal(TIME_FORMATS.length, 10)
  assert.ok(AMP_FORMATS.every((f) => f.enabled))
})

test('timeTickStepSamples picks a step wide enough, never below one sample or frame', () => {
  const sr = 48000
  assert.equal(timeTickStepSamples('decimal', 480, sr), 1 * sr)
  assert.equal(timeTickStepSamples('samples', 1 / 32, sr), 5)
  assert.equal(timeTickStepSamples('samples', 1, sr), 100)
  assert.equal(timeTickStepSamples('cd75', 1 / 32, sr), sr / 75)
})

const linLabels = (f: 'samples' | 'normalized' | 'percent') => ampAxisTicks(f, 200).map((t) => t.label)

test('ampAxisTicks labels each format', () => {
  const db = ampAxisTicks('decibels', 200)
  assert.equal(db[0].label, '0')
  assert.ok(db.every((t) => t.amp > 0 && t.amp <= 1))
  assert.deepEqual(linLabels('percent'), ['100%', '75%', '50%', '25%'])
  assert.deepEqual(linLabels('normalized'), ['1.0', '0.75', '0.5', '0.25'])
  assert.deepEqual(linLabels('samples'), ['32768', '24576', '16384', '8192'])
  assert.deepEqual(
    ampAxisTicks('percent', 40).map((t) => t.label),
    ['100%', '50%'],
  )
  assert.equal(ampCenterLabel('decibels'), '-∞')
  assert.equal(ampCenterLabel('percent'), '0%')
  assert.equal(ampCenterLabel('samples'), '0')
})

test('overview thumb and scroll position convert both ways', () => {
  const length = 1000
  const width = 100
  const view = { start: 450, spp: 1 }
  const t = overviewThumb(view, length, width, 200)
  assert.equal(t.w, 20)
  assert.equal(t.x, 90)
  assert.equal(overviewStartAt(t.x, view.spp, length, width, 200), 450)
  assert.equal(overviewStartAt(-5, view.spp, length, width, 200), 0)
  assert.equal(overviewStartAt(500, view.spp, length, width, 200), 900)
})

test('overview thumb fills the track when all of the file is visible or empty', () => {
  assert.deepEqual(overviewThumb({ start: 0, spp: 10 }, 1000, 100, 200), { x: 0, w: 200 })
  assert.deepEqual(overviewThumb({ start: 0, spp: 1 }, 0, 100, 200), { x: 0, w: 200 })
  assert.equal(overviewThumb({ start: 0, spp: 1 }, 1e9, 100, 200).w, 8)
  assert.equal(overviewStartAt(5, 10, 1000, 100, 200), 0)
})

test('parseTimeAs reads decimal times', () => {
  assert.equal(parseTimeAs('decimal', '0:01.500', 48000), 72000)
  assert.equal(parseTimeAs('decimal', '1:02.250', 48000), 62.25 * 48000)
  assert.equal(parseTimeAs('decimal', '2.5', 48000), 120000)
  assert.equal(parseTimeAs('decimal', '1:00:00.000', 1000), 3600000)
  assert.equal(parseTimeAs('decimal', ' 0:00.001 ', 48000), 48)
})

test('parseTimeAs reads frame and sample times', () => {
  assert.equal(parseTimeAs('smpte30', '0:01:15', 48000), 72000)
  assert.equal(parseTimeAs('cd75', '1:02:37', 48000), Math.round(((62 * 75 + 37) / 75) * 48000))
  assert.equal(parseTimeAs('smpte24', '0:00:12', 48000), 24000)
  assert.equal(parseTimeAs('samples', '12345', 48000), 12345)
})

test('parseTimeAs rejects bad input', () => {
  for (const text of ['', 'abc', '-1', '1:xx', '0:00:30'])
    assert.equal(parseTimeAs(text === '0:00:30' ? 'smpte30' : 'decimal', text, 48000), null, text)
  assert.equal(parseTimeAs('samples', '1.5', 48000), null)
  assert.equal(parseTimeAs('samples', '-3', 48000), null)
})

test('parseTimeAs undoes formatTimeAs', () => {
  for (const format of ['decimal', 'cd75', 'smpte30', 'smpte25', 'smpte24', 'samples', 'bars', 'custom'] as const) {
    const text = formatTimeAs(format, 123456, 48000)
    const back = parseTimeAs(format, text, 48000)
    assert.ok(back !== null && Math.abs(back - 123456) <= 48000 / 24, format)
    assert.equal(formatTimeAs(format, back!, 48000), text, format)
  }
})

test('editSelection changes one field of the selection', () => {
  const sel = { start: 100, end: 400 }
  assert.deepEqual(editSelection('begin', 50, sel, 100), { start: 50, end: 400 })
  assert.deepEqual(editSelection('end', 900, sel, 100), { start: 100, end: 900 })
  assert.deepEqual(editSelection('length', 10, sel, 100), { start: 100, end: 110 })
  assert.deepEqual(editSelection('begin', 10, null, 100), { start: 10, end: 10 })
  assert.deepEqual(editSelection('end', 300, null, 100), { start: 100, end: 300 })
  assert.deepEqual(editSelection('length', 25, null, 100), { start: 100, end: 125 })
})

test('viewFromRange sets the zoom from a begin and end', () => {
  assert.deepEqual(viewFromRange(1000, 3000, 1000, 100000), { start: 1000, spp: 2 })
  assert.equal(viewFromRange(3000, 3000, 1000, 100000), null)
  assert.equal(viewFromRange(3000, 1000, 1000, 100000), null)
})

test('edgeView centers an edge and zooms in', () => {
  const v = edgeView({ start: 0, spp: 40 }, 20000, 100000, 1000)
  assert.equal(v.spp, 10)
  assert.equal(v.start, 20000 - 500 * 10)
  assert.equal(edgeView({ start: 0, spp: 40 }, 0, 100000, 1000).start, 0)
})

test('stepAmpZoom doubles and halves within limits', () => {
  assert.equal(stepAmpZoom(1, 1), 2)
  assert.equal(stepAmpZoom(4, -1), 2)
  assert.equal(stepAmpZoom(1, -1), 1)
  assert.equal(stepAmpZoom(MAX_AMP_ZOOM, 1), MAX_AMP_ZOOM)
})

test('visibleAmpTicks drops marks above the top when zoomed in vertically', () => {
  const full = visibleAmpTicks('percent', 100, 1, 100)
  assert.deepEqual(
    full.map((t) => t.amp),
    [1, 0.75, 0.5, 0.25],
  )
  const zoomed = visibleAmpTicks('percent', 100, 2, 100)
  assert.ok(zoomed.every((t) => t.amp <= 0.5))
  assert.ok(zoomed.length > 0)
})

test('laneLayout stacks one lane per channel', () => {
  assert.deepEqual(laneLayout(100, 1), [{ channel: 0, topPx: 0, heightPx: 100, midPx: 50 }])
  assert.deepEqual(laneLayout(100, 2), [
    { channel: 0, topPx: 0, heightPx: 50, midPx: 25 },
    { channel: 1, topPx: 50, heightPx: 50, midPx: 75 },
  ])
})

test('laneZoneAt: top quarter of the left lane, bottom quarter of the right lane, else both', () => {
  assert.deepEqual(laneZoneAt(5, 200, 2), { zone: 'left', channel: 0 })
  assert.deepEqual(laneZoneAt(30, 200, 2), { zone: 'both', channel: 0 })
  assert.deepEqual(laneZoneAt(60, 200, 2), { zone: 'both', channel: 0 })
  assert.deepEqual(laneZoneAt(120, 200, 2), { zone: 'both', channel: 1 })
  assert.deepEqual(laneZoneAt(190, 200, 2), { zone: 'right', channel: 1 })
  assert.deepEqual(laneZoneAt(110, 200, 2), { zone: 'both', channel: 1 })
  assert.deepEqual(laneZoneAt(5, 200, 1), { zone: 'both', channel: 0 })
  assert.deepEqual(laneZoneAt(195, 200, 1), { zone: 'both', channel: 0 })
})

test('highlightedChannels follows the active channel, and mono always highlights its one lane', () => {
  assert.deepEqual(highlightedChannels('both', 2), [0, 1])
  assert.deepEqual(highlightedChannels('left', 2), [0])
  assert.deepEqual(highlightedChannels('right', 2), [1])
  assert.deepEqual(highlightedChannels('right', 1), [0])
})

test('laneCursor is a data-URI SVG for L and R, and the text cursor otherwise', () => {
  assert.equal(laneCursor('both'), 'text')
  for (const z of ['left', 'right'] as const)
    assert.match(laneCursor(z), /^url\("data:image\/svg\+xml,.+"\) 12 12, text$/)
  assert.notEqual(laneCursor('left'), laneCursor('right'))
})

test('laneCursor gives the arrow over both channels when the Arrow setting is on', () => {
  assert.equal(laneCursor('both', 'arrow'), 'default')
  assert.match(laneCursor('left', 'arrow'), /, default$/)
})

test('ruler formats default to decimal time and decibels', () => {
  assert.deepEqual(parseRulerFormats(null), { time: 'decimal', amp: 'decibels' })
  assert.deepEqual(parseRulerFormats('not json'), { time: 'decimal', amp: 'decibels' })
})

test('ruler formats round-trip and drop unknown or disabled ids', () => {
  const f = { time: 'samples', amp: 'percent' } as const
  assert.deepEqual(parseRulerFormats(serializeRulerFormats(f)), f)
  assert.deepEqual(parseRulerFormats('{"time":"smpte-drop","amp":"loud"}'), { time: 'decimal', amp: 'decibels' })
  assert.deepEqual(parseRulerFormats('{"time":"bars","amp":"percent"}'), { time: 'bars', amp: 'percent' })
})

test('touchView pans with two fingers moving together', () => {
  const v = touchView({ start: 1000, spp: 10 }, [100, 200], [150, 250], 100000, 500)
  assert.deepEqual(v, { start: 500, spp: 10 })
})

test('touchView zooms around the midpoint between the fingers', () => {
  const v = touchView({ start: 1000, spp: 10 }, [100, 200], [50, 250], 100000, 500)
  assert.equal(v.spp, 5)
  assert.equal(v.start + 150 * v.spp, 1000 + 150 * 10)
})

test('touchView pans and zooms in one move', () => {
  const v = touchView({ start: 1000, spp: 10 }, [100, 200], [150, 350], 100000, 500)
  assert.equal(v.spp, 5)
  assert.equal(v.start + 250 * v.spp, 1000 + 150 * 10)
})

test('touchView clamps to the file', () => {
  assert.deepEqual(touchView({ start: 0, spp: 10 }, [100, 200], [300, 400], 100000, 500), { start: 0, spp: 10 })
  assert.equal(touchView({ start: 0, spp: 10 }, [100, 200], [140, 160], 1000, 500).spp, 2)
  assert.equal(touchView({ start: 0, spp: 1 }, [249, 251], [0, 500], 1000, 500).spp, 1 / 32)
})

test('touchView keeps the zoom when the fingers start together', () => {
  assert.equal(touchView({ start: 0, spp: 10 }, [100, 100], [50, 250], 100000, 500).spp, 10)
})

test('Custom Frames formats, reads and steps at the custom frame rate', () => {
  const sr = 48000
  assert.equal(formatTimeAs('custom', 1.5 * sr, sr, 10), '0:01:05')
  assert.equal(formatTimeAs('custom', 1.5 * sr, sr), '0:01:15')
  assert.equal(parseTimeAs('custom', '0:01:05', sr, 10), 1.5 * sr)
  assert.equal(parseTimeAs('custom', '0:01:10', sr, 10), null)
  assert.equal(timeTickStepSamples('custom', 1, sr, 80, 10) % (sr / 10), 0)
  assert.ok(TIME_FORMATS.find((f) => f.id === 'custom')?.enabled)
})

test('auto-scroll stays held after a manual view change by the resume rule', () => {
  assert.equal(autoScrollHeld('abort', false, false), false)
  assert.equal(autoScrollHeld('immediate', true, false), false)
  assert.equal(autoScrollHeld('enter', true, false), true)
  assert.equal(autoScrollHeld('enter', true, true), false)
  assert.equal(autoScrollHeld('abort', true, true), true)
})

test('boundary lines sit at the dB level as a fraction of full scale', () => {
  assert.equal(boundaryLevel(0), 1)
  assert.ok(Math.abs(boundaryLevel(-6.0206) - 0.5) < 1e-4)
  assert.ok(Math.abs(boundaryLevel(-1) - 0.891251) < 1e-6)
})

test('rulerLabel drops the decimal digits the step does not need and leaves other formats whole', () => {
  assert.equal(rulerLabel('decimal', 48000 * 61.5, 48000, 48000, 30), '1:01')
  assert.equal(rulerLabel('decimal', 48000 * 61.5, 48000, 4800, 30), '1:01.5')
  assert.equal(rulerLabel('decimal', 48000 * 61.5, 48000, 480, 30), '1:01.50')
  assert.equal(rulerLabel('decimal', 48000 * 61.5, 48000, 48, 30), '1:01.500')
  assert.equal(rulerLabel('samples', 1234, 48000, 100, 30), '1234')
  assert.equal(rulerLabel('smpte30', 48000 * 2, 48000, 1600, 30), '0:02:00')
  assert.equal(rulerLabel('custom', 48000 * 2, 48000, 1600, 10), '0:02:00')
})

const tempo = { bpm: 120, beatsPerBar: 4, beatLength: 4, ticksPerBeat: 16, startMs: 0 }

test('Bars and Beats formats and parses positions and lengths from the tempo', () => {
  const sr = 48000
  assert.equal(formatTimeAs('bars', 96000, sr, 30, tempo), '2:1.00')
  assert.equal(formatTimeAs('bars', 0, sr), '1:1.00')
  assert.equal(formatTimeAs('bars', 24000, sr, 30, { ...tempo, bpm: 60 }), '1:1.08')
  assert.equal(formatLengthAs('bars', 96000, sr, 30, tempo), '1:0.00')
  assert.equal(formatLengthAs('decimal', 48000, sr, 30, tempo), '0:01.000')
  assert.equal(parseTimeAs('bars', '2:1.00', sr, 30, tempo), 96000)
  assert.equal(parseTimeAs('bars', '1:0.00', sr, 30, tempo, false), 96000)
  assert.equal(parseTimeAs('bars', '0:00:01', sr, 30, tempo), null)
})

test('the Bars and Beats ruler steps in ticks, beats, then bars, from the song start', () => {
  const sr = 48000
  assert.equal(barsTickStep(1, sr, 80, tempo), 1500)
  assert.equal(barsTickStep(10, sr, 80, tempo), 1500 * 1)
  assert.equal(barsTickStep(100, sr, 80, tempo), 12000)
  assert.equal(barsTickStep(300, sr, 80, tempo), 24000)
  assert.equal(barsTickStep(500, sr, 80, tempo), 96000)
  assert.equal(barsTickStep(1000, sr, 80, tempo), 96000)
  assert.equal(barsTickStep(1201, sr, 80, tempo), 192000)
  assert.equal(timeTickStepSamples('bars', 300, sr, 80, 30, tempo), 24000)
  assert.equal(timeTickOrigin('bars', sr, { ...tempo, startMs: 500 }), 24000)
  assert.equal(timeTickOrigin('decimal', sr, { ...tempo, startMs: 500 }), 0)
})

test('Bars and Beats ruler labels drop the tick from a beat up', () => {
  const sr = 48000
  assert.equal(rulerLabel('bars', 24000, sr, 24000, 30, tempo), '1:2')
  assert.equal(rulerLabel('bars', 12000, sr, 6000, 30, tempo), '1:1.08')
})
