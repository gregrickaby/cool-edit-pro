# Click/Pop Eliminator

**Effects > Noise Reduction > Click/Pop Eliminator** finds clicks and pops, then fills each one from the sound around it. Use it on old records and damaged takes.

## Detection

- The graph sets the **Detect** and **Reject** thresholds at three signal levels: **Max Threshold**, **Avg Threshold** and **Min Threshold**, each in dB (-120 to 10).
- **Detect** finds clicks. Lower it to find more.
- **Reject** decides which found clicks get fixed. Lower it to fix more.
- Thresholds run from 1 to 150.
- **Second Level Verification** checks each found click again before it fills it. It compares the spectra just before and just after the click against the **Reject** threshold. A click that fails is left as it is. Big pops skip this check.
- **Pulse Train Verification** looks for clicks that repeat at a steady interval with steady peaks, such as a tick track. It doesn't treat those as clicks.
- **Link Channels** works on stereo files. A click found in one channel raises the click score at the same spot in the other channel, so a click there is easier to find.
- **Detect Big Pops** looks for wide pops above a level, 30 to 200.
- **Multiple Passes** runs again, 1 to 32 times, to catch clicks the first pass missed.

## Correction

- **FFT Size**: the size of the fill, 8 to 4096. **Auto** picks it for each click.
- **Pop Oversamples**: extra samples filled each side of a click, 0 to 300.
- **Run Size**: quiet samples that end a click, 0 to 1000.

## Factory presets

Old Record - Quiet Audio, Constant Hiss and Crackle, Medium Amplitude Audio and Hiss + Lots of Clicks.

## Differences from Cool Edit

- **Find Threshold Levels Only** measures the selection, or the whole file, and fills the Max, Min and Avg threshold levels. Silence in the selection gives a Min of -120 dB, which the effect can't use; raise it, or select audio without silence, before you click OK.
- **Auto Find All Levels** measures the selection and fills the max, average and min signal levels and their detect and reject thresholds.
- **Fill Single Click Now** fills the selection as one click right away, in the channels being edited, and leaves the dialog open. Undo takes it back. It needs a selection under 5000 samples. The audio up to half the FFT size past each end of the selection changes too.
- The dialog doesn't show how many clicks the last run fixed.
- **Keep Only Clicks** has no effect, as in Cool Edit.
- The dialog has no **Bypass** box, as in Cool Edit.
- The three threshold levels must differ, or the effect won't run.
