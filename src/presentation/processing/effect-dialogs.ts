// Opens the effect dialogs and the Generate Silence dialog, and wires them to the session: the preset library, Preview,
// the multitrack port, and runs that script steps wait for. main.ts builds it with the session and the callbacks that
// reach the rest of the page.

import { canGenerate, canRunEffects } from '../../application/actions.ts'
import type { PresetLibrary } from '../../application/presets.ts'
import { isAbortError } from '../../application/ports.ts'
import type { Session } from '../../application/session.ts'
import type { Channels } from '../../domain/audio.ts'
import type { Editor } from '../../domain/editor.ts'
import { errorText } from '../../domain/error-text.ts'
import type { Preset } from '../../domain/presets.ts'
import type { EffectStep } from '../../domain/settings.ts'
import type { DialogHandle } from '../dialog.ts'
import type { PreviewPort } from '../dialogs/preview.ts'
import type { openEffect } from '../dialogs/registry.ts'
import type { EffectDialogBase, MultiPort, PresetStore } from '../dialogs/types.ts'
import type { Processing } from './processing.ts'
import type { openSilence } from '../edit-dialogs/silence-dialog.ts'

export interface EffectDialogsDeps {
  session: Pick<
    Session,
    | 'preview'
    | 'previewMulti'
    | 'previewSource'
    | 'cancelPreview'
    | 'waveSources'
    | 'openId'
    | 'actionState'
    | 'targetAudio'
  >
  editor: Pick<Editor, 'format' | 'selection' | 'length' | 'target' | 'setCursor' | 'rewrite'>
  library: Pick<PresetLibrary, 'presets' | 'savePreset' | 'deletePreset'>
  /** The busy cursor wrapper from `createBusy`. */
  busy: <T>(work: () => Promise<T>) => Promise<T>
  processing: Pick<Processing, 'run' | 'runMulti'>
  openEffect: typeof openEffect
  openSilence: typeof openSilence
  stopPlayback: () => void
  playPreview: (channels: Channels, sampleRate: number) => Promise<void>
  stopPreview: () => void
  closeMenus: () => void
  revealCursor: () => void
  render: () => void
  setStatus: (text: string) => void
  pickFile: EffectDialogBase['openFile']
  saveFile: EffectDialogBase['saveFile']
  midi: EffectDialogBase['midi']
  /** Hands a started run to the script that opened the dialog, which waits for it. */
  watchRan: (done: Promise<boolean>) => void
  /** Tells the script that a dialog changed the wave. */
  watchChanged: () => void
}

export interface EffectDialogs {
  /** Opens an effect's dialog, closing the one open. Null when the effect has no dialog. */
  openEffect: (name: string) => DialogHandle | null
  /** Opens Generate Silence. */
  openSilence: () => DialogHandle
}

// Preview plays at most this much of the selection, looped.
const PREVIEW_SECONDS = 30

export function createEffectDialogs(deps: EffectDialogsDeps): EffectDialogs {
  const { session, editor, library, busy, processing, setStatus } = deps

  // The dialog's saved presets, from the preset library.
  const presetStore: PresetStore = {
    async list(effect) {
      const all = await library.presets(effect)
      return all.map((p) => ({ id: p.id, name: p.name, builtIn: p.builtIn, params: p.params })) as never
    },
    async save(effect, name, params) {
      const saved = await library.savePreset({ effect, name, params } as Preset)
      return { id: saved.id, name: saved.name, builtIn: false, params: saved.params } as never
    },
    remove: (id) => library.deletePreset(id),
  }

  const previewPort: PreviewPort = {
    render: (steps) =>
      busy(() => session.preview(steps, PREVIEW_SECONDS)).catch((e: unknown) => {
        if (isAbortError(e)) return null
        setStatus(`Preview failed: ${errorText(e)}`)
        return null
      }),
    play: (channels) =>
      void deps.playPreview(channels, editor.format.sampleRate).catch((e: unknown) => setStatus(errorText(e))),
    stop: () => {
      session.cancelPreview()
      deps.stopPreview()
    },
  }

  const multiPort = (): MultiPort => ({
    sources: () => session.waveSources(),
    openId: session.openId,
    run: (step, ids, names, label) => {
      const done = processing.runMulti(step, ids, names, label)
      deps.watchRan(done)
    },
    preview: (step, ids) =>
      busy(() => session.previewMulti(step, ids, PREVIEW_SECONDS)).catch((e: unknown) => {
        if (!isAbortError(e)) setStatus(`Preview failed: ${errorText(e)}`)
        return null
      }),
    dry: (ids, index) =>
      session.previewSource(ids, index, PREVIEW_SECONDS).catch((e: unknown) => {
        setStatus(`Preview failed: ${errorText(e)}`)
        return null
      }),
    play: (channels, sampleRate) =>
      void deps.playPreview(channels, sampleRate).catch((e: unknown) => setStatus(errorText(e))),
    stop: () => {
      session.cancelPreview()
      deps.stopPreview()
    },
  })

  // A script step that opened a dialog waits for the effect the dialog starts.
  function watchedRun(steps: readonly EffectStep[], label: string) {
    const done = processing.run(steps, label)
    deps.watchRan(done)
  }

  function openSilenceDialog(): DialogHandle {
    return deps.openSilence({ canGenerate: canGenerate(session.actionState()), run: watchedRun })
  }

  // Every effect with a dialog opens it here.
  let effectDialog: DialogHandle | null = null
  function openEffectDialog(name: string): DialogHandle | null {
    deps.closeMenus()
    effectDialog?.close()
    effectDialog = deps.openEffect(name, {
      sampleRate: editor.format.sampleRate,
      channels: editor.format.channels,
      bits: editor.format.bits,
      selectionSamples: editor.selection ? editor.selection.end - editor.selection.start : editor.length,
      canRun: canRunEffects(session.actionState()),
      canGenerate: canGenerate(session.actionState()),
      hasSelection: !!editor.selection,
      targetAudio: () => session.targetAudio(),
      targetStart: editor.target().start,
      goTo: (frame) => {
        editor.setCursor(frame)
        deps.revealCursor()
        deps.render()
      },
      rewrite: (fn) => {
        if (!canRunEffects(session.actionState())) return
        deps.stopPlayback()
        editor.rewrite(fn)
        deps.watchChanged()
        deps.render()
      },
      presets: presetStore,
      run: watchedRun,
      status: setStatus,
      preview: previewPort,
      openFile: deps.pickFile,
      saveFile: deps.saveFile,
      multi: multiPort(),
      midi: deps.midi,
    })
    return effectDialog
  }

  return { openEffect: openEffectDialog, openSilence: openSilenceDialog }
}
