import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    // End-to-end tests live in test/e2e (they need the local test database, see docs/setup.md).
    include: ['test/e2e/**/*.e2e-spec.ts'],
    // The e2e tests write lessons to the local disk, never to Supabase. The flag is explicit: the API refuses to start without a storage.
    // SCHEDULED_JOBS=off: no test may start a timer that runs a job.
    env: { LESSON_STORAGE: 'local', SCHEDULED_JOBS: 'off' },
    // 20 s, not vitest's 5 s: the full suite runs many files in parallel against one database, and a test that takes
    // 400 ms alone can take over 5 s then (see docs/setup.md, "Running the e2e tests").
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
