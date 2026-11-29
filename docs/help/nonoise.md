# Noise Reduction

**Effects > Noise Reduction > Noise Reduction** learns the noise from a sample, then removes it from the selection. It works on any steady noise, such as hum, fans or air.

## Get a profile first

1. Select a stretch of noise alone, with no wanted sound.
2. Click **Get Profile from Selection**. The plot shows the noise across frequency.
3. Select the audio to clean, then preview or run the effect.

OK and Preview stay off until there's a profile.

## Controls

- **Noise Reduction Level**: from **Low** to **High**, 0 to 100 %. Higher removes more, and can add artifacts.
- The graph below the plot raises or lowers the level across frequency. Its middle line leaves the level as set. **Log Scale** gives the lows more room. **Flat** resets it.
- **Snapshots in profile**: how many blocks Get Profile measures, 8 or more.
- **FFT Size**: from 512 to 24000 points. Changing it measures the same selection again.
- **Remove Noise** or **Keep Only Noise**. Keep Only Noise lets you hear what would be taken away.
- **Reduce by**: the most the noise is turned down, 1 to 100 dB.
- **Precision Factor**: how closely the blocks overlap. Higher is cleaner but slower.
- **Smoothing Amount**: 0 to 100. It softens the reduction where the noise varies.
- **Transition Width**: the range in dB over which the reduction fades in, 0 to 200.
- **Spectral Decay Rate**: how slowly each frequency's level falls between blocks, 0 to 100 %.
- **View**: **Left** or **Right** picks the channel the plot shows.

## Differences from Cool Edit

- The profile and settings stay until you reload the page.
- **Load Profile** and **Save Profile** are off.
- There are no factory presets and no Presets box.
