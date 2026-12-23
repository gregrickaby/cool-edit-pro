import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createMultitrackActions,
  type MultitrackActionsDeps,
} from '../../../src/presentation/multitrack/multitrack-actions.ts'

interface Fakes {
  crossfade?: boolean
  bounce?: boolean
  emptyTrack?: number
  mixDown?: unknown
  mixDownThrows?: boolean
  volumeShown?: boolean
  armed?: number
  insertOk?: boolean
  undoOk?: boolean
  opened?: unknown
  created?: unknown
  selected?: unknown[]
  openFails?: boolean
  saved?: unknown
  sources?: string[]
  files?: string[]
  confirm?: boolean
  removeFails?: string
  noBlocks?: boolean
  /** Stands in for the mix, in the mixdowns and the bounce. */
  mix?: (signal: AbortSignal) => Promise<unknown>
  /** Stands in for the background mix of the effects racks. */
  trackFx?: () => Promise<void>
}

function setup(f: Fakes = {}) {
  const log: string[] = []
  const openFile = { id: 'a', name: 'Take 1' }
  const inserted: { track: number; cursor: number }[] = []
  const dialogs: { sampleRate: number; blockFrames: number; apply: (times: number, spacing?: number) => void }[] = []
  const status: string[] = []
  const processing = { opened: [] as string[], closed: false, cancel: () => {} }
  const made: string[] = []
  const deps = {
    multitrack: {
      selected: f.selected ?? [{ length: 100 }],
      session: { sampleRate: 48000, tracks: [{ blocks: (f.sources ?? []).map((source) => ({ source })) }] },
      crossfade: () => f.crossfade ?? true,
      loopDuplicate: () => true,
      undo: () => f.undoOk ?? true,
      close: () => void log.push('close'),
      hasBlocks: () => !f.noBlocks,
      mixDown: async (_o: unknown, _run: unknown, signal: AbortSignal) => {
        if (f.mixDownThrows) throw new Error('too big')
        if (f.mix) return f.mix(signal)
        return 'mixDown' in f ? f.mixDown : { name: 'audio' }
      },
      bounce: async (_o: unknown, _run: unknown, signal: AbortSignal) => {
        if (f.mix) await f.mix(signal)
        return f.bounce ?? true
      },
      emptyTrack: () => f.emptyTrack ?? 0,
      insert() {
        inserted.push({ track: this.currentTrack, cursor: this.cursor })
        return f.insertOk ?? true
      },
      record: () => Array.from({ length: f.armed ?? 1 }, () => ({})),
      currentTrack: 0,
      cursor: 0,
    },
    session: {
      get openFile() {
        return openFile
      },
      get files() {
        return (f.files ?? []).map((id) => ({ id, name: id.toUpperCase() }))
      },
      create: async () => {
        made.push('file')
        return { name: 'Mixdown 1' }
      },
      finishRecording: async () => f.created ?? { kind: 'created' },
    },
    sessionDisk: {
      open: async () => f.opened ?? { kind: 'cancelled' },
      save: async () => f.saved ?? { kind: 'cancelled' },
    },
    editAudio: () => ({}),
    volumeEnvelopesShown: () => f.volumeShown ?? false,
    showVolumeEnvelopes: () => void log.push('envelopes'),
    stopPlayback: () => void log.push('stop'),
    renderTrackFx: async () => {
      log.push('fx')
      await f.trackFx?.()
    },
    runMix: async () => ({}),
    busy: async <T>(work: () => Promise<T>) => work(),
    openProcessing: (title: string, cancel: () => void) => {
      processing.opened.push(title)
      processing.closed = false
      processing.cancel = cancel
      return { progress: () => {}, close: () => void (processing.closed = true) }
    },
    render: () => void log.push('render'),
    updateButtons: () => void log.push('buttons'),
    updateTrackControls: () => void log.push('controls'),
    scheduleSave: () => void log.push('save'),
    fileOpened: () => void log.push('opened'),
    showMultitrack: (on: boolean) => void log.push(`view:${on}`),
    downloadMixdown: () => void log.push('download'),
    openLoopDuplicateDialog: (o: (typeof dialogs)[number]) => void dialogs.push(o),
    setStatus: (t: string) => void status.push(t),
    confirmCloseWaves: (names: string[]) => {
      log.push(`confirm:${names.join(',')}`)
      return f.confirm ?? true
    },
    removeFile: async (id: string) => {
      log.push(`remove:${id}`)
      if (f.removeFails === id) throw new Error('quota')
      if (openFile.id === id) openFile.id = ''
      const i = f.files?.indexOf(id) ?? -1
      if (i >= 0) f.files!.splice(i, 1)
    },
    openFileById: async (id: string) => {
      log.push(`open:${id}`)
      if (!f.openFails) openFile.id = id
    },
  } as unknown as MultitrackActionsDeps
  const actions = createMultitrackActions(deps)
  return { actions, log, status, dialogs, inserted, processing, made, multitrack: deps.multitrack }
}

