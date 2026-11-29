import { hostFft } from '../fft.ts'
import { pitchShiftTapCode, resampleTapCode, stretchDefaults } from './stretch.ts'

type Channels = readonly Float32Array[]

/**
 * One note on Cool Edit's Music staff. `step` is the staff position, a diatonic step where 14 is the reference line
 * and smaller steps sound higher. `duration` indexes `MUSIC_DURATIONS`: 0..10 are notes, 11..14 rests. `accidental`
 * is in semitones (1 is a flat, -1 a sharp). Bit i of `mask` is a voice i semitones above the note; a plain note is
 * bit 0, and a chord sets one bit per voice.
 */
export interface MusicNote {
  step: number
  duration: number
  accidental: number
  mask: number
}

export interface MusicSettings {
  /** The major key, 0..11 in the Key box's order; 5 is C. */
  key: number
  /** Quarter notes per minute. */
  tempo: number
  /** -3..3 octaves. The field is Cool Edit's length factor 2^octave, so -1 sounds an octave higher. */
  octave: number
  exactTune: boolean
  constantDuration: boolean
  /** Index into `MUSIC_CHORDS`, for the dialog's palette. */
  chordType: number
  /** 2, 3 or 4 voices per chord, for the dialog's palette. */
  chordVoices: number
}

export const musicDefaults: MusicSettings = {
  key: 5,
  tempo: 240,
  octave: 0,
  exactTune: true,
  constantDuration: false,
  chordType: 0,
  chordVoices: 3,
}

export const MUSIC_TEMPO_MIN = 1
export const MUSIC_TEMPO_MAX = 9999
export const MUSIC_MAX_NOTES = 256
/** The longest song the app renders, in seconds. Cool Edit sets no limit; this keeps a run's buffers to a size the browser can hold. */
export const MUSIC_MAX_SECONDS = 3600
export const MUSIC_TOO_LONG = 'Music: the song would run longer than an hour. Raise the tempo or remove notes.'
/** The voice bits Cool Edit reads: 0..29. */
export const MUSIC_VOICE_MASK = 0x3fffffff

/** Beats per duration index: notes 0..10 (with dotted values), rests 11..14. */
export const MUSIC_DURATIONS: readonly number[] = [4, 3, 2, 1.5, 1, 0.75, 0.5, 0.375, 0.25, 0.1875, 0.125, 4, 2, 1, 0.5]
const LAST_NOTE_DURATION = 10

/** The Key box's major keys, in fifths from Db as the dialog fills it; the index is the key field. */
export const MUSIC_KEYS: readonly string[] = ['Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#']

/** The Octave box's items. The octave field is the item's index minus 3, so '+1' is -1, an octave higher. */
export const MUSIC_OCTAVES: readonly string[] = ['+3', '+2', '+1', 'C', '-1', '-2', '-3']

export const MUSIC_CHORDS: readonly { name: string; mask: number }[] = [
  { name: 'Maj 0-4-7', mask: 0x91 },
  { name: 'Maj 0-3-8', mask: 0x109 },
  { name: 'Maj 0-5-9', mask: 0x221 },
  { name: 'Min 0-3-7', mask: 0x89 },
  { name: 'Min 0-4-9', mask: 0x211 },
  { name: 'Min 0-5-8', mask: 0x121 },
  { name: '3rd 0-3-9', mask: 0x209 },
  { name: '3rd 0-6-9', mask: 0x241 },
  { name: '3rd 0-3-6', mask: 0x49 },
  { name: '+ 0-4-8', mask: 0x111 },
  { name: '+ 0-7-10', mask: 0x481 },
]

