// Browser tests against the bundled build in public/dist. `npm run test:browser` bundles first.
import { defineConfig, devices } from '@playwright/test'

// Not the dev server's 3000, so a running dev server's unbundled output is never what gets tested.
const port = 4187
const url = `http://127.0.0.1:${port}`

export default defineConfig({
  testDir: 'test/browser',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: 'list',
  use: { baseURL: url, trace: 'retain-on-failure' },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
      },
    },
  ],
  webServer: { command: 'node serve.mjs', env: { PORT: String(port) }, url, reuseExistingServer: false },
})
