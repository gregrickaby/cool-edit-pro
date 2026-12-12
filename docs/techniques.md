# Techniques: what worked and what didn't

Read this before you tune DSP, match a reference output, or chase performance. Add a row when an attempt is kept, reverted or abandoned, in the same commit.

- Judge: "test" means a reference-output test decided it. "Lead" means the main session judged by ear or eye, which is weaker evidence. A tool name means a measurement.
- Status: held, replaced (by a later row), reverted, open, diagnostic, or failed.

| Technique | Case | Commit | Judge | Status | Result |
| --- | --- | --- | --- | --- | --- |
| Several Save As pickers in one click (`showSaveFilePicker` per file) | Bulk close, Yes with 2+ new files | 5a6415a | QA stub | failed | The first picker uses up the click's user activation, so the second throws. |
| One `showDirectoryPicker` for all new files, each written as WAV | Bulk close, Yes with 2+ new files | a476dc6 | QA stub | held | One click covers every write. Names that exist get ` (n)`. Not yet tried with the real dialog. |
