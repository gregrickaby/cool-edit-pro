# Advanced Session Properties and the Metronome

**View > Advanced Session Properties** in the Multitrack View opens a sheet of settings for the session. **Options > Metronome** opens the same sheet on its Metronome tab. **OK** applies every tab at once. **Cancel** and the close box change nothing. The sheet opens on the tab you used last.

## General

- **SMPTE Start Time Offset**: where the session's timecode starts, written in the time format you display. The session keeps it. Nothing in the app reads it.
- **Key for Voiced Loops**: the session's key, from none to B. The session keeps it. The app has no loops that use a key.
- **Format...** stays greyed. Pick the time format in the View menu.

## Mixing

- **Pre-Mixing**: 16-bit or 32-bit. The session keeps your choice. The app always mixes in 32-bit float.
- **Panning**: L/R Cut Logarithmic is the only law the app has. Equal-power Sinusoidal stays greyed.
- **Master Vol** stays greyed, because the app has no busses. **Set As Default** stays greyed too.

## Tempo

The same tempo as View > Display Time Format > Edit Tempo, for the session.

- **beats/minute**: 2 to 1280, counted in quarter notes.
- **beats/bar**: 1 to 64.
- **beat length**: 1 to 64. 4 is a quarter note and 8 an eighth note.
- **ticks/beat**: 2 to 3600.
- **Cursor At**: the cursor's position in bars and beats. Type another position and **Song Start** moves so the cursor reads it.
- **Reset 1:1 to Cursor**: puts bar 1 beat 1 on the cursor.
- **Song Start** follows Cursor At, so you can't type it.

## Metronome

The click track plays with the session when you press Play, and while you record. It follows the session tempo and starts at the song start. It isn't in a mixdown or a bounce.

- **Enable Metronome** turns the clicks on.
- **Sound Set**: ten sets of three clicks, one for each kind of beat. The app makes the clicks itself, so they don't sound like Cool Edit's.
- **Output To**: the browser plays through one output, so this stays greyed.
- **Volume**: in dB, from -100 to 20.
- **Signature**: nine built-in signatures, and any you add. Picking one fills **Pattern** and the beat length.
- **Pattern**: one digit for each beat. 1 is the down beat, 2 a secondary beat, 3 a regular beat and 0 a rest. A rest still takes a beat. Spaces are ignored. The pattern repeats.
- **Add Custom...**: names a pattern and its time signature. A name can't be one of the built-in names or hold a `~`. The browser keeps your signatures.
- **Delete**: removes a signature you added. The built-in ones stay.
- **Time**: the beats in the pattern, and the beat length. The beat length sets how long each beat is: 8 puts two beats in each quarter note.

## Notes

Free text the session keeps, up to 10000 characters. Cool Edit's `.ses` files have no place for it, so it stays in the browser.

## What a `.ses` file keeps

A session saved as a `.ses` file keeps the tempo and the metronome settings. The offset, the key and the notes stay with the session in the browser.
