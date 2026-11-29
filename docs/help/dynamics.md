# Dynamics Processing

**Effects > Amplitude > Dynamics Processing** changes the gain by the level of the audio. It works as a compressor, limiter, expander or noise gate.

## Graphic tab

The graph maps the input level (across) to the output level (up), from -100 dB to 0 dB. Click to add points, and drag them to shape the curve.

- **Splines** draws a smooth curve near the points instead of straight lines.
- **Flat** resets the graph to a straight line, so the level doesn't change.

## Traditional tab

Edits one knee: a **Ratio** above a **Threshold** (-100 to 0 dB), from 0.1:1 to 100:1. It applies while the graph has that shape.

## Attack/Release tab

- **Level Detector**: **Input Gain** (-40 to 40 dB), **Attack Time** (0 to 500 ms) and **Release Time** (0 to 2000 ms). **Peak** follows the sample peaks. **RMS** follows the average power.
- **Gain Processor**: **Output Gain** (-40 to 40 dB), **Attack Time** and **Release Time**. These set how fast the gain follows the level.
- **Joint Channels** uses one gain for both channels, from the louder one.
- **Lookahead Time** (0 to 30 ms) delays the audio, so the gain can react before a peak arrives.
- **Noise Gating** swaps the gain attack and release, for steep expansion.
- **Create Envelope Only** writes the level envelope instead of the audio.

## Band Limiting tab

**Low Cutoff** and **High Cutoff** limit the processing to one band. The rest of the audio passes untouched.

## Factory presets

The 33 factory presets include vocal compressors, noise gates, de-essers, drum and bass settings, and hard and soft limits from -3 to -24 dB. The app also adds **Rickaby (Gump - Comp)**: 2:1 above -20 dB with a 3 ms look-ahead.

## Differences from Cool Edit

- The Traditional tab edits only one knee. The controls for more sections, **Soft Knee**, **Invert** and the make-up gain are off.
- **Auto** is saved with presets, but has no effect.
