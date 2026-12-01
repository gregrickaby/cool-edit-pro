import { test } from 'node:test'
import assert from 'node:assert/strict'
import { abortable, type AbortSignalLike } from '../../src/application/ports.ts'
import { runBatch, type BatchDeps, type BatchPlayResult, type BatchSource } from '../../src/application/batch-run.ts'

const src = (name: string, output: string | null = name.replace(/\.[^.]*$/, '.wav')): BatchSource => ({ name, output })

function fakes(over: Partial<BatchDeps> = {}) {
  const log: string[] = []
  const deps: BatchDeps = {
    open: async (s) => void log.push(`open ${s.name}`),
    play: async (): Promise<BatchPlayResult> => {
      log.push('play')
      return { ok: true }
    },
    stop: () => void log.push('stop'),
    exists: async () => false,
    save: async (name) => void log.push(`save ${name}`),
    close: async () => void log.push('close'),
    progress: (i, total, name) => void log.push(`progress ${i}/${total} ${name}`),
    ...over,
  }
  return { deps, log }
}

test('runs the files one after another and saves each', async () => {
  const { deps, log } = fakes()
  const summary = await runBatch([src('a.mp3'), src('b.mp3')], deps, abortable().signal)
  assert.deepEqual(summary, { saved: ['a.wav', 'b.wav'], skipped: [], failed: [], unclosed: [] })
  assert.deepEqual(log, [
    'progress 0/2 a.mp3',
    'open a.mp3',
    'play',
    'save a.wav',
    'close',
    'progress 1/2 b.mp3',
    'open b.mp3',
    'play',
    'save b.wav',
    'close',
  ])
})

test('a file whose output exists is skipped without opening it', async () => {
  const { deps, log } = fakes({ exists: async (name) => name === 'a.wav' })
  const summary = await runBatch([src('a.mp3'), src('b.mp3')], deps, abortable().signal)
  assert.deepEqual(summary, { saved: ['b.wav'], skipped: ['a.mp3'], failed: [], unclosed: [] })
  assert.equal(log.includes('open a.mp3'), false)
})

test('a file the template gives no name fails, and the batch goes on', async () => {
  const { deps } = fakes()
  const summary = await runBatch([src('a.mp3', null), src('b.mp3')], deps, abortable().signal)
  assert.equal(summary.failed.length, 1)
  assert.equal(summary.failed[0].name, 'a.mp3')
  assert.match(summary.failed[0].reason, /template/i)
  assert.deepEqual(summary.saved, ['b.wav'])
})

test('a file that fails to open is recorded and not closed', async () => {
  const { deps, log } = fakes({
    open: async (s) => {
      if (s.name === 'a.mp3') throw new Error('Unreadable.')
      log.push(`open ${s.name}`)
    },
  })
  const summary = await runBatch([src('a.mp3'), src('b.mp3')], deps, abortable().signal)
  assert.deepEqual(summary.failed, [{ name: 'a.mp3', reason: 'Unreadable.' }])
  assert.deepEqual(summary.saved, ['b.wav'])
  assert.equal(log.filter((l) => l === 'close').length, 1)
})

test('a script that fails records its reason, is not saved, and still closes', async () => {
  let n = 0
  const { deps, log } = fakes({
    play: async () => (++n === 1 ? { ok: false, reason: 'Step 2 failed.' } : { ok: true }),
  })
  const summary = await runBatch([src('a.mp3'), src('b.mp3')], deps, abortable().signal)
  assert.deepEqual(summary.failed, [{ name: 'a.mp3', reason: 'Step 2 failed.' }])
  assert.deepEqual(summary.saved, ['b.wav'])
  assert.equal(log.includes('save a.wav'), false)
  assert.equal(log.filter((l) => l === 'close').length, 2)
})

test('a script that fails with no reason gets a general one', async () => {
  const { deps } = fakes({ play: async () => ({ ok: false }) })
  const summary = await runBatch([src('a.mp3')], deps, abortable().signal)
  assert.equal(summary.failed.length, 1)
  assert.notEqual(summary.failed[0].reason, '')
})

test('a save that throws is recorded and the file still closes', async () => {
  const { deps, log } = fakes({
    save: async () => {
      throw new Error('Disk full.')
    },
  })
  const summary = await runBatch([src('a.mp3')], deps, abortable().signal)
  assert.deepEqual(summary.failed, [{ name: 'a.mp3', reason: 'Disk full.' }])
  assert.equal(log.at(-1), 'close')
})

