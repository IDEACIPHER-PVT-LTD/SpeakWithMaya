import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Unit tests for plain TypeScript modules (no React Native runtime). UI flows are not tested here.
export default defineConfig({
  resolve: {
    // Same as tsconfig "paths": "@/*" -> "./src/*".
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
