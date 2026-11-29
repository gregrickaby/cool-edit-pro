# Edit Tempo and Bars and Beats

**View > Display Time Format > Bars and Beats** shows every time in bars and beats instead of minutes and seconds. **View > Display Time Format > Edit Tempo** sets the tempo those bars and beats follow. The Multitrack View's time ruler has the same two items in its right-click menu.

## Bars and Beats

A position reads `bar:beat.tick`, such as `2:3.08`: the second bar, the third beat, 8 ticks in. Bars and beats count from 1. Ticks count from 0, and the box has as many digits as the ticks per beat need.

- The song start is bar 1, beat 1. Before it, the bars count down from 0.
- The length boxes (the Sel length, the View length and the file length) count from 0: `1:0.00` is one bar long.
- Type a position in the Time, Sel or View boxes as `bar`, `bar:beat`, `bar:beat.tick` or `bar.tick`. A time before the start of the file isn't accepted.
- The time ruler puts its ticks on the beat grid. Close in, it steps by ticks, then a beat, then one bar and more. Labels from a beat up read `bar:beat`.

## Where the tempo lives

- Each file in the Files tab has its own tempo. A new file starts at 120 beats per minute, 4 beats per bar, a quarter-note beat, 16 ticks per beat, and a song start of 0 ms.
- The Multitrack View's session has its own tempo, saved with the session and in a `.ses` file. A new session starts at 145 beats per minute.

## Edit Tempo

- **Beats per Minute**: 2 to 1280. A beat is a quarter note, whatever the beat length.
- **Beats per Bar**: 1 to 64.
- **Beat Length**: 1 to 64. 2 is a half note, 4 a quarter note and 8 an eighth note. An eighth-note beat is half as long.
- **Ticks per Beat**: 2 to 3600.
- **Current Beat At**: the position of the selection start, or the cursor, in bars and beats. Type another position and the **Song Start** moves so the cursor reads it.
- **Song Start**: where bar 1 beat 1 falls, in milliseconds from the start. It follows Current Beat At, so it can't be typed.
- **Reset 1:1 to Cursor**: puts bar 1 beat 1 on the cursor.
- **Extract**: with a selection, fits the number of beats or bars in the **Highlighted** box to it. It sets the tempo, and moves the song start to the bar line before the selection. The list picks beats or bars, and changing it converts the number.
- **Tap...**: opens Set Tempo by Tapping.
- **OK** applies the tempo. **Cancel** and the close box change nothing.

## Set Tempo by Tapping

Tap the mouse, or a finger, anywhere in the dialog along to the beat. The box shows the tempo, averaged over the last 8 gaps between taps. A pause of 2 seconds starts the count again. **OK** puts the tempo in Edit Tempo.
