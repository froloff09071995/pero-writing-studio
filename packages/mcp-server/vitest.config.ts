import { fileURLToPath } from 'node:url';
import { defineProject } from 'vitest/config';

const core = (p: string): string => fileURLToPath(new URL(`../core/src/${p}`, import.meta.url));

export default defineProject({
  resolve: {
    // Тесты используют исходники core напрямую, без предварительной сборки.
    alias: [
      { find: /^@pero\/core\/node$/, replacement: core('node.ts') },
      { find: /^@pero\/core$/, replacement: core('index.ts') },
    ],
  },
  test: {
    name: 'mcp-server',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
  },
});
