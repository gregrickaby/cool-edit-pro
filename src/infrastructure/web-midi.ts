// Web MIDI behind the `MidiAccess` port: the first output port the browser lists.

import type { MidiAccess, MidiOutput } from '../application/ports.ts'

/** The slice of the browser's Web MIDI that `createWebMidi` uses. */
export interface MidiNavigatorLike {
  requestMIDIAccess?: () => Promise<{ outputs: { values(): Iterable<MidiOutput> } }>
}

export function createWebMidi(nav: MidiNavigatorLike): MidiAccess {
  const request = nav.requestMIDIAccess
  return {
    available: typeof request === 'function',
    async open() {
      if (typeof request !== 'function') throw new Error('This browser has no Web MIDI.')
      let access
      try {
        access = await request.call(nav)
      } catch {
        throw new Error('MIDI access was refused.')
      }
      const output = [...access.outputs.values()][0]
      if (!output) throw new Error('No MIDI output device is available.')
      return output
    },
  }
}
