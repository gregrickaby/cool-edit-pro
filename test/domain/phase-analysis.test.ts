import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  clampPhaseAnalysisSettings,
  defaultPhaseAnalysisSettings,
  phaseAnalysisBlockStart,
  phaseAnalysisDrawSample,
  phaseAnalysisPairs,
  phaseAnalysisPenColours,
  phaseAnalysisPlot,
  type PhaseAnalysisMode,
} from '../../src/domain/phase-analysis.ts'

interface Case {
  name: string
  left: string
  right: string
  mode: 'lr' | 'ms' | 'spin'
  normalize: boolean
  width: number
  height: number
  range: [number, number, number, number]
  spinRate?: number
  sampleRate?: number
  blockStart?: number
  lastAngle?: number
  scaleBits: number
  points: number[]
  pens: number[]
}

const doc = JSON.parse(readFileSync(new URL('./phase-analysis-cases.json', import.meta.url), 'utf8')) as {
  penColours: number[]
  cases: Case[]
}

const floats = (b64: string): Float32Array => {
  const bytes = Buffer.from(b64, 'base64')
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
}

const modes: Record<Case['mode'], PhaseAnalysisMode> = { lr: 'leftRight', ms: 'midSide', spin: 'spin' }

for (const c of doc.cases) {
  test(`phase analysis plot: ${c.name}`, () => {
    const plot = phaseAnalysisPlot(floats(c.left), floats(c.right), {
      mode: modes[c.mode],
      normalize: c.normalize,
      spinRate: c.spinRate ?? 110,
      sampleRate: c.sampleRate ?? 44100,
      blockStart: c.blockStart ?? 0,
      width: c.width,
      height: c.height,
      xMin: c.range[0],
      xMax: c.range[1],
      yMin: c.range[2],
      yMax: c.range[3],
    })
    assert.equal(plot.scale, new Float32Array(new Uint32Array([c.scaleBits]).buffer)[0])
    assert.deepEqual(Array.from(plot.pens), c.pens)
    assert.deepEqual(Array.from(plot.points), c.points)
    if (c.lastAngle !== undefined) {
      assert.equal(plot.lastAngle, c.lastAngle)
    }
  })
}

test('pen colours match Cool Edit', () => {
  assert.deepEqual(phaseAnalysisPenColours(), doc.penColours)
})

test('defaults and clamp', () => {
  assert.deepEqual(defaultPhaseAnalysisSettings, { mode: 'leftRight', normalize: false, samples: 512, spinRate: 110 })
  assert.deepEqual(clampPhaseAnalysisSettings({ mode: 'spin', normalize: true, samples: 300, spinRate: 0.2 }), {
    mode: 'spin',
    normalize: true,
    samples: 256,
    spinRate: 1,
  })
  assert.equal(clampPhaseAnalysisSettings({ ...defaultPhaseAnalysisSettings, samples: 1e6 }).samples, 65536)
  assert.equal(clampPhaseAnalysisSettings({ ...defaultPhaseAnalysisSettings, samples: 4 }).samples, 128)
  assert.equal(clampPhaseAnalysisSettings({ ...defaultPhaseAnalysisSettings, spinRate: Number.NaN }).spinRate, 110)
})

test('block start centres on the selection or the play position', () => {
  assert.equal(phaseAnalysisBlockStart(1000, 3000, 512), 1744)
  assert.equal(phaseAnalysisBlockStart(5000, 4999, 512), 4744)
  assert.equal(phaseAnalysisBlockStart(1000, -1, 512), 244)
  assert.equal(phaseAnalysisBlockStart(100, 100, 512), -156)
})

test('pairs read zeros outside the file and follow the edited channel', () => {
  const l = new Float32Array([1, 2, 3])
  const r = new Float32Array([4, 5, 6])
  const both = phaseAnalysisPairs([l, r], -1, 5, 'both')
  assert.deepEqual(Array.from(both.left), [0, 1, 2, 3, 0])
  assert.deepEqual(Array.from(both.right), [0, 4, 5, 6, 0])
  const left = phaseAnalysisPairs([l, r], 0, 2, 'left')
  assert.deepEqual(
    [Array.from(left.left), Array.from(left.right)],
    [
      [1, 2],
      [0, 0],
    ],
  )
  const right = phaseAnalysisPairs([l, r], 0, 2, 'right')
  assert.deepEqual(
    [Array.from(right.left), Array.from(right.right)],
    [
      [0, 0],
      [4, 5],
    ],
  )
  const mono = phaseAnalysisPairs([l], 1, 2, 'both')
  assert.deepEqual(
    [Array.from(mono.left), Array.from(mono.right)],
    [
      [2, 3],
      [2, 3],
    ],
  )
})

