// Sample-rate conversion: a polyphase windowed-sinc interpolator, with an optional long brick-wall filter before
// (downsampling) or after (upsampling) it. Pure, so it runs in Node tests.

export interface ResampleOptions {
  fromHz: number
  toHz: number
  /** The Quality slider, 30 to 999. More taps per phase and a longer brick-wall filter. */
  quality: number
  /** The Pre/Post Filter check: brick-wall filtering at the lower Nyquist instead of a wider polyphase transition. */
  prePost: boolean
}

export const MIN_QUALITY = 30
export const MAX_QUALITY = 999
export const DEFAULT_QUALITY = 150

const MAX_BRICK_WALL_TAPS = 9999

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b)
}

/** The rate ratio in lowest terms: `up` output samples for every `down` input samples. */
export function resampleRatio(fromHz: number, toHz: number): { up: number; down: number } {
  const g = gcd(fromHz, toHz)
  return { up: toHz / g, down: fromHz / g }
}

/** Taps per polyphase row, from the quality slider: the next odd number above it. */
export function polyphaseTaps(quality: number): number {
  return 2 * Math.floor((Math.round(quality) + 1) / 2) + 1
}

/** Taps of the Pre/Post brick-wall filter: 12q+1, kept odd and capped at 10000. */
export function brickWallTaps(quality: number): number {
  return Math.min(MAX_BRICK_WALL_TAPS, 12 * Math.round(quality) + 1)
}

/** With Pre/Post off, the low-pass cutoff in hertz: the lower Nyquist, less a Blackman transition width. */
export function offCutoffHz(fromHz: number, toHz: number, quality: number): number {
  return (Math.min(fromHz, toHz) / 2) * (1 - transitionWidth(fromHz, toHz, quality))
}

// 1.5 is Blackman's wider main lobe, relative to the sinc's own spacing.
function transitionWidth(fromHz: number, toHz: number, quality: number): number {
  return (1.5 * (Math.PI / polyphaseTaps(quality))) / (toHz / fromHz)
}

const sinc = (x: number) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x))

const blackman = (x: number) =>
  Math.abs(x) >= 1 ? 0 : 0.42 + 0.5 * Math.cos(Math.PI * x) + 0.08 * Math.cos(2 * Math.PI * x)

/**
 * A linear-phase low-pass of `taps` (odd) coefficients, Blackman-Harris windowed, with unity gain at DC.
 * `cutoff` is a fraction of the Nyquist frequency the filter runs at.
 */
export function designBrickWall(cutoff: number, taps: number): Float64Array {
  const h = new Float64Array(taps)
  const c = (taps - 1) / 2
  let sum = 0
  for (let k = 0; k < taps; k++) {
    const x = (2 * Math.PI * k) / (taps - 1)
    const w = 0.35875 - 0.48829 * Math.cos(x) + 0.14128 * Math.cos(2 * x) - 0.01168 * Math.cos(3 * x)
    h[k] = cutoff * sinc(cutoff * (k - c)) * w
    sum += h[k]
  }
  for (let k = 0; k < taps; k++) h[k] /= sum
  return h
}

/** Direct convolution with `h` (odd length), aligned to remove its delay. The reference for `firFilter`. */
export function directFir(x: ArrayLike<number>, h: Float64Array): Float64Array {
  const c = (h.length - 1) / 2
  const out = new Float64Array(x.length)
  for (let n = 0; n < x.length; n++) {
    let acc = 0
    const lo = Math.max(0, n + c - (h.length - 1))
    const hi = Math.min(x.length - 1, n + c)
    for (let j = lo; j <= hi; j++) acc += x[j] * h[n + c - j]
    out[n] = acc
  }
  return out
}

// In-place radix-2 FFT. `inverse` leaves the result unscaled.
function fft(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k
        const b = a + len / 2
        const tr = re[b] * cr - im[b] * ci
        const ti = re[b] * ci + im[b] * cr
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
        const next = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = next
      }
    }
  }
}

// Progress is reported every this many output samples, or FFT blocks. The sample count is a power of two.
const PROGRESS_SAMPLES = 65536
const PROGRESS_BLOCKS = 8

/**
 * Filters with `h` (odd length) and removes its delay, by overlap-add FFT convolution. Zero-pads both ends.
 * `onProgress` gets the fraction of the input filtered, now and then, and nothing for a direct convolution.
 */
export function firFilter(
  x: ArrayLike<number>,
  h: Float64Array,
  onProgress?: (fraction: number) => void,
): Float64Array {
  if (h.length <= 64 || x.length <= h.length) return directFir(x, h)
  let size = 1
  while (size < h.length * 4) size <<= 1
  const block = size - h.length + 1
  const hr = new Float64Array(size)
  const hi = new Float64Array(size)
  hr.set(h)
  fft(hr, hi, false)
  const full = new Float64Array(x.length + h.length - 1)
  const re = new Float64Array(size)
  const im = new Float64Array(size)
  for (let start = 0, done = 1; start < x.length; start += block, done++) {
    const count = Math.min(block, x.length - start)
    re.fill(0)
    im.fill(0)
    for (let i = 0; i < count; i++) re[i] = x[start + i]
    fft(re, im, false)
    for (let i = 0; i < size; i++) {
      const r = re[i] * hr[i] - im[i] * hi[i]
      im[i] = re[i] * hi[i] + im[i] * hr[i]
      re[i] = r
    }
    fft(re, im, true)
    for (let i = 0; i < count + h.length - 1; i++) full[start + i] += re[i] / size
    if (onProgress && done % PROGRESS_BLOCKS === 0) onProgress((start + count) / x.length)
  }
  const c = (h.length - 1) / 2
  return full.slice(c, c + x.length)
}

