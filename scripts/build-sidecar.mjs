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

function rustHost() {
  const out = execFileSync('rustc', ['-vV'], { encoding: 'utf8' });
  const m = /^host:\s*(\S+)/m.exec(out);
  if (!m) throw new Error('Не удалось узнать target triple из `rustc -vV`');
  return m[1];
}

/** Платформа bun для target triple Rust (сборка Intel-версии для macOS на Apple Silicon и т. п.). */
function bunTarget(t) {
  const arch = t.startsWith('aarch64') ? 'arm64' : t.startsWith('x86_64') ? 'x64' : undefined;
  const os = t.includes('apple-darwin')
    ? 'darwin'
    : t.includes('windows')
      ? 'windows'
      : t.includes('linux')
        ? 'linux'
        : undefined;
  if (!arch || !os) throw new Error(`sidecar: bun не собирает под ${t}`);
  return `bun-${os}-${arch}`;
}

const host = rustHost();
const triple = process.env.TAURI_ENV_TARGET_TRIPLE || host;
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
const cross = triple === host ? [] : [`--target=${bunTarget(triple)}`];
run(bun, [
  'build',
  'packages/mcp-server/dist/index.js',
  '--compile',
  '--minify',
  ...cross,
  '--outfile',
  outFile,
]);
console.error(`sidecar: ${outFile} (${(statSync(outFile).size / 1048576).toFixed(1)} МБ)`);