test('an abort stops the running player and the batch before the next file', async () => {
  const abort = abortable()
  const { deps, log } = fakes({
    play: async () => {
      abort.abort()
      return { ok: false, stopped: true }
    },
  })
  const summary = await runBatch([src('a.mp3'), src('b.mp3')], deps, abort.signal)
  assert.deepEqual(summary, { saved: [], skipped: [], failed: [], unclosed: [] })
  assert.ok(log.includes('stop'))
  assert.equal(log.includes('save a.wav'), false)
  assert.equal(log.includes('open b.mp3'), false)
  assert.equal(log.at(-1), 'close')
})

test('an AbortError from a save after Cancel ends the batch and is not a failure', async () => {
  const abort = abortable()
  const { deps, log } = fakes({
    save: (name, signal) =>
      new Promise((_, reject) => {
        log.push(`save ${name}`)
        signal.addEventListener('abort', () => reject(new DOMException('Aborted.', 'AbortError')))
        abort.abort()
      }),
  })
  const summary = await runBatch([src('a.mp3'), src('b.mp3')], deps, abort.signal)
  assert.deepEqual(summary, { saved: [], skipped: [], failed: [], unclosed: [] })
  assert.equal(log.includes('open b.mp3'), false)
  assert.equal(log.at(-1), 'close')
})

test('each save gets its own signal, which the batch abort aborts', async () => {
  const abort = abortable()
  const signals: AbortSignalLike[] = []
  const { deps } = fakes({
    save: async (_name, signal) => {
      signals.push(signal)
      if (signals.length === 2) abort.abort()
    },
  })
  await runBatch([src('a.mp3'), src('b.mp3')], deps, abort.signal)
  assert.equal(signals.length, 2)
  assert.notEqual(signals[0], signals[1])
  assert.notEqual(signals[0], abort.signal)
  assert.equal(signals[0].aborted, false)
  assert.equal(signals[1].aborted, true)
})

test('an error other than the abort after Cancel is still a failure', async () => {
  const abort = abortable()
  const { deps } = fakes({
    save: async () => {
      abort.abort()
      throw new Error('The disk is full.')
    },
  })
  const summary = await runBatch([src('a.mp3')], deps, abort.signal)
  assert.deepEqual(summary.failed, [{ name: 'a.mp3', reason: 'The disk is full.' }])
})

test('an abort before the start runs nothing', async () => {
  const abort = abortable()
  abort.abort()
  const { deps, log } = fakes()
  await runBatch([src('a.mp3')], deps, abort.signal)
  assert.deepEqual(log, [])
})

test('an abort after a script that ran saves nothing more', async () => {
  const abort = abortable()
  const { deps, log } = fakes({
    play: async () => {
      abort.abort()
      return { ok: true }
    },
  })
  const summary = await runBatch([src('a.mp3')], deps, abort.signal)
  assert.deepEqual(summary.saved, [])
  assert.equal(log.includes('save a.wav'), false)
  assert.equal(log.at(-1), 'close')
})

test('an abort while a file opens closes it without playing', async () => {
  const abort = abortable()
  const { deps, log } = fakes({
    open: async (s) => {
      log.push(`open ${s.name}`)
      abort.abort()
    },
  })
  const summary = await runBatch([src('a.mp3'), src('b.mp3')], deps, abort.signal)
  assert.deepEqual(summary, { saved: [], skipped: [], failed: [], unclosed: [] })
  assert.equal(log.includes('play'), false)
  assert.equal(log.at(-1), 'close')
  assert.equal(log.includes('open b.mp3'), false)
})

test('two files with the same output name: the second fails, whatever the case', async () => {
  const { deps, log } = fakes()
  const summary = await runBatch([src('a.mp3', 'Out.wav'), src('b.mp3', 'out.WAV')], deps, abortable().signal)
  assert.deepEqual(summary.saved, ['Out.wav'])
  assert.equal(summary.failed.length, 1)
  assert.equal(summary.failed[0].name, 'b.mp3')
  assert.match(summary.failed[0].reason, /same output name/)
  assert.equal(log.includes('open b.mp3'), false)
})

test('two files whose MP3 output names clash: the second fails', async () => {
  const { deps } = fakes()
  const summary = await runBatch([src('a.wav', 'a.mp3'), src('A.flac', 'A.mp3')], deps, abortable().signal)
  assert.deepEqual(summary.saved, ['a.mp3'])
  assert.deepEqual(
    summary.failed.map((f) => f.name),
    ['A.flac'],
  )
})

test('a file that fails to close is listed apart from the failures, and the batch goes on', async () => {
  let closes = 0
  const { deps } = fakes({
    close: async () => {
      if (closes++ === 0) throw new Error('The file could not be removed.')
    },
  })
  const summary = await runBatch([src('a.mp3'), src('b.mp3')], deps, abortable().signal)
  assert.deepEqual(summary, { saved: ['a.wav', 'b.wav'], skipped: [], failed: [], unclosed: ['a.mp3'] })
})
