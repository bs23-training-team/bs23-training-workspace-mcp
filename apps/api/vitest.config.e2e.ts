import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // The e2e tests write lessons to the local disk, never to Supabase. The flag is explicit: the API refuses to start without a storage.
    // SCHEDULED_JOBS=off: no test may start a timer that runs a job.
    env: { LESSON_STORAGE: 'local', SCHEDULED_JOBS: 'off' },
  },
});
