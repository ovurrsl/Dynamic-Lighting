import fs from 'node:fs'
import { chromium, defineConfig, devices } from '@playwright/test'

const hasBundledChromium = (() => {
  try {
    return fs.existsSync(chromium.executablePath())
  } catch {
    return false
  }
})()

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30_000,
  reporter: 'list',
  outputDir: 'test-results',
  use: {
    baseURL: 'http://127.0.0.1:3000',
    headless: true,
    trace: 'retain-on-failure'
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        ...(hasBundledChromium ? {} : { channel: 'chrome' })
      }
    }
  ],
  webServer: {
    command: 'npm run start -- -H 127.0.0.1 -p 3000',
    url: 'http://127.0.0.1:3000',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000
  }
})
