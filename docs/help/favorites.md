# Favorites

A favorite is a saved chain of effects with their settings. Running a favorite applies the whole chain in one step. It works on the selection. With nothing selected, it works on the whole file, or on the part on screen if [Settings](settings.md) says so. Undo takes the whole chain back at once.

## Run a favorite

- Open the **Favorites** menu and click a favorite.
- Or open the Organizer's Favorites tab and click one.
- In the Edit Favorites dialog, double-click a favorite. The dialog closes and the favorite runs.

The favorites stay greyed until a file is open and no effect is running. Double-clicking in the dialog with no file open shows a note in the status bar instead. When there are no favorites, the menu shows **No favorites**.

## Standard favorites

These come with the app. They are the same for everyone, and you can't rename or delete them.

| Favorite | What it does |
| --- | --- |
| **Vocal Cut** | Removes what is in the center of a stereo file. |
| **Fade In** | A smooth fade in over the audio. |
| **Fade Out** | A smooth fade out over the audio. |
| **Chamber Reverb** | A small room reverb. |
| **Hard Limit to -0.1 dB** | Limits peaks to -0.1 dB. |
| **Normalize to -0.1 dB** | Sets the peak to -0.1 dB. |
| **Normalize to -3 dB** | Sets the peak to -3 dB. |
| **Repair DC Offset** | Centers the wave on zero. |

## Edit Favorites

**Favorites > Edit Favorites...** opens the dialog. The Organizer's Favorites tab has the same button.

- The list shows every favorite. The standard ones end with an asterisk (`*`).
- **Name** shows the name of the favorite you pick. For a favorite you imported, you can change it.
- **Save** renames the favorite to the text in **Name**. It stays greyed until the name differs from the old one.
- **Delete** removes the favorite you pick.
- **Import...** adds the favorites and presets in a JSON file.
- **Export** downloads every favorite and preset, the standard ones included, as `cool-edit-pro-presets.json`.
- **Help** opens this page.

For a standard favorite, **Name**, **Save** and **Delete** are greyed. A name takes 1 to 200 characters, and it can't match another favorite. The status bar shows the reason when a rename fails.

These controls from Cool Edit have no feature behind them, so they stay greyed: **New**, **Edit**, **Up**, **Down**, the shortcut box, and the contents of the Function, Script and Tool tabs.

## Import and export

Import reads a preset file or a bundle file. A bundle holds presets and favorites. The app checks the whole file first, and a file with a mistake adds nothing.

- A favorite that is an exact copy of one you have is skipped.
- A new favorite whose name is taken gets a number after the name.
- The status bar reports how many items were added and how many were skipped.

Export and import move your favorites between browsers.

The two Rickaby presets are also a bundle file, [rickaby.json](../presets/rickaby.json). Save it to keep a copy or to edit it, then import it back.

## What isn't here

The app has no button that saves the effects you just ran as a new favorite. Favorites you add come from an imported file. Cool Edit's favorites for scripts, tools and help topics aren't built.
