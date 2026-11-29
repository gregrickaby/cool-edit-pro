// Music (Effects > Special): Cool Edit's "Making Music" dialog. Drag notes from the palette onto the staff, pick a
// chord, a tempo, a key and an octave, and OK plays the selection as each note. Songs are Music's presets: Song Title
// picks one, and the dialog saves the current song under its title when it switches songs, on New Song and when it
// closes, as Cool Edit saves its songs. A song holds its key, tempo and notes. The dialog has no Preview, Bypass or
// Presets box. Listen is MIDI Quick Preview: it plays the song from its first note on the first Web MIDI output, with
// the Instrument box's program, until it ends or Listen is pressed again, and stops when the dialog closes. The song
// and the settings stay for the session.

import { errorText } from '../../domain/error-text.ts'
import {
  MUSIC_CHORDS,
  MUSIC_KEYS,
  MUSIC_MAX_SECONDS,
  MUSIC_OCTAVES,
  MUSIC_TEMPO_MAX,
  MUSIC_TEMPO_MIN,
  MUSIC_TOO_LONG,
  musicBase,
  musicDefaults,
  musicLength,
  type MusicSongSettings,
} from '../../domain/effects/music.ts'
import {
  MUSIC_MIDI_DEFAULT_INSTRUMENT,
  createMusicMidiPlayer,
  musicMidiSetup,
  parseInstrument,
  type MusicMidiPlayer,
} from '../../domain/music-midi.ts'
import type { EffectStep } from '../../domain/settings.ts'
import type { MidiOutput } from '../../application/ports.ts'
import { openDialog } from '../dialog.ts'
import { createMusicStaff } from '../music-staff.ts'
import { chordMask } from '../music-staff-model.ts'
import { bindCheck, bindNumber, onRadio, overlayOn, selectRadio } from './bind.ts'
import type { ValueSpec } from './common.ts'
import type { EffectDialogOpener, PresetItem } from './types.ts'

const ID = {
  ok: 1,
  help: 222,
  title: 296,
  newSong: 307,
  palette: 294,
  chord: 299,
  voices2: 300,
  voices3: 301,
  voices4: 302,
  staff: 293,
  scroll: 129,
  listen: 309,
  instrument: 310,
  tempo: 295,
  key: 282,
  octave: 298,
  constantDuration: 289,
  exactTune: 297,
} as const

const VOICE_RADIOS = [ID.voices2, ID.voices3, ID.voices4]

export const TEMPO: ValueSpec = { min: MUSIC_TEMPO_MIN, max: MUSIC_TEMPO_MAX, decimals: 0 }

type Song = PresetItem<MusicSongSettings>

/** The Song Title list: each title once, in library order. */
export function songTitles(items: readonly Song[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const s of items) {
    const k = s.name.toLowerCase()
    if (seen.has(k)) continue
    seen.add(k)
    out.push(s.name)
  }
  return out
}

/** The song with this title, ignoring case as Cool Edit's list does. A saved song wins over a built-in one. */
export function findSong(items: readonly Song[], title: string): Song | null {
  const k = title.toLowerCase()
  if (!k) return null
  const matches = items.filter((s) => s.name.toLowerCase() === k)
  return matches.find((s) => !s.builtIn) ?? matches[0] ?? null
}

/** The current settings with the song's key, tempo and notes, which are all a song holds. */
export const loadSong = (current: MusicSongSettings, song: MusicSongSettings): MusicSongSettings => ({
  ...current,
  key: song.key,
  tempo: song.tempo,
  notes: song.notes.map((n) => ({ ...n })),
})

/** Whether two songs hold the same key, tempo and notes. */
export function sameSong(a: MusicSongSettings, b: MusicSongSettings): boolean {
  if (a.key !== b.key || a.tempo !== b.tempo || a.notes.length !== b.notes.length) return false
  return a.notes.every((n, i) => {
    const m = b.notes[i]
    return n.step === m.step && n.duration === m.duration && n.accidental === m.accidental && n.mask === m.mask
  })
}

/**
 * Why OK can't run the song, or null. The rendered length comes from the notes, the tempo, the selection and the
 * base length factor (`musicBase`), and may not pass `MUSIC_MAX_SECONDS` at the file's rate.
 */
