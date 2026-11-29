import type { Convolver } from './effects/fft-filter.ts'

/** Direct-form convolution, output the length of `x`, starting `latency` frames in. Slow on long kernels. */
export const directConvolve: Convolver = async (x, h, latency) => {
  const out = new Float32Array(x.length)
  for (let n = 0; n < x.length; n++) {
    let s = 0
    const k = n + latency
    for (let j = Math.max(0, k - x.length + 1); j < h.length && j <= k; j++) s += h[j] * x[k - j]
    out[n] = s
  }
  return out
}
