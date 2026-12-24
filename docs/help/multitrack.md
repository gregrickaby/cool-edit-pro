# Multitrack View

The Multitrack View mixes many files on tracks. It has 128 tracks. Each file you place on a track is a wave block, and you can move, split, fade and mix the blocks. The view saves its session in the browser as you work, and it comes back on your next visit.

## Switch views

- **View > Multitrack View** in the Edit View opens the Multitrack View.
- **View > Edit Waveform View** in the Multitrack View goes back. The toolbar has a button for each switch.
- The app remembers the last view and opens it again after a reload.
- **Edit > Insert in Multitrack**, or **Insert Into Multitrack** in the Files tab, puts the open file on a track at the cursor. It uses the current track, or the next one down that has room. The new block is selected.
- Drag a file from the Files tab onto a track to put it there, starting where you drop it. If that spot is taken, it goes on the next track down that has room.
- A file at another sample rate than the session is converted when you insert it, and playback stops. A long one shows how far it is. **Cancel** adds nothing. You can't insert such a file while recording.
- **File > Open Waveform...** opens an audio file into the Files tab, as **File > Open** does in the Edit View.

Leaving the Multitrack View closes the Mixers and Track Equalizers windows.

## Tracks

Each track has a control module at the left of the tracks. Click a module to make its track the current one.

| Control | What it does |
| --- | --- |
| Name box | Names the track. A name takes up to 31 characters. |
| **R** | Arms the track for recording. |
| **S** | Solos the track. Only soloed tracks play. |
| **M** | Mutes the track. |
| **V** box | Shows the track volume in dB. |
| **Pan** box | Shows the pan. `Pan 0` is the center, and `L 20` or `R 20` is that far left or right. |
| **Rec** | Opens Recording Device for the track. |
| **FX** | Opens the Effects Rack. The label shows the number of effects, such as `FX 2`. |
| **Out** and **Lock** | Stay greyed. The browser plays to one output, and the app has no track lock. |

To change the volume or pan, open **View > Show Track Properties**, or use the track menu. The boxes only show the values.

## Wave blocks

A wave block shows its file name and waveform. A second line shows the block volume and pan when they differ from 0, such as `V -3, P 20`. A muted block is grey. A block whose audio is missing shows `(missing)` and plays silence.

### Select

- Click a block to select it. `Ctrl` or `Cmd` adds it to the selection, or takes it out.
- Click an empty part of a track to clear the selection and make that track current.
- Double-click an empty part of a track to select every block on it.
- Drag across the tracks to select a time range. A press that moves less than 3 pixels sideways is a click, which sets the cursor and leaves no selection. You can also type times into the **Sel** boxes. Some edits need a time range.
- **Edit > Select All Blocks** picks every block. **Select All Blocks in Track** picks the blocks on the current track.

### Move

- Right-drag a block to move it along its track or to another track. On a touch screen, drag it with one finger.
- Hold `Shift` while you drag to keep the block at its time and change only its track.
- A block stops at the start of the session. A block locked in time moves to another track but keeps its time.
- A right-click on a block without a drag opens the block menu.

### Snap

A moved block, a click and a drag snap to the edges of other blocks. They can also snap to the ruler. Turn each kind on or off in **Edit > Snapping**, in the ruler menu, or with the toolbar buttons.

- **Snap to Blocks** is on at first.
- **Snap to Ruler (Coarse)** snaps to the numbered ticks of the time ruler.
- **Snap to Ruler (Fine)** snaps to the ticks between them.

### Edit blocks

These commands are in the **Edit** menu, the block menu and the toolbar. Most need at least one selected block, and they stay greyed without one.

