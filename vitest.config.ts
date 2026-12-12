import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Tests run against shared's TypeScript source, so they never depend on a stale shared/dist.
    alias: { '@rento/shared': fileURLToPath(new URL('./shared/index.ts', import.meta.url)) },
  },
  test: {
    include: ['shared/**/*.test.ts', 'server/**/*.test.ts', 'tools/**/*.test.ts'],
  },
});
