# Frequency Analysis

**Analyze > Show Frequency Analysis** opens a window that shows the spectrum of the audio. It stays open while you work, and it follows the cursor and the selection. It doesn't change the audio.

## What it shows

- With no selection, the spectrum of one FFT block centered on the cursor.
- With a selection, the block centered on the middle of the selection.
- During playback, the spectrum at the play position, smoothed so it rises fast and falls slowly.
- On a stereo file, the left and right spectra. With Edit Left or Edit Right on, only that channel.

The graph runs from +12 dB at the top to -128 dB at the bottom. A ruler on the right shows the dB scale and one along the bottom shows Hz, with grid lines at the labelled ticks. Move the mouse over the graph to read the loudest bin near the pointer, such as `22028 Hz, L=-112.2 dB, R=-112.2 dB`.

The line beside that reading names the loudest frequency and its note, with how many cents it is sharp (+) or flat (-), such as `440 Hz (A4 +0)`. On a stereo file it shows L= and R=, or only the edited channel. Where the harmonics suggest a lower fundamental, it reads that one. The note and its cents, such as A2 +39, also show in large type at the top of the window. Both stay as they were during playback.

## Controls

- Drag the grip in the bottom right corner to resize the window. The graph grows, and the rows under it move with the bottom edge. In a popped-out window, the window's own size does the same.
- **Linear View**: a linear frequency axis from 0 Hz to half the sample rate. Turn it off for a log axis.
- **Hold 1** to **4**: keep a copy of the current spectrum on the graph. The buttons are green, red, blue and yellow, and show pressed while a spectrum is held. Click again to clear it. A new FFT size clears every hold.
- The view list draws the spectrum as lines, filled areas or bars. On a stereo file, it also picks which channel is drawn on top.
- **Advanced**: shows or hides FFT Size, the window list, Reference and Copy to Clipboard. They start hidden.
- **FFT Size**: 128 to 65536 points. A larger size shows finer frequency detail but reacts more slowly.
- The window list picks the FFT window: Triangular, Hanning, Hamming, Blackmann, Welch (Gaussian) or Blackmann-Harris.
- **Reference**: the dBFS level that reads as 0 dB, from -220 to 100.
- **Scan**: averages the spectrum over the whole selection. It needs a selection longer than 16 samples. Moving the cursor or the selection goes back to the single-block view.
- **Copy to Clipboard**: copies the spectrum as a tab-separated table, one row per FFT bin, with the frequency and the level of each channel.

## Notes

- The settings stay until you reload the page.
