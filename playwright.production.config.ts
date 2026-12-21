import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e-production',
  timeout: 30_000,
  workers: 1,
  use: {
    trace: 'retain-on-failure'
  },
  projects: [
    {
      name: 'production-chromium',
      use: { ...devices['Desktop Chrome'] }
    }
  ]
});
