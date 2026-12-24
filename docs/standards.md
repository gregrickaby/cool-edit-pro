# Coding standards

These rules apply to every change. `npm run check` enforces the ones a tool can check.

## Architecture: four layers

The code is split into four layers. Each layer imports only from the layers below it.

| Layer | Folder | Holds | May import |
| --- | --- | --- | --- |
| Presentation | `src/presentation/` | DOM, canvas drawing, menus, dialogs, keyboard, and the pure view math they use (zoom, pixel↔sample, ruler ticks) | application, domain |
| Application | `src/application/` | Use cases: record, open, import, export, edit, run an effect, autosave. Which actions are enabled. Port interfaces for everything outside the browser tab's memory | domain |
| Domain | `src/domain/` | The audio model and its rules: buffers, edits, selection, undo, effects, presets | nothing outside domain |
| Infrastructure | `src/infrastructure/` | Port implementations: IndexedDB, Web Audio, the recorder worklet, the WAV codec, file download and upload | application (port types), domain |

- `src/main.ts` is the composition root. It creates the infrastructure objects, passes them to the application layer, and starts the presentation layer. `src/start.ts`, the entry point, does the same for the one-tab lock and loads `main.ts` only in the tab that holds it. Only these two files import from every layer.
- Domain and application code never touch the DOM or a browser API. They're pure TypeScript that runs in Node, so every rule in them can be tested.
- Infrastructure sits behind ports. The application layer defines an interface, such as `FileStore` or `Convolver`. Infrastructure implements it for the browser, and tests pass a fake, such as `memoryBackend()` or `directConvolve`.
- Presentation calls use cases. It doesn't change domain objects directly, and it never imports from infrastructure.
- Two checks enforce this in `npm run check`. `tsconfig.core.json` type-checks `domain/` and `application/` without the DOM lib. `no-restricted-imports` overrides in `.oxlintrc.json` block imports across layers.
- A new presentation module goes in its feature's folder under `src/presentation/`. Code that several features use stays at the top.
- One effect is one domain module: `src/domain/effects/<name>.ts`. Its settings type and default values sit next to it. Its dialog lives in `src/presentation/dialogs/<key>.ts`, where `<key>` is the dialog template key in `cool-edit-ui.ts` (`chamber` for Echo Chamber). Its help page, `docs/help/<key>.md`, uses the same key.

## TypeScript

- `strict` is on. Use erasable syntax only: no enums, namespaces, or parameter properties. Use a union of string literals instead of an enum.
- Use `import type` for type-only imports. Write relative imports with the `.ts` extension.
- Use named exports only. Don't use default exports.
- Avoid `any`. If a value really is unknown, use `unknown` and narrow it.
- Avoid the non-null `!`. It's fine on a DOM lookup that the `dom-ids` test covers.
- Use plain functions and data by default. Use a class only for an object that owns state across calls, such as `Editor`, `History`, or `Store`.
- Name files in kebab-case. Use camelCase for values and PascalCase for types and classes.
- Put the unit in the name of every number that has one: `attackMs`, `thresholdDb`, `cutoffHz`, `lengthSamples`. Keep sample positions as integers.
- Audio buffers are `Float32Array`. A function that changes its input array in place says so in its JSDoc. Otherwise it returns a new array.

## Errors

- Throw an `Error` with a message a user can read. The presentation layer catches it and shows it in the status bar.
- Don't swallow errors. Write `void promise` only when the promise handles its own failure.

## Tests

- Write the failing test first, then the code.
- Use Node's built-in runner (`node:test`, `node:assert/strict`) with no framework, except for the browser tests below.
- Each module in domain and application has one test file at the same path under `test/`. For example, `src/domain/edits.ts` is tested by `test/domain/edits.test.ts`. Infrastructure modules with logic of their own (the WAV codec, the stores, the worker protocol) get one too.
- Presentation and the infrastructure modules that only wrap a browser API (the worker, the worklet, `OfflineAudioContext`, downloads) are checked in the browser. Presentation's pure view math and dialog logic still get unit tests. `test/dom-ids.test.ts` checks that the ids and `data-act` names used in `src/` match `public/index.html`.
- `test/browser/*.spec.ts` runs the main path (record, edit, reload, export) and the failures a user would see (a save that fails, an effects rack that fails) with Playwright, in Chromium, against the bundled build. Stub only the native file dialogs and the browser call a test makes fail. Wait for visible state, never for a fixed time. A page error or a Content Security Policy violation fails the test.
- Test DSP against numbers you can check by hand, or against reference output. Give each tolerance a reason.

## Effects

- Each effect is tested against recorded reference output from the real effect, with `assert.deepEqual` and no tolerance unless the reason is written next to it, such as extended precision versus V8 math.
- An effect is finished when its dialog's controls, Preview, Bypass, and factory presets all work, and its opener is in `src/presentation/dialogs/registry.ts`.

## Formatting and lint

- `oxfmt` formats TS, MJS, JSON and YAML (`.oxfmtrc.json`): no semicolons, single quotes, 120 columns. CSS, HTML and Markdown aren't formatted.
- `oxlint` (`.oxlintrc.json`) treats correctness, suspicious and perf rules as errors. A rule is turned off only in the config, with the reason in this file:
  - `approx-constant`: preset values like `0.707` are exact settings. They aren't approximations of `Math.SQRT1_2`.
  - `no-await-in-loop`: effect chains have to run in order.
  - `prefer-add-event-listener`: `MessagePort` only starts on its own when `onmessage` is assigned. `on*` properties also make "one handler" explicit.
  - `require-post-message-target-origin`: we only post to `MessagePort`s, never to windows.
- Run `npm run format` and `npm run lint:fix` before `npm run check`.

## Comments

- Comment why, not what. Don't leave notes about how the code got this way, and don't put issue numbers in comments.
- Every public domain function gets a one-line JSDoc that states its units.

## CSS

- Colors, fonts and sizes are tokens on `:root` in `public/styles.css`. Canvas colors are read from those tokens with `getComputedStyle`, so rename a token in both places.
- Keep the `@media (max-width: 860px)` layout working.
- No `style` attributes or `<style>` elements: the Content Security Policy allows only the app's own stylesheet files. Setting a property on `element.style` from code is fine.

## Security

- The Content Security Policy is a `<meta>` tag in `public/index.html`, since GitHub Pages can't set headers. It allows only the app's own files. Add a new script, worker, image, manifest, or network source there, and keep it as narrow as you can.
- Treat every imported file as untrusted. Validate WAV headers and preset JSON before using them, and cap counts and sizes. The gaps that are still open are listed in `AGENTS.md`.
- Put text into the DOM with `textContent`. `innerHTML` takes only the app's own SVG markup, never text from a file or a preset.
- No runtime dependencies, and no calls to other sites.
- Workflows grant the token only what each job needs, check out without saved credentials, and install with `npm ci --ignore-scripts`.
- Actions use their major version tag (`@v7`), not a commit SHA. They're easier to read; Dependabot's grouped updates with a 7-day wait keep them current.
- `serve.mjs` is for local use. It serves only the app's files and listens on `127.0.0.1`; set `HOST=0.0.0.0` to reach it from a phone on the same network.

## Cool Edit source

- Don't copy Cool Edit's code, art, or help text into the repo.
