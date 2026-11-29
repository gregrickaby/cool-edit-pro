# Statistics

**Analyze > Statistics** measures the selection, or the whole file when nothing is selected. It shows the figures for each channel and doesn't change the audio.

## Figures

- **Min Sample Value** and **Max Sample Value**: the lowest and highest samples, on a 16-bit scale.
- **Peak Amplitude**: the larger of the two, in dB.
- **Possibly Clipped**: how many samples sit at full scale.
- **DC Offset**: the average sample, as a percent of full scale.
- **Minimum RMS Power** and **Maximum RMS Power**: the quietest and loudest stretch, measured over the RMS window. A selection no longer than the window shows a dash.
- **Average RMS Power**: the average of the windowed levels. **Total RMS Power**: the level of the whole selection.
- **Actual Bit Depth**: how many bits the samples use. A 32-bit float file shows float.

## Controls

- The arrow next to a figure moves the cursor to where it happens and closes the dialog. It's off when there's nothing to show.
- **0 dB = FS Sine Wave** or **0 dB = FS Square Wave** sets the reference for the RMS figures. Changing it updates them at once.
- **Account for DC** and **Window Width** take effect when you click **Recalculate RMS**.
- The histogram shows how often each RMS level occurs. **Left** or **Right** picks the channel in front.
- **Copy Data to Clipboard** copies the figures as a tab-separated table, ready to paste into a spreadsheet.

## Notes

- Mono files show one column, and the histogram's channel choice is off.
- The settings stay until you reload the page.
- The clipboard gets plain text only.
