// Переносит руководство по ремеслу (docs/research/writing-craft.md) в core, чтобы помощник
// читал его без доступа к файлам: `node scripts/craft-guide.mjs`. Сверку делает тест core.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const md = readFileSync(`${root}docs/research/writing-craft.md`, 'utf8').replace(/\r\n/g, '\n');
const out =
  '// Создано scripts/craft-guide.mjs из docs/research/writing-craft.md — не править руками.\n' +
  `export const CRAFT_GUIDE_MD = ${JSON.stringify(md)};\n`;
writeFileSync(`${root}packages/core/src/assistant/craft-guide.gen.ts`, out);
console.log(`craft-guide.gen.ts: ${md.length} знаков`);
