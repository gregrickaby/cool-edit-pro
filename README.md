# Cool Edit Pro

Remember Cool Edit Pro? The audio editor from the early 2000s is back, and this time it runs in your browser. There's nothing to install. Open the page and start editing.

This is a re-creation of Cool Edit Pro 2.1. It looks like the original and gives the same output. It mixes up to 128 tracks and has almost every Cool Edit effect, including reverb, multitap delay, Echo Chamber, the equalizers, chorus, flanger and distortion.

Open the app at <https://gregrickaby.github.io/cool-edit-pro/>. For the manual, choose **Help > Contents** in the app, or read the [help pages online](https://gregrickaby.github.io/cool-edit-pro/help/index.html).

## Screenshots

### Edit View

![The Edit View with a stereo voice-over waveform open](docs/screenshots/edit-view.png)

### Multitrack View

![The Multitrack View with four tracks of blocks and their envelopes](docs/screenshots/multitrack-view.png)

## Features

- Start right away, with no install, plugins or runtime dependencies. After the first visit, the app works offline.
- Record and edit in the Edit View. Record from the mic, then select, cut, paste and undo on one waveform.
- Build a full mix in the Multitrack View. Use up to 128 tracks, with the mixer, track EQ, the metronome and `.ses` sessions.
- Get the sound you remember. Almost every Cool Edit effect is here, and the output matches the original. Each effect has its dialog, Preview, Bypass and factory presets.
- See what you hear with Frequency Analysis, Phase Analysis and Statistics.
- Save time on repeat work with scripts, batch processing and Favorites.
- Bring the files you have. The app opens WAV, MP3, Ogg, Opus, FLAC and M4A, or whatever else the browser can decode. It saves WAV, FLAC and MP3, and in Chrome and Edge also Opus and M4A.
- Hand the work to an AI assistant. An MCP server runs the app's effects on WAV files on your computer. See [Use it from an AI assistant (MCP)](#use-it-from-an-ai-assistant-mcp).

## How it works

Everything runs in your browser. There's no backend, account or upload, and your audio never leaves your computer.

- [IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API) stores your files, sessions, scripts and presets in the browser. A recording keeps an untouched raw copy next to the one you edit.
- An [AudioWorklet](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorklet) records from the mic as raw samples, with no lossy compression.
- The [Web Audio API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API) plays your audio and decodes the files you open, with [`decodeAudioData`](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/decodeAudioData).
- The whole app is written in TypeScript, compiled with `tsc`, with no framework and no runtime dependencies. The deploy bundles and minifies it with [esbuild](https://esbuild.github.io/), so the page loads one script instead of hundreds of modules. The same code runs in the browser, in the Node tests and in the MCP server.
- The effects are TypeScript too, not Rust compiled to WebAssembly. That keeps one language and one toolchain, and an effect works directly on the browser's audio arrays without copying samples into WebAssembly memory and back. They run in a [Web Worker](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API), so the page stays responsive during a long effect.
- The effects are tested against output recorded from the original program, as part of a suite of over 5,000 tests.
- A [service worker](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API) saves the app on your first visit, so it opens without a connection after that.

## Browser support

The app runs best in Chrome or Edge. Safari and Firefox run the core features and skip the ones they don't support.

- [Web Audio](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API), [AudioWorklet](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorklet) and [IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API): playback, recording, effects, and file storage in the browser. Every current browser has them.
- [File System Access](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API): Save writes back to the WAV you opened. Without it, Open uses a file input and Save downloads a WAV.
- [WebCodecs](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API), with File System Access: saving Opus and M4A. Without them, Save As offers WAV only.
- [Web MIDI](https://developer.mozilla.org/en-US/docs/Web/API/Web_MIDI_API): Music's Listen button plays the song on a MIDI output.
- [Document Picture-in-Picture](https://developer.mozilla.org/en-US/docs/Web/API/Document_Picture-in-Picture_API): Pop Out moves the analysis, mixer and track EQ windows into windows of their own.
- [Screen Wake Lock](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API): keeps the screen on while the app records or plays.

## Run locally

```sh
npm install
npm run dev
```

Then open <http://localhost:3000>. `npm run dev` recompiles when you save. `npm start` builds once and serves. The local server never caches, so changes show on reload.

`npm run check` runs the format check, lint, typecheck and tests.

## Use it from an AI assistant (MCP)

The repo includes a Model Context Protocol server. It lets an assistant such as Claude process WAV files on your computer with the app's own effects.

You need a clone of this repo and a Node version that runs TypeScript directly (Node 22.18 or later). The server has no dependencies. Start it on stdio with:

```sh
npm run mcp
```

The server has four tools:

- `list_presets` lists the built-in presets and favorites. Pass a bundle file to list its presets too.
- `apply_preset` runs a preset or favorite by name on a whole WAV. It takes an input, a preset, an output and an optional bundle.
- `normalize` takes an input, an output and a percent above 0 and up to 100, where 100 is 0 dBFS. It changes both channels equally.
- `info` reports the format, length and peak of a WAV.

A bundle is a preset `.json` file exported from the app. Pass absolute paths, since relative ones resolve against the server's working directory. The tools overwrite the output file if it exists.

For Claude Desktop or Claude Code, add the server to your config:

```json
{
  "mcpServers": {
    "cool-edit-pro": {
      "command": "node",
      "args": ["/path/to/cool-edit-pro/mcp/server.ts"]
    }
  }
}
```

In Claude Code, one command does the same:

```sh
claude mcp add cool-edit-pro -- node /path/to/cool-edit-pro/mcp/server.ts
```

## Contributing

Bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). The license covers this project's code only. It grants no rights to the Cool Edit name; see the disclaimer below.

## Support

This project is free, and I build it in my spare time. If it brought back good memories or saved you some work, you can chip in through [GitHub Sponsors](https://github.com/sponsors/gregrickaby), [Buy Me a Coffee](https://buymeacoffee.com/gregrickaby), [Venmo](https://venmo.com/u/GregRickaby) or [PayPal](https://www.paypal.com/paypalme/GregRickaby). Thank you.

## Disclaimer

This is an independent fan project. Syntrillium Software made Cool Edit Pro, and Adobe bought it in 2003. Neither company made, endorses or supports this app. Cool Edit and Cool Edit Pro are trademarks of their owners. This project uses the names only to say what the app re-creates.

The app contains no code, images or help text from Cool Edit Pro, and it doesn't need any part of the original software to run.
