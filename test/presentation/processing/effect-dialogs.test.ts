import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ActionState } from '../../../src/application/actions.ts'
import type { PresetEntry, PresetLibrary, StoredPreset } from '../../../src/application/presets.ts'
import type { Editor } from '../../../src/domain/editor.ts'
import type { EffectStep } from '../../../src/domain/settings.ts'
import type { MultiStep } from '../../../src/domain/multi.ts'
import type { DialogHandle } from '../../../src/presentation/dialog.ts'
import type { EffectDialogBase } from '../../../src/presentation/dialogs/types.ts'
import type { openEffect } from '../../../src/presentation/dialogs/registry.ts'
import { createEffectDialogs, type EffectDialogsDeps } from '../../../src/presentation/processing/effect-dialogs.ts'
import type { openSilence } from '../../../src/presentation/edit-dialogs/silence-dialog.ts'

type SilenceOptions = Parameters<typeof openSilence>[0]

interface Fakes {
  state?: Partial<ActionState>
  selection?: { start: number; end: number } | null
  length?: number
  previewError?: unknown
  multiPreviewError?: unknown
  dryError?: unknown
  playError?: unknown
}

const abortError = Object.assign(new Error('aborted'), { name: 'AbortError' })
const effectStep = { effect: 'amplify', params: {} } as unknown as EffectStep
const multiStep = { effect: 'vocoder', params: {} } as unknown as MultiStep

function setup(f: Fakes = {}) {
  const log: string[] = []
  const status: string[] = []
  const bases: EffectDialogBase[] = []
  const silences: SilenceOptions[] = []
  const closed: string[] = []
  const watched: Promise<boolean>[] = []
  const state: ActionState = {
    busy: false,
    recording: false,
    hasAudio: true,
    hasSelection: false,
    fileOpen: true,
    hasClipboard: false,
    canUndo: false,
    canRedo: false,
    stereo: false,
    ...f.state,
  }
  let count = 0
  const deps: EffectDialogsDeps = {
    session: {
      openId: 'file-1',
      actionState: () => state,
      targetAudio: () => ({ channels: [], sampleRate: 48000 }) as never,
      waveSources: () => [],
      cancelPreview: () => void log.push('cancelPreview'),
      preview: async (_steps: readonly EffectStep[], seconds: number) => {
        log.push(`preview ${seconds}`)
        if (f.previewError) throw f.previewError
        return [new Float32Array(1)]
      },
      previewMulti: async (_step: MultiStep, _ids: readonly string[], seconds: number) => {
        log.push(`previewMulti ${seconds}`)
        if (f.multiPreviewError) throw f.multiPreviewError
        return [[new Float32Array(1)]]
      },
      previewSource: async (_ids: readonly string[], index: number, seconds: number) => {
        log.push(`previewSource ${index} ${seconds}`)
        if (f.dryError) throw f.dryError
        return [new Float32Array(1)]
      },
    },
    editor: {
      format: { sampleRate: 44100, channels: 2, bits: 16 },
      selection: f.selection ?? null,
      length: f.length ?? 1000,
      target: () => ({ start: 7, end: 9 }),
      setCursor: (frame: number) => void log.push(`cursor ${frame}`),
      rewrite: (_fn: Parameters<Editor['rewrite']>[0]) => {
        log.push('rewrite')
        return true
      },
    },
    library: {
      presets: async () => [
        { id: 'a', name: 'A', builtIn: true, params: { x: 1 }, effect: 'amplify' } as unknown as PresetEntry,
        { id: 'b', name: 'B', builtIn: false, params: { x: 2 }, effect: 'amplify' } as unknown as PresetEntry,
      ],
      savePreset: async (p: Parameters<PresetLibrary['savePreset']>[0]): Promise<StoredPreset> => ({ ...p, id: 'new' }),
      deletePreset: async (id: string) => void log.push(`delete ${id}`),
    },
    busy: async <T>(work: () => Promise<T>) => {
      log.push('busy')
      return work()
    },
    processing: {
      run: async (_steps: readonly EffectStep[], label: string) => {
        log.push(`run ${label}`)
        return true
      },
      runMulti: async (_step: MultiStep, _ids: readonly string[], _names: readonly string[], label: string) => {
        log.push(`runMulti ${label}`)
        return true
      },
    },
    openEffect: ((name: string, base: EffectDialogBase) => {
      log.push(`openEffect ${name}`)
      bases.push(base)
      if (name === 'None') return null
      const id = `dialog-${++count}`
      return { close: () => void closed.push(id) } as unknown as DialogHandle
    }) as typeof openEffect,
    openSilence: ((o: SilenceOptions) => {
      silences.push(o)
      return { close: () => {} } as unknown as DialogHandle
    }) as typeof openSilence,
    stopPlayback: () => void log.push('stopPlayback'),
    playPreview: async (_channels, sampleRate) => {
      log.push(`playPreview ${sampleRate}`)
      if (f.playError) throw f.playError
    },
    stopPreview: () => void log.push('stopPreview'),
    closeMenus: () => void log.push('closeMenus'),
    revealCursor: () => void log.push('reveal'),
    render: () => void log.push('render'),
    setStatus: (t: string) => void status.push(t),
    pickFile: async () => null,
    saveFile: () => {},
    midi: { outputs: async () => [] } as never,
    watchRan: (done: Promise<boolean>) => void watched.push(done),
    watchChanged: () => void log.push('watchChanged'),
  }
  const dialogs = createEffectDialogs(deps)
  dialogs.openEffect('Amplify')
  const base = bases[0]!
  return { dialogs, deps, log, status, bases, silences, closed, watched, base }
}

