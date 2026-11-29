/**
 * Cool Edit's host FFT (host callback +0x114): an unscaled mixed-radix complex FFT. The host rounds the input to
 * float32, transforms, and widens the float32 result back. This port computes in double between those roundings.
 */

interface Plan {
  readonly n: number
  readonly factors: readonly number[]
  /** cos and sin of 2 pi k / n, k = 0..n-1. */
  readonly cos: Float64Array
  readonly sin: Float64Array
  /** The generic path's input copy, made on its first use, since the radix-2 path works in place. */
  scratch?: { re: Float64Array; im: Float64Array }
}

const plans = new Map<number, Plan>()

function planFor(n: number): Plan {
  const cached = plans.get(n)
  if (cached) return cached
  const factors: number[] = []
  let m = n
  for (let p = 2; m > 1; p++) {
    while (m % p === 0) {
      factors.push(p)
      m /= p
    }
  }
  const cos = new Float64Array(n)
  const sin = new Float64Array(n)
  for (let k = 0; k < n; k++) {
    cos[k] = Math.cos((2 * Math.PI * k) / n)
    sin[k] = Math.sin((2 * Math.PI * k) / n)
  }
  const plan: Plan = { n, factors, cos, sin }
  plans.set(n, plan)
  return plan
}

/**
 * Decimation-in-time step: transforms the `size` inputs at `inOff + i * stride` into `out` at `outOff`.
 * `sign` is -1 for the forward kernel e^(-2 pi i jk / n). Writes `outRe` and `outIm` in place.
 */
function transform(
  plan: Plan,
  depth: number,
  sign: number,
  inRe: Float64Array,
  inIm: Float64Array,
  inOff: number,
  stride: number,
  outRe: Float64Array,
  outIm: Float64Array,
  outOff: number,
  size: number,
  tRe: Float64Array,
  tIm: Float64Array,
): void {
  if (size === 1) {
    outRe[outOff] = inRe[inOff]
    outIm[outOff] = inIm[inOff]
    return
  }
  const p = plan.factors[depth]
  const m = size / p
  for (let r = 0; r < p; r++) {
    transform(
      plan,
      depth + 1,
      sign,
      inRe,
      inIm,
      inOff + r * stride,
      stride * p,
      outRe,
      outIm,
      outOff + r * m,
      m,
      tRe,
      tIm,
    )
  }
  const { n, cos, sin } = plan
  const step = n / size
  for (let k = 0; k < m; k++) {
    for (let r = 0; r < p; r++) {
      const idx = outOff + r * m + k
      const w = (r * k * step) % n
      const c = cos[w]
      const s = sign * sin[w]
      tRe[r] = outRe[idx] * c - outIm[idx] * s
      tIm[r] = outRe[idx] * s + outIm[idx] * c
    }
    for (let q = 0; q < p; q++) {
      let sumRe = 0
      let sumIm = 0
      for (let r = 0; r < p; r++) {
        const w = (((r * q) % p) * (n / p)) % n
        const c = cos[w]
        const s = sign * sin[w]
        sumRe += tRe[r] * c - tIm[r] * s
        sumIm += tRe[r] * s + tIm[r] * c
      }
      outRe[outOff + q * m + k] = sumRe
      outIm[outOff + q * m + k] = sumIm
    }
  }
}

/**
 * Radix-2 decimation-in-time transform of a power-of-two `n >= 2`, in place on `re` and `im`: a bit-reversal
 * permutation, then one butterfly stage per size. Each butterfly evaluates the generic path's radix-2 step with the
 * same table entries, so for finite input the output is the same, including the odd second output, which adds the table's
 * cos and sin of pi (sin is about 1e-16, not 0) rather than subtracting.
 */
function transformRadix2(plan: Plan, sign: number, re: Float64Array, im: Float64Array): void {
  const { n, cos, sin } = plan
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const tr = re[i]
      re[i] = re[j]
      re[j] = tr
      const ti = im[i]
      im[i] = im[j]
      im[j] = ti
    }
  }
  const half = n >> 1
  const cHalf = cos[half]
  const sHalf = sign * sin[half]
  for (let size = 2; size <= n; size <<= 1) {
    const m = size >> 1
    const step = n / size
    for (let base = 0; base < n; base += size) {
      for (let k = 0; k < m; k++) {
        const i0 = base + k
        const i1 = i0 + m
        const w = k * step
        const c = cos[w]
        const s = sign * sin[w]
        const re1 = re[i1]
        const im1 = im[i1]
        const tRe1 = re1 * c - im1 * s
        const tIm1 = re1 * s + im1 * c
        const re0 = re[i0]
        const im0 = im[i0]
        re[i0] = re0 + tRe1
        im[i0] = im0 + tIm1
        re[i1] = re0 + (tRe1 * cHalf - tIm1 * sHalf)
        im[i1] = im0 + (tRe1 * sHalf + tIm1 * cHalf)
      }
    }
  }
}

/**
 * Transforms `re` and `im` (n = re.length) in place, in float32 like the host: direction 1 is the forward kernel
 * e^(-2 pi i jk / n), -1 the inverse e^(+2 pi i jk / n). Neither is scaled, so a round trip gives n times the input.
 */
export function hostFft(re: Float64Array, im: Float64Array, direction: 1 | -1): void {
  const n = re.length
  if (n === 0) return
  const plan = planFor(n)
  if (n >= 2 && (n & (n - 1)) === 0) {
    for (let i = 0; i < n; i++) {
      re[i] = Math.fround(re[i])
      im[i] = Math.fround(im[i])
    }
    transformRadix2(plan, direction === 1 ? -1 : 1, re, im)
    for (let i = 0; i < n; i++) {
      re[i] = Math.fround(re[i])
      im[i] = Math.fround(im[i])
    }
    return
  }
  mixedRadix(plan, re, im, direction)
}

/**
 * `hostFft` through the generic mixed-radix path at any size, powers of two included. For finite input it gives the
 * same bits as `hostFft`. Changes `re` and `im` in place.
 */
export function mixedRadixFft(re: Float64Array, im: Float64Array, direction: 1 | -1): void {
  if (re.length === 0) return
  mixedRadix(planFor(re.length), re, im, direction)
}

function mixedRadix(plan: Plan, re: Float64Array, im: Float64Array, direction: 1 | -1): void {
  const { n } = plan
  plan.scratch ??= { re: new Float64Array(n), im: new Float64Array(n) }
  const scratchRe = plan.scratch.re
  const scratchIm = plan.scratch.im
  for (let i = 0; i < n; i++) {
    scratchRe[i] = Math.fround(re[i])
    scratchIm[i] = Math.fround(im[i])
  }
  const radix = Math.max(1, ...plan.factors)
  const tRe = new Float64Array(radix)
  const tIm = new Float64Array(radix)
  transform(plan, 0, direction === 1 ? -1 : 1, scratchRe, scratchIm, 0, 1, re, im, 0, n, tRe, tIm)
  for (let i = 0; i < n; i++) {
    re[i] = Math.fround(re[i])
    im[i] = Math.fround(im[i])
  }
}
