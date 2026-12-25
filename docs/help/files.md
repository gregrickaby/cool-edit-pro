# Files

Your files live in this browser, and your edits are kept as you work. Saving writes a file to your disk.

Files up to an hour long are kept. In a private window, edits to an hour-long file can't be saved, because there isn't room for both the old copy and the new one.

## Make and open files

- **File > New** makes an empty file. Pick the sample rate, mono or stereo, and the resolution: 8-bit, 16-bit or 32-bit float. The default is 48 kHz stereo 32-bit float.
- **File > Open** reads WAV files: 8, 16, 24 or 32-bit PCM, or 32 or 64-bit float, mono or stereo. It also reads MP3, AAC, Opus, Ogg and FLAC files, as far as your browser can decode them.
- The Organizer's **Files** tab lists your files. Click one to open it.
- To select several files, Shift-click to select a range, or Cmd-click (Ctrl-click on Windows and Linux) to add or remove one file. Selecting this way doesn't open a file.

## Save and export

- **File > Save** writes the WAV back to the file you opened, in Chrome and Edge. With no file on disk yet, it asks like Save As.
- **File > Save As** asks where to save a WAV in the file's own format, then remembers it. Other browsers download it.
- **File > Save Copy As** saves a WAV and leaves the file's save target alone.
- **File > Save Selection** saves the selected part of the open file as a new WAV, suggesting the file's name with ` selection` before `.wav`. The open file, its selection, undo history and save target stay as they are. When only one channel of a stereo file is selected, only that channel is saved, as mono.
- In Chrome and Edge, **Save As**, **Save Copy As** and **Save Selection** can also save **FLAC** (`.flac`), **MP3** (`.mp3`), **Opus** (`.opus`) or **M4A** (AAC, `.m4a`). Pick the type in the save dialog, or end the name with the extension. A type your browser can't encode isn't listed, and typing its extension shows an error without writing the file.
- FLAC is lossless. 8 and 16-bit files are saved as 16-bit FLAC. 32-bit float files are saved as 24-bit FLAC. FLAC can't store float, so levels over 0 dB are clipped.
- MP3 is saved at 192 kbps. It needs 32, 44.1 or 48 kHz, so other rates are converted. A rate that divides evenly into one of those, or is a whole multiple of it, goes to that one: 22.05 and 88.2 kHz become 44.1 kHz, 96 kHz becomes 48 kHz. Any other rate goes to the nearest.
- Opus is saved at 48 kHz and 128 kbps, so other rates are converted. AAC is saved at the file's rate and 192 kbps.
- In Firefox and Safari, Save As, Save Copy As and Save Selection download a WAV. To get FLAC or MP3 there, use **Batch Process** and pick it as the Output Format.
- **File > Save** only writes WAV files. After you save a FLAC, MP3, Opus or M4A file, Save still asks where to save.
- **File > Export Raw Recording** saves a take as it came from the mic, before any edits.
- Each file keeps its raw recording, so edits never touch it.

## Sessions

- **File > Open Session** opens a Cool Edit `.ses` file. In Chrome and Edge, pick the `.ses`, then the folder that holds its waves. The app reads only the waves the session names. If you cancel the folder, or a wave isn't there, its blocks show as "(missing)" and play silence. Other browsers ask you to pick the `.ses` together with its waves.
- **File > Save Session As** asks for a folder, then a name, and writes the `.ses` and its waves there. A `.ses` of the same name in the folder is replaced after you confirm, along with waves of the same names. Other waves get a number instead of overwriting a file. Chrome won't let a web page use system folders or the top level of some folders, such as your home folder or Downloads, and says it "can't open this folder". Choose a folder inside one, or make one with the picker's New Folder button. Other browsers download the files.

## Close a file

**File > Close**, or the Close button in the Files tab, removes the selected files from this browser. With one file selected, that's the open file. It asks first, once for all the selected files:

- **Yes** saves each file, then closes them. A file you opened from disk is written back to it. With one file not yet on disk, you pick where it goes. With several, in Chrome and Edge, you pick one folder and they're all saved there as WAVs; a name already in the folder gets a number. Other browsers download them. If you cancel, nothing closes.
- **No** closes without saving.
- **Cancel** keeps the files open.

If the open file closed, the next file in the Files tab opens in its place.

## Change the format

**Edit > Convert Sample Type** changes the sample rate, the channels and the resolution. Going to mono mixes left and right. Going to fewer bits adds dither, unless you turn it off. With dither on, you can also pick a noise shaping, which moves the dither noise toward the frequencies you hear least.

## If autosave fails

A message says when your latest work couldn't be saved in this browser, often because its storage is full. After the first message, the status bar reports further failures.

- Keep a copy on your disk with **File > Save As**, or **File > Save Session As** for a multitrack session.
- Until the open file is saved in this browser, you can't open another one, from the **Files** tab or your disk, or make a new one. **Save As** keeps a copy on your disk, but doesn't change this. The status bar says which file isn't saved. If freeing space (below) doesn't help, close that file: click its name in the **Files** tab, choose **File > Close**, and answer **Yes** to save it to your disk first. A recording you just finished is still kept if the browser has room for it. One that makes a new file is saved and listed in the **Files** tab, the open file stays open, and the status bar says why the take didn't open. One recorded into the open file is on screen but not saved. After a reload, the app saves that recording as a new file.
- To free space, close files you don't need. Closing removes a file and its raw recording from this browser. In the **Files** tab, Cmd-click (Ctrl-click on Windows and Linux) to add a file to the selection or take it out, without opening it. Select only the files you don't need, not the open file. Then click **Close File**, and answer **Yes** to save the files to your disk first, or **No** to remove them.
- The app tries again after your next edit. The status bar says when autosave is working again.

## One tab at a time

Cool Edit Pro works in one tab at a time. A second tab says the app is open in another tab, and shows a **Use Here** button.

**Use Here** saves your work in the other tab, then moves the app to the tab you're on. The other tab shows the message instead. The undo history and the clipboard are lost.

The app can stay in the other tab. The message says why:

- **It's recording.** Stop the recording there, then click **Use Here** again.
- **It's still working on something,** such as an effect, a mixdown, a script, a new file or a save to disk. The **File > Close** question counts too, and so does a file picker from **File > Open**, **File > Open Session**, **File > Close** or a save command. So does a script you're recording, or haven't yet added to a collection. Finish it there, then click **Use Here** again.
- **It's still starting.** Wait a moment, then click **Use Here** again.
- **The app is already moving to another tab.** Use it in that tab, or click **Use Here** again after it has moved.
- **It couldn't save its work.** The message gives the reason. See **If autosave fails** above, then click **Use Here** again.
- **It didn't answer.** A message left open there, such as the one **File > Delete** shows, stops it from answering. Answer it, then click **Use Here** again. If that doesn't help, close the other tab and click **Use Here** again.
- **It's taking a long time to save.** A long file can take a while, and the app moves when the save finishes. You can click **Use Here** to ask again. If it never finishes, close the other tab, which loses what it hadn't saved.

If the app can't load, the message says why. Reload the page to try again, or click **Use Here** in another tab.

Some browsers can't tell whether another tab is open. In those, don't work in two tabs at once, since one can overwrite the other's work.

## Where files are kept

- Files stay in this browser, on this site only. A file saved on `localhost` doesn't show on the hosted site.
- Clearing the site's data deletes your files. Export anything you want to keep.
- If the browser asks before it closes the tab, the app is recording or has work it hasn't saved yet. Stop the recording, or wait for the save to finish, then close the tab. If a message says the save failed, see **If autosave fails** above.
