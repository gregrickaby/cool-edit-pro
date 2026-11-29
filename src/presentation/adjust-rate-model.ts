// Adjust Sample Rate: the typed-rate rule. Pure, so it can be tested.

import { parseSampleRate } from './new-waveform-model.ts'

/** The rate OK sets, or null when the text isn't a whole number of hertz inside New Waveform's limits. */
export const adjustedRate = (text: string): number | null => parseSampleRate(text)
