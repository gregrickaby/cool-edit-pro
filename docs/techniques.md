# Techniques: what worked and what didn't

Read this before you tune DSP, match a reference output, or chase performance. Add a row when an attempt is kept, reverted or abandoned, in the same commit.

- Judge: "test" means a reference-output test decided it. "Lead" means the main session judged by ear or eye, which is weaker evidence. A tool name means a measurement.
- Status: held, replaced (by a later row), reverted, open, diagnostic, or failed.

| Technique | Case | Commit | Judge | Status | Result |
| --- | --- | --- | --- | --- | --- |
| Several Save As pickers in one click (`showSaveFilePicker` per file) | Bulk close, Yes with 2+ new files | 5a6415a | QA stub | failed | The first picker uses up the click's user activation, so the second throws. |
| One `showDirectoryPicker` for all new files, each written as WAV | Bulk close, Yes with 2+ new files | a476dc6 | Greg, real dialog | held | One click covers every write. Names that exist get ` (n)`. |
| Mix in the effect worker, sending only the sources the range uses, each whole | Mixdown and bounce of 10 min, 48 kHz stereo, 6 tracks, EQ on 3, a crossfade | cb36ee2 | Playwright, longest main-thread task, median of 3 | held | Longest task: mixdown 3062 ms before, 148 ms after; bounce 2945 ms before, 111 ms after. Total time went up: mixdown 3871 to 4627 ms, bounce 3049 to 3315 ms. The output is bit-identical. |
