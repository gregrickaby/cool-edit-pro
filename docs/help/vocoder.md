# Vocoder

**Vocoder** shapes one file (the process wave, such as a synth pad) by the changing spectrum of another (the control wave, such as a voice). Find it in the Multitrack group of the Effects tab. It needs two open files.

## Controls

- **Control Wave**: the file whose spectrum shapes the sound. It starts as the open file.
- **Process Wave**: the file that gets shaped.
- **Output Wave**: the new file, named `Track N` with the lowest number not in use.
- **FFT Size**: the size of each analysis block, 128 to 24000. A larger size gives finer frequency detail and blurs fast changes.
- **Overlays**: how many blocks overlap at each moment, 2 to 100.
- **Interval Size** sets the step between blocks in ms. **Window Width** sets it instead as the share of the FFT size the overlapping blocks span, up to 100 %. The step is held to the FFT size over the overlays.
- **Vocal Crossover** (Hz): how much the control spectrum is smoothed across frequency. A higher value smooths more.
- **Resynthesis Window**: the window shape, from **Wide** to **Super Narrow**. The list holds one fewer item than the overlays, up to 5.
- **Affect Level** (%): how strongly the control wave's spectrum is applied.
- **Amplification** (dB): the output gain.
- **Presets** holds the 5 factory presets. **Add** keeps the current settings until the dialog closes.
- **Preview** plays the first 30 seconds of the result.
- **OK** runs on both whole files and adds the new file, in the control wave's sample rate and resolution. The two files must have the same sample rate.

## Differences from Cool Edit

- Cool Edit runs this effect on tracks in Multitrack View. The app runs it on open files.
- The dialog has no Bypass box, as in Cool Edit.
- Saved presets last only until the dialog closes.
