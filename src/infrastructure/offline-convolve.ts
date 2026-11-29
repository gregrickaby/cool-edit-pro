import type { Convolver } from '../domain/dsp.ts'

// Browser convolver: OfflineAudioContext + ConvolverNode.
export const offlineConvolve: Convolver = async (samples, coeffs, latency) => {
  const sr = 48000
  const ctx = new OfflineAudioContext(1, samples.length + coeffs.length, sr)
  const buf = ctx.createBuffer(1, samples.length, sr)
  buf.copyToChannel(samples as Float32Array<ArrayBuffer>, 0)
  const src = ctx.createBufferSource()
  src.buffer = buf
  const conv = ctx.createConvolver()
  conv.normalize = false
  const ir = ctx.createBuffer(1, coeffs.length, sr)
  ir.copyToChannel(coeffs as Float32Array<ArrayBuffer>, 0)
  conv.buffer = ir
  src.connect(conv).connect(ctx.destination)
  src.start()
  const out = await ctx.startRendering()
  return out.getChannelData(0).slice(latency, latency + samples.length)
}
