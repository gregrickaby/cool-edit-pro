# Settings

**Options > Settings...** opens the Settings dialog. It has six tabs: General, System, Colors, Display, Data and Multitrack. The menu item is in both views.

- **OK** applies every tab at once. **Cancel** and the close box change nothing.
- The browser keeps your choices, so they come back on your next visit.
- A control the app can't honor is greyed. Each tab below says which ones.

## General

- **Live update during recording** draws a take as it records, on the wave in the Edit View and on the armed tracks in the Multitrack View. It is on by default. Turn it off if a long recording gets choppy. The take still records and saves the same.
- **Auto-scroll during playback and recording** keeps the play cursor on screen. When it is off, the three choices below stay greyed.
- **Upon a manual scroll/zoom/selection change** says what auto-scroll does after you scroll or zoom during playback:
  - **Abort auto-scrolling until next play/record** stops it until you press Play or Record again.
  - **Resume auto-scrolling only after play cursor enters view** waits until the cursor is back on screen. This is the default.
  - **Resume auto-scrolling immediately** follows the cursor again at once.
- **Custom Time Code Display** sets the frames per second of **View > Display Time Format > Custom Frames**. It takes a whole number from 1 to 32767. The default is 30.
- **Mouse Cursor Over Display** picks **Arrow** or **I Beam** for the pointer over the waveform. The default is I Beam.
- **Default Selection Range** says what an effect runs on when nothing is selected. **Entire Wave** is the whole file, and it is the default. **View** is the part of the wave on screen.
- **Highlight after Paste** selects the audio you paste.

These stay greyed: **Show Tip of the Day**, **Use shiny look**, **Restore Default Window Layouts**, **Zoom Factor**, and the two **Edit View Right-Clicks** choices. The app has no tips, no skins and no docked windows.

## System

- **Enable Undo** turns undo on. With it off, edits can't be undone.
- **Levels (minimum)** is how many undo steps the app keeps. It takes 1 to 999. The default is 50. The box is greyed while **Enable Undo** is off. A decimal rounds down, and a value over 999 becomes 999. A value below 1, or one that isn't a number, keeps the old one.

**Purge Undo** stays greyed. The app leaves out the **Beat Sensing** group and the System controls for wave devices, temporary folders and the CD drive. The browser handles those.

## Colors

The tab sets the colors of the waveform. It starts with the app's own colors. Picking a theme in **View > Theme** sets matching colors, which you can change here.

- **Color Presets** lists Cool Edit's 20 color schemes and any you saved. Picking one sets every color.
- **Save As...** asks for a name and saves the colors as your own scheme. A name can't be empty, longer than 64 characters, or the name of one of Cool Edit's schemes. A scheme with the same name as one of yours replaces it. You can save up to 100 schemes. After that, **Save As...** saves nothing.
- **Delete** removes a scheme you saved. It stays greyed for Cool Edit's schemes.
- The list of elements names each part of the display: **Waveform Foreground**, **Waveform Background**, **Boundary Lines**, **Center Lines**, **Grid Lines**, **Selection Highlight** and **Selection Cursor**.
- **Change Color...** opens the color picker for the part you picked. The swatch beside it does the same and shows the color.
- **Transparency** sets how much of the wave shows through the selection highlight, from 0 to 100 percent. **Invert** shows the selection in inverse colors instead, and greys out **Transparency**.

A new highlight or scheme mixes the selection colors again. The app has no spectral view, so it leaves out the Spectrum controls, the progress bar options and **Show Palette**.

## Display

- **Display Lines at** sets the level of the boundary lines, in dB of full scale. It takes -120 to 0. The default is -1.
- **Show Boundary Lines** draws those lines.
- **Show Grid Lines** draws a line at each mark of the amplitude ruler.
- **Show Center Lines** draws the line at zero.

The Spectral Display controls and **Show Cue and Range Lines** stay greyed. The other Display controls of Cool Edit set the size of the peak files. The app doesn't use them, so it leaves them out.

## Data

- **Smooth Delete and Cut boundaries** fills the join of a cut or delete in both channels, so it doesn't click. It is on by default. Its millisecond box stays greyed.
- **Smooth all edit boundaries by crossfading** fades the start and end of an effect's output into the audio around it. Like Cool Edit, it does this only for some effects, such as the filters, reverbs and delays. The box beside it sets the fade, from 0 to 1000 ms. The default is 5 ms. The box is greyed while the check box is off. It isn't applied at the start or end of the file.
- **Use Symmetric Dithering** rounds to the nearest step when you convert the sample type, instead of cutting off the extra bits.

**Auto-convert all data to 32-bit upon opening** is checked and greyed. The app always works in 32-bit float. **Dither Transform Results** is greyed too. The other greyed controls set paste conversion, the dither amount for saving 16-bit files, partial results after you cancel an effect, and the old 16.8 float format.

## Multitrack

Every control on this tab is greyed, and none changes what the Multitrack View does. The buffer sizes, the drift and sync correction, the merging, the mixdown and track defaults, and the panning mode have no setting in the browser. The Multitrack View always mixes in 32-bit float. See [Multitrack View](multitrack.md) for how it works.
