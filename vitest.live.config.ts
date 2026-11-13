import { defineConfig } from 'vitest/config';

/**
 * Live tests against the real API (read-only, production account). Only this
 * config collects *.live.ts files, so `npm test` and CI never run them.
 */
export default defineConfig({
  test: {
    include: ['test/live/**/*.live.ts'],
    env: { BEDBOOKING_LIVE_TESTS: '1' },
    testTimeout: 30_000,
    // One file, run in order: later tests use IDs found by earlier ones.
    fileParallelism: false,
    sequence: { concurrent: false },
  },
});
