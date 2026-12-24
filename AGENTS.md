# Cool Edit Pro

A 1:1 re-creation of Cool Edit Pro 2.1 as a browser app. TypeScript compiled by `tsc` to `public/dist/`, with no runtime dependencies. The deploy bundles it with esbuild instead. Every Cool Edit effect is there, with the Edit View, the Multitrack View, scripts and Favorites. `docs/features.md` describes each feature; read the part a task touches.

## Files

`src/` is split into layers (see `docs/standards.md`). `docs/architecture.md` describes every module; read the entries for the files you touch, and update them when a module's job changes. The rules that apply everywhere:

- `public/`: the published site. `index.html`, `styles.css`, `favicon.svg`, the manifest, `icons/` and `presets/` are tracked; the build writes `dist/`, `help/` and `sw.js` into it, gitignored.
- `src/start.ts`: the entry point. It takes the lock that lets one tab work at a time, then loads `main.ts`, so a waiting tab never opens the files.
- `src/main.ts`: the app and the `actions` table. Presentation can't import infrastructure, so `main.ts` builds the adapters and passes them to the presentation modules. Keep logic out of it, so it can be tested.
- `src/presentation/cool-edit-ui.ts` is generated layout data: the menus, toolbars, effects list and dialog templates. Don't edit it by hand.
- `src/domain/settings.ts`: every preset value. Change values here, not in `dsp.ts`.
- `src/domain/presets.ts`: the JSON preset and bundle formats, the validator for imported files, and the built-in bundle. `public/presets/rickaby.json` is that bundle as a file, published for download; a test keeps it in sync with `settings.ts`. Imports are capped: `PRESET_FILE_MAX_BYTES` (64 MiB) and 10000 presets or 1000 favorites per bundle, and the MCP server reads bundles to the same cap.
- `src/infrastructure/recorder-worklet.ts`: AudioWorklet that captures raw PCM and peak levels. Don't use MediaRecorder, because it records lossy Opus.
- `docs/help/`: the user manual. The README covers only what the app is and how to run it. When a change alters what the user does, update the help page that covers it.
- `test/<layer>/*.test.ts`: each test file sits at the same path as the `src` module it tests. `test/dom-ids.test.ts` checks the ids and actions in `main.ts` and `presentation/` against `public/index.html`. The `*-cases.json` files are reference output recorded from Cool Edit.

## Commands

- `npm run dev`: `tsc --watch` plus the server on :3000. AudioWorklet fails on `file://`. `npm start` builds once, then serves.
- `npm run format` and `npm run lint:fix`: oxfmt and oxlint, with fixes applied.
- `npm run bundle`: esbuild bundles and minifies the entry points into a fresh `public/dist/`: `start.js`, `chain-worker.js` (at the root, beside `start.js`, since the worker URL resolves from the bundle), `infrastructure/recorder-worklet.js` and `presentation/help-search.js`. A new worker, worklet or page script needs an entry point here. Deploy and CI only: it wipes the `tsc` output the dev server uses.
- `npm run check`: format check, lint, typecheck (including `tsconfig.core.json`, which has no DOM lib), then tests.
- `npm run test:browser`: bundles, then runs the Playwright tests in `test/browser/*.spec.ts` in Chromium: record, edit, reload and export. `npm run check` leaves them out. Run `npx playwright install chromium` once first. It wipes the `tsc` output, as `npm run bundle` does.
- `npm run help`: builds the help pages into `public/help/`, which `serve.mjs` serves and the Pages deploy publishes.
- `npm run precache`: writes the gitignored `public/sw.js` from `tools/precache.ts`, the service worker with a precache manifest of every published file. Run it after the build and `npm run help`.
- `npm run mcp`: starts the MCP server on stdio (`node mcp/server.ts`).
- CI: `.github/workflows/ci.yml` runs `npm run check`, `npm run build` and `npm run bundle` on each pull request to `main`, and `npm run test:browser` in the `e2e` job. The Node version is in `.nvmrc`. `.github/dependabot.yml` opens weekly grouped updates, 7 days after each release.
- Deploy: `.github/workflows/pages.yml` runs the checks, runs `npm run bundle`, runs `npm run help` and `npm run precache`, and publishes `public/` to GitHub Pages on each push to `main`. Pages can't set headers, so the Content Security Policy is a `<meta>` tag in `public/index.html`.

