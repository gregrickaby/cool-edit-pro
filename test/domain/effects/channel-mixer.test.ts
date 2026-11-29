import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  CHANNEL_MIXER_FACTORY_PRESETS,
  channelMixerDefaults,
  mixChannels,
  parseChannelMixerPreset,
  type ChannelMixerSettings,
} from '../../../src/domain/effects/channel-mixer.ts'

interface Case {
  name: string
  settings: ChannelMixerSettings
  channels: number[][]
  expected: number[][]
}

// Reference output of Channel Mixer, run on 32-bit float samples.
const cases: Case[] = JSON.parse(readFileSync(new URL('./chanmix-cases.json', import.meta.url), 'utf8'))

for (const c of cases) {
  test(`matches Channel Mixer: ${c.name}`, () => {
    const data = c.channels.map((ch) => Float32Array.from(ch))
    mixChannels(data, c.settings)
    assert.deepEqual(
      data.map((ch) => Array.from(ch)),
      c.expected,
    )
  })
}

test('the defaults pass left and right through', () => {
  const data = [Float32Array.of(0.5, -0.25), Float32Array.of(0.1, 0.9)]
  mixChannels(data, channelMixerDefaults)
  assert.deepEqual(
    data.map((ch) => Array.from(ch)),
    [
      [0.5, -0.25],
      [Math.fround(0.1), Math.fround(0.9)],
    ],
  )
})

test('mono and empty audio are left alone', () => {
  const mono = [Float32Array.of(0.5, -0.25)]
  mixChannels(mono, { ...channelMixerDefaults, leftFromLeft: 0, leftFromRight: 1 })
  assert.deepEqual(Array.from(mono[0]), [0.5, -0.25])
  const empty = [new Float32Array(0), new Float32Array(0)]
  mixChannels(empty, channelMixerDefaults)
  assert.equal(empty[0].length, 0)
})

test('the preset string gives the four amounts in percent and the two Invert boxes', () => {
  assert.deepEqual(parseChannelMixerPreset('Vocal Cut,3,100,-100,-100,100,0,1'), {
    name: 'Vocal Cut',
    params: {
      leftFromLeft: 1,
      leftFromRight: -1,
      rightFromLeft: -1,
      rightFromRight: 1,
      invertLeft: false,
      invertRight: true,
    },
  })
})

test('a bad preset string throws', () => {
  assert.throws(() => parseChannelMixerPreset('Vocal Cut,3,100,-100'), /Channel Mixer preset/)
  assert.throws(() => parseChannelMixerPreset('X,3,a,0,0,100,0,0'), /must be a number/)
  assert.throws(() => parseChannelMixerPreset(',3,100,0,0,100,0,0'), /Channel Mixer preset/)
})

test('all 14 factory presets read', () => {
  const names = CHANNEL_MIXER_FACTORY_PRESETS.map((t) => parseChannelMixerPreset(t).name)
  assert.equal(names.length, 14)
  assert.ok(names.includes('Mid-Side to L-R'))
  assert.ok(names.includes('Both = Left'))
})