// Polyphase rows are cached up to this many values (128 MB), which holds any rate to 96 kHz at the default quality.
// Past it, each output sample designs its own row, which is many times slower.
const ROW_CACHE_MAX_VALUES = 16 * 1024 * 1024

/** True when `up` rows of `taps` values fit the cache budget. */
export function cachesRows(up: number, taps: number): boolean {
  return up * taps <= ROW_CACHE_MAX_VALUES
}

/**
 * One polyphase row: the interpolator for output points `frac` input samples after an input sample. Fills `row` in
 * place.
 */
function designRow(row: Float64Array, frac: number, cutoff: number): Float64Array {
  const taps = row.length
  const c = (taps - 1) / 2
  let sum = 0
  for (let i = 0; i < taps; i++) {
    const u = c - i + frac
    row[i] = cutoff * sinc(cutoff * u) * blackman(u / c)
    sum += row[i]
  }
  for (let i = 0; i < taps; i++) row[i] /= sum
  return row
}

// What one polyphase output sample costs, in brick-wall filtered samples, at the default quality.
const POLYPHASE_WEIGHT = 3

/**
 * Resamples one channel. Output sample m sits at input time m * Rin / Rout, so the signal stays time-aligned: the
 * filter's own delay is never added. Samples outside the input count as zero. `onProgress` gets the fraction done,
 * above 0 and never falling, and exactly 1 once, last.
 */
export function resample(x: Float32Array, o: ResampleOptions, onProgress?: (fraction: number) => void): Float32Array {
  const { fromHz, toHz } = o
  if (fromHz === toHz) {
    const copy = x.slice()
    onProgress?.(1)
    return copy
  }
  const { up, down } = resampleRatio(fromHz, toHz)
  const outLength = Math.floor((x.length * toHz) / fromHz + 0.2)
  const decimating = toHz < fromHz
  const bwTaps = brickWallTaps(o.quality)
  // Each stage's share of the work, for progress.
  const preWeight = o.prePost && decimating ? x.length : 0
  const interpolationWeight = o.prePost && up === 1 ? 0 : outLength * POLYPHASE_WEIGHT
  const postWeight = o.prePost && !decimating ? outLength : 0
  const totalWeight = preWeight + interpolationWeight + postWeight
  const stage = (before: number, weight: number) =>
    onProgress &&
    ((fraction: number) => {
      const overall = (before + weight * fraction) / totalWeight
      if (overall > 0 && overall < 1) onProgress(overall)
    })
  const onPre = stage(0, preWeight)
  const onInterpolation = stage(preWeight, interpolationWeight)
  const onPost = stage(preWeight + interpolationWeight, postWeight)

  const source: ArrayLike<number> =
    o.prePost && decimating ? firFilter(x, designBrickWall(toHz / fromHz, bwTaps), onPre) : x
  if (preWeight > 0) onPre?.(1)

  let signal: ArrayLike<number>
  if (o.prePost && up === 1) {
    // Whole-number decimation: the pre-filter already limited the band, so keep every `down`-th sample.
    const out = new Float64Array(outLength)
    for (let m = 0; m < outLength; m++) out[m] = source[m * down] ?? 0
    signal = out
  } else {
    const taps = polyphaseTaps(o.quality)
    const c = (taps - 1) / 2
    const cutoff = o.prePost ? 1 : Math.min(1, toHz / fromHz) * (1 - transitionWidth(fromHz, toHz, o.quality))
    const rows = cachesRows(up, taps) ? new Map<number, Float64Array>() : null
    const scratch = new Float64Array(taps)
    const out = new Float64Array(outLength)
    for (let m = 0; m < outLength; m++) {
      const pos = m * down
      const k = Math.floor(pos / up)
      const phase = pos - k * up
      let row = rows?.get(phase)
      if (!row) {
        row = designRow(rows ? new Float64Array(taps) : scratch, phase / up, cutoff)
        rows?.set(phase, row)
      }
      const lo = Math.max(0, c - k)
      const hi = Math.min(taps - 1, source.length - 1 - k + c)
      let acc = 0
      for (let i = lo; i <= hi; i++) acc += source[k - c + i] * row[i]
      out[m] = acc
      if (onInterpolation && (m & (PROGRESS_SAMPLES - 1)) === PROGRESS_SAMPLES - 1) onInterpolation((m + 1) / outLength)
    }
    signal = out
  }
  if (interpolationWeight > 0) onInterpolation?.(1)
  const result = o.prePost && !decimating ? firFilter(signal, designBrickWall(fromHz / toHz, bwTaps), onPost) : signal
  const out = Float32Array.from(result)
  onProgress?.(1)
  return out
}
