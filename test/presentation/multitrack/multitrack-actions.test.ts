import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createMultitrackActions,
  type MultitrackActionsDeps,
} from '../../../src/presentation/multitrack/multitrack-actions.ts'
import { hasPyramid } from '../../../src/presentation/edit-view/peak-pyramid.ts'
import { Multitrack } from '../../../src/application/multitrack.ts'
import type { ConformRunner, MixRunner } from '../../../src/application/ports.ts'
import type { ActionName, ActionState } from '../../../src/application/actions.ts'
import { actionEnabled, stopsPlayback } from '../../../src/presentation/shell/menu-model.ts'
import { conformSource, runMix } from '../../../src/domain/multitrack.ts'
import { createTrackFxRenderer } from '../../../src/presentation/multitrack/track-fx.ts'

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
  /** The file open once the take is stored, when it isn't the take. */
  openInstead?: string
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
  trackFx?: () => Promise<number[] | void>
  /** Replaces the fake session with a real one. */
  multitrack?: Multitrack
  runMix?: MixRunner
  runConform?: ConformRunner
  /** Stands in for the open file's audio. */
  editAudio?: () => unknown
  recording?: boolean
  arming?: boolean
  /** Runs while a Files tab file opens. */
  onOpen?: () => void
}

function setup(f: Fakes = {}) {
  const log: string[] = []
  const openFile = { id: 'a', name: 'Take 1' }
  const inserted: { track: number; cursor: number }[] = []
  const dialogs: { sampleRate: number; blockFrames: number; apply: (times: number, spacing?: number) => void }[] = []
  const status: string[] = []
  const processing = { opened: [] as string[], closed: false, cancel: () => {} }
  const made: string[] = []
  const held = { busy: false }
  let stale: number[] = []
  const block = { mute: false, start: 0, length: 100 }
  const request = () => ({
    session: {
      tracks: Array.from({ length: 4 }, (_, i) => ({
        mute: false,
        solo: false,
        blocks: [block],
        fx: stale.includes(i) ? [{}] : undefined,
      })),
    },
    start: 0,
    frames: 100,
  })
  const deps = {
    multitrack: f.multitrack ?? {
      selected: f.selected ?? [{ length: 100 }],
      session: { sampleRate: 48000, tracks: [{ blocks: (f.sources ?? []).map((source) => ({ source })) }] },
      crossfade: () => f.crossfade ?? true,
      loopDuplicate: () => true,
      undo: () => f.undoOk ?? true,
      close: () => void log.push('close'),
      hasBlocks: () => !f.noBlocks,
      staleFx: () => stale,
      mixDown: async (_o: unknown, run: (r: unknown, s: AbortSignal) => unknown, signal: AbortSignal) => {
        await run(request(), signal)
        if (f.mixDownThrows) throw new Error('too big')
        if (f.mix) return f.mix(signal)
        return 'mixDown' in f ? f.mixDown : { name: 'audio' }
      },
      bounce: async (_o: unknown, run: (r: unknown, s: AbortSignal) => unknown, signal: AbortSignal) => {
        await run(request(), signal)
        if (f.mix) await f.mix(signal)
        return f.bounce ?? true
      },
      emptyTrack: () => f.emptyTrack ?? 0,
      hasRoomFor: () => true,
      insert(_id: string, _name: string, _audio: unknown, _converted: unknown, at?: unknown) {
        inserted.push((at ?? { track: this.currentTrack, cursor: this.cursor }) as (typeof inserted)[number])
        return f.insertOk ?? true
      },
      record: () => Array.from({ length: f.armed ?? 1 }, () => ({})),
      currentTrack: 0,
      cursor: 0,
      get position() {
        return { track: this.currentTrack, cursor: this.cursor }
      },
    },
    session: {
      get busy() {
        return held.busy
      },
      hold: () => {
        if (held.busy) return null
        held.busy = true
        return () => void (held.busy = false)
      },
      get openFile() {
        return openFile
      },
      get openId() {
        return f.openInstead ?? openFile.id
      },
      get files() {
        return (f.files ?? []).map((id) => ({ id, name: id.toUpperCase() }))
      },
      create: async () => {
        made.push('file')
        return { id: f.openInstead ?? openFile.id, name: 'Mixdown 1' }
      },
      finishRecording: async () => f.created ?? { kind: 'created', id: 'a', name: 'Take 1', audio: {} },
    },
    sessionDisk: {
      open: async () => f.opened ?? { kind: 'cancelled' },
      save: async () => f.saved ?? { kind: 'cancelled' },
    },
    transport: { recording: f.recording ?? false, arming: f.arming ?? false },
    editAudio: f.editAudio ?? (() => ({ format: { sampleRate: 48000 } })),
    runConform: f.runConform,
    volumeEnvelopesShown: () => f.volumeShown ?? false,
    showVolumeEnvelopes: () => void log.push('envelopes'),
    stopPlayback: () => void log.push('stop'),
    renderTrackFx: async () => {
      log.push('fx')
      stale = (await f.trackFx?.()) ?? []
    },
    runMix: f.runMix ?? (async () => ({})),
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
      f.onOpen?.()
      if (!f.openFails) openFile.id = id
    },
  } as unknown as MultitrackActionsDeps
  const actions = createMultitrackActions(deps)
  return { actions, log, status, dialogs, inserted, processing, made, held, multitrack: deps.multitrack }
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
  assert.deepEqual(t.log, ['buttons', 'stop', 'fx', 'opened', 'view:false', 'buttons'])
  assert.deepEqual(t.status, ['Mix down…', 'Mix down…', 'Created “Mixdown 1”.'])
})

