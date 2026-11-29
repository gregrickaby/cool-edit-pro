# Envelope Follower

**Envelope Follower** changes the level of one file (the process wave) to follow the level of another (the analysis wave). Find it in the Multitrack group of the Effects tab. It needs two open files.

## Controls

- **Analysis Wave**: the file whose level is measured. It starts as the open file.
- **Process Wave**: the file whose level changes.
- **Output Wave**: the new file, named `Track N` with the lowest number not in use.
- The graph maps the analysis level (across) to the gain on the process wave (up), from -100 dB to 0 dB. Click to add points, and drag them to shape the curve. The end points stay at -100 dB and 0 dB in.
- **Spline Curves** draws a smooth curve. **Flat** resets the graph to 1:1. **Invert** flips the curve top to bottom.
- The box beside the graph lists each part of the curve, and the line under it shows the level in and out under the pointer.
- **Gain Processor**: **Output Gain** (dB), **Attack Time** and **Release Time** (ms), and **Link Left/Right** to follow both channels together.
- **Level Detector**: **Input Gain** (dB), **Attack Time** and **Release Time** (ms), and **Peak** or **RMS**.
- **Band Limiting**: **Low Cutoff** and **High Cutoff** (Hz) set the band of the analysis wave that is measured.
- **Look-ahead Time** (ms) moves the gain earlier, so it acts before the sound arrives.
- **Presets** holds the 3 factory presets. **Add** keeps the current settings until the dialog closes.
- **Preview** plays the first 30 seconds of the result. **Bypass** plays the process wave dry.
- **OK** runs on both whole files and adds the new file. The two files must have the same sample rate.

## Differences from Cool Edit

- Cool Edit runs this effect on tracks in Multitrack View. The app runs it on open files.
- Saved presets last only until the dialog closes.
