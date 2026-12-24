// What the Edit View shows once a take is stored: the status, and the view when the take's file is the open one.

import type { RecordResult, Session } from '../../application/session.ts'
import { notOpenedMessage } from '../../application/take-recovery.ts'
import { formatTime } from '../waveform.ts'

export interface RecordedTakeDeps {
  session: Pick<Session, 'openId'>
  /** Resets the wave view and the Files tab after the open file changed. */
  fileOpened: () => void
  /** Fits the wave view to the open file. */
  fit: () => void
  setStatus: (text: string) => void
  render: () => void
}

export function showRecordedTake(result: RecordResult, deps: RecordedTakeDeps): void {
  const { session, setStatus } = deps
  if (result.kind === 'inserted') {
    setStatus(`Inserted ${formatTime(result.lengthSamples / result.sampleRate)} at the cursor.`)
  } else if (result.kind === 'filled') {
    if (session.openId === result.id) deps.fit()
    setStatus(`Recorded ${formatTime(result.lengthSamples / result.sampleRate)} into “${result.name}”.`)
  } else if (result.kind === 'created') {
    if (session.openId === result.id) deps.fileOpened()
    setStatus(`Saved “${result.name}”.`)
  } else if (result.kind === 'stored') {
    setStatus(`Saved “${result.name}”. ${notOpenedMessage(result.reason)}`)
  }
  deps.render()
}
