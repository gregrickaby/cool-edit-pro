# Contributing

Thanks for helping. Bug reports, fixes and new features are all welcome.

## Report a bug

Open an issue. Say which browser you use, what you did, what you expected, and what happened. If a file triggers it, say its format, sample rate and length.

## Set up

You need Node 22.18 or later.

```sh
npm install
npm run dev
```

Then open <http://localhost:3000>. `npm run dev` recompiles TypeScript when you save. The app has no runtime dependencies, so please don't add any.

## Make a change

1. Read the docs for the part you're changing:
   - [`docs/standards.md`](docs/standards.md): the four layers, TypeScript rules, tests, formatting and security.
   - [`docs/architecture.md`](docs/architecture.md): what each module does.
   - [`docs/features.md`](docs/features.md): how each feature behaves.
2. Write a failing test first, then the code. Tests sit at the same path as the module they test, under `test/`.
3. Put new logic in a module you can test, not in `src/main.ts`.
4. Run the checks:

   ```sh
   npm run format && npm run lint:fix && npm run check
   ```

   If the app changed, also run `npm run test:browser`. Run `npx playwright install chromium` once first. The tests replace the build the dev server uses, so start `npm run dev` again afterwards.

5. Try the change in the browser on the dev server.
6. Update the docs. A feature change goes in `docs/features.md`, a module change in `docs/architecture.md`, and anything a user does differently in the help pages under `docs/help/`.

Some rules that are easy to miss:

- Don't edit `src/presentation/cool-edit-ui.ts` by hand. It's generated.
- Preset values live in `src/domain/settings.ts`. A test keeps `public/presets/rickaby.json` in sync with it.
- Don't edit the `*-cases.json` files. They hold the reference output the effects are tested against.
- No inline scripts, `style` attributes or `<style>` elements. The Content Security Policy in `public/index.html` blocks them.
- Don't copy code, images or help text from Cool Edit Pro. Everything here is written from scratch.

## Open a pull request

Open it against `main`. Keep it to one change and explain what it does and why. Use a [Conventional Commits](https://www.conventionalcommits.org/) title, such as `fix: keep the selection after undo`. CI runs `npm run check`, the build and the browser tests (`npm run test:browser`) on every pull request.

By contributing, you agree that your work is released under the [MIT License](LICENSE).
