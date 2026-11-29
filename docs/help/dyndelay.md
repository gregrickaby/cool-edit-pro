# Dynamic Delay

**Effects > Delay Effects > Dynamic Delay** sweeps the delay and the feedback along two graphs. Use it for tape-style warps and moving echoes.

## Controls

- **Delay** graph: the delay over time, on a log scale up to the maximum.
- **Feedback** graph: how much of the delayed sound feeds back, over time.
- **Spline Curves** draws each graph as a smooth curve. **Flat** resets it.
- The **Original** to **Delayed** slider sets the mix, from 0 to 100 %.
- **Invert** flips the sign of the delayed sound.
- **Loop Graphs** repeats both graphs instead of stretching them over the selection. Set the loop by **Frequency** in Hz, **Period** in seconds, or **Total Cycles** in the selection.
- **Stereo Curve Delay** offsets the right channel's curve in time, from -1000 to 1000 ms. A positive value delays the right, a negative one the left.

## Edges

The effect reads the audio just before and after the selection, as Cool Edit does, so its first echoes come from the sound before it. At the start and end of the file it reads silence.

## Factory presets

60s Style, Spacey, Pulsating, Splined & Fine, InvertedLoop, SlowLoopDelay and HollowSpace.
