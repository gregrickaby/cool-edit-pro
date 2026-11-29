import type { Channels } from './audio.ts'
import { applyChorus } from './effects/chorus.ts'
import { applyDelay } from './effects/delay.ts'
import { applyFlanger } from './effects/flanger.ts'
import { applyMultitapDelay } from './effects/multitap-delay.ts'
import { applyFullReverb } from './effects/full-reverb.ts'
import { applyQuickverb } from './effects/quickverb.ts'
import { applyReverb } from './effects/reverb.ts'
import { applySweepingPhaser } from './effects/sweeping-phaser.ts'
import { DYNAMIC_DELAY_LEAD, applyDynamicDelay } from './effects/dynamic-delay.ts'
import { applyDynamicEq } from './effects/dynamic-eq.ts'
import { applyGraphicPhaseShifter } from './effects/graphic-phase-shifter.ts'
import { applyNotchFilter } from './effects/notch-filter.ts'
import { applyParametricEqualizer } from './effects/parametric-equalizer.ts'
import { applyScientificFilters } from './effects/scientific-filters.ts'
import { applyClickPopEliminator } from './effects/click-pop-eliminator.ts'
import { applyClipRestoration } from './effects/clip-restoration.ts'
import { applyBrainwaveSynchronizer } from './effects/brainwave-synchronizer.ts'
import { applyPitchBender } from './effects/pitch-bender.ts'
import { applyDopplerShifter } from './effects/doppler-shifter.ts'
import { applyStretch } from './effects/stretch.ts'
import { renderMusic, stretchPitchRepitch } from './effects/music.ts'
import { applyDistortion } from './effects/distortion.ts'
import { applyHissReduction } from './effects/hiss-reduction.ts'
import { applyNoiseReduction, noiseProfileFromData } from './effects/noise-reduction.ts'
import { applyConvolution, defaultConvolutionImpulse } from './effects/convolution.ts'
import { generateNoise } from './effects/noise.ts'
import { generateSilence } from './effects/silence.ts'
import { applyTones, tonesFrameCount } from './effects/tones.ts'
import { generateDtmf } from './effects/dtmf.ts'
import { applyEcho } from './effects/echo.ts'
import { applyEchoChamber } from './effects/echo-chamber.ts'
import { amplifyChannels } from './effects/amplify.ts'
import { mixChannels } from './effects/channel-mixer.ts'
import { bandOf, dynamicsChannels } from './effects/dynamics.ts'
import { applyEnvelope } from './effects/envelope.ts'
import { applyHardLimiting } from './effects/hard-limiting.ts'
import { applyPanExpand } from './effects/pan-expand.ts'
import { applyStereoFieldRotate } from './effects/stereo-field-rotate.ts'
import { applyFftFilterVariable, filterChannels, type Convolver } from './effects/fft-filter.ts'
import { normalizeChannels } from './effects/normalize.ts'
import type { EffectStep } from './settings.ts'

export type { Convolver }

export function peakOf(data: Float32Array): number {
  let peak = 0
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]))
  return peak
}

/** How many frames before the selection the chain's steps read: Dynamic Delay's 5000 of history. */
export function chainHeadFrames(steps: readonly EffectStep[]): number {
  return steps.some((s) => s.effect === 'dynamic-delay') ? DYNAMIC_DELAY_LEAD : 0
}

/**
 * How many frames after the selection the chain's steps read: N/2 for the locked FFT Filter, the look-ahead plus half
 * the band filter for Dynamics, and Dynamic Delay's 5000 of read-ahead.
 */
export function chainTailFrames(steps: readonly EffectStep[], sampleRate: number): number {
  let frames = 0
  for (const step of steps) {
    if (step.effect === 'fft-filter' && !step.params.variable) frames = Math.max(frames, step.params.fftSize / 2)
    if (step.effect === 'dynamics') {
      const look = Math.max(0, Math.trunc(sampleRate * step.params.lookaheadMs * 0.001))
      const band = bandOf(sampleRate, step.params.lowCutHz, step.params.highCutHz)
      frames = Math.max(frames, look + (band?.halfLength ?? 0))
    }
    if (step.effect === 'dynamic-delay') frames = Math.max(frames, DYNAMIC_DELAY_LEAD)
  }
  return frames
}

