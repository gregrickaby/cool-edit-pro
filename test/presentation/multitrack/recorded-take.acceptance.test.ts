import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Session } from '../../../src/application/session.ts'
import { Store } from '../../../src/application/store.ts'
import type { Audio, SampleFormat } from '../../../src/domain/audio.ts'
import { memoryBackend } from '../../../src/infrastructure/store.ts'
import {
  createMultitrackActions,
  type MultitrackActionsDeps,
} from '../../../src/presentation/multitrack/multitrack-actions.ts'

const format: SampleFormat = { sampleRate: 48000, bits: 32, channels: 1 }
const mono = (...samples: number[]): Audio => ({ format, data: [new Float32Array(samples)] })

function realSession() {
  let n = 0
  const store = new Store(
    memoryBackend(),
    () => `file-${++n}`,
    () => n,
  )
  return new Session({
    store,
    files: {
      decode: async () => {
        throw new Error('unused')
      },
      download: () => {},
    },
    runChain: async (data) => data.map((c) => c.slice()),
    timers: { set: () => 0, clear: () => {} },
    clock: () => 0,
    defaultFormat: format,
  })
}

/** `real`, except that file `id` opens before `finishRecording` returns. Other members pass through live. */
function opensAfterTake(real: Session, id: string): Session {
  return new Proxy(real, {
    get(target, key) {
      if (key === 'finishRecording') {
        return async (...args: Parameters<Session['finishRecording']>) => {
          const result = await target.finishRecording(...args)
          await target.open(id)
          return result
        }
      }
      const value: unknown = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

test('the armed track gets the recorded take when another file opens before it is placed', async () => {
  const real = realSession()
  const b = await real.create('Other', mono(-0.125, -0.375))
  await real.create('Intro', mono(0.0625))
  const take = mono(0.25, 0.5, 0.75)
  const recorded: { id: string; name: string; data: readonly Float32Array[] }[] = []
  const actions = createMultitrackActions({
    multitrack: {
      record: (id: string, name: string, audio: Audio) => {
        recorded.push({ id, name, data: audio.data.map((c) => c.slice()) })
        return [{ track: 0, index: 0 }]
      },
    },
    session: opensAfterTake(real, b.id),
    editAudio: () => real.editor.audio,
    fileOpened: () => {},
    render: () => {},
    updateButtons: () => {},
    updateTrackControls: () => {},
    scheduleSave: () => {},
    setStatus: () => {},
  } as unknown as MultitrackActionsDeps)

  await actions.recordedIntoTracks([take.data])

  const stored = real.files.find((f) => f.name.startsWith('Take '))
  assert.ok(stored, 'the take is stored')
  assert.equal(real.openId, b.id, 'the other file opened')
  assert.deepEqual(recorded, [{ id: stored.id, name: stored.name, data: take.data }])
})
