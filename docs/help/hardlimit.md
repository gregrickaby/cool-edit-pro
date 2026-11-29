# Hard Limiting

**Effects > Amplitude > Hard Limiting** keeps every peak under a ceiling, then boosts the selection. Use it to make audio louder without clipping.

## Controls

- **Limit Max Amplitude to** sets the ceiling, from -100 to 20 dB.
- **Boost Input by** adds gain, from -100 to 100 dB. The audio comes out at the ceiling, louder overall.
- **Look Ahead Time** is how far ahead the limiter looks for peaks, in ms. The box takes 0 to 10000 ms. The effect then holds it to 20 to 10000 samples. The label's 5 to 20 ms is a guide.
- **Release Time** is how fast the gain recovers after a peak, from 2 to 2000 ms. Values from 40 to 200 ms work well.
- **Link Left and Right** gives both channels the gain of the louder one, so the stereo image holds.

## Factory presets

The dialog has no Presets box. Its three presets, Default Setting, Standard Master and Loud & Tight, are in the preset library.

## Differences from Cool Edit

- **Gather Statistics Now** is off, so the Clipping Statistics stay empty.
