# Scientific Filters

**Effects > Filters > Scientific Filters** designs a classic filter: Bessel, Butterworth, Chebychev 1 or Chebychev 2.

## Controls

- **Type**: Bessel, Butterworth, Chebychev 1 or Chebychev 2.
- **Mode**: Low Pass, High Pass, Band Pass or Band Stop.
- **Cutoff**, **High Cutoff** and **High Width**: the band edges, in Hz.
- **Order** sets the filter's order, from 1 to 200. Higher orders give steeper edges. Bessel stops at 6, and Chebychev 1 at 18.
- **Transition Bandwidth** works the order out from the edges and the **Stop Attn**.
- **Pass ripple**: the ripple allowed in the pass band, for the Chebychev types. **Actual ripple** shows what the design reaches.
- **Master Gain**: a **Left** and a **Right** gain, -120 to 120 dB. Mono files use the left one.
- The graph shows the frequency response. **Phase** or **Delay** adds the phase or the group delay. **Extended Range** shows -120 to 24 dB instead of -48 to 9 dB. These don't change the sound.

## Factory presets

Hiss Cut (above 10kHz), 60Hz Hum Notch Filter, Drop Off Below 250Hz, Leave the Bass (10Hz to 400 Hz), Notch around 1kHz by 6dB, Strictly 1kHz and Remove Subsonic Rumble.

## Notes

- A design that would overflow shows an error and doesn't run.