test('editBlocks redraws and saves, unless the edit returns false', () => {
  const a = setup()
  a.actions.editBlocks(() => true)
  a.actions.editBlocks(() => {})
  assert.deepEqual(a.log, ['render', 'buttons', 'save', 'render', 'buttons', 'save'])
  const b = setup()
  b.actions.editBlocks(() => false)
  assert.deepEqual(b.log, [])
})

test('crossfade shows the volume envelopes once, and not when it did nothing', () => {
  const a = setup()
  a.actions.crossfadeBlocks('linear')
  assert.equal(a.log.filter((l) => l === 'envelopes').length, 1)
  const b = setup({ volumeShown: true })
  b.actions.crossfadeBlocks('linear')
  assert.ok(!b.log.includes('envelopes'))
  const c = setup({ crossfade: false })
  c.actions.crossfadeBlocks('linear')
  assert.deepEqual(c.log, [])
})

test('undo with nothing to undo does nothing', () => {
  const t = setup({ undoOk: false })
  t.actions.undo()
  assert.deepEqual(t.log, [])
})

test('close stops playback before it empties the session', () => {
  const t = setup()
  t.actions.close()
  assert.deepEqual(t.log, ['stop', 'close', 'controls', 'render', 'buttons', 'save'])
})

test('openSession does nothing when cancelled, and reports missing waves', async () => {
  const a = setup()
  await a.actions.openSession()
  assert.deepEqual(a.status, [])
  const b = setup({ opened: { kind: 'opened', name: 'a.ses', missing: ['x.wav', 'y.wav'], folder: true } })
  await b.actions.openSession()
  assert.deepEqual(b.log, ['stop', 'controls', 'render', 'buttons', 'save'])
  assert.deepEqual(b.status, ['Missing: x.wav, y.wav'])
  const c = setup({ opened: { kind: 'opened', name: 'a.ses', missing: [], folder: true } })
  await c.actions.openSession()
  assert.deepEqual(c.status, ['Opened a.ses'])
})

test('mixDownToFile waits for the background mix, then opens the new file in the Edit View', async () => {
  const t = setup()
  await t.actions.mixDownToFile({})
  assert.deepEqual(t.log, ['stop', 'fx', 'opened', 'view:false'])
  assert.deepEqual(t.status, ['Mix down…', 'Created “Mixdown 1”.'])
})

test('mixDownToFile with an empty session makes no file', async () => {
  const t = setup({ mixDown: null })
  await t.actions.mixDownToFile({})
  assert.deepEqual(t.status, ['Mix down…'])
})

test('a mixdown that throws is reported, not raised', async () => {
  const t = setup({ mixDownThrows: true })
  await t.actions.mixDownToFile({})
  await t.actions.saveMixdown()
  assert.deepEqual(t.status, ['Mix down…', 'Mix down failed: too big', 'Mix down…', 'Mix down failed: too big'])
})

test('bounce says why it made nothing', async () => {
  const none = setup({ bounce: false, emptyTrack: -1 })
  await none.actions.bounceToEmptyTrack({})
  assert.deepEqual(none.status, ['No empty track to mix down to.'])
  const empty = setup({ bounce: false })
  await empty.actions.bounceToEmptyTrack({})
  assert.deepEqual(empty.status, ['Mix down…', 'Nothing to mix down.'])
  assert.ok(!empty.log.includes('save'))
})

test('saveMixdown downloads the mix', async () => {
  const t = setup()
  await t.actions.saveMixdown()
  assert.deepEqual(t.log, ['stop', 'fx', 'download'])
})

test('a take with no armed track is saved and reported', async () => {
  const t = setup({ armed: 0 })
  await t.actions.recordedIntoTracks([])
  assert.deepEqual(t.status, ['Saved “Take 1”. No track is armed.'])
  assert.ok(!t.log.includes('save'))
})

