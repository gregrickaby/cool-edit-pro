import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TRACK_INFO_ID as ID, readTrackInfo } from '../../../src/presentation/multitrack/track-info-model.ts'

const values = (over: Record<number, string | boolean>) => (id: number) =>
  ({
    [ID.title]: 'Vocals',
    [ID.volume]: '-3.5',
    [ID.pan]: '25',
    [ID.mute]: true,
    [ID.solo]: false,
    [ID.record]: true,
    ...over,
  })[id] ?? ''

test('readTrackInfo reads the title, volume, pan and the three boxes', () => {
  assert.deepEqual(readTrackInfo(values({})), {
    name: 'Vocals',
    volumeDb: -3.5,
    pan: 25,
    mute: true,
    solo: false,
    armed: true,
  })
})

test('readTrackInfo leaves out a volume or pan that is not a number', () => {
  const p = readTrackInfo(values({ [ID.volume]: 'loud', [ID.pan]: '' }))
  assert.equal('volumeDb' in p, false)
  assert.equal('pan' in p, false)
  assert.equal(p.name, 'Vocals')
})
