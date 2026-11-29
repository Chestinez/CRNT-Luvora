import { defineConfig, devices } from '@playwright/test';
const port = Number(process.env.DISCOVERY_PORT ?? 3191);
const baseURL = 'http://127.0.0.1:' + port;
export default defineConfig({
  testDir: 'tests/e2e', testMatch: 'discovery.spec.js', workers: 1,
  timeout: 45_000,
  reporter: [['list'], ['json', { outputFile: 'experiments/results/discovery-e2e.json' }]],
  outputDir: 'test-results/discovery',
  use: { ...devices['Desktop Chrome'], baseURL, screenshot: 'only-on-failure', trace: 'retain-on-failure',
    ...(process.env.DISCOVERY_CHROME ? { launchOptions: { executablePath: process.env.DISCOVERY_CHROME } } : {}) },
  ...(process.env.DISCOVERY_EXTERNAL === '1' ? {} : {
    webServer: { command: 'node tests/e2e/discovery-server.js', url: baseURL + '/discovery-lab.html', timeout: 90_000 },
  }),
});
