import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Multitrack } from '../../../src/application/multitrack.ts'
import { TrackControls } from '../../../src/presentation/multitrack/track-controls.ts'
import { fakeDocument, installFakeDom, resetFakeDom } from '../fake-dom.ts'

test('the track controls change nothing while the session is busy', (t) => {
  installFakeDom()
  t.after(resetFakeDom)
  const multitrack = new Multitrack()
  const list = fakeDocument.createElement('div')
  const calls: string[] = []
  let busy = true
  const controls = new TrackControls({
    multitrack,
    list: list as unknown as HTMLElement,
    busy: () => busy,
    changed: () => void calls.push('changed'),
    recordDevice: () => void calls.push('device'),
    effectsRack: () => void calls.push('rack'),
    trackMenu: () => {},
  })
  const row = list.querySelectorAll('.mt-track')[1]
  const press = () => {
    row.dispatch('pointerdown')
    for (const b of row.querySelectorAll('button')) b.click()
    const name = row.querySelector('.mt-name') as unknown as { value: string; dispatch: (type: string) => void }
    name.value = 'Drums'
    name.dispatch('change')
  }
  press()
  controls.update()
  assert.deepEqual(calls, [])
  assert.equal(multitrack.currentTrack, 0)
  assert.equal(multitrack.session.tracks[1].mute, false)
  assert.equal(multitrack.session.tracks[1].name, 'Track 2')
  busy = false
  press()
  assert.equal(multitrack.session.tracks[1].mute, true)
  assert.equal(multitrack.session.tracks[1].name, 'Drums')
})
