import { defineConfig, devices } from '@playwright/test'
import { useMock } from './e2e/config'

/**
 * End-to-end suite: the real Vite + Worker dev server, a real browser and the
 * real Supabase project the test account lives in. Google sign-in cannot be
 * automated, so `e2e/support.ts` authenticates the test user with a password
 * grant and hands the tokens to the app; see that file for the env it needs.
 *
 * Bir kez `bunx playwright install --with-deps chromium` çalıştır. `sudo`
 * yoksa (kısıtlı kum havuzu) eksik sistem kütüphanelerini yerel bir klasöre
 * açıp LD_LIBRARY_PATH ve FONTCONFIG_PATH ile göster; hangilerinin eksik
 * olduğunu Playwright'ın "error while loading shared libraries" satırı söyler.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  // One dev server and one local database: run the files one at a time.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  // `.dev.vars` is written by e2e/env.ts before the servers start; doing it in
  // globalSetup made Vite restart the dev server in the middle of a test.
  // Without a real project the suite runs the session hand-off check against
  // a local GoTrue stand-in, so the mechanism is exercised on every run.
  webServer: [
    ...(useMock
      ? [
          {
            command: 'bun run e2e/mock-supabase.ts',
            url: 'http://127.0.0.1:54321/auth/v1/health',
            reuseExistingServer: true,
            timeout: 30_000,
            stdout: 'pipe' as const,
            stderr: 'pipe' as const,
          },
        ]
      : []),
    {
      // `wrangler dev` serves the built client and the Worker API from one
      // origin, which is exactly what ships. It has to run on **Node**: under
      // Bun, Wrangler cannot forward requests to the Worker (Bun's fetch
      // ignores the dispatcher Miniflare routes through, oven-sh/bun#39247),
      // and the Cloudflare Vite plugin cannot start its dev server there
      // either. The build is part of the command so a fresh checkout needs
      // nothing else.
      command:
        'bun run build && node node_modules/wrangler/bin/wrangler.js dev --port 4173 --ip 127.0.0.1 --config wrangler.jsonc',
      // `/`, not `/api/health`: the HTML path must be warm too, otherwise the
      // first navigation can race the asset pipeline and come back empty.
      url: 'http://127.0.0.1:4173/',
      reuseExistingServer: true,
      timeout: 180_000,
      stdout: 'pipe' as const,
      stderr: 'pipe' as const,
    },
  ],
})
