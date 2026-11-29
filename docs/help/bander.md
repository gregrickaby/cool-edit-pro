# Frequency Band Splitter

**Frequency Band Splitter** splits the open file into 2 to 8 new files, one per frequency band. Find it in the Multitrack group of the Effects tab. Mixed back together, the bands give the original file.

## Controls

- **Bands**: pick 2 to 8 bands.
- **Crossover** fields: the frequency in Hz where one band ends and the next starts. A band count of N uses the first N - 1 fields. The fields are kept from 0 Hz to half the sample rate, and sorted from low to high.
- The **Output** names show each new file's name: the file's name and the band's range, such as `Voice (800Hz-3200Hz)`.
- **Max FIR Filter Size**: the longest filter each crossover may use, 2 to 8192 taps. A larger size gives sharper crossovers, and takes longer.
- **Presets** holds the 4 factory presets. **Add** keeps the current settings until the dialog closes.
- **Preview** plays the first 30 seconds of the bands mixed back together. **Bypass** plays the file dry.
- **OK** runs on the whole file and adds one new file per band, in the file's sample rate and resolution. The open file stays as it was.

## Differences from Cool Edit

- Cool Edit runs this effect on a track in Multitrack View. The app runs it on the open file.
- Saved presets last only until the dialog closes.
