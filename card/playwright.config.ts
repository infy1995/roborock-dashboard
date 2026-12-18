// The browser tests of the card (e2e/), against the demo page; see
// scripts/wsl_e2e.sh.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  // Each test opens a page of its own, so the tests of one file can run at once.
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  // The junit file is what CI turns into the job summary (scripts/test_summary.py).
  reporter: [['list'], ['html', { open: 'never' }], ['junit', { outputFile: 'junit-e2e.xml' }]],
  use: {
    baseURL: 'http://127.0.0.1:5180',
    locale: 'en-GB',
    timezoneId: 'UTC',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run demo',
    url: 'http://127.0.0.1:5180',
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    {
      name: 'desktop',
      // Tests that need a touch screen are tagged @phone.
      grepInvert: /@phone/,
      use: { viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'phone',
      // Tests that set a desktop width are tagged @desktop.
      grepInvert: /@desktop/,
      testIgnore: /bundle\.spec\.ts/,
      use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
    },
  ],
});