const int = (v: number, min: number, max: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(max, Math.max(min, Math.trunc(v))) : fallback

/** 16-bit wraparound, as the note fields are shorts. */
const short = (v: number) => (Math.trunc(v) << 16) >> 16

export function clampMusic(p: MusicSettings): MusicSettings {
  return {
    key: int(p.key, 0, 11, musicDefaults.key),
    tempo: int(p.tempo, MUSIC_TEMPO_MIN, MUSIC_TEMPO_MAX, musicDefaults.tempo),
    octave: int(p.octave, -3, 3, 0),
    exactTune: p.exactTune === true,
    constantDuration: p.constantDuration === true,
    chordType: int(p.chordType, 0, MUSIC_CHORDS.length - 1, musicDefaults.chordType),
    chordVoices: int(p.chordVoices, 2, 4, musicDefaults.chordVoices),
  }
}

function clampNote(n: MusicNote): MusicNote {
  return {
    step: short(Number.isFinite(n.step) ? n.step : 14),
    duration: int(n.duration, 0, MUSIC_DURATIONS.length - 1, 4),
    accidental: short(Number.isFinite(n.accidental) ? n.accidental : 0),
    mask: (Number.isFinite(n.mask) ? n.mask : 1) & MUSIC_VOICE_MASK,
  }
}

const clampNotes = (notes: readonly MusicNote[]) => notes.slice(0, MUSIC_MAX_NOTES).map(clampNote)

/** Semitones below the reference A for voice `bit` of a note: the key table row is floor((12c + key) / 7). */
export function musicSemitones(key: number, note: MusicNote, bit: number): number {
  const draw = short(14 - note.step)
  const d = draw % 7
  const k = Math.trunc(draw / 7)
  const table = (c: number) => Math.floor((12 * c + key) / 7)
  return short(table(5) - table(d) - note.accidental - 12 * k - bit)
}

/** How far short of semi / 12 Cool Edit's exponent runs, relative to it: 1 - log2e * ln2 * 12 * (1/12) in doubles. */
const RATIO_SHORTFALL = 1.8568724108089176 * 2 ** -54

/**
 * 2^(semi / 12) times `base` as Cool Edit forms it in extended precision: the exponent is log2e * semi * ln2 * (1/12) with
 * double constants, so it runs short by `RATIO_SHORTFALL` of itself, and the power is multiplied by the base before
 * it rounds to a double. Two octaves up gives 3.9999999999999996.
 */
export function semitoneRatio(semi: number, base = 1): number {
  const r = 2 ** (semi / 12) * base
  return r - r * (semi / 12) * Math.LN2 * RATIO_SHORTFALL
}

/** The length factor of each voice, in note then bit order. */
function voiceRatios(p: MusicSettings, notes: readonly MusicNote[], base: number): number[] {
  const out: number[] = []
  for (const n of notes) {
    if (n.duration > LAST_NOTE_DURATION) continue
    for (let bit = 0; bit < 30; bit++)
      if (n.mask & (1 << bit)) out.push(semitoneRatio(musicSemitones(p.key, n, bit), base))
  }
  return out
}

/**
 * trunc(ratio * selection + 1) in extended precision. Cool Edit raises 2 to semi * (1/12), and the double 1/12
 * sits just under a twelfth, so a whole number of octaves up comes out a hair under its power of two. When the
 * product is then a whole number, the extended value is just below it and truncates one lower.
 */
function voiceFrames(ratio: number, semi: number, selection: number): number {
  const t = ratio * selection + 1
  const f = Math.trunc(t)
  return t === f && semi > 0 && semi % 12 === 0 ? f - 1 : f
}

interface Layout {
  frames: number
  voices: { start: number; ratio: number }[]
}

function layout(p: MusicSettings, notes: readonly MusicNote[], sampleRate: number, selection: number, base: number) {
  const quarter = Math.trunc((sampleRate * 60) / p.tempo)
  const ratios = voiceRatios(p, notes, base)
  const out: Layout = { frames: 0, voices: [] }
  let pos = 0
  let r = 0
  for (const n of notes) {
    if (n.duration <= LAST_NOTE_DURATION) {
      let longest = 0
      for (let bit = 0; bit < 30; bit++) {
        if (!(n.mask & (1 << bit))) continue
        const ratio = ratios[r++]
        out.voices.push({ start: pos, ratio })
        longest = Math.max(
          longest,
          p.constantDuration ? selection : voiceFrames(ratio, musicSemitones(p.key, n, bit), selection),
        )
      }
      out.frames = Math.max(out.frames, pos + longest)
    }
    pos += Math.trunc(quarter * MUSIC_DURATIONS[n.duration])
    out.frames = Math.max(out.frames, pos)
  }
  return out
}

/** The octave factor, times the detected pitch over 440 Hz with Exact Tune. */
export function musicBase(settings: MusicSettings, voice: Channels, sampleRate: number): number {
  const p = clampMusic(settings)
  const tune = p.exactTune ? exactTuneBase(voice[0], 0, voice[0].length - 1, sampleRate) : 1
  return tune * 2 ** p.octave
}

/** The length Cool Edit gives the song, and each voice's length factor. `base` is from `musicBase`. */
export function musicLength(
  settings: MusicSettings,
  notes: readonly MusicNote[],
  sampleRate: number,
  selectionFrames: number,
  base = 2 ** clampMusic(settings).octave,
): { frames: number; ratios: number[] } {
  const p = clampMusic(settings)
  const list = clampNotes(notes)
  return { frames: layout(p, list, sampleRate, selectionFrames, base).frames, ratios: voiceRatios(p, list, base) }
}

export type Repitch = (voice: Channels, ratio: number, sampleRate: number) => Float32Array[]

/** Stretch's Resample at the given length factor, with the 80 taps (tap code 5) Music sets. */
const stretchRepitch: Repitch = (voice, ratio) =>
  resampleTapCode(
    voice,
    { ...stretchDefaults, mode: 'resample', initialRatio: ratio, finalRatio: ratio, gliding: false, precision: 'high' },
    5,
  )

/**
 * Constant Duration: Stretch's Pitch Shift at 1/(1/ratio), as Cool Edit writes it, with a 32 Hz splice, 0.28
 * overlap, precision code 2 (high) and the 80 taps of tap code 5. Each voice keeps about the selection's length.
 * Cool Edit's rand() goes on from wherever the program left it; this code seeds each voice with `seed`.
 */
export const stretchPitchRepitch =
  (seed = 1): Repitch =>
  (voice, ratio, sampleRate) => {
    const r = 1 / (1 / ratio)
    const s = { ...stretchDefaults, mode: 'pitch' as const, initialRatio: r, finalRatio: r, gliding: false }
    return pitchShiftTapCode(voice, { ...s, precision: 'high', spliceHz: 32, overlap: 0.28 }, sampleRate, 5, seed)
  }

/**
 * Renders the song from `voice` (the selection, read as a note A): each distinct ratio is repitched once and
 * added in float32 at its note's start, with no normalizing. Constant Duration pitch shifts each voice instead of
 * resampling it (`stretchPitchRepitch`). The output runs to Cool Edit's estimated length or
 * the last voice's end, whichever is later. A song over `MUSIC_MAX_SECONDS` throws `MUSIC_TOO_LONG`.
 */
export function renderMusic(
  voice: Channels,
  notes: readonly MusicNote[],
  settings: MusicSettings,
  sampleRate: number,
  repitch?: Repitch,
): Float32Array[] {
  const p = clampMusic(settings)
  const run = repitch ?? (p.constantDuration ? stretchPitchRepitch() : stretchRepitch)
  const frames = voice[0]?.length ?? 0
  if (frames === 0) return voice.map((ch) => ch.slice())
  const plan = layout(p, clampNotes(notes), sampleRate, frames, musicBase(p, voice, sampleRate))
  if (plan.frames > sampleRate * MUSIC_MAX_SECONDS) throw new Error(MUSIC_TOO_LONG)
  const cache = new Map<number, Float32Array[]>()
  const placed = plan.voices.map(({ start, ratio }) => {
    let out = cache.get(ratio)
    if (!out) cache.set(ratio, (out = run(voice, ratio, sampleRate)))
    return { start, out }
  })
  const total = placed.reduce((m, v) => Math.max(m, v.start + v.out[0].length), plan.frames)
  const mix = voice.map(() => new Float32Array(total))
  for (const { start, out } of placed) {
    for (let c = 0; c < mix.length; c++) {
      const dst = mix[c]
      const src = out[c]
      for (let i = 0; i < src.length; i++) dst[start + i] += src[i]
    }
  }
  return mix
}

const SCALE = 32768

/** Cool Edit's instantaneous frequency of a bin, from its phase step between the delayed and current spectra. */
function binHz(dre: number, dim: number, re: number, im: number, sampleRate: number): number {
  if ((im === 0 && re === 0) || (dim === 0 && dre === 0)) return 0
  let d = Math.atan2(im, re) - Math.atan2(dim, dre)
  if (d < -3.1415926535) d += 6.283185307
  else if (d > 3.1415926535) d -= 6.283185307
  return d * sampleRate * -0.15915494309644432
}

interface Spectra {
  re: Float64Array
  im: Float64Array
  dre: Float64Array
  dim: Float64Array
  n: number
  sampleRate: number
}

/** The magnitude-weighted frequency of 4 bins from `j`, and their total weight. */
function weighted(s: Spectra, j: number, half: number): { hz: number; weight: number } {
  const f: number[] = []
  const w: number[] = []
  for (let k = 0; k < 4; k++) {
    f.push(binHz(s.dre[j + k], s.dim[j + k], s.re[j + k], s.im[j + k], s.sampleRate))
    w.push((Math.hypot(s.re[j + k], s.im[j + k]) / half) * SCALE)
  }
  const weight = w[3] + w[2] + w[1] + w[0]
  if (weight === 0) return { hz: 0, weight }
  return { hz: Math.abs((w[0] * f[0] + w[1] * f[1] + w[2] * f[2] + w[3] * f[3]) / weight), weight }
}

/** The weighted frequency and weight of the 4 bins at `hz`, or zero weight outside 1 Hz..Nyquist. */
function near(s: Spectra, hz: number): { hz: number; weight: number } {
  if (!(hz <= s.sampleRate * 0.5 && hz >= 1)) return { hz, weight: 0 }
  const bin = short(-1 - short(Math.trunc((hz / (s.sampleRate * 0.5)) * s.n * -0.5)))
  if (bin <= 1) return { hz, weight: 0 }
  const r = weighted(s, bin, Math.trunc(s.n / 2))
  return r.weight === 0 ? { hz, weight: 0 } : r
}

/**
 * Cool Edit's Exact Tune pitch detector on one channel: an `n`-point triangular-windowed FFT around the
 * middle of start..end, kept inside the file, and the same frames one sample later. The loudest bin's 4 neighbours
 * give a frequency from their phase steps, and tests at 1/2 to 1/8 of it pick the fundamental. Returns Hz, or 0.
 */
export function detectPitch(channel: Float32Array, start: number, end: number, sampleRate: number, n = 4096): number {
  const half = Math.trunc(n / 2)
  const length = channel.length
  let pos: number
  if (length < n) pos = ((length - 1) >>> 1) - half
  else pos = Math.min(Math.max((start + end) >>> 1, half), length - half) - half
  const re = new Float64Array(n)
  for (let j = 0; j < n; j++) {
    const i = pos + j
    re[j] = i >= 0 && i < length ? Math.fround(channel[i] * SCALE) : 0
  }
  const first = re[0]
  const win = new Float32Array(half)
  for (let k = 0; k < half; k++) win[k] = Math.fround(1 - k / Math.fround(half + 1))
  re[half] = Math.fround(win[0] * Math.fround(re[half]))
  re[0] = 0
  for (let k = 1; k < half; k++) {
    re[half - k] = Math.fround(win[k] * Math.fround(re[half - k]))
    re[half + k] = Math.fround(win[k] * Math.fround(re[half + k]))
  }
  const dre = new Float64Array(n)
  dre.set(re.subarray(0, n - 1), 1)
  const im = new Float64Array(n)
  const dim = new Float64Array(n)
  hostFft(re, im, 1)
  hostFft(dre, dim, 1)
  const s: Spectra = { re, im, dre, dim, n, sampleRate }

  const norm = Math.fround(Math.SQRT2 * half)
  const mag = new Float32Array(half + 1)
  mag[0] = first
  let best = 0
  let peak = -1
  for (let i = 1; i < half; i++) {
    mag[i] = Math.fround((Math.hypot(re[i], im[i]) / norm) * SCALE)
    if (best < mag[i]) {
      best = mag[i]
      peak = i
    }
  }
  const at = (i: number) => (i >= 0 ? mag[i] : 0)
  let j = at(peak - 1) <= at(peak + 1) ? peak - 1 : peak - 2
  if (j < 0) j = 0
  if (j > half - 4) j = half - 4
  const main = weighted(s, j, half)
  let hz = main.hz
  const thr = main.weight * 0.12

  const score = [1, 0, 0, 0, 0, 0, 0, 0]
  let sum = 0
  let count = 0
  const t2 = near(s, hz * 0.5)
  if (thr < t2.weight) {
    score[1] = t2.weight / thr
    count = 1
    sum = t2.hz + t2.hz
  }
  const t3 = near(s, hz * 0.3333333333333333)
  if (thr < t3.weight) {
    const b = near(s, hz * 0.6666666666666666)
    count += 2
    sum = b.hz * 1.5 + t3.hz * 3 + sum
    score[2] = ((b.weight + t3.weight) * 0.5) / thr
  }
  const t4 = near(s, hz * 0.25)
  if (thr < t4.weight) {
    const b = near(s, hz * 0.75)
    count += 2
    score[3] = ((b.weight + t4.weight) * 0.5) / thr + score[1]
    sum = b.hz * 1.3333333333333333 + t4.hz * 4 + sum
  }
  const t5 = near(s, hz * 0.2)
  if (thr < t5.weight) {
    const a = near(s, hz * 0.4)
    const b = near(s, hz * 0.6000000000000001)
    const c = near(s, hz * 0.8)
    count += 4
    sum = c.hz * 1.25 + b.hz * 1.6666666666666665 + a.hz * 2.5 + t5.hz * 5 + sum
    score[4] = ((c.weight + (b.weight + (a.weight + t5.weight))) * 0.25) / thr
  }
  const t6 = near(s, hz * 0.16666666666666666)
  if (thr < t6.weight) {
    const b = near(s, hz * 0.8333333333333333)
    count += 2
    sum = b.hz * 1.2000000000000002 + t6.hz * 6 + sum
    score[5] = ((b.weight + t6.weight) * 0.5) / thr + score[2] + score[1]
  }
  const t8 = near(s, hz * 0.125)
  if (thr < t8.weight) {
    const a = near(s, hz * 0.375)
    const b = near(s, hz * 0.625)
    const c = near(s, hz * 0.875)
    score[7] = ((c.weight + (b.weight + (a.weight + t8.weight))) * 0.25) / thr + score[3] + score[1]
  }
  let divisor = 0
  let top = 0
  for (let i = 0; i < 8; i++) {
    if (top < score[i]) {
      top = score[i]
      divisor = i + 1
    }
  }
  if (count !== 0) hz = (sum / count + hz) * 0.5
  return hz / divisor
}

/**
 * Exact Tune's pitch over 440 Hz: the detector on 16 equal slices of start..end, sorted, and the mean
 * of sorted results 6..9 that lie in (0, 1e6). Returns 1 when none do.
 */
export function exactTuneBase(channel: Float32Array, start: number, end: number, sampleRate: number): number {
  const length = end - start + 1
  const hz: number[] = []
  for (let i = 0; i < 16; i++) {
    const s = start + Math.trunc((i * length) / 16)
    const e = start + Math.trunc(((i + 1) * length) / 16) - 1
    hz.push(detectPitch(channel, s, e, sampleRate))
  }
  hz.sort((a, b) => a - b)
  let sum = 0
  let count = 0
  for (let i = 6; i < 10; i++) {
    if (hz[i] > 0 && hz[i] < 1e6) {
      sum += hz[i]
      count++
    }
  }
  const avg = count ? sum / count : 0
  return avg > 0 ? avg * 0.0022727272727272726 : 1
}

export interface MusicSong {
  title: string
  key: number
  tempo: number
  notes: MusicNote[]
}

const MAX_SONGS = 999

/** C's atoi: the leading integer, or 0. */
const atoi = (v: string | undefined) => {
  const m = /^[+-]?\d+/.exec(v?.trim() ?? '')
  return m ? Number(m[0]) : 0
}

/**
 * Reads Cool Edit's song list file: `[Titles]` with `SONG1=`..`SONG999=`, and a section per title with `Key=`,
 * `Tempo=` and `NOTE1=`.. as `step duration accidental mask`, read until the first missing note and capped at 256.
 * Every field is held to its range; a title with no section is skipped.
 */
export function parseSongsIni(text: string): MusicSong[] {
  const sections = new Map<string, Map<string, string>>()
  let current: Map<string, string> | null = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line === '' || line.startsWith(';')) continue
    const head = /^\[(.*)\]$/.exec(line)
    if (head) {
      const name = head[1].trim().toLowerCase()
      current = sections.get(name) ?? new Map()
      sections.set(name, current)
      continue
    }
    const eq = line.indexOf('=')
    if (current && eq > 0) {
      const k = line.slice(0, eq).trim().toLowerCase()
      if (!current.has(k)) current.set(k, line.slice(eq + 1).trim())
    }
  }
  const titles = sections.get('titles')
  if (!titles) return []
  const songs: MusicSong[] = []
  for (let i = 1; i <= MAX_SONGS; i++) {
    const title = titles.get(`song${i}`)
    if (title === undefined || title === '') continue
    const sec = sections.get(title.toLowerCase())
    if (!sec) continue
    const notes: MusicNote[] = []
    for (let n = 1; n <= MUSIC_MAX_NOTES; n++) {
      const v = sec.get(`note${n}`)
      if (v === undefined) break
      const [step, duration, accidental, mask] = v.split(/\s+/).map((x) => atoi(x))
      notes.push(clampNote({ step, duration, accidental, mask: (mask ?? 0) >>> 0 }))
    }
    songs.push({
      title: title.slice(0, 255),
      key: int(atoi(sec.get('key')), 0, 11, musicDefaults.key),
      tempo: int(atoi(sec.get('tempo')), MUSIC_TEMPO_MIN, MUSIC_TEMPO_MAX, musicDefaults.tempo),
      notes,
    })
  }
  return songs
}

