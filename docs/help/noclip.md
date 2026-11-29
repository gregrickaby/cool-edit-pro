# Clip Restoration

**Effects > Noise Reduction > Clip Restoration** finds clipped runs, where samples sit flat at the peak, and redraws them.

## Controls

- **Input Attenuation**: turns the selection down before the repair, -100 to 100 dB. Redrawn peaks rise above the old ceiling, so they need room.
- **Overhead**: how far under the peak a sample still counts as clipped, 0 to 50 %.
- **Minimum Run Size**: the fewest samples in a row at the peak that count as a clip, 1 to 20.
- **FFT Size**: check it to rebuild long runs from the spectrum around them, instead of a spline. The size runs 8 to 128 samples.
- **Gather Statistics Now** measures the selection, or the whole file, and fills in **Clipping Statistics**: the min and max sample and the percent clipped, for each channel.

## Factory presets

The dialog has no Presets box, as in Cool Edit. Its three presets, Restore Normal, Restore Lightly Clipped and Restore Heavily Clipped, are in the preset library.
