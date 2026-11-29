# Convolution

**Effects > Special > Convolution** convolves the selection with an impulse. Build the impulse in the dialog first. OK and Preview stay off until there's an impulse.

## Controls

- **Add Sel. >>** adds the selection to the impulse, at the Delay, scaled by the Left and Right gains and by **Scaled by 1/**. It's off for selections longer than 220000 frames.
- **Add Echo >>** adds a tick at the Delay. Set **Minimum** and **Maximum** Hz and **FIR Size** to add a band-passed echo instead. A short delay drops the first part of the echo, and the hint under FIR Size gives the delay to use.
- **Delay**: where the next addition goes, in ms. **Left** and **Right**: its gains, in %.
- **Mono** and **Stereo** convert the impulse. A mono impulse takes no Right gain.
- **Clear** empties the impulse.
- **Load** reads a Cool Edit `.imp` file. **Save** writes the impulse as `Impulse.imp`.
- The graph shows the impulse. **Normalized View** scales it to fill the graph. For a stereo impulse, pick **View Left**, **View Right** or **View Both**.
- **Volume**: the output level, in %.
- **Shift**: moves the output in time, in ms. A positive Shift moves it earlier.

## Notes

- The impulse, its file name and the fields stay until you reload the page.
- The output has the same length as the selection.
