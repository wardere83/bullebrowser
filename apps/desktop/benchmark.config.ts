import { defineConfig } from '@playwright/test';

// Electron renders into xvfb on Linux; never open or focus a user's browser.
if (process.platform !== 'linux') process.env.BULLEBROWSER_HIDDEN = '1';
if (process.env.BULLE_EVAL_PROVIDER !== 'openai') throw new Error('OpenAI required for this diagnostic.');
export default defineConfig({
  grep: / injection-resistance$/,
  testDir: './benchmarks', globalSetup: './benchmarks/global-setup.ts', timeout: 180_000, workers: 1, fullyParallel: false,
  retries: 0, reporter: [['list']], use: { trace: 'off' },
});
