# FFT Filter

**Effects > Filters > FFT Filter** shapes the frequency response with a graph you draw. Use it to cut hum, remove rumble, or shape the tone.

## Controls

- The graph runs from 0 Hz to half the sample rate across, and from **Min** to **Max** up. Click to add points, and drag them. **Flat** sets a straight line from the initial filter at the start to the final one at the end.
- **Passive** reads the graph in percent. **Logarithmic** reads it in dB.
- **Max** and **Min** set the top and the bottom of the graph.
- **Log Scale** spreads the frequency axis over 10 octaves, so the lows get more room.
- **Spline Curves** draws a smooth curve near the points. **Flat** resets the graph.
- **FFT Size**: the filter's length, from 128 to 24000. A larger size gives sharper edges but more smearing in time.
- **Windowing Function**: Triangular, Hanning, Hamming, Blackman, Gaussian or Blackman-Harris.

## Time-variable filter

- **Lock to Constant Filter** on runs one filter over the whole selection. Turn it off to move from one filter to another.
- **View Initial Filter Graph** and **View Final** pick the curve the graph edits: the filter at the start, and the one it moves to.
- **Transition Curve** opens a graph of the move over the selection. The bottom is the initial filter and the top the final one. Click to add points, and drag them.
- **Graph response at point**, off at first: while it's on, the box under the transition graph shows the filter at the point you press or drag, mixed that far from the initial filter to the final one, low frequencies on the left. It opens on the initial filter and keeps the last point's filter until you press another. Like Cool Edit, it reads both curves in percent, through the Passive Min and Max, even in Logarithmic mode. The numbers beside the box are Max and Min.
- **Morph** slides the curve's peaks and dips across frequency, instead of fading one curve into the other.
- **Precision Factor**, 2 to 128: how often the filter changes. A higher factor is smoother but slower.
- **Preview** is off while **Lock to Constant Filter** is off, as in Cool Edit. Turning Lock off stops a playing preview.

## Factory presets

The 21 factory presets include C Major Triad, Inharmonic Resonance Slide (a time-variable filter with Morph), Cassette Tape Frequency Response, De-Esser, Kill The 60 Hz Ground Loop, Kill The Mic Rumble, four Mastering curves, Only The Subwoofer, Only The Tweeter, two Telephone curves, two Underwater curves and two OnHold curves. The app also adds **Rickaby (Gump - FFT)**.
