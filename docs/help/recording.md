# Recording

The app records from your mic as uncompressed audio.

## Record a take

1. Pick the mic in **Options > Device Order**.
2. Press **Record**, or `R`. The browser asks for the mic the first time.
3. Press **Stop**, or `Space`, to end the take.

A take makes a new file. New recordings are 48 kHz stereo 32-bit float.

The wave draws as you record, and the view scrolls to keep up. If recording gets choppy, turn off **Live update during recording** in [Settings](settings.md). A new take shows about 10 seconds at a time. Clicking or dragging on the wave does nothing until you press Stop.

## Record into a file

- In the Edit View, if the open file is empty, such as one from **File > New**, the take fills it and keeps its name and format.
- Pick **Insert at cursor** to drop the take into the open file at the cursor. With a selection, the take replaces it. The take draws in place as it records, and the audio after it moves along.
- The take lands where the cursor or selection was when you pressed Record, in the channels picked then. You can still move the cursor, select, zoom, copy and save the selection while it records. Copy and Save Selection use the audio as it was before the take. Edits, effects, Undo, Redo, switching to the Multitrack View, and opening, closing or deleting files are off until you press Stop.

## After a crash

The app saves the take every few seconds as you record. If the tab or the browser closes or crashes before you press Stop, open the app again: the recording is back in the **Files** tab as a new file, missing at most the last few seconds. A take you were recording into a file, or in the Multitrack View, comes back as its own file. It isn't put back in place.

## The raw recording

Each file keeps the take as it came from the mic. **File > Export Raw Recording** saves it, whatever edits you made since.

## Levels

The level meters show the input while the mic is on. Keep the peaks below 0 dB, or the take clips.