test('openEffect closes menus and the previous dialog, and passes the format', () => {
  const s = setup()
  assert.deepEqual(s.log.slice(0, 2), ['closeMenus', 'openEffect Amplify'])
  assert.deepEqual(s.closed, [])
  const handle = s.dialogs.openEffect('Reverb')
  assert.deepEqual(s.closed, ['dialog-1'])
  assert.ok(handle)
  assert.equal(s.base.sampleRate, 44100)
  assert.equal(s.base.channels, 2)
  assert.equal(s.base.bits, 16)
  assert.equal(s.base.targetStart, 7)
})

test('openEffect passes a null handle through', () => {
  const s = setup()
  assert.equal(s.dialogs.openEffect('None'), null)
})

test('selectionSamples is the selection length, or the file length with no selection', () => {
  const none = setup({ length: 1234 })
  assert.equal(none.base.selectionSamples, 1234)
  assert.equal(none.base.hasSelection, false)
  const some = setup({ selection: { start: 10, end: 60 } })
  assert.equal(some.base.selectionSamples, 50)
  assert.equal(some.base.hasSelection, true)
})

test('canRun and canGenerate follow the action state', () => {
  const ok = setup()
  assert.equal(ok.base.canRun, true)
  assert.equal(ok.base.canGenerate, true)
  const closed = setup({ state: { fileOpen: false, hasAudio: false } })
  assert.equal(closed.base.canRun, false)
  assert.equal(closed.base.canGenerate, false)
})

test('goTo sets the cursor, reveals it and renders', () => {
  const s = setup()
  s.base.goTo(42)
  assert.deepEqual(s.log.slice(-3), ['cursor 42', 'reveal', 'render'])
})

test('rewrite does nothing when effects cannot run', () => {
  const s = setup({ state: { hasAudio: false } })
  s.base.rewrite((c) => c)
  assert.ok(!s.log.includes('rewrite'))
  assert.ok(!s.log.includes('watchChanged'))
})

test('rewrite stops playback, rewrites, tells the script and renders', () => {
  const s = setup()
  const before = s.log.length
  s.base.rewrite((c) => c)
  assert.deepEqual(s.log.slice(before), ['stopPlayback', 'rewrite', 'watchChanged', 'render'])
})

test('run hands the processing promise to the script watch', async () => {
  const s = setup()
  s.base.run([effectStep], 'Amplify')
  assert.ok(s.log.includes('run Amplify'))
  assert.equal(s.watched.length, 1)
  assert.equal(await s.watched[0], true)
})

test('multi.run hands the multi-input promise to the script watch', async () => {
  const s = setup()
  s.base.multi.run(multiStep, ['a'], ['out'], 'Vocoder')
  assert.ok(s.log.includes('runMulti Vocoder'))
  assert.equal(await s.watched[0], true)
})

