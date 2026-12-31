import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // Tests live in test/, in the same folders as the code they test under src/ (test/features/<feature>/...).
  test: { include: ['test/**/*.test.{ts,tsx}'], environment: 'node' },
});
