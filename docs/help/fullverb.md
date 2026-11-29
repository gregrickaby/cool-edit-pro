# Full Reverb

**Effects > Delay Effects > Full Reverb** builds a room: a reverb tail, the early reflections from the room's shape, and an EQ to color them.

## General Reverb tab

- **Total Length**: the length of the reverb tail. The slider runs 20 to 6000 ms, and the box takes 0 to 10000 ms.
- **Attack Time**: how long the tail takes to fade in. The slider runs 0 to 200 ms, and the box takes 2 to 10000 ms.
- **Diffusion**: how fast the echoes build up, 0 to 1000. High values give a smooth tail.
- **Perception**: how irregular the room sounds. The slider runs 0 to 200, and the box takes 0 to 1000.

## Early Reflections tab

- **Room Size**: the room's volume. The slider runs 20 to 60000 m³, and the box takes 0.01 to 1000000 m³.
- **Dimension**: the room's width over its depth. The slider runs 0.05 to 20, and the box takes 0.001 to 1000.
- **Left/Right Location**: where the source stands across the room, -100 to 100 %.
- **High Pass Cutoff**: removes lows from the early reflections, from 20 Hz to half the sample rate.
- **Set Reverb based on Early Reflection Room Size** sets the tail to suit the room.

## Coloration tab

- **Low Shelf**, **Mid Band** and **High Shelf**, each a frequency and a gain. The frequency runs to half the sample rate. Its slider starts at 20 Hz for the low shelf and mid band and at 1000 Hz for the high shelf, and its box starts at 1 Hz. The gain slider runs -30 to 20 dB, and the box takes -100 to 100 dB. The mid band also has a **Q**, 0.01 to 100.
- The coloration **time** is how long the EQ takes to sweep from flat to its gains, 0 to 10000 ms.

## Mixing

- **Original Signal (dry)**, **Early Reflections** and **Reverb (wet)**, each a level. The slider runs 0 to 200 %, and the box takes 0 to 1000 %.
- **Include Direct** delays the dry sound by the direct path, as if heard from the mic's place.
- **Combine Source Left and Right** runs stereo as one mono source.

## Factory presets

The 27 factory presets range from small rooms and plates to halls, a church and the Grand Canyon. Among them are Small Club, Large Auditorium, MediumVocalPlate, Church, Great Hall and StereoPlate.

## Notes

- Each run uses new random values, as Cool Edit does, so two runs sound slightly different.
