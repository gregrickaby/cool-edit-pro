# Generate Tones

**Generate > Tones** makes a tone of up to five frequency components. OK puts it at the cursor, or in place of the selection.

## Controls

- **Initial Settings** and **Final Settings**: with **Lock** off, the tone sweeps from the initial settings to the final ones over the duration. With it on, the initial settings hold the whole time. **Copy from Initial Settings** copies them to the final page. **Log Sweep**, on the final page, sweeps the base frequency evenly in octaves instead of in Hz.
- **Base Frequency**: the tone's pitch, in Hz.
- **Modulate By** and **Modulation Frequency**: swing the pitch by an amount in Hz, at a rate in Hz.
- The five sliders set each component's level, 0 to 100%. The boxes under them set each component's frequency as a multiple of the base.
- **Flavor**: Sine, Triangle/Sawtooth, Square or Inv Sine. Each but Sine has one more setting:
  - Triangle/Sawtooth: **Centering**, 0 to 100%. 0% is a downward sawtooth, 50% a triangle, 100% an upward sawtooth.
  - Square: **Duty Cycle**, 1 to 99%.
  - Inv Sine: **Power**, 0.1 to 10.
- **Volume**: left and right, 0 to -80 dB.
- **Start Phase**: -360 to 360 degrees.
- **Phase Difference**: the right channel's phase against the left, 0 to 360 degrees. **Change Rate** moves it, in cycles a second.
- **DC Offset**: -100 to 100%.
- **Duration**: 0 to 3600 seconds.
- **Modulate**, **DeModulate** and **Overlap (mix)** run the tone on the selection instead. Modulate multiplies the selection by the tone, DeModulate divides it, and Overlap adds the tone to it. They need a selection.

## Factory presets

A 440 (default), Bell, Chord and Out Of Control.

## Notes

- With a selection, Duration starts at its length.
- Preview plays up to 30 seconds.
- The factory presets don't hold the duration, DeModulate, the start phase, the DC offset or Log Sweep, so those stay as they are.
- On a mono file, the right volume, Phase Difference and Change Rate are off.