test('a take is placed on the armed tracks', async () => {
  const t = setup()
  await t.actions.recordedIntoTracks([])
  assert.deepEqual(t.status, ['Recorded “Take 1” into the armed tracks.'])
  assert.ok(t.log.includes('buttons'), 'Undo turns on')
})

test('a recording that was not created places nothing', async () => {
  const t = setup({ created: { kind: 'cancelled' } })
  await t.actions.recordedIntoTracks([])
  assert.deepEqual(t.log, [])
})

test('insertOpenFile reports a full session, and otherwise shows the Multitrack View', () => {
  const full = setup({ insertOk: false })
  full.actions.insertOpenFile()
  assert.deepEqual(full.status, ['No track has room for this file.'])
  const ok = setup()
  ok.actions.insertOpenFile()
  assert.deepEqual(ok.log, ['save', 'view:true'])
})

test('insertFileAt opens the dropped file, then inserts it on that track at that time', async () => {
  const t = setup()
  await t.actions.insertFileAt('b', 3, 4800)
  assert.deepEqual(t.inserted, [{ track: 3, cursor: 4800 }])
  assert.deepEqual(t.log, ['open:b', 'save', 'view:true'])
})

test('insertFileAt leaves the open file loaded when it is the one dropped, so its undo stays', async () => {
  const t = setup()
  await t.actions.insertFileAt('a', 1, 10)
  assert.deepEqual(t.inserted, [{ track: 1, cursor: 10 }])
  assert.deepEqual(t.log, ['save', 'view:true'])
})

test('insertFileAt puts the cursor and current track back when no track has room', async () => {
  const t = setup({ insertOk: false })
  await t.actions.insertFileAt('a', 3, 4800)
  assert.equal(t.multitrack.currentTrack, 0)
  assert.equal(t.multitrack.cursor, 0)
  assert.deepEqual(t.status, ['No track has room for this file.'])
})

test('insertFileAt inserts nothing when the dropped file fails to open', async () => {
  const t = setup({ openFails: true })
  await t.actions.insertFileAt('b', 3, 4800)
  assert.deepEqual(t.inserted, [])
  assert.deepEqual(t.log, ['open:b'])
})

test('openLoopDuplicate does nothing without a selected block', () => {
  const t = setup({ selected: [] })
  t.actions.openLoopDuplicate()
  assert.deepEqual(t.dialogs, [])
})

test('openLoopDuplicate passes the first block, and its apply goes through editBlocks', () => {
  const t = setup()
  t.actions.openLoopDuplicate()
  assert.equal(t.dialogs.length, 1)
  assert.equal(t.dialogs[0]?.sampleRate, 48000)
  assert.equal(t.dialogs[0]?.blockFrames, 100)
  t.dialogs[0]?.apply(2)
  assert.deepEqual(t.log, ['render', 'buttons', 'save'])
})

test('saveSession keeps the new name in the autosave and shows it in the title', async () => {
  const t = setup({ saved: { kind: 'written', name: 'Mix.ses', folder: 'Songs', waves: 1 } })
  await t.actions.saveSession()
  assert.deepEqual(t.log, ['save', 'buttons'])
  const c = setup()
  await c.actions.saveSession()
  assert.deepEqual(c.log, [])
})

test('closeWithWaves asks once, closes the session, then removes the files its blocks read', async () => {
  const t = setup({ sources: ['b', 'c', 'c#2', 'gone'], files: ['a', 'b', 'c', 'd'] })
  await t.actions.closeWithWaves()
  assert.deepEqual(t.log, [
    'confirm:B,C',
    'stop',
    'close',
    'controls',
    'render',
    'buttons',
    'save',
    'remove:b',
    'remove:c',
    'render',
    'buttons',
  ])
})

test('closeWithWaves does nothing when the prompt is cancelled', async () => {
  const t = setup({ sources: ['b'], files: ['b'], confirm: false })
  await t.actions.closeWithWaves()
  assert.deepEqual(t.log, ['confirm:B'])
})

test('closeWithWaves without session files in the Files tab just closes the session', async () => {
  const t = setup({ sources: ['gone'], files: ['a'] })
  await t.actions.closeWithWaves()
  assert.deepEqual(t.log, ['stop', 'close', 'controls', 'render', 'buttons', 'save'])
})

