import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Изображения проекта показываются как Blob URL (views/images.ts): без `blob:` в img-src
// собранное приложение их не покажет, а в режиме разработки ошибку не видно.
describe('CSP приложения', () => {
  it('разрешает Blob URL для изображений', () => {
    const conf = JSON.parse(
      readFileSync(new URL('../../src-tauri/tauri.conf.json', import.meta.url), 'utf8'),
    );
    const csp: string = conf.app.security.csp;
    const img = csp
      .split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith('img-src'));
    expect(img?.split(/\s+/)).toContain('blob:');
  });
});
