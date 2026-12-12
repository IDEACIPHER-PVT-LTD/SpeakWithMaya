import { defineConfig } from 'vitest/config';

// Unit tests for plain TypeScript modules (no React Native runtime). UI flows are not tested here.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