test('mixDownToFile with an empty session makes no file', async () => {
  const t = setup({ mixDown: null })
  await t.actions.mixDownToFile({})
  assert.deepEqual(t.status, ['Mix down…', 'Mix down…'])
})

test('a mixdown that throws is reported, not raised', async () => {
  const t = setup({ mixDownThrows: true })
  await t.actions.mixDownToFile({})
  await t.actions.saveMixdown()
  assert.deepEqual(t.status, [
    'Mix down…',
    'Mix down…',
    'Mix down failed: too big',
    'Mix down…',
    'Mix down…',
    'Mix down failed: too big',
  ])
})

test('bounce says why it made nothing', async () => {
  const none = setup({ bounce: false, emptyTrack: -1 })
  await none.actions.bounceToEmptyTrack({})
  assert.deepEqual(none.status, ['No empty track to mix down to.'])
  const empty = setup({ bounce: false })
  await empty.actions.bounceToEmptyTrack({})
  assert.deepEqual(empty.status, ['Mix down…', 'Mix down…', 'Nothing to mix down.'])
  assert.ok(!empty.log.includes('save'))
})

test('saveMixdown downloads the mix', async () => {
  const t = setup()
  await t.actions.saveMixdown()
  assert.deepEqual(t.log, ['buttons', 'stop', 'fx', 'download', 'buttons'])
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

test('a stored take goes on the armed tracks and says why it did not open', async () => {
  const stored = { kind: 'stored', id: 'b', name: 'Take 2', audio: {}, reason: '“A” isn’t saved.' }
  const t = setup({ created: stored })
  const result = await t.actions.recordedIntoTracks([])
  assert.deepEqual(result, stored)
  assert.deepEqual(t.status, ['Recorded “Take 2” into the armed tracks. It didn’t open, because “A” isn’t saved.'])
  assert.ok(!t.log.includes('opened'))
  assert.ok(t.log.includes('save'))
})

test('a stored take with no armed track is saved and says why it did not open', async () => {
  const stored = { kind: 'stored', id: 'b', name: 'Take 2', audio: {}, reason: '“A” isn’t saved.' }
  const t = setup({ armed: 0, created: stored })
  await t.actions.recordedIntoTracks([])
  assert.deepEqual(t.status, ['Saved “Take 2”. No track is armed. It didn’t open, because “A” isn’t saved.'])
  assert.ok(!t.log.includes('opened'))
  assert.ok(!t.log.includes('save'))
})

test('a take that is not the open file still goes on the armed tracks', async () => {
  const t = setup({ openInstead: 'b' })
  await t.actions.recordedIntoTracks([])
  assert.deepEqual(t.status, ['Recorded “Take 1” into the armed tracks.'])
  assert.ok(t.log.includes('save'))
  assert.ok(!t.log.includes('opened'))
})

test('a recording that was not created places nothing', async () => {
  const t = setup({ created: { kind: 'cancelled' } })
  await t.actions.recordedIntoTracks([])
  assert.deepEqual(t.log, [])
})

test('insertOpenFile reports a full session, and otherwise shows the Multitrack View', async () => {
  const full = setup({ insertOk: false })
  await full.actions.insertOpenFile()
  assert.deepEqual(full.status, ['No track has room for this file.'])
  const ok = setup()
  await ok.actions.insertOpenFile()
  assert.deepEqual(ok.log, ['save', 'view:true'])
})

test('each converted channel gets its peaks in a task of its own, before the block shows', async () => {
  const converted = [new Float32Array(4800), new Float32Array(4800)]
  const seen: boolean[][] = []
  let sampling = true
  const sample = () => {
    seen.push(converted.map(hasPyramid))
    if (sampling) setTimeout(sample, 0)
  }
  const t = setup({
    editAudio: () => ({ format: { sampleRate: 44100 } }),
    runConform: async () => {
      setTimeout(sample, 0)
      return converted
    },
  })
  await t.actions.insertOpenFile()
  sampling = false
  assert.ok(seen.some(([left, right]) => left && !right))
  assert.deepEqual(converted.map(hasPyramid), [true, true])
})

/** Runs Insert in Multitrack as main.ts's act() does. */
async function actInsert(t: ReturnType<typeof setup>) {
  if (stopsPlayback('insert-multitrack')) t.log.push('stop')
  return t.actions.insertOpenFile()
}

const otherRate = () => ({ format: { sampleRate: 44100 } })
const halfSecond: ConformRunner = async () => [new Float32Array(10), new Float32Array(10)]

test('an insert refused during a take leaves playback and the take alone', async () => {
  const t = setup({ recording: true, editAudio: otherRate, runConform: halfSecond })
  assert.equal(await actInsert(t), false)
  assert.deepEqual(t.status, ['Stop recording first.'])
  assert.deepEqual(t.log, [])
})

test('an insert at the session rate leaves stopping playback to showing the view, also during a take', async () => {
  for (const recording of [false, true]) {
    const t = setup({ recording })
    assert.equal(await actInsert(t), true)
    assert.deepEqual(t.log, ['save', 'view:true'])
  }
})

test('a converting insert stops playback once it holds the session, before the conversion', async () => {
  for (const run of [
    (t: ReturnType<typeof setup>) => actInsert(t),
    (t: ReturnType<typeof setup>) => t.actions.insertFileAt('a', 1, 10),
  ]) {
    let before: string[] = []
    const t: ReturnType<typeof setup> = setup({
      editAudio: otherRate,
      runConform: async (...args) => {
        before = [...t.log]
        return halfSecond(...args)
      },
    })
    await run(t)
    assert.deepEqual(before, ['buttons', 'stop'])
  }
})

test('a converted block lands at the cursor and track from when the insert started', async () => {
  for (const [start, expected] of [
    [(t: ReturnType<typeof setup>) => t.actions.insertOpenFile(), { track: 2, start: 500 }],
    [(t: ReturnType<typeof setup>) => t.actions.insertFileAt('a', 4, 900), { track: 4, start: 900 }],
  ] as const) {
    const multitrack = new Multitrack()
    multitrack.currentTrack = 2
    multitrack.cursor = 500
    const t = setup({
      multitrack,
      editAudio: () => ({ format: { sampleRate: 44100 }, data: [new Float32Array(10), new Float32Array(10)] }),
      runConform: async (...args) => {
        multitrack.currentTrack = 7
        multitrack.cursor = 12345
        return halfSecond(...args)
      },
    })
    await start(t)
    const placed = multitrack.session.tracks.flatMap((tr, track) => tr.blocks.map((b) => ({ track, start: b.start })))
    assert.deepEqual(placed, [expected])
  }
})

test('Cancel during a conversion says the insert was cancelled', async () => {
  const t: ReturnType<typeof setup> = setup({
    editAudio: otherRate,
    runConform: async (...args) => {
      t.processing.cancel()
      return halfSecond(...args)
    },
  })
  assert.equal(await t.actions.insertOpenFile(), false)
  assert.equal(t.status.at(-1), 'Insert cancelled.')
})

test('an insert at the session rate with no room leaves playback alone', async () => {
  const t = setup({ insertOk: false })
  assert.equal(await actInsert(t), false)
  assert.ok(!t.log.includes('stop'))
})

test('a cancelled drop keeps the cursor, track and selection set during the conversion', async () => {
  const multitrack = new Multitrack()
  const t: ReturnType<typeof setup> = setup({
    multitrack,
    editAudio: () => ({ format: { sampleRate: 44100 }, data: [new Float32Array(10), new Float32Array(10)] }),
    runConform: async (...args) => {
      multitrack.currentTrack = 7
      multitrack.cursor = 12345
      multitrack.setRange(100, 200)
      t.processing.cancel()
      return halfSecond(...args)
    },
  })
  await t.actions.insertFileAt('a', 4, 900)
  assert.deepEqual(multitrack.position, { track: 7, cursor: 12345 })
  assert.deepEqual(multitrack.range, { start: 100, end: 200 })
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
    assert.deepEqual(t.status, ['Mix down…', 'Mix down…', 'Mix down cancelled.'])
    await running
    assert.deepEqual(t.status, ['Mix down…', 'Mix down…', 'Mix down cancelled.'])
    assert.deepEqual(t.made, [])
    assert.deepEqual(t.log, ['buttons', 'stop', 'fx', 'buttons'])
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
    assert.deepEqual(t.log, ['buttons', 'stop', 'fx', 'buttons'])
  })

  test(`${name} closes the dialog when the mix fails`, async () => {
    const t = setup({
      mix: async () => {
        throw new Error('too big')
      },
    })
    await command(t)
    assert.equal(t.processing.closed, true)
    assert.deepEqual(t.status, ['Mix down…', 'Mix down…', 'Mix down failed: too big'])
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
  assert.deepEqual(t.log, ['buttons', 'stop', 'fx'])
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

/** Whether the menus and shortcuts would run `name` in the Multitrack View now. */
function allowed(t: ReturnType<typeof setup>, name: ActionName): boolean {
  const state: ActionState = {
    busy: t.held.busy,
    recording: false,
    hasAudio: true,
    hasSelection: true,
    fileOpen: true,
    hasClipboard: true,
    canUndo: true,
    canRedo: true,
    stereo: true,
  }
  return actionEnabled(name, state, {
    hasBlocks: true,
    canUndo: true,
    anyArmed: true,
    selectedBlocks: 1,
    hasRange: true,
  })
}

const edits: ActionName[] = ['undo', 'rec', 'remove-blocks']

const endings: Record<string, (t: ReturnType<typeof setup>, end: (fail?: Error) => void) => void> = {
  'is done': (_t, end) => end(),
  'is cancelled': (t) => t.processing.cancel(),
  fails: (_t, end) => end(new Error('too big')),
}

for (const [name, finish] of Object.entries(endings)) {
  test(`Undo, Record and a block edit are refused from the start of a mix until it ${name}`, async () => {
    let end!: (fail?: Error) => void
    const t = setup({
      mix: (signal) =>
        new Promise((resolve, reject) => {
          end = (fail) => (fail ? reject(fail) : resolve({}))
          signal.addEventListener('abort', () => reject(signal.reason))
        }),
    })
    const running = t.actions.saveMixdown()
    for (const edit of edits) assert.equal(allowed(t, edit), false, edit)
    assert.equal(t.log[0], 'buttons')
    await tick()
    finish(t, end)
    await running
    for (const edit of edits) assert.equal(allowed(t, edit), true, edit)
    assert.equal(t.log.at(-1), 'buttons')
  })
}

test('no mix starts while the session is busy', async () => {
  const t = setup()
  t.held.busy = true
  for (const command of Object.values(commands)) await command(t)
  assert.deepEqual(t.processing.opened, [])
  assert.equal(t.held.busy, true)
})

test('a bounce completes after an Undo attempt during the mix', async () => {
  const multitrack = new Multitrack()
  multitrack.insert('a', 'A', { format: { sampleRate: 48000, bits: 32, channels: 1 }, data: [new Float32Array(10)] })
  multitrack.currentTrack = 1
  multitrack.insert('b', 'B', { format: { sampleRate: 48000, bits: 32, channels: 1 }, data: [new Float32Array(10)] })
  multitrack.removeBlocks()
  let finish!: () => void
  const gate = new Promise<void>((resolve) => (finish = resolve))
  const t = setup({
    multitrack,
    runMix: async (request) => {
      await gate
      return runMix(request)
    },
  })
  const running = t.actions.bounceToEmptyTrack({})
  await tick()
  if (allowed(t, 'undo')) t.actions.undo()
  finish()
  await running
  assert.equal(multitrack.session.tracks[1].blocks.length, 1)
  assert.match(t.status.at(-1)!, /^Mix down done in \d+ ms\.$/)
})

test('each mix command says which tracks were mixed dry when an effects rack fails', async () => {
  const dry = 'The effects rack was not applied, so track 2 was mixed dry.'
  for (const [name, command] of Object.entries(commands)) {
    const t = setup({ trackFx: async () => [1] })
    await command(t)
    if (name === 'Mix Down to File') assert.equal(t.status.at(-1), `Created “Mixdown 1”. ${dry}`)
    else assert.match(t.status.at(-1)!, new RegExp(`^Mix down done in \\d+ ms\\. ${dry}$`))
  }
  const two = setup({ trackFx: async () => [1, 3] })
  await two.actions.mixDownToFile({})
  assert.equal(
    two.status.at(-1),
    'Created “Mixdown 1”. The effects rack was not applied, so tracks 2, 4 were mixed dry.',
  )
})

test('the status says Mix down again once the track effects have rendered', async () => {
  const t: ReturnType<typeof setup> = setup({ trackFx: async () => void t.status.push('Ready.'), mix: stuck })
  const running = t.actions.saveMixdown()
  await tick()
  assert.equal(t.status.at(-1), 'Mix down…')
  t.processing.cancel()
  await running
})

test('a Cancel while track effects render stays the status after the render ends', async () => {
  let rendered!: () => void
  const render = new Promise<void>((resolve) => (rendered = resolve))
  const t: ReturnType<typeof setup> = setup({
    trackFx: async () => {
      await render
      t.status.push('Ready.')
    },
  })
  const running = t.actions.saveMixdown()
  await tick()
  t.processing.cancel()
  await running
  rendered()
  await tick()
  assert.equal(t.status.at(-1), 'Mix down cancelled.')
})

test('every mix command is refused while a take records or waits for the mic', async () => {
  for (const take of [{ recording: true }, { arming: true }]) {
    for (const [name, command] of Object.entries(commands)) {
      const t = setup(take)
      await command(t)
      assert.deepEqual(t.status, ['Stop recording first.'], name)
      assert.deepEqual(t.processing.opened, [])
      assert.deepEqual(t.log, [], 'playback and the take go on')
      assert.equal(t.held.busy, false)
    }
  }
})

test('a dropped file does not open while the session is busy', async () => {
  const t = setup()
  t.held.busy = true
  await t.actions.insertFileAt('b', 3, 4800)
  assert.deepEqual(t.log, [])
  assert.deepEqual(t.inserted, [])
})

test('a mix that starts while a dropped file opens keeps it off the tracks', async () => {
  const t: ReturnType<typeof setup> = setup({ onOpen: () => void (t.held.busy = true) })
  await t.actions.insertFileAt('b', 3, 4800)
  assert.deepEqual(t.inserted, [])
  assert.deepEqual(t.log, ['open:b'])
})

/** The actions over a real session with a 44.1 kHz file open, whose conversion ends when `finish` is called. */
function converting(over: Fakes = {}) {
  const multitrack = new Multitrack()
  const audio = { format: { sampleRate: 44100, bits: 32, channels: 1 }, data: [new Float32Array(441)] } as const
  let finish!: () => void
  const released = new Promise<void>((resolve) => (finish = resolve))
  let calls = 0
  const t = setup({
    ...over,
    multitrack,
    editAudio: () => ({ format: audio.format, data: [...audio.data] }),
    runConform: async (input, sampleRate) => {
      calls++
      await released
      return conformSource(input, sampleRate)
    },
  })
  return { ...t, store: multitrack, finish, calls: () => calls }
}

test('a session replaced by another at the same rate while a file converts gets no block', async () => {
  const t = converting()
  const running = t.actions.insertFileAt('a', 3, 4800)
  t.store.openSession(new Multitrack().saveSession().ses, [], () => 'w')
  t.store.cursor = 7
  t.finish()
  await running

  assert.equal(t.calls(), 1)
  assert.deepEqual(t.store.sources(), [])
  assert.ok(t.store.session.tracks.every((track) => track.blocks.length === 0))
  assert.equal(t.store.cursor, 7, "the new session's cursor stays")
  assert.equal(t.held.busy, false)
})

test('an insert that needs converting is refused while a take records or waits for the mic', async () => {
  for (const take of [{ recording: true }, { arming: true }]) {
    const t = converting(take)
    assert.equal(await t.actions.insertOpenFile(), false)
    assert.deepEqual(t.status, ['Stop recording first.'])
    assert.equal(t.calls(), 0)
    assert.deepEqual(t.processing.opened, [])
    assert.equal(t.held.busy, false)
  }
})

const short = { format: { sampleRate: 48000, bits: 32, channels: 1 }, data: [new Float32Array(10)] } as const

/** Four tracks with a block each: track 2 muted, track 4's block late. */
function fourTracks() {
  const m = new Multitrack()
  for (const [i, id] of ['a', 'b', 'c', 'd'].entries()) {
    m.currentTrack = i
    m.cursor = i === 3 ? 1000 : 0
    m.insert(id, id, { format: short.format, data: [...short.data] })
  }
  m.session.tracks[1].mute = true
  return m
}

type Actions = ReturnType<typeof setup>['actions']

/** The dry note after `run`, when the racks of tracks 1, 2, 4 and 5 were not rendered. */
async function noteAfter(multitrack: Multitrack, run: (a: Actions) => Promise<void>) {
  for (const i of [0, 1, 3, 4]) multitrack.setTrackFx(i, [{ name: 'Amplify', step: { effect: 'amplify' } as never }])
  const t = setup({ multitrack, runMix: async (r) => runMix(r) })
  await run(t.actions)
  return t.status
    .at(-1)!
    .replace(/^Mix down done in \d+ ms\./, '')
    .trim()
}
const save = (a: Actions) => a.saveMixdown()
const bounceAll = (a: Actions) => a.bounceToEmptyTrack({})
const bounceSelected = (a: Actions) => a.bounceToEmptyTrack({ selectedOnly: true })

test('the dry note names only the tracks that play in the mix', async () => {
  assert.equal(await noteAfter(fourTracks(), save), 'The effects rack was not applied, so tracks 1, 4 were mixed dry.')
  const soloed = fourTracks()
  soloed.session.tracks[3].solo = true
  assert.equal(await noteAfter(soloed, save), 'The effects rack was not applied, so track 4 was mixed dry.')
  const ranged = fourTracks()
  ranged.setRange(0, 10)
  assert.equal(await noteAfter(ranged, bounceAll), 'The effects rack was not applied, so track 1 was mixed dry.')
  const picked = fourTracks()
  picked.select({ track: 3, index: 0 })
  assert.equal(await noteAfter(picked, bounceSelected), 'The effects rack was not applied, so track 4 was mixed dry.')
})

test('a rack added after an idle background mix is in the mixdown', async () => {
  const multitrack = new Multitrack()
  let render!: () => Promise<unknown>
  const t = setup({ multitrack, trackFx: () => render() as Promise<void>, runMix: async (r) => runMix(r) })
  render = createTrackFxRenderer({
    multitrack,
    runChain: async (data) => data,
    setStatus: (s) => void t.status.push(s),
  })
  await render()
  multitrack.insert('a', 'A', { format: short.format, data: [...short.data] })
  multitrack.setTrackFx(0, [{ name: 'Amplify', step: { effect: 'amplify' } as never }])
  await t.actions.saveMixdown()
  assert.deepEqual(multitrack.staleFx(), [])
  assert.match(t.status.at(-1)!, /^Mix down done in \d+ ms\.$/)
})

test('a rack that fails leaves only its own track dry in the mixdown', async () => {
  const multitrack = new Multitrack()
  for (const [i, effect] of ['broken', 'amplify'].entries()) {
    multitrack.currentTrack = i
    multitrack.insert(effect, effect, { format: short.format, data: [...short.data] })
    multitrack.setTrackFx(i, [{ name: effect, step: { effect } as never }])
  }
  const render = createTrackFxRenderer({
    multitrack,
    runChain: async (data, _rate, steps) => {
      if ((steps[0] as { effect: string }).effect === 'broken') throw new Error('worker died')
      return data
    },
    setStatus: () => {},
  })
  const t = setup({ multitrack, trackFx: () => render(), runMix: async (r) => runMix(r) })
  await t.actions.saveMixdown()
  assert.match(t.status.at(-1)!, /The effects rack was not applied, so track 1 was mixed dry\.$/)
})

test('a rendered rack is in All Waves, and named when Selected Waves mixes its track without it', async () => {
  const multitrack = new Multitrack()
  multitrack.insert('a', 'A', { format: short.format, data: [...short.data] })
  multitrack.setTrackFx(0, [{ name: 'Amplify', step: { effect: 'amplify' } as never }])
  const render = createTrackFxRenderer({ multitrack, runChain: async (data) => data, setStatus: () => {} })
  const t = setup({ multitrack, trackFx: () => render(), runMix: async (r) => runMix(r) })
  const dry = 'The effects rack was not applied, so track 1 was mixed dry.'
  await t.actions.saveMixdown()
  assert.deepEqual(multitrack.staleFx(), [])
  assert.match(t.status.at(-1)!, /^Mix down done in \d+ ms\.$/)
  await t.actions.mixDownToFile({ selectedOnly: true })
  assert.equal(t.status.at(-1), `Created “Mixdown 1”. ${dry}`)
  await t.actions.bounceToEmptyTrack({ selectedOnly: true })
  assert.match(t.status.at(-1)!, new RegExp(`^Mix down done in \\d+ ms\\. ${dry}$`))
})
