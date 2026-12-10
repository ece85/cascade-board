import { defineConfig } from '@playwright/test'

const chrome = process.env.CHROME_PATH || '/usr/bin/google-chrome'

export default defineConfig({
  testDir: 'e2e',
  timeout: 45000,
  use: {
    baseURL: 'http://127.0.0.1:8787',
  },
  projects: [
    {
      name: 'iphone',
      use: {
        browserName: 'chromium',
        viewport: { width: 390, height: 844 },
        launchOptions: {
          executablePath: chrome,
          args: ['--no-sandbox', '--disable-dev-shm-usage'],
        },
      },
    },
  ],
})