- **Split** cuts the selected blocks at the cursor, or at both ends of a time range.
- **Merge/Rejoin Split** joins one selected block with the touching pieces it was split from.
- **Trim** keeps only the part of each block inside the time range. **Cut** takes that part out.
- **Adjust Boundaries** sets the edges of each block to the time range. It brings back trimmed audio where the range reaches past the block.
- **Full** gives each block all of its audio back.
- **Align Left** and **Align Right** line up the selected blocks with the last one you picked. They need two blocks. Blocks locked in time stay where they are.
- **Group Blocks** ties two or more blocks together. A click selects the whole group, and a drag moves it as one. Grouped blocks share a color. The same command ungroups them. The session holds up to 63 groups.
- **Mute Blocks** silences the blocks. **Lock in Time** keeps them from moving in time. **Lock for Play Only** marks them, but playback ignores the mark. Each command switches off again when every selected block has it.
- **Remove Blocks**, or the `Delete` key, takes the blocks off the track.
- **Loop Duplicate...** puts copies after each selected block. See the Loop Duplicate section below.
- **Crossfade** has four shapes: **Linear**, **Sinusoidal**, **Logarithmic In** and **Logarithmic Out**. The toolbar button uses **Sinusoidal**. It needs a time range. A block that ends inside the range fades out, and a block that starts inside it fades in. The fades are volume envelope points, so you can edit them.
- **Edit > Undo** takes back the last block edit or envelope change.

### Envelopes

Each block has a volume envelope and a pan envelope.

- **View > Show Volume Envelopes** and **Show Pan Envelopes** draw them on the blocks.
- **Enable Envelope Editing** lets you change them. Drag a point to move it. Click the line to add a point. Drag an inner point well above or below the block to remove it.
- **Crossfade** turns on the volume envelopes so you can see its points.

## Menus on the tracks

### Time ruler menu

Right-click the time ruler. The menu has the **Display Time Format** choices, the three snapping switches, the zooms and **Edit Tempo...**.

- The time formats are the same as in **View > Display Time Format**. They set the ruler, the Time window and the **Sel** and **View** boxes in both views. **SMPTE Drop** and **SMPTE 29.97** stay greyed.
- **Zoom In**, **Zoom Out** and **Zoom Full** are always on. **Zoom to Selection**, **Zoom In to Left** and **Zoom In to Right** need a time range.
- **Snap to Cues**, **Snap to Loop Endpoints** and **Snap to Frames (Always)** stay greyed, as does **Define Custom Frames...**.

### Block menu

The block menu has the block edits listed above, **Mix Down to File** and **Mix Down to File (Mono)** for the selected blocks, and **Wave Block Properties...**. **Align Left** and **Align Right** show only when you select more than one block. The Crossfade items follow a greyed **Crossfade** label.

### Track menu

Right-click a track's control module, outside its name box.

- **Mix Down to Track (Bounce)** has four items: **All Waves**, **Selected Waves**, and the same two in mono. See the Mix down section below.
- **Mute Track**, **Solo Track**, **Solo Current Track Only** and **Arm Track for Record** switch each setting. A check mark shows what is on.
- **Track Volume...**, **Track Pan...** and **Track Properties...** open Track Info.
- **Rack Settings...** opens the Effects Rack. **Recording Device...** opens Recording Device.
- **Track Equalizer...** opens the Track Equalizers window.
- **Select All Blocks in Track** picks the blocks on that track.
- **Effects Settings...**, **Playback Device...** and **Insert/Delete Time...** stay greyed.

## Zoom and scroll

- The bar above the tracks shows the whole session.
- `Ctrl` or `Cmd` with the mouse wheel zooms around the pointer. `+`, `-` and `0` zoom in, out and to fit.
- `Shift` with the wheel, or a sideways swipe, scrolls in time. The wheel alone scrolls the tracks up and down.

## Play

`Space` plays and stops. **Play**, **Play to End**, **Play Looped** and **Pause** are on the transport and in the toolbar. The mix plays live, so a mute, a solo and a volume change are heard at once.

- With a time range, Play plays that range. Without one, it plays from the cursor.
- With the metronome on, Play adds its clicks. See the Metronome section below.

## Sessions

A session is the tracks, the blocks, their settings and the cursor.

