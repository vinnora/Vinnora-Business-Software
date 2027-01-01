import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Server code runs in Node against an in-memory database (tests/setup.ts), never the one in ./data.
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      'next/headers': path.resolve(import.meta.dirname, 'tests/stubs/headers.ts'),
      'next/server': path.resolve(import.meta.dirname, 'tests/stubs/server.ts'),
      'next/cache': path.resolve(import.meta.dirname, 'tests/stubs/cache.ts'),
      'next/navigation': path.resolve(import.meta.dirname, 'tests/stubs/navigation.ts'),
    },
  },
  test: { include: ['tests/**/*.test.ts'], setupFiles: ['tests/setup.ts'], testTimeout: 60_000, hookTimeout: 120_000, maxWorkers: 2 },
});
