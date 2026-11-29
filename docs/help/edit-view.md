# Edit View

The Edit View shows one file's waveform. A stereo file shows two lanes, left on top.

## Select

- Drag to select. `Shift`-click extends the selection.
- Double-click to select the whole file. In a stereo file, double-click near the top edge to select what's on screen in the left channel, or near the bottom edge for the right.
- `Esc` clears the selection.
- In a stereo file, **Edit Left** (`⌘L`), **Edit Right** (`⌘R`) or **Edit Both** (`⌘B`) picks the channel you edit.
- Effects run on the selection, or on the whole file when nothing is selected.

## Edit

On Windows and Linux, use `Ctrl` where the table shows `⌘`.

| Command | Keys |
| --- | --- |
| Cut | `⌘X` |
| Copy | `⌘C` |
| Paste | `⌘V` |
| Delete | `⌫` |
| Undo | `⌘Z` |
| Redo | `⇧⌘Z` or `⌘Y` |
| Select All | `⌘A` |

The Edit menu also has Silence and Trim. **Effects > Invert** flips the sign of the samples, and **Effects > Reverse** plays them backwards.

## Play

- `Space` plays the selection, or from the cursor.
- While playing, paused or recording, `Space` stops.
- `R` starts recording. `Home` and `End` move the cursor to the start and end.

## Zoom and scroll

- Scroll or pinch to zoom.
- Swipe sideways to scroll.
- `=` zooms in, `-` zooms out, and `0` fits the whole file.

## Favorites

The Favorites menu runs a saved chain of effects in one step. It comes with eight standard favorites. **Favorites > Edit Favorites** renames and deletes the ones you import, and imports and exports favorites as JSON. [Favorites](favorites.md) has the details.
