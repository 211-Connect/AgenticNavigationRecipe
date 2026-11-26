import { defineConfig, devices } from '@playwright/test';

// The browser tests run the whole stack with no keys: the agent server uses the scripted
// model and recorded V2 answers (DEMO_OFFLINE=1). Ports differ from `make dev` on purpose,
// so a test run never talks to a server you have open.
const API_PORT = Number(process.env.E2E_API_PORT ?? 8123);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3123);

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  // The scripted model waits on purpose (OFFLINE_*_DELAY_MS below), several times a turn.
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${WEB_PORT}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', testIgnore: /mobile/, use: { ...devices['Desktop Chrome'] } },
    // The phone is the first layout, so it gets its own run: 390 wide, touch, no hover.
    { name: 'phone', testMatch: /mobile/, use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } } },
  ],
  webServer: [
    {
      command: `uv run uvicorn care_plan_api.server:app --port ${API_PORT}`,
      cwd: '../..',
      // The reply takes a moment, as a streamed one does: cards appear while the run is
      // still going. Taps must work once it ends (they did not, when cards kept their own
      // run status: a listener added mid-run never hears the run finish).
      // The read takes a moment too, so the ack and the emergency question show while the
      // model is still reading, and a tap on the question is held until the run stops.
      env: { DEMO_OFFLINE: '1', OFFLINE_REPLY_DELAY_MS: '1500', OFFLINE_READ_DELAY_MS: '1500' },
      url: `http://localhost:${API_PORT}/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: `pnpm exec next dev -p ${WEB_PORT}`,
      env: { AGENT_URL: `http://localhost:${API_PORT}/agent`, NEXT_DIST_DIR: '.next-e2e' },
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
    },
  ],
});