## Rules

- Follow `docs/standards.md`: four layers (presentation, application, domain, infrastructure), TypeScript rules, tests, lint, and formatting.
- Test-driven: write the failing test first, then the code. New logic goes in a testable module, not `main.ts`.
- Tests use Node's built-in runner on the `.ts` files directly. Imports use `.ts` extensions, and `rewriteRelativeImportExtensions` turns them into `.js` in `public/dist/`. Keep to erasable TypeScript syntax: no enums, namespaces, or parameter properties.

## Review

Local reviews and the GitHub review both follow [docs/review.md](docs/review.md), on top of this section, the rules above and `docs/standards.md`. The review (`.github/workflows/claude-code-review.yml`) runs when a PR opens, gets a push, reopens or leaves draft. It skips drafts, Dependabot and forks. Docs-only PRs are reviewed too. Its check fails when no review was posted, as on a PR that edits that workflow. `.github/workflows/claude.yml` answers `@claude` in issues and PR comments. Both use the `CLAUDE_CODE_OAUTH_TOKEN` secret.

- Skip `public/dist/`. Don't report what `npm run check` catches (layer imports, `dom-ids`, the preset sync test).
- TypeScript: `!` only on DOM lookups, units in number names (`attackMs`, `cutoffHz`), integer sample positions, and JSDoc on any function that changes a `Float32Array` in place.
- Boundaries: empty selection versus whole file, zero-length buffers, selections at the first and last sample, undo after cut, paste, and effects, sample rates other than 48 kHz, and NaN or clipping in DSP output.
- Nothing writes the raw samples store after recording ends. Preset values live in `src/domain/settings.ts`, not `dsp.ts`, and each test tolerance has a reason.
- An effect matches the recorded reference output, and its dialog's controls, Preview, Bypass and factory presets work.
- Docs: a feature change updates `docs/features.md`, and a module change updates `docs/architecture.md`.
- Security: imported WAV and preset JSON are validated with limits on counts and sizes; text goes in with `textContent`, and `innerHTML` takes only the app's own SVG. No inline scripts, `style` attributes, or `<style>` elements. A new script, worker, image, or network source is added to the CSP `<meta>` in `public/index.html`. `serve.mjs` serves only the app's files and listens on `127.0.0.1` unless `HOST` is set.
- Workflows: `permissions: {}` at the top with per-job grants, `persist-credentials: false`, `npm ci --ignore-scripts`, actions on their latest major version tag.
- Deploy: a new file the page loads sits in `public/` and has its type in `serve.mjs`. Nothing else goes in `public/`, since the deploy publishes all of it. If `favicon.svg` changes, redraw the PNGs in `public/icons/`.
- No code, art, or help text copied from Cool Edit.
- Blockers: audio is lost or corrupted (raw copy overwritten, wrong samples exported, undo breaks), or a file fails to open or save.
- Checks: `npm run format && npm run lint:fix && npm run check`, then `npm run test:browser` before a push that changes the app.
- QA, for changes under `src/presentation/` or `public/`: the dev server on :3000. Close dialogs with Cancel, never OK, don't change their audio, and close the tab after.

## Commits

`commit` reads this section.

- Ships by PR: work on a branch (`issue-<n>` for an issue), open a PR with `gh pr create`, and never commit or push to `main`. `claude[bot]` reviews and approves. The agent that opened the PR then turns on auto-merge (`gh pr merge --auto --merge`), but only once `claude[bot]` has approved the latest commit and each finding is fixed or answered. A green `claude-review` check is not an approval. Turn auto-merge off before another push. Greg merges PRs that get no review: Dependabot, forks, and PRs that edit `claude-code-review.yml`. The merge deploys to GitHub Pages; CI runs `npm run check` on each PR.
- Group `public/presets/rickaby.json` with the `src/domain/settings.ts` change it mirrors. Never commit `public/dist/`.
- Report the Pages run ID and URL.
