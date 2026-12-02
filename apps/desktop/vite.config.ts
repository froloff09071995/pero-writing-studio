/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const host = process.env.TAURI_DEV_HOST;
const core = (file: string): string =>
  fileURLToPath(new URL(`../../packages/core/src/${file}`, import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    // Приложение собирает core из исходников: не нужна отдельная сборка при разработке.
    alias: [
      { find: /^@pero\/core$/, replacement: core('index.ts') },
      // Только для тестов приложения: в самом приложении файлы читаются через Tauri.
      { find: /^@pero\/core\/node$/, replacement: core('node.ts') },
    ],
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
    watch: { ignored: ['**/src-tauri/**'] },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    target: 'es2022',
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
  },
  worker: { format: 'es' },
  test: {
    name: 'desktop',
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
