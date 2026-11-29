# Generate DTMF Signals

**Generate > DTMF Signals** makes the tones of a phone keypad from a dial string. OK puts them at the cursor, or in place of the selection.

## Controls

- **Dial String**: the keys to dial, up to 255 characters. The box under it lists the characters you can use. Keys are case sensitive.
- **Tone Time**: how long each key sounds, 1 to 10000 ms.
- **Break Time**: the silence between keys, 0 to 10000 ms.
- **Pause Time**: the silence for each pause character, 1 to 10000 ms. **Pause Character** sets that character. It starts as a comma.
- **Signals**:
  - **DTMF Signals**: standard touch tones.
  - **MF Signals (CCITT R1)**: the MF tone pairs. It has no `d` key.
  - **Custom**: lets you edit the keypad's eight tones, in Hz. **Reset to DTMF** puts the standard tones back.
- **Amplitude**: 0 to 200%.
- **Twist**: -100 to 100 dB. Above 0 the low tone drops by that many dB; below 0 the high tone does.

## Factory presets

Syntrillium Software.

## Notes

- Preview plays up to 30 seconds of the dial string. The dialog has no Bypass box.