test('openEffect reads the open file and the format when the dialog opens, not when built', () => {
  const s = setup()
  assert.equal(s.base.multi.openId, 'file-1')
  assert.deepEqual(s.base.multi.sources(), [])
  ;(s.deps.session as { openId: string | null }).openId = 'file-2'
  ;(s.deps.editor as { format: unknown }).format = { sampleRate: 22050, channels: 1, bits: 32 }
  s.dialogs.openEffect('Vocoder')
  assert.equal(s.bases[1]!.multi.openId, 'file-2')
  assert.equal(s.bases[1]!.sampleRate, 22050)
})

test('presets list maps entries, save is never built-in, remove deletes', async () => {
  const s = setup()
  assert.deepEqual(await s.base.presets.list('amplify'), [
    { id: 'a', name: 'A', builtIn: true, params: { x: 1 } },
    { id: 'b', name: 'B', builtIn: false, params: { x: 2 } },
  ])
  const saved = await s.base.presets.save('amplify', 'Mine', { x: 3 } as never)
  assert.deepEqual(saved, { id: 'new', name: 'Mine', builtIn: false, params: { x: 3 } })
  await s.base.presets.remove('b')
  assert.ok(s.log.includes('delete b'))
})

test('preview.render plays 30 seconds under the busy cursor', async () => {
  const s = setup()
  assert.ok(await s.base.preview.render([effectStep]))
  assert.deepEqual(s.log.slice(-2), ['busy', 'preview 30'])
})

test('preview.render returns null on abort without a status', async () => {
  const s = setup({ previewError: abortError })
  assert.equal(await s.base.preview.render([effectStep]), null)
  assert.deepEqual(s.status, [])
})

test('preview.render reports other errors', async () => {
  const s = setup({ previewError: new Error('boom') })
  assert.equal(await s.base.preview.render([effectStep]), null)
  assert.deepEqual(s.status, ['Preview failed: boom'])
})

test('preview.play uses the file rate and reports a rejection', async () => {
  const s = setup({ playError: new Error('no audio') })
  s.base.preview.play([new Float32Array(1)])
  await new Promise((r) => setImmediate(r))
  assert.ok(s.log.includes('playPreview 44100'))
  assert.deepEqual(s.status, ['no audio'])
})

test('preview.stop cancels the session preview and stops the transport preview', () => {
  const s = setup()
  s.base.preview.stop()
  assert.deepEqual(s.log.slice(-2), ['cancelPreview', 'stopPreview'])
})

test('multi.preview stays quiet on abort and reports other errors', async () => {
  const quiet = setup({ multiPreviewError: abortError })
  assert.equal(await quiet.base.multi.preview(multiStep, ['a']), null)
  assert.deepEqual(quiet.status, [])
  const loud = setup({ multiPreviewError: new Error('bad') })
  assert.equal(await loud.base.multi.preview(multiStep, ['a']), null)
  assert.deepEqual(loud.status, ['Preview failed: bad'])
  const ok = setup()
  assert.ok(await ok.base.multi.preview(multiStep, ['a']))
  assert.ok(ok.log.includes('previewMulti 30'))
})

test('multi.dry reports every error, abort included', async () => {
  const s = setup({ dryError: abortError })
  assert.equal(await s.base.multi.dry(['a'], 1), null)
  assert.deepEqual(s.status, ['Preview failed: aborted'])
  const ok = setup()
  assert.ok(await ok.base.multi.dry(['a'], 1))
  assert.ok(ok.log.includes('previewSource 1 30'))
})

test('multi.play uses the given rate and reports a rejection; stop cancels both', async () => {
  const s = setup({ playError: new Error('no audio') })
  s.base.multi.play([new Float32Array(1)], 22050)
  await new Promise((r) => setImmediate(r))
  assert.ok(s.log.includes('playPreview 22050'))
  assert.deepEqual(s.status, ['no audio'])
  s.base.multi.stop()
  assert.deepEqual(s.log.slice(-2), ['cancelPreview', 'stopPreview'])
})

test('openSilence passes canGenerate and the watched run', async () => {
  const s = setup({ state: { fileOpen: false } })
  s.dialogs.openSilence()
  const opts = s.silences[0]!
  assert.equal(opts.canGenerate, false)
  opts.run([effectStep], 'Silence')
  assert.ok(s.log.includes('run Silence'))
  assert.equal(await s.watched[0], true)
})
