import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`. Requires Vite 8, which ships this option.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    // Unit tests live in test/unit, in the same folders as the code they test under src/ (test/unit/modules/<module>/...).
    include: ['test/unit/**/*.spec.ts'],
    // No test may start a timer that runs a job: the scheduler reads this variable.
    env: { SCHEDULED_JOBS: 'off' },
  },
});
