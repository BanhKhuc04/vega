import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/tests/**/*.test.ts', 'dashboard/tests/**/*.test.ts', 'tools/*/tests/**/*.test.ts', 'brain/tests/**/*.test.ts'],
    environment: 'node',
    // finding 105: pure-compute tests take 0.2-0.6 s idle but 5-11 s on a loaded machine; 5 s was too tight
    testTimeout: 20_000,
    hookTimeout: 20_000,
    // DOM-based tests opt in with a `// @vitest-environment jsdom` comment.
  },
});