/** A song as a step's settings: the dialog's fields and the staff's notes. */
export type MusicSongSettings = MusicSettings & { notes: MusicNote[] }

/** The song's key, tempo and notes over the defaults, with the notes copied. */
export function musicSongParams(song: MusicSong): MusicSongSettings {
  return { ...musicDefaults, key: song.key, tempo: song.tempo, notes: song.notes.map((n) => ({ ...n })) }
}

/** The song list Cool Edit 2.1 ships with, read by `parseSongsIni` as Music's factory presets. */
export const MUSIC_FACTORY_SONGS = `[Titles]
SONG1=Twinkle, Twinkle
SONG2=BossaNova
SONG3=Bach
[Twinkle, Twinkle]
Key=5
Tempo=90
NOTE1=14 6 0 1
NOTE2=14 6 0 1
NOTE3=10 6 0 1
NOTE4=10 6 0 1
NOTE5=9 6 0 1
NOTE6=9 6 0 1
NOTE7=10 4 0 1
NOTE8=11 6 0 1
NOTE9=11 6 0 1
NOTE10=12 6 0 1
NOTE11=12 6 0 1
NOTE12=13 6 0 1
NOTE13=13 6 0 1
NOTE14=14 4 0 1
[BossaNova]
Key=9
Tempo=60
NOTE1=12 5 0 1
NOTE2=8 8 0 1
NOTE3=8 5 0 1
NOTE4=8 8 0 1
NOTE5=12 5 0 1
NOTE6=8 8 0 1
NOTE7=8 6 0 1
NOTE8=10 6 0 1
[Bach]
Key=5
Tempo=60
NOTE1=6 4 0 1
NOTE2=10 8 0 1
NOTE3=9 8 0 1
NOTE4=8 8 0 1
NOTE5=7 8 0 1
NOTE6=6 6 0 1
NOTE7=10 6 0 1
NOTE8=10 4 0 1
NOTE9=5 4 0 1
NOTE10=7 8 0 1
NOTE11=6 8 0 1
NOTE12=5 8 0 1
NOTE13=4 8 1 1
NOTE14=3 6 0 1
NOTE15=10 6 0 1
NOTE16=10 4 0 1
`