- The browser saves the session itself, and you don't have to save it.
- **File > Close Session** empties the tracks. The files stay in the Files tab.
- **File > Close Session and Its Waveforms** empties the tracks and removes the files they use from the Files tab. It asks first, because closing a file removes it from this browser. Save any you want to keep before you close them.
- **File > Save Session As...** asks for a folder, then a name, `Untitled.ses` at first. It writes the `.ses` file and each wave as a WAV. If the folder already has that `.ses`, the app asks before it replaces it and the waves of the same names. Otherwise a new wave gets a number so it doesn't replace a file. Chrome won't let a web page use system folders or the top level of some folders, such as your home folder or Downloads, and says it "can't open this folder". Choose a folder inside one, or make one with the picker's New Folder button. After the save, the title bar shows the session's name.
- Browsers without folder access download the `.ses` and each wave instead.
- **File > Open Session...** reads a Cool Edit `.ses` file. In Chrome, Edge and other Chromium browsers you pick the `.ses`, then the folder with its waves. The app reads only the waves the session names, and adds each one to the Files tab, so **Close Session and Its Waveforms** can remove them later. Each open stores the waves in this browser again, so opening the same session again adds them again and takes more space. If storage is full, the session still opens, and the status bar names the waves it couldn't add.
- Other browsers ask you to pick the `.ses` together with its waves.
- A wave that isn't found, or that you didn't pick, shows as a silent block marked `(missing)`. The status bar lists the missing names.

A `.ses` file keeps the tempo and the metronome settings. See [Advanced Session Properties](session-props.md).

## Metronome

**Options > Metronome...** opens the Advanced Session Properties sheet on its Metronome tab. With **Enable Metronome** on, Play and Record add a click on each beat. Mixdowns and bounces leave the clicks out. [Advanced Session Properties](session-props.md) describes each control.

## Mix down

- **Edit > Mix Down to File** mixes all the blocks, or only the selected ones, into a new file named Mixdown. The file opens in the Edit View. If another file opened meanwhile, the mix is only added to the Files tab. Pick **All Waves** or **Selected Waves**, stereo or mono.
- **Edit > Mix Down to Empty Track (Bounce)** does the same, but puts the mix in one new block on the first empty track. The label names that track. The source tracks keep playing. With a time range, the bounce covers just the range. One **Undo** takes it back. The status bar tells you when no empty track is left.
- **File > Save Mixdown As...** downloads the whole session as `Mixdown.wav`, stereo, 32-bit float.
- Mono mixes take the mean of left and right.
- A long mix shows the Mix Down window with the percent done. Playback stops. **Cancel** or Escape ends the mix, and nothing is added. You can't edit, play or record until it ends, and the Mixers and Track Equalizers windows change nothing. Stop a recording before you mix down.
- A track's effects rack renders before a mixdown runs, so the mix has the effects.
- A mix of selected blocks doesn't include track effects. The status bar names the tracks mixed without them.
- If a rack didn't render, the mix still finishes, and the status bar names that track too.

## Record into tracks

1. Arm one or more tracks with **R**. The **Record** button and `R` stay greyed until a track is armed.
2. Put the cursor where the take should start. Select a time range to punch in.
3. Press **Record**. The session plays while you record, so you can play along.
4. Press **Stop**. The take is saved as a new file in the Files tab. It lands at the cursor on every armed track. **Edit > Undo** takes the take off every track; the file stays in the Files tab.

While you record, a block grows on each armed track, in the place the take will land, and the view pages to keep the record point on screen. Scroll or zoom to take over the view for the rest of the take. Clicks on the tracks do nothing until you press Stop, and nothing joins the session until then. Turn off **Live update during recording** in [Settings](settings.md) to skip the drawing.

With a time range, the take goes at the start of the range and is cut to its length. The app doesn't shift the take for the delay of your audio hardware. The metronome plays while you record, if it is on.

## Windows and dialogs

### Mixers

**View > Show Mixers Window** opens a window that stays open while you work. It has a strip for each of eight tracks. A strip shows the track name and these boxes:

- **H**, **M** and **L**: the high, mid and low EQ gains in dB.
- **Pan**: the pan, from -100 (left) to 100 (right).
- **M** and **S**: Mute and Solo.
- **dB** and the fader: the volume. The fader runs from -48 to +20 dB. The box takes values below -48 dB too.

The bar under the strips picks which eight tracks show. **Master** sets the volume of the whole mix. Every change applies at once.

### Track Equalizers

**View > Show Track EQ Window**, or **Track Equalizer...** in the track menu, opens the equalizer of the current track. The window shows the track name and a graph of the response. Click another track's controls to show its equalizer.

