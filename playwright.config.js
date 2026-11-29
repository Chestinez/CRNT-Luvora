import { defineConfig, devices } from '@playwright/test';

const real = process.env.E2E_REAL === '1';
const port = Number(process.env.E2E_PORT ?? (real ? 3188 : 3187));
const baseURL = `http://127.0.0.1:${port}`;
const directory = real ? 'v3-real' : 'v3-fast';
export default defineConfig({
  testDir: './tests/e2e',
  testMatch: real ? '**/real.spec.js' : '**/onboarding.spec.js',
  workers: 1,
  retries: 0,
  timeout: real ? 120_000 : 30_000,
  expect: { timeout: real ? 70_000 : 7_000 },
  outputDir: `test-results/${directory}`,
  reporter: [['list'], ['html', { outputFolder: `playwright-report/${directory}`, open: 'never' }],
    ['json', { outputFile: `experiments/results/${directory}.json` }]],
  use: { ...devices['Desktop Chrome'], baseURL, screenshot: 'only-on-failure', trace: 'retain-on-failure',
    video: 'retain-on-failure' },
  ...(process.env.E2E_EXTERNAL === '1' ? {} : {
    webServer: { command: 'node tests/e2e/server.js', url: baseURL + '/onboarding.html',
      env: { E2E_PORT: String(port), E2E_REAL: real ? '1' : '0' }, reuseExistingServer: false, timeout: 90_000 },
  }),
});
