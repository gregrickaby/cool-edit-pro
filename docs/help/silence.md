# Generate Silence

**Generate > Silence** makes silence. OK puts it at the cursor, or in place of the selection. It works in an empty file too.

## Controls

- **Silence Time**: the length in seconds. The app holds it to 3600.

## Notes

- The field starts at 10 seconds, then at the last time you used. A time of 0 or less does nothing, and the field starts at 1 next time.
- The field reads the number at its start, so `2.5 sec` reads as 2.5. Text with no number reads as 0.
- The app keeps the last time until you reload the page.
- The dialog has no Preview or Presets box, as in Cool Edit.