- **Lo**, **Mid** and **Hi** each have a gain from -32 to 32 dB, a frequency and a **Q**.
- The frequency runs from 20 Hz up to just under half the sample rate.
- **Lo** and **Hi** are shelves at first. Tick their **Band** box to make them peaking bands, which use their own **Q**. For a shelf, the **Q** box stays greyed.
- **Mid** is always a peaking band.
- **Flat** sets the three gains to 0 dB.
- A band with a gain of 0 dB is off.

Changes apply at once, so you hear them while the session plays.

### Effects Rack

The **FX** button, or **Rack Settings...** in the track menu, opens the track's effects rack. The title is Real Time Effects Configuration.

- **Available Effects** lists every effect preset, named by effect and preset, such as `FFT Filter: Rickaby (Gump - FFT)`. The Generate effects aren't in the list.
- **Add >>** puts the effect you pick at the end of **Current Configuration**. A rack holds up to 16 effects.
- **Remove** takes out the one you pick. **Move Up** and **Move Down** change the order.
- **OK** sets the rack. **Cancel** leaves it as it was.
- **Help** opens this page.

The track plays through its rack after its EQ and before its volume and pan. The app renders the track in the background after each change. The status bar shows its progress, and the track plays without the effects until the render is done. If a render fails, the status bar names the track, so you know which rack to fix.

### Track Info

**View > Show Track Properties** opens Track Info for the current track. **Track Volume...**, **Track Pan...** and **Track Properties...** in the track menu open it too.

- **Title** is the track name.
- **Volume** takes a number in dB. The bar runs from -48 to +20 dB.
- **Pan** takes a number from -100 (left) to 100 (right).
- **Mute**, **Solo** and **Record** set the same switches as the **M**, **S** and **R** buttons.
- **Playback Device** shows `Out 1` and stays greyed.
- **Recording Device** lists your microphones. The browser records from one at a time, so the choice sets the microphone for every track.

**OK** applies the changes. **Cancel** drops them. During a recording, **Record** and **Recording Device** stay greyed.

### Recording Device

A track's **Rec** button, or **Recording Device...** in the track menu, opens this dialog.

- The list shows your microphones. The choice applies to every track.
- **Left Channel**, **Right Channel** or **Stereo** picks what the track records.
- **16-bit** or **32-bit** picks the bit depth of the take.
- **Same for All Tracks** gives every track these settings.
- **Properties...** closes the dialog and opens Device Order.

During a recording, the settings stay greyed.

### Device Order

**Options > Device Order...** opens the Playback/Recording Devices dialog on its Recording Devices tab.

- **Playback Devices** lists `System default`, greyed. Playback uses the output the system picks.
- **Recording Devices** lists your microphones. The choice applies to every track.
- **Record to** picks **New file** or **Insert at cursor**. These apply to recordings in the Edit View. In the Multitrack View, a take always goes to the armed tracks.
- **Same for All Tracks** and **Properties...** stay greyed.

### Wave Block Properties

**Edit > Wave Block Properties...**, or the block menu, opens this dialog for one selected block. Each change applies at once, and **Close** ends the dialog.

- **Filename** shows the source file's name, greyed.
- **Time Offset** is where the block starts, in decimal time. It stays greyed while the block is locked in time.
- **Hue** is the block's color, a whole number from 0 to 255.
- **Volume** and **Pan** set the block's level. The volume bar runs from -48 to +20 dB.
- **Mute**, **Lock in Time** and **Lock for Play Only** are the same switches as the Edit menu's.

### Loop Duplicate

**Edit > Loop Duplicate...** puts copies after each selected block, on its track.

- **times** is the number of copies, from 1 to 1000.
- **No gaps - continuous looping** puts the copies end to end.
- **Evenly Spaced** starts each copy a set time after the last one. **Spacing** takes the time. It starts as the length of the first selected block, and stays greyed for **No gaps**.

The copies read the same source. A count or a spacing the app can't read keeps the dialog open. **Help** opens this page.

### Session Properties

**View > Advanced Session Properties...** sets the tempo, key, offset, metronome and notes of the session. See [Advanced Session Properties](session-props.md).

## What isn't built

The app leaves out the menu items it can't run: Group Color, the Cue List and others. A few controls stay greyed and are named above. The tracks don't have the per-track Lock, and playback uses one output.
