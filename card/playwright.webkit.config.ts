// The browser tests of the phone on WebKit, the engine of Safari and of every
// browser on an iPhone: the `webkit` job of .github/workflows/ci.yml.
import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

const phone = base.projects!.find((project) => project.name === 'phone')!;

export default defineConfig({
  ...base,
  // The same name and size: some tests ask for the project, others for the size.
  projects: [{ ...phone, use: { ...devices['iPhone 15'], ...phone.use } }],
});