// Draw's mouse-to-sample map, from Cool Edit's window proc:
// [midSide, left, top, right, bottom, xMin, xMax, yMin, yMax, x, y, left sample bits, right sample bits].
const drawCases: number[][] = [
  [0, 0, 0, 200, 200, -1, 1, -1, 1, 0, 0, 1065353216, 3212836864],
  [0, 0, 0, 200, 200, -1, 1, -1, 1, 100, 100, 2147483648, 0],
  [0, 0, 0, 200, 200, -1, 1, -1, 1, 199, 0, 1065353216, 1065185444],
  [0, 0, 0, 200, 200, -1, 1, -1, 1, 37, 150, 3204448256, 3206629294],
  [0, 0, 0, 200, 200, -1, 1, -1, 1, -20, 260, 3212836864, 3212836864],
  [0, 0, 0, 200, 200, -1, 1, -1, 1, 250, -5, 1065353216, 1065353216],
  [0, 0, 0, 200, 200, -1, 1, -1, 1, 133, 97, 1022739072, 1051260356],
  [0, 0, 0, 200, 200, -1, 1, -1, 1, 10, 20, 1061997773, 3211159142],
  [0, 0, 0, 200, 200, -1, 1, -1, 1, 71, 44, 1057971241, 3197401826],
  [0, 0, 0, 200, 200, -0.5, 0.25, -2, 0.5, 0, 0, 1065353216, 3212836864],
  [0, 0, 0, 200, 200, -0.5, 0.25, -2, 0.5, 100, 100, 2147483648, 0],
  [0, 0, 0, 200, 200, -0.5, 0.25, -2, 0.5, 199, 0, 1065353216, 1065185444],
  [0, 0, 0, 200, 200, -0.5, 0.25, -2, 0.5, 37, 150, 3204448256, 3206629294],
  [0, 0, 0, 200, 200, -0.5, 0.25, -2, 0.5, -20, 260, 3212836864, 3212836864],
  [0, 0, 0, 200, 200, -0.5, 0.25, -2, 0.5, 250, -5, 1065353216, 1065353216],
  [0, 0, 0, 200, 200, -0.5, 0.25, -2, 0.5, 133, 97, 1022739072, 1051260356],
  [0, 0, 0, 200, 200, -0.5, 0.25, -2, 0.5, 10, 20, 1061997773, 3211159142],
  [0, 0, 0, 200, 200, -0.5, 0.25, -2, 0.5, 71, 44, 1057971241, 3197401826],
  [0, 10, 20, 133, 97, -1, 1, -1, 1, 0, 0, 1065353216, 3212836864],
  [0, 10, 20, 133, 97, -1, 1, -1, 1, 100, 100, 3212836864, 1055737008],
  [0, 10, 20, 133, 97, -1, 1, -1, 1, 199, 0, 1065353216, 1065353216],
  [0, 10, 20, 133, 97, -1, 1, -1, 1, 37, 150, 3212836864, 3205471257],
  [0, 10, 20, 133, 97, -1, 1, -1, 1, -20, 260, 3212836864, 3212836864],
  [0, 10, 20, 133, 97, -1, 1, -1, 1, 250, -5, 1065353216, 1065353216],
  [0, 10, 20, 133, 97, -1, 1, -1, 1, 133, 97, 3212836864, 1065353216],
  [0, 10, 20, 133, 97, -1, 1, -1, 1, 10, 20, 1065353216, 3212836864],
  [0, 10, 20, 133, 97, -1, 1, -1, 1, 71, 44, 1052824776, 3154457600],
  [0, 10, 20, 133, 97, -0.5, 0.25, -2, 0.5, 0, 0, 1065353216, 3212836864],
  [0, 10, 20, 133, 97, -0.5, 0.25, -2, 0.5, 100, 100, 3212836864, 1055737008],
  [0, 10, 20, 133, 97, -0.5, 0.25, -2, 0.5, 199, 0, 1065353216, 1065353216],
  [0, 10, 20, 133, 97, -0.5, 0.25, -2, 0.5, 37, 150, 3212836864, 3205471257],
  [0, 10, 20, 133, 97, -0.5, 0.25, -2, 0.5, -20, 260, 3212836864, 3212836864],
  [0, 10, 20, 133, 97, -0.5, 0.25, -2, 0.5, 250, -5, 1065353216, 1065353216],
  [0, 10, 20, 133, 97, -0.5, 0.25, -2, 0.5, 133, 97, 3212836864, 1065353216],
  [0, 10, 20, 133, 97, -0.5, 0.25, -2, 0.5, 10, 20, 1065353216, 3212836864],
  [0, 10, 20, 133, 97, -0.5, 0.25, -2, 0.5, 71, 44, 1052824776, 3154457600],
  [1, 0, 0, 200, 200, -1, 1, -1, 1, 0, 0, 3221225472, 3229614080],
  [1, 0, 0, 200, 200, -1, 1, -1, 1, 100, 100, 3221225472, 3221225472],
  [1, 0, 0, 200, 200, -1, 1, -1, 1, 199, 0, 3229572137, 3221267415],
  [1, 0, 0, 200, 200, -1, 1, -1, 1, 37, 150, 3210655826, 3221770732],
  [1, 0, 0, 200, 200, -1, 1, -1, 1, -20, 260, 1061997771, 3217870030],
  [1, 0, 0, 200, 200, -1, 1, -1, 1, 250, -5, 3230767514, 3217450598],
  [1, 0, 0, 200, 200, -1, 1, -1, 1, 133, 97, 3222735422, 3218708889],
  [1, 0, 0, 200, 200, -1, 1, -1, 1, 10, 20, 3220386611, 3228355789],
  [1, 0, 0, 200, 200, -1, 1, -1, 1, 71, 44, 3222357934, 3224790630],
  [1, 0, 0, 200, 200, -0.5, 0.25, -2, 0.5, 0, 0, 3231711232, 3231711232],
  [1, 0, 0, 200, 200, -0.5, 0.25, -2, 0.5, 100, 100, 3229876224, 3226992640],
  [1, 0, 0, 200, 200, -0.5, 0.25, -2, 0.5, 199, 0, 3233276232, 3230146232],
  [1, 0, 0, 200, 200, -0.5, 0.25, -2, 0.5, 37, 150, 3226526024, 3225362104],
  [1, 0, 0, 200, 200, -0.5, 0.25, -2, 0.5, -20, 260, 3218499175, 3219757467],
  [1, 0, 0, 200, 200, -0.5, 0.25, -2, 0.5, 250, -5, 3233808384, 3229876224],
  [1, 0, 0, 200, 200, -0.5, 0.25, -2, 0.5, 133, 97, 3230214390, 3226630881],
  [1, 0, 0, 200, 200, -0.5, 0.25, -2, 0.5, 10, 20, 3231265587, 3231108301],
  [1, 0, 0, 200, 200, -0.5, 0.25, -2, 0.5, 71, 44, 3231116165, 3229999432],
  [1, 10, 20, 133, 97, -1, 1, -1, 1, 0, 0, 3222722331, 3231044510],
  [1, 10, 20, 133, 97, -1, 1, -1, 1, 100, 100, 3216070610, 3203061224],
  [1, 10, 20, 133, 97, -1, 1, -1, 1, 199, 0, 3232954112, 3216580782],
  [1, 10, 20, 133, 97, -1, 1, -1, 1, 37, 150, 1064306301, 3191654100],
  [1, 10, 20, 133, 97, -1, 1, -1, 1, -20, 260, 1083643676, 1071610792],
  [1, 10, 20, 133, 97, -1, 1, -1, 1, 250, -5, 3234965571, 3208590744],
  [1, 10, 20, 133, 97, -1, 1, -1, 1, 133, 97, 3221225472, 0],
  [1, 10, 20, 133, 97, -1, 1, -1, 1, 10, 20, 3221225472, 3229614080],
  [1, 10, 20, 133, 97, -1, 1, -1, 1, 71, 44, 3222771045, 3222839245],
  [1, 10, 20, 133, 97, -0.5, 0.25, -2, 0.5, 0, 0, 3232945144, 3233200894],
  [1, 10, 20, 133, 97, -0.5, 0.25, -2, 0.5, 100, 100, 3225215840, 3219999199],
  [1, 10, 20, 133, 97, -0.5, 0.25, -2, 0.5, 199, 0, 3235489859, 3230656179],
  [1, 10, 20, 133, 97, -0.5, 0.25, -2, 0.5, 37, 150, 3211894906, 3206370700],
  [1, 10, 20, 133, 97, -0.5, 0.25, -2, 0.5, -20, 260, 1077831834, 1076297333],
  [1, 10, 20, 133, 97, -0.5, 0.25, -2, 0.5, 250, -5, 3236482469, 3230344463],
  [1, 10, 20, 133, 97, -0.5, 0.25, -2, 0.5, 133, 97, 3226468352, 3219128320],
  [1, 10, 20, 133, 97, -0.5, 0.25, -2, 0.5, 10, 20, 3231711232, 3231711232],
  [1, 10, 20, 133, 97, -0.5, 0.25, -2, 0.5, 71, 44, 3230857126, 3228980019],
]

const bits = (v: number): number => new Uint32Array(new Float32Array([v]).buffer)[0] ?? 0

test('Draw turns a mouse point into a sample pair as Cool Edit does', () => {
  for (const [ms, l, t, r, b, x0, x1, y0, y1, x, y, lb, rb] of drawCases) {
    const pair = phaseAnalysisDrawSample(
      x ?? 0,
      y ?? 0,
      { left: l ?? 0, top: t ?? 0, right: r ?? 0, bottom: b ?? 0 },
      { xMin: x0 ?? 0, xMax: x1 ?? 0, yMin: y0 ?? 0, yMax: y1 ?? 0 },
      ms === 1,
    )
    assert.deepEqual(
      [bits(pair.left), bits(pair.right)],
      [lb, rb],
      `case ${JSON.stringify([ms, l, t, r, b, x0, x1, y0, y1, x, y])}`,
    )
  }
})
