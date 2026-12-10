import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './e2e', workers: 1, timeout: 90_000,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { actionTimeout: 10_000, baseURL: 'http://127.0.0.1:14200', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: [
    { command: 'node ../scripts/ci/e2e-backend.mjs', url: 'http://127.0.0.1:15256/api/auth/status', timeout: 120_000, reuseExistingServer: false },
    { command: 'npm start -- --host 127.0.0.1 --port 14200 --proxy-config e2e/proxy.json', url: 'http://127.0.0.1:14200', timeout: 120_000, reuseExistingServer: false },
  ],
});
