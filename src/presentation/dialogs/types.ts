// The contract between the effect dialog registry and the dialog modules.

import type { MidiAccess } from '../../application/ports.ts'
import type { WaveSource } from '../../application/session.ts'
import type { Bits, Channels } from '../../domain/audio.ts'
import type { MultiStep } from '../../domain/multi.ts'
import type { EffectId, EffectStep } from '../../domain/settings.ts'
import type { DialogHandle } from '../dialog.ts'
import type { PreviewPort } from './preview.ts'

/** The settings type of one effect. */
export type ParamsOf<E extends EffectId> = Extract<EffectStep, { effect: E }>['params']

export interface PresetItem<P> {
  id: string
  name: string
  /** Built-in presets can't be deleted. */
  builtIn: boolean
  params: P
}

/** Saved presets for the dialogs. `main.ts` builds it from the preset library. */
export interface PresetStore {
  /** Built-ins first, then the user's. */
  list<E extends EffectId>(effect: E): Promise<PresetItem<ParamsOf<E>>[]>
  /** Saves under `name`. A user preset with that name is replaced. */
  save<E extends EffectId>(effect: E, name: string, params: ParamsOf<E>): Promise<PresetItem<ParamsOf<E>>>
  remove(id: string): Promise<void>
}

/** What `main.ts` gives every dialog. */
export interface EffectDialogBase {
  /** Sample rate of the open file, in Hz. */
  sampleRate: number
  /** Channels in the open file: 1 or 2. */
  channels: number
  /** Sample size of the open file. */
  bits: Bits
  /** Length of the selection in samples, or of the whole file when nothing is selected. 0 with no audio. */
  selectionSamples: number
  /** There's audio to process and nothing else is processing, so OK can run. */
  canRun: boolean
  /** A file is open and nothing else is processing, so a generator's OK can run. */
  canGenerate: boolean
  /** Something is selected. */
  hasSelection: boolean
  /** A copy of every channel over the selection, or the whole file when nothing is selected. */
  targetAudio: () => Channels
  /** The first frame of `targetAudio` in the file. */
  targetStart: number
  /** Puts the cursor at a frame, drops the selection and scrolls it into view. */
  goTo: (frame: number) => void
  /**
   * Replaces the edited channels of the open file, whole, with fn's output of the same length, as one undo step,
   * while the dialog stays open. fn gets copies.
   */
  rewrite: (fn: (channels: Float32Array[]) => Float32Array[]) => void
  presets: PresetStore
  /** Runs the steps on the selection, or the whole file. Call it after closing the dialog. */
  run: (steps: readonly EffectStep[], label: string) => void
  /** Shows a message in the status bar. */
  status: (message: string) => void
  /** Renders and plays Preview. */
  preview: PreviewPort
  /**
   * Asks the user for a file of the `accept` types and reads it. Null when they cancel. Rejects when it is larger
   * than `maxBytes`, before reading it.
   */
  openFile: (accept: string, maxBytes: number) => Promise<PickedFile | null>
  /** Saves bytes as a file named `name`, of media type `type`. */
  saveFile: (name: string, bytes: Uint8Array, type: string) => void
  /** Runs and previews the multitrack effects on whole files. */
  multi: MultiPort
  /** The browser's MIDI outputs, for Music's Listen button. */
  midi: MidiAccess
}

/** The multitrack effects' view of the files. `main.ts` builds it from the session and the transport. */
export interface MultiPort {
  /** Every file, the open one in its current format. */
  sources: () => WaveSource[]
  /** The open file's id, or null. */
  openId: string | null
  /** Runs the step on the sources and saves each output wave as a new file named from `outputNames`. Call it after closing the dialog. */
  run: (step: MultiStep, sourceIds: readonly string[], outputNames: readonly string[], label: string) => void
  /** Every output wave over the first seconds of the sources, for Preview. Null when there's nothing to play. */
  preview: (step: MultiStep, sourceIds: readonly string[]) => Promise<Channels[] | null>
  /** The source at `index`, dry, matched to the others, for Bypass. */
  dry: (sourceIds: readonly string[], index: number) => Promise<Channels | null>
  /** Plays channels in a loop at `sampleRate`, in place of a preview already playing. */
  play: (channels: Channels, sampleRate: number) => void
  /** Stops the preview playing, and the one still rendering. */
  stop: () => void
}

/** A file the user picked. */
export interface PickedFile {
  name: string
  bytes: Uint8Array
}

/** What a dialog opener gets: the base plus the effect's names and keys. */
export interface EffectDialogContext extends EffectDialogBase {
  /** The effect's name in the effect list, such as "FFT Filter". */
  name: string
  /** The main dialog's key in `dialogs`, such as "filter/500". */
  key: string
  /** Every dialog key of the effect, main dialog first: its pages and sub-dialogs. */
  keys: readonly string[]
}

/** Opens one effect's dialog and returns its handle. */
export type EffectDialogOpener = (ctx: EffectDialogContext) => DialogHandle
