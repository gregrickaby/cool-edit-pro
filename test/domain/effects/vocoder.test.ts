import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

import {
  applyVocoder,
  clampVocoderSettings,
  VOCODER_FACTORY_PRESETS,
  vocoderDefaults,
  type VocoderSettings,
  parseVocoderPreset,
} from '../../../src/domain/effects/vocoder.ts'

interface ChannelSpec {
  readonly seed: number
  readonly frames: number
  readonly amp: number
}

interface Case {
  readonly name: string
  readonly sampleRate: number
  readonly settings: VocoderSettings
  readonly controlSpecs: readonly ChannelSpec[]
  readonly processSpecs: readonly ChannelSpec[]
  readonly expectedBase64: readonly string[]
}

const { cases } = JSON.parse(readFileSync(new URL('./vocoder-cases.json', import.meta.url), 'utf8')) as {
  cases: Case[]
}

function floats(b64: string): Float32Array {
  const bytes = Buffer.from(b64, 'base64')
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
}

function generate(s: ChannelSpec): Float32Array {
  const out = new Float32Array(s.frames)
  let x = s.seed >>> 0
  for (let i = 0; i < s.frames; i++) {
    x = (x ^ (x << 13)) >>> 0
    x = (x ^ (x >>> 17)) >>> 0
    x = (x ^ (x << 5)) >>> 0
    out[i] = (((x >>> 16) - 32768) / 32768) * s.amp
  }
  return out
}

/**
 * The process wave runs through two host FFTs in float32, and `hostFft` rounds differently from Cool Edit's float32
 * FFT. Each output sample lands a few float32 steps of the block's level off: measured up to 7.5e-7 of the channel's
 * peak (Crossover 5000 Hz, whose sharper gains spread the rounding most), so the bound is 1e-6 of the peak.
 */
const TOLERANCE = 1e-6

describe('applyVocoder', () => {
  for (const c of cases) {
    it(`matches Vocoder: ${c.name}`, () => {
      const out = applyVocoder(c.controlSpecs.map(generate), c.processSpecs.map(generate), c.settings, c.sampleRate)
      assert.equal(out.length, c.expectedBase64.length)
      out.forEach((ch, k) => {
        const want = floats(c.expectedBase64[k])
        assert.equal(ch.length, want.length)
        let peak = 0
        for (const v of want) peak = Math.max(peak, Math.abs(v))
        let worst = 0
        let at = 0
        for (let i = 0; i < want.length; i++) {
          const d = Math.abs(ch[i] - want[i])
          if (!(d <= worst)) {
            worst = d
            at = i
          }
        }
        assert.ok(worst <= TOLERANCE * peak, `channel ${k}: ${worst} at ${at} (${ch[at]} vs ${want[at]})`)
      })
    })
  }
})

describe('Vocoder presets', () => {
  it('reads every factory preset', () => {
    const names = VOCODER_FACTORY_PRESETS.map((t) => parseVocoderPreset(t).name)
    assert.deepEqual(names, ['For Male Voice', 'For Female Voice', 'High Quality', 'Smoothed Out', 'General Purpose'])
    assert.deepEqual(parseVocoderPreset(VOCODER_FACTORY_PRESETS[3]).params, {
      intervalFrames: 869,
      crossoverHz: 550,
      overlays: 9,
      resynthesisWindow: 4,
      affectLevelPercent: 100,
      amplificationDb: 0,
      fftSize: 8192,
    })
  })

  it('rejects bad strings', () => {
    assert.throws(() => parseVocoderPreset('X,2,1,2,3,1,3,100,0,4096,0'), /Bad Vocoder preset/)
    assert.throws(() => parseVocoderPreset('X,3,1,2,3'), /Bad Vocoder preset/)
    assert.throws(() => parseVocoderPreset('X,3,512,400,3,2,3,a,0,4096,0'), /Bad Vocoder preset/)
  })

  it('clamps to the dialog limits', () => {
    const s = clampVocoderSettings({ ...vocoderDefaults, overlays: 500, resynthesisWindow: 9, fftSize: 900 })
    assert.equal(s.overlays, 100)
    assert.equal(s.fftSize, 1024)
    assert.equal(s.resynthesisWindow, 5)
    assert.equal(s.intervalFrames, 10)
  })
})
