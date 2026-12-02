#!/usr/bin/env node
/**
 * Собирает MCP-сервер в один исполняемый файл (`bun build --compile`) и кладёт его туда,
 * где его ищет Tauri (`bundle.externalBin`): apps/desktop/src-tauri/binaries/pero-mcp-<target-triple>[.exe].
 *
 *   node scripts/build-sidecar.mjs              — собрать
 *   node scripts/build-sidecar.mjs --if-missing — собрать, только если файла ещё нет (для `tauri dev`)
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ifMissing = process.argv.includes('--if-missing');
const win = process.platform === 'win32';

function hostTriple() {
  if (process.env.TAURI_ENV_TARGET_TRIPLE) return process.env.TAURI_ENV_TARGET_TRIPLE;
  const out = execFileSync('rustc', ['-vV'], { encoding: 'utf8' });
  const m = /^host:\s*(\S+)/m.exec(out);
  if (!m) throw new Error('Не удалось узнать target triple из `rustc -vV`');
  return m[1];
}

const triple = hostTriple();
const ext = triple.includes('windows') ? '.exe' : '';
const outDir = join(root, 'apps/desktop/src-tauri/binaries');
const outFile = join(outDir, `pero-mcp-${triple}${ext}`);

if (ifMissing && existsSync(outFile)) {
  console.error(`sidecar: уже есть ${outFile}`);
  process.exit(0);
}

const run = (cmd, args, shell = false) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit', shell });

// Сервер и core собираются tsc, затем bun упаковывает dist вместе с зависимостями и рантаймом.
const pnpm = process.env.npm_execpath;
if (pnpm && /pnpm/.test(pnpm))
  run(process.execPath, [pnpm, '--filter', '@pero/core', '--filter', '@pero/mcp-server', 'build']);
else run('pnpm', ['--filter', '@pero/core', '--filter', '@pero/mcp-server', 'build'], win);

mkdirSync(outDir, { recursive: true });
// bun — dev-зависимость (пакет npm `bun` скачивает бинарник под текущую ОС).
let bun = join(root, 'node_modules/bun/bin', win ? 'bun.exe' : 'bun');
if (!existsSync(bun)) bun = 'bun';
else if (win && /[^ -~]/.test(bun)) {
  // bun под Windows не может скопировать сам себя, если в пути к нему есть не-ASCII символы
  // (например, кириллица в имени папки). Запускаем его копию из временной папки.
  const dir = join(tmpdir(), `pero-bun-${statSync(bun).size}`);
  const copy = join(dir, 'bun.exe');
  if (!existsSync(copy)) {
    mkdirSync(dir, { recursive: true });
    copyFileSync(bun, copy);
  }
  bun = copy;
}
run(bun, ['build', 'packages/mcp-server/dist/index.js', '--compile', '--minify', '--outfile', outFile]);
console.error(`sidecar: ${outFile} (${(statSync(outFile).size / 1048576).toFixed(1)} МБ)`);