test('closeWithWaves opens the first file left when it removed the open one', async () => {
  const t = setup({ sources: ['a'], files: ['a', 'd'] })
  await t.actions.closeWithWaves()
  assert.deepEqual(t.log.slice(-4), ['remove:a', 'open:d', 'render', 'buttons'])
})

test('closeWithWaves finds a file by a later copy key, and skips files no block reads', async () => {
  const t = setup({ sources: ['b#2'], files: ['a', 'b'] })
  await t.actions.closeWithWaves()
  assert.ok(t.log.includes('confirm:B'))
  assert.ok(!t.log.includes('remove:a'))
})

test('closeWithWaves goes on past a file it fails to remove, names it, and still redraws', async () => {
  const t = setup({ sources: ['b', 'c'], files: ['b', 'c'], removeFails: 'b' })
  await t.actions.closeWithWaves()
  assert.deepEqual(t.log.slice(-4), ['remove:b', 'remove:c', 'render', 'buttons'])
  assert.deepEqual(t.status, ["Couldn't remove B: quota"])
})

/** A mix or render that never ends by itself: a mix rejects when its signal aborts. */
const stuck = (signal?: AbortSignal) =>
  new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)))

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

const commands = {
  'Mix Down to File': (a: ReturnType<typeof setup>) => a.actions.mixDownToFile({}),
  'the bounce': (a: ReturnType<typeof setup>) => a.actions.bounceToEmptyTrack({}),
  'Save Mixdown As': (a: ReturnType<typeof setup>) => a.actions.saveMixdown(),
}

for (const [name, command] of Object.entries(commands)) {
  test(`Cancel during ${name} closes the dialog at once and makes nothing`, async () => {
    const t = setup({ mix: stuck })
    const running = command(t)
    await tick()
    assert.deepEqual(t.processing.opened, ['Mix Down'])
    t.processing.cancel()
    assert.equal(t.processing.closed, true)
    assert.deepEqual(t.status, ['Mix down…', 'Mix down cancelled.'])
    await running
    assert.deepEqual(t.status, ['Mix down…', 'Mix down cancelled.'])
    assert.deepEqual(t.made, [])
    assert.deepEqual(t.log, ['stop', 'fx'])
  })

  test(`Cancel while track effects render ends ${name} without mixing`, async () => {
    let mixes = 0
    const t = setup({ trackFx: () => stuck(), mix: async () => mixes++ })
    const running = command(t)
    await tick()
    t.processing.cancel()
    await running
    assert.equal(mixes, 0)
    assert.equal(t.processing.closed, true)
    assert.deepEqual(t.made, [])
    assert.deepEqual(t.log, ['stop', 'fx'])
  })

  test(`${name} closes the dialog when the mix fails`, async () => {
    const t = setup({
      mix: async () => {
        throw new Error('too big')
      },
    })
    await command(t)
    assert.equal(t.processing.closed, true)
    assert.deepEqual(t.status, ['Mix down…', 'Mix down failed: too big'])
  })

  test(`${name} shows no dialog for an empty session`, async () => {
    const t = setup({ noBlocks: true })
    await command(t)
    assert.deepEqual(t.processing.opened, [])
    assert.ok(!t.log.includes('download'))
    assert.deepEqual(t.made, [])
  })
}

test('a second mix command does nothing while one runs, and runs after it ends', async () => {
  const t = setup({ mix: stuck })
  const first = t.actions.mixDownToFile({})
  await tick()
  await t.actions.bounceToEmptyTrack({})
  await t.actions.saveMixdown()
  await t.actions.mixDownToFile({})
  assert.deepEqual(t.processing.opened, ['Mix Down'])
  assert.deepEqual(t.log, ['stop', 'fx'])
  t.processing.cancel()
  await first
  const second = t.actions.saveMixdown()
  await tick()
  assert.equal(t.processing.opened.length, 2)
  t.processing.cancel()
  await second
})

test('a bounce or a saved mixdown replaces the status a cancelled mix left', async () => {
  for (const command of [commands['the bounce'], commands['Save Mixdown As']]) {
    let mixes = 0
    const t = setup({ mix: async (signal) => (++mixes === 1 ? stuck(signal) : {}) })
    const first = command(t)
    await tick()
    t.processing.cancel()
    await first
    assert.equal(t.status.at(-1), 'Mix down cancelled.')
    await command(t)
    assert.match(t.status.at(-1)!, /^Mix down done in \d+ ms\.$/)
  }
})