/**
 * Runs the steps in order on a copy of the channels (`sampleRate` in Hz). A step can change the length, as Pitch
 * Bender does, and the next step gets the new length.
 * `onProgress` gets the fraction done (0..1) after each step, and after each channel of a step that runs channels
 * alone. FFT Filter runs on each channel alone. Chorus, Echo Chamber, Full Reverb, Noise and Stretch take their seeds from `random`, so a preset never holds one. Noise, Silence, DTMF Signals and Tones in its Generate mode ignore their input. Dynamics and Normalize link the channels when their settings say so. An Echo step's `selectionFrames` marks where the selection ends, and the frames after it get echoes but feed none. A Stretch step's `startFrame` is the selection's first frame in the file, which Pitch Shift's rounding reads. An FFT Filter step with Lock to Constant Filter on and a Dynamics step read their
 * `tail`, the file's frames after the selection, past its end, as Cool Edit does; without one they read silence there.
 * A Dynamic Delay step reads its `head`, the frames before the selection, and its `tail` the same way.
 */
export async function processChain(
  data: Channels,
  sampleRate: number,
  steps: readonly EffectStep[],
  convolve: Convolver,
  random: () => number = Math.random,
  onProgress?: (fraction: number) => void,
): Promise<Float32Array[]> {
  let x: Float32Array[] = data.map((channel) => Float32Array.from(channel))
  const n = steps.length
  for (const [i, step] of steps.entries()) {
    if (step.effect === 'fft-filter' && step.params.variable) {
      x = applyFftFilterVariable(x, step.params)
    } else if (step.effect === 'fft-filter') {
      const out: Float32Array[] = []
      for (const [c, channel] of x.entries()) {
        const tail = step.tail?.[c]
        out.push(...(await filterChannels([channel], step.params, convolve, tail ? [tail] : undefined)))
        if (c < x.length - 1) onProgress?.((i + (c + 1) / x.length) / n)
      }
      x = out
    } else if (step.effect === 'dynamics') {
      dynamicsChannels(x, sampleRate, step.params, step.tail)
    } else if (step.effect === 'amplify') {
      amplifyChannels(x, step.params)
    } else if (step.effect === 'channel-mixer') {
      mixChannels(x, step.params)
    } else if (step.effect === 'envelope') {
      applyEnvelope(x, step.params)
    } else if (step.effect === 'hard-limiting') {
      applyHardLimiting(x, step.params, sampleRate)
    } else if (step.effect === 'pan-expand') {
      applyPanExpand(x, step.params)
    } else if (step.effect === 'stereo-field-rotate') {
      applyStereoFieldRotate(x, step.params, sampleRate)
    } else if (step.effect === 'chorus') {
      applyChorus(x, step.params, sampleRate, Math.floor(random() * 2 ** 32) >>> 0)
    } else if (step.effect === 'delay') {
      applyDelay(x, step.params, sampleRate)
    } else if (step.effect === 'sweeping-phaser') {
      applySweepingPhaser(x, step.params, sampleRate)
    } else if (step.effect === 'flanger') {
      applyFlanger(x, step.params, sampleRate)
    } else if (step.effect === 'multitap-delay') {
      applyMultitapDelay(x, step.params, sampleRate)
    } else if (step.effect === 'dynamic-delay') {
      applyDynamicDelay(x, step.params, sampleRate, step.head, step.tail)
    } else if (step.effect === 'dynamic-eq') {
      applyDynamicEq(x, step.params, sampleRate)
    } else if (step.effect === 'graphic-phase-shifter') {
      applyGraphicPhaseShifter(x, step.params, sampleRate)
    } else if (step.effect === 'notch-filter') {
      applyNotchFilter(x, step.params, sampleRate)
    } else if (step.effect === 'parametric-equalizer') {
      applyParametricEqualizer(x, step.params, sampleRate)
    } else if (step.effect === 'scientific-filters') {
      applyScientificFilters(x, step.params, sampleRate)
    } else if (step.effect === 'click-pop-eliminator') {
      x = applyClickPopEliminator(x, sampleRate, step.params).output
    } else if (step.effect === 'clip-restoration') {
      x = applyClipRestoration(x, sampleRate, step.params)
    } else if (step.effect === 'brainwave-synchronizer') {
      applyBrainwaveSynchronizer(x, step.params, sampleRate, step.params.startPhase ?? 0)
    } else if (step.effect === 'pitch-bender') {
      x = [...applyPitchBender(x, step.params)]
    } else if (step.effect === 'doppler-shifter') {
      x = [...applyDopplerShifter(x, step.params, sampleRate)]
    } else if (step.effect === 'stretch') {
      x = applyStretch(x, step.params, sampleRate, step.startFrame ?? 0, Math.floor(random() * 2 ** 32) >>> 0).channels
    } else if (step.effect === 'music') {
      const seed = Math.floor(random() * 2 ** 32) >>> 0
      const repitch = step.params.constantDuration ? stretchPitchRepitch(seed) : undefined
      x = renderMusic(x, step.params.notes, step.params, sampleRate, repitch)
    } else if (step.effect === 'distortion') {
      applyDistortion(x, step.params)
    } else if (step.effect === 'hiss-reduction') {
      applyHissReduction(x, step.params, sampleRate)
    } else if (step.effect === 'noise-reduction') {
      applyNoiseReduction(x, 0, x[0]?.length ?? 0, noiseProfileFromData(step.params.profile), step.params)
    } else if (step.effect === 'noise') {
      const seed = { rand: Math.floor(random() * 2 ** 32) >>> 0, lcg: Math.floor(random() * 2 ** 32) >>> 0 }
      x = generateNoise(step.params, x.length === 1 ? 1 : 2, sampleRate, seed)
    } else if (step.effect === 'silence') {
      x = generateSilence(step.params, x.length === 1 ? 1 : 2, sampleRate)
    } else if (step.effect === 'tones') {
      if (step.params.mode === 'generate') {
        const frames = tonesFrameCount(step.params, sampleRate)
        x = Array.from({ length: x.length === 1 ? 1 : 2 }, () => new Float32Array(frames))
      }
      applyTones(x, step.params, sampleRate)
    } else if (step.effect === 'dtmf') {
      x = generateDtmf(step.params, x.length === 1 ? 1 : 2, sampleRate)
    } else if (step.effect === 'convolution') {
      const { impulse } = step.params
      const h = impulse
        ? { channels: impulse.channels, samples: Float64Array.from(impulse.samples) }
        : defaultConvolutionImpulse(sampleRate)
      x = [...(await applyConvolution(x, step.params, h, sampleRate, convolve))]
    } else if (step.effect === 'echo') {
      applyEcho(x, step.params, sampleRate, step.selectionFrames)
    } else if (step.effect === 'echo-chamber') {
      x = await applyEchoChamber(x, step.params, sampleRate, Math.floor(random() * 2 ** 32) >>> 0, convolve)
    } else if (step.effect === 'quickverb') {
      applyQuickverb(x, step.params, sampleRate)
    } else if (step.effect === 'full-reverb') {
      x = await applyFullReverb(x, step.params, sampleRate, Math.floor(random() * 2 ** 32) >>> 0, convolve)
    } else if (step.effect === 'reverb') {
      x = await applyReverb(x, step.params, sampleRate, Math.floor(random() * 2 ** 32) >>> 0, convolve)
    } else {
      normalizeChannels(x, step.params)
    }
    onProgress?.((i + 1) / n)
  }
  return x
}
