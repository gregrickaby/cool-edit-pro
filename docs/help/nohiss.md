# Hiss Reduction

**Effects > Noise Reduction > Hiss Reduction** turns down the parts of the sound that fall under a noise floor. It works best on steady hiss, such as tape noise.

## The noise floor

The graph shows the noise floor across frequency. Sound under the floor is reduced.

- **Get Noise Floor**: select a stretch of hiss alone, then click it. It measures the selection and draws the floor. The box next to it sets how many points the floor gets, 3 to 50.
- Drag the points to draw the floor by hand.
- **Reset**: **Hi**, **Med** or **Low** draws a stock floor.
- **Viewing**: **Left** or **Right** picks the channel's floor. **Right** works on stereo files only.
- **Noise Floor Adjust**: moves the whole floor down or up, -40 to 40 dB.

## Settings

- **FFT Size**: from 512 to 30000 points. Larger sizes sort the frequencies finer but smear in time.
- **Precision Factor**: how closely the blocks overlap. Higher is cleaner but slower.
- **Transition Width**: the span under the floor over which the gain falls, 0.5 to 200 dB.
- **Spectral Decay Rate**: how slowly a frequency's level falls from one block to the next, 0 to 100 %.
- **Reduce Hiss by**: how far to turn the hiss down, 0 to 200 dB.
- **Remove Hiss** or **Keep Only Hiss**. Keep Only Hiss lets you hear what would be taken away.

## Factory presets

Standard Hiss Reduction, High Hiss Reduction and Light Hiss Reduction.

## Notes

- Get Noise Floor needs a selection long enough for six FFT blocks.
