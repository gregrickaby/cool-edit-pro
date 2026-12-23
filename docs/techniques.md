# Techniques: what worked and what didn't

Read this before you tune DSP, match a reference output, or chase performance. Add a row when an attempt is kept, reverted or abandoned, in the same commit.

- Judge: "test" means a reference-output test decided it. "Lead" means the main session judged by ear or eye, which is weaker evidence. A tool name means a measurement.
- Status: held, replaced (by a later row), reverted, open, diagnostic, or failed.

| Technique | Case | Commit | Judge | Status | Result |
| --- | --- | --- | --- | --- | --- |
| Several Save As pickers in one click (`showSaveFilePicker` per file) | Bulk close, Yes with 2+ new files | 5a6415a | QA stub | failed | The first picker uses up the click's user activation, so the second throws. |
| One `showDirectoryPicker` for all new files, each written as WAV | Bulk close, Yes with 2+ new files | a476dc6 | Greg, real dialog | held | One click covers every write. Names that exist get ` (n)`. |
| Mix in the effect worker, sending only the sources the range uses, each whole | Mixdown and bounce of 10 min, 48 kHz stereo, 6 tracks, EQ on 3, a crossfade | ad1f71b | Playwright, longest main-thread task, median of 3 | held | Longest task: mixdown 3062 ms before, 124 ms after; bounce 2945 ms before, 122 ms after. Total time went up: mixdown 3871 to 4635 ms, bounce 3049 to 3475 ms. The output is bit-identical. |
| Compare old and new samples only inside the range an edit could have changed, not from both ends of the file | Small edit in the middle of an hour of 44.1 kHz stereo | 52fd733 | Timer in headless Chromium, 3 runs, M-series Mac | held | Silence 0.1 s: 1246-4142 ms before, 132-176 ms after. Cut 0.1 s with Smooth Delete: 1399-1575 ms, then 306-382 ms. Sample rate change: 923-1196 ms, then under 1 ms. What's left is copying the samples into new arrays. |
| One IndexedDB `put` of every sample per autosave (`Store.save`) | Autosave of long 44.1 kHz stereo files | e706634 | Timer and Long Tasks API in headless Chromium and Chrome, 3 saves each | open | 10 min: 262-302 ms, longest main-thread task 76-94 ms. 20 min: 474-578 ms, longest task 127-183 ms. 25, 30 and 60 min fail with `DataError: Failed to write blobs (InvalidBlob)`, so the edit isn't saved. The limit is between 423 MB and 529 MB of samples. In a private window it is 133 MB, about 6 min. `Store.create` fails the same way. |
| Both copies of a new file, `samples` and `raw`, in one transaction (`Store.create`) | Creating a long file just after the browser starts | c4bc780 | Playwright, full Chromium on a profile on disk, 2 x 296 MB of random samples | failed | Fails with `InvalidBlob` right after launch; commits after an 8 s wait, as do up to 1270 MB after 15 s. The headless shell commits it. Create now stores the audio once, in `raw`. |
