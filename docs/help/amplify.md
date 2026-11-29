# Amplify

**Effects > Amplitude > Amplify** turns the level up or down. It can hold one gain, or fade from one gain to another across the selection. It can also remove DC offset.

## Controls

- **Constant Amplification** tab: one gain for the whole selection, set for left and right.
- **Fade** tab: an **Initial Amplification** and a **Final Amplification** for each channel. The gain moves from one to the other across the selection.
- **Linear Fades** step the gain by the same amount each sample. **Logarithmic Fades** change it by the same number of dB each sample.
- **View all settings in dB** shows the gains in dB (-96 to 48) instead of percent.
- **Lock Left/Right** edits both channels together.
- **DC Bias Adjust** removes the DC offset, then adds the offset you set for each channel, from -200 to 200 %. **Differential** shifts the signal by that amount. **Absolute** first blocks DC with a high-pass filter.

## Factory presets

Fade In, Fade Out, Pan L->R, Pan R->L, Center Wave, 3dB Cut, 3dB Boost, 6dB Boost, 6dB Cut, Pan Hard Right, Pan Hard Left, Fade In Right, Fade In Left, 10dB Boost, 10dB Cut, Pan Right 3dB and Pan Left 3dB.

## Differences from Cool Edit

- **Calculate Now** measures the selection's peak and sets the amplification that brings it to the Peak Level. With Lock on, both sides use the louder side's peak.
- **Find Zero Now** (DC Bias Adjust on, Differential) sets the DC offsets that cancel the selection's DC.
