import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:4177',
    trace: 'retain-on-failure'
  },
  projects: [
    {
      name: 'auth-setup',
      testMatch: /auth\.setup\.ts/
    },
    {
      name: 'mobile-chromium',
      dependencies: ['auth-setup'],
      use: { ...devices['Pixel 7'], storageState: 'e2e/.auth/user.json' }
    }
  ],
  webServer: {
    command: 'pnpm dev --host 127.0.0.1 --port 4177 --strictPort',
    url: 'http://127.0.0.1:4177',
    reuseExistingServer: false,
    timeout: 30_000,
    env: {
      DB_PATH: ':memory:'
    }
  }
});