export function musicRunError(
  p: MusicSongSettings,
  sampleRate: number,
  selectionFrames: number,
  base: number,
): string | null {
  const { frames } = musicLength(p, p.notes, sampleRate, selectionFrames, base)
  return frames > sampleRate * MUSIC_MAX_SECONDS ? MUSIC_TOO_LONG : null
}

/** The chain OK runs. */
export const musicSteps = (p: MusicSongSettings): EffectStep[] => [{ effect: 'music', params: structuredClone(p) }]

// What the dialog had when it last closed, for the rest of the session, as Cool Edit keeps its Music state.
let remembered: { title: string; params: MusicSongSettings; saved: MusicSongSettings | null; instrument: number } = {
  title: '',
  params: { ...musicDefaults, notes: [] },
  saved: null,
  instrument: MUSIC_MIDI_DEFAULT_INSTRUMENT,
}

function canvasIn(box: HTMLElement | null): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.floor(Number.parseFloat(box?.style.width ?? '') || 1))
  box?.append(canvas)
  return canvas
}

export const openMusic: EffectDialogOpener = (ctx) => {
  const canRun = ctx.canRun && ctx.hasSelection
  const h = openDialog(ctx.key, {
    disabled: [ID.help, ...(ctx.midi.available ? [] : [ID.listen, ID.instrument]), ...(canRun ? [] : [ID.ok])],
  })
  let params: MusicSongSettings = structuredClone(remembered.params)
  let title = remembered.title
  // The song as last loaded or saved under `title`, so an unchanged song isn't saved again.
  let saved: MusicSongSettings | null = remembered.saved
  let songs: Song[] = []

  const staff = createMusicStaff(
    canvasIn(overlayOn(h, ID.palette, 'music-palette')),
    canvasIn(overlayOn(h, ID.staff, 'music-staff')),
    { key: params.key, chordMask: chordMask(params.chordType, params.chordVoices) },
  )
  staff.notes = params.notes
  staff.onChange = (notes) => {
    params = { ...params, notes: notes.map((n) => ({ ...n })) }
  }
  const scrollBar = h.control(ID.scroll)
  const showScroll = () => {
    if (scrollBar instanceof HTMLInputElement) scrollBar.max = String(staff.scrollMax)
    h.setValue(ID.scroll, staff.scroll)
  }
  staff.onScroll = showScroll
  h.onCommand(ID.scroll, (v) => {
    staff.scroll = Number(v) || 0
  })

  const refreshSongs = async () => {
    songs = await ctx.presets.list('music')
    h.setOptions(ID.title, songTitles(songs))
    h.setValue(ID.title, title)
  }
  const fail = (e: unknown) => ctx.status(errorText(e))

  /** Saves the current song under its title, unless it has none or it hasn't changed. */
  const saveSong = async () => {
    const song = structuredClone(params)
    if (!title || (saved && sameSong(saved, song))) return
    await ctx.presets.save('music', title, song)
    saved = song
  }

  const showSong = () => {
    staff.setKey(params.key)
    staff.notes = params.notes
    staff.scroll = 0
    for (const b of bound) b.refresh()
    h.setValue(ID.key, params.key)
    showScroll()
  }

  h.setOptions(
    ID.chord,
    MUSIC_CHORDS.map((c) => c.name),
    params.chordType,
  )
  h.setOptions(ID.key, MUSIC_KEYS, params.key)
  h.setOptions(ID.octave, MUSIC_OCTAVES, params.octave + 3)
  h.setValue(ID.octave, MUSIC_OCTAVES[params.octave + 3] ?? 'C')
  selectRadio(h, VOICE_RADIOS, params.chordVoices - 2)

  const setChord = (patch: Partial<MusicSongSettings>) => {
    params = { ...params, ...patch }
    staff.setChordMask(chordMask(params.chordType, params.chordVoices))
  }
  h.onCommand(ID.chord, (v) => {
    const i = MUSIC_CHORDS.findIndex((c) => c.name === String(v))
    if (i >= 0) setChord({ chordType: i })
  })
  onRadio(h, VOICE_RADIOS, (i) => setChord({ chordVoices: i + 2 }))
  h.onCommand(ID.key, (v) => {
    const i = MUSIC_KEYS.indexOf(String(v))
    if (i < 0) return
    params = { ...params, key: i }
    staff.setKey(i)
  })
  h.onCommand(ID.octave, (v) => {
    const i = MUSIC_OCTAVES.indexOf(String(v).trim())
    if (i >= 0) params = { ...params, octave: i - 3 }
  })

  const bound = [
    bindNumber(
      h,
      ID.tempo,
      TEMPO,
      () => params.tempo,
      (v) => {
        params = { ...params, tempo: v }
      },
    ),
    bindCheck(
      h,
      ID.constantDuration,
      () => params.constantDuration,
      (v) => {
        params = { ...params, constantDuration: v }
      },
    ),
    bindCheck(
      h,
      ID.exactTune,
      () => params.exactTune,
      (v) => {
        params = { ...params, exactTune: v }
      },
    ),
  ]

  // The title box reports each keystroke through onCommand, so the song switches only when the text is committed.
  h.control(ID.title)?.addEventListener('change', () => {
    const text = String(h.value(ID.title)).trim()
    if (text === title) return
    const song = findSong(songs, text)
    if (!song) {
      // A new title renames the current song; it is saved under that title later.
      title = text
      saved = null
      return
    }
    void saveSong()
      .then(() => {
        params = loadSong(params, song.params)
        title = song.name
        saved = structuredClone(params)
        showSong()
        return refreshSongs()
      })
      .catch(fail)
  })

  h.onCommand(ID.newSong, () => {
    void saveSong()
      .then(() => {
        title = ''
        saved = null
        params = { ...params, notes: [] }
        showSong()
        return refreshSongs()
      })
      .catch(fail)
  })

  h.setValue(ID.instrument, String(remembered.instrument))

  let timer: ReturnType<typeof setTimeout> | undefined
  let output: MidiOutput | null = null
  let player: MusicMidiPlayer | null = null
  let opening = false
  const sendAll = (messages: number[][]) => {
    for (const m of messages) output?.send(m)
  }
  /** Ends playback and releases every note still sounding. */
  const stopListening = () => {
    clearTimeout(timer)
    const held = player?.release() ?? []
    const out = output
    player = null
    output = null
    h.setText(ID.listen, 'Listen')
    try {
      for (const m of held) out?.send(m)
    } catch {
      // The port went away; there is nothing left to release.
    }
  }
  const startListening = (out: MidiOutput, settings: MusicSongSettings, instrument: number) => {
    output = out
    player = createMusicMidiPlayer(settings, settings.notes)
    h.setText(ID.listen, 'Stop')
    const began = performance.now()
    const step = () => {
      try {
        const t = player?.tick(performance.now() - began)
        if (!t) return
        sendAll(t.messages)
        if (t.waitMs === null) stopListening()
        else timer = setTimeout(step, t.waitMs)
      } catch (e) {
        stopListening()
        fail(e)
      }
    }
    try {
      sendAll(musicMidiSetup(instrument))
    } catch (e) {
      stopListening()
      return fail(e)
    }
    timer = setTimeout(step, 100)
  }
  h.onCommand(ID.listen, () => {
    if (player) return stopListening()
    if (opening) return
    const settings = structuredClone(params)
    const instrument = parseInstrument(String(h.value(ID.instrument)))
    h.setValue(ID.instrument, String(instrument))
    opening = true
    ctx.midi
      .open()
      .then((out) => {
        if (!h.closed) startListening(out, settings, instrument)
        return out
      })
      .catch(fail)
      .finally(() => {
        opening = false
      })
  })

  h.onCommand(ID.ok, () => {
    if (!canRun) return
    const voice = ctx.targetAudio()
    const error = musicRunError(params, ctx.sampleRate, voice[0]?.length ?? 0, musicBase(params, voice, ctx.sampleRate))
    if (error) return ctx.status(error)
    const chain = musicSteps(params)
    h.close('close')
    ctx.run(chain, 'Music')
  })

  h.onClose(() => {
    stopListening()
    remembered = {
      title,
      params: structuredClone(params),
      saved,
      instrument: parseInstrument(String(h.value(ID.instrument))),
    }
    void saveSong()
      .then(() => {
        remembered.saved = saved
        return saved
      })
      .catch(fail)
  })

  showSong()
  void refreshSongs().catch(fail)
  return h
}
