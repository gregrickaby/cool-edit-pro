# Music

**Effects > Special > Music** turns the selection into a tune. The selection is the voice, played as an A quarter note. Each note on the staff plays the voice at that note's pitch. It is a sampler, not a synthesizer.

Select the sound first. Without a selection, OK stays off.

## Controls

- **Song Title**: pick a song to load it, or type a new title to name the current one.
- **New Song** clears the staff and the title.
- The palette above the staff holds notes from a whole note down to a 32nd (dotted ones too), four rests, a chord, a sharp and a flat.
- Drag an item onto the staff to add it. Drop a sharp or flat on a note to raise or lower it a semitone, up to two each way.
- Drag a note along the staff to move it. Drag it off the staff to delete it.
- The scroll bar under the staff moves through long songs. A song holds up to 256 notes.
- **Chord Type**: the chord the palette's chord drops, with **2**, **3** or **4** voices. Four voices add the octave.
- **Tempo**: quarter notes per minute, 1 to 9999.
- **Key**: the major key, from Db to F#. The staff shows its key signature.
- **Octave**: +1 to +3 play higher, -1 to -3 lower. C leaves it alone.
- **Constant Duration** keeps every note as long as the selection, changing only the pitch. Off, each note's pitch and length change together, like a tape played faster or slower.
- **Exact Tune** finds the pitch of the selection and tunes the notes to it, so an A on the staff sounds as a real A.
- **Listen** plays the song through a MIDI device, from its first note, so you can hear it without running the effect. Press it again to stop. It needs a browser with Web MIDI and a MIDI output, and the browser may ask for permission. **Instrument** is the General MIDI program number, 0 to 127. Closing the dialog stops the sound. Exact Tune and Constant Duration don't change it.

## Songs

The factory songs are Twinkle, Twinkle, BossaNova and Bach. A song holds its key, tempo and notes. Loading one keeps the octave, the chord and the check boxes.

The dialog saves the current song under its title when you pick another song, click New Song, or close the dialog. Songs with no title aren't saved. Saved songs are presets, so they appear with your other presets and can be renamed or deleted there.

## Notes

- The song replaces the selection, so its length changes and the audio after it moves.
- Notes that overlap are added together with no level change, so chords can clip.
- A song longer than an hour won't run. Raise the tempo or remove notes.
- The dialog has no Preview or Presets box, as in Cool Edit.
- The song and the settings stay until you reload the page.
