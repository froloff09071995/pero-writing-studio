import { writeAtomic } from './atomic.js';
import type { FsAdapter } from './fs.js';
import { DIRS, PROJECT_FILE, TRASH_DIR, type Project } from './project.js';
import { TRANSLATIONS_DIR } from './translations.js';

/**
 * Синхронизация через облачную папку (Яндекс Диск, Dropbox, OneDrive, Google Диск, Syncthing, Nextcloud)
 * и через Git. Когда файл правили на двух устройствах, облако оставляет рядом «копию-конфликт»
 * (`s_x (conflicted copy …).md`, `s_x-DESKTOP-AB12.md`, `s_x (1).md`, `s_x.sync-conflict-….md`).
 * Здесь такие копии находятся и разбираются: автор выбирает версию, лишняя уходит в корзину —
 * ничего не удаляется.
 */
export const SYNC_TRASH_DIR = `${TRASH_DIR}/sync`;

export type ConflictSource = 'conflicted-copy' | 'syncthing' | 'computer-name' | 'numbered';

export interface SyncConflict {
  /** Путь копии-конфликта. */
  path: string;
  /** Путь файла, копией которого она является. */
  original: string;
  source: ConflictSource;
}

const CONFLICTED = /^(.+?) \([^()]*(?:conflicted copy|conflict|конфликтующая копия|конфликт)[^()]*\)$/i;
const SYNCTHING = /^(.+)\.sync-conflict-\d{8}-\d{6}(?:-[A-Z0-9]{7})?$/;
const NUMBERED = /^(.+?) ?\((\d{1,3})\)$/;
/** OneDrive дописывает имя компьютера (в верхнем регистре); ID в Пере — только строчные. */
const COMPUTER = /^(.+?)-([A-Za-z0-9][A-Za-z0-9_-]{0,14}[A-Za-z0-9])$/;

function splitExt(name: string): [string, string] {
  // Syncthing пишет метку перед расширением: «s_x.sync-conflict-….md».
  const i = name.lastIndexOf('.');
  return i <= 0 ? [name, ''] : [name.slice(0, i), name.slice(i)];
}

/**
 * Если имя — копия-конфликт, возвращает имя исходного файла. Копии вида «(1)» и «-ИМЯ-ПК» признаются,
 * только если исходный файл существует (`exists`): иначе это может быть обычное имя.
 */
export function conflictOriginal(
  name: string,
  exists: (name: string) => boolean,
): { original: string; source: ConflictSource } | undefined {
  const [stem, ext] = splitExt(name);
  let m = CONFLICTED.exec(stem);
  if (m) return { original: m[1]!.trim() + ext, source: 'conflicted-copy' };
  m = SYNCTHING.exec(stem);
  if (m) return { original: m[1]! + ext, source: 'syncthing' };
  m = NUMBERED.exec(stem);
  if (m && exists(m[1]! + ext)) return { original: m[1]! + ext, source: 'numbered' };
  m = COMPUTER.exec(stem);
  if (m && /[A-Z]/.test(m[2]!) && exists(m[1]! + ext))
    return { original: m[1]! + ext, source: 'computer-name' };
  return undefined;
}

/** Быстрая проверка пути из слежения за папкой: похоже ли имя на копию-конфликт. */
export function looksLikeConflict(path: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return conflictOriginal(name, () => true) !== undefined;
}

/** Папки с текстовыми файлами проекта, где ищутся копии-конфликты. */
async function textDirs(fs: FsAdapter): Promise<string[]> {
  const dirs = ['', ...Object.values(DIRS)];
  for (const lang of await fs.listDirs(TRANSLATIONS_DIR)) dirs.push(`${TRANSLATIONS_DIR}/${lang}`);
  return dirs;
}

/** Все копии-конфликты в проекте (корень, сцены, персонажи, мир, заметки, переводы). */
export async function findSyncConflicts(fs: FsAdapter): Promise<SyncConflict[]> {
  const out: SyncConflict[] = [];
  for (const dir of await textDirs(fs)) {
    const names = await fs.listFiles(dir);
    const set = new Set(names);
    for (const name of names) {
      if (dir === '' && !name.endsWith('.json')) continue;
      if (dir !== '' && !name.endsWith('.md')) continue;
      const hit = conflictOriginal(name, (n) => set.has(n));
      if (!hit) continue;
      if (dir === '' && hit.original !== PROJECT_FILE) continue;
      const prefix = dir ? `${dir}/` : '';
      out.push({ path: prefix + name, original: prefix + hit.original, source: hit.source });
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

export interface ConflictContents {
  /** Текущий файл (нет — если исходный файл удалён). */
  original?: string;
  copy: string;
}

export async function readSyncConflict(fs: FsAdapter, c: SyncConflict): Promise<ConflictContents> {
  const copy = await fs.readText(c.path);
  const original = (await fs.exists(c.original)) ? await fs.readText(c.original) : undefined;
  return original === undefined ? { copy } : { original, copy };
}

function trashStamp(now: Date): string {
  return now.toISOString().replace(/:/g, '-');
}

async function moveToTrash(fs: FsAdapter, path: string, stamp: string): Promise<void> {
  await writeAtomic(fs, `${SYNC_TRASH_DIR}/${stamp}/${path}`, await fs.readText(path));
  await fs.remove(path);
}

/**
 * Разбирает копию-конфликт: `keep: 'original'` — остаётся текущий файл; `'copy'` — его место занимает
 * копия (прежнее содержимое — в корзину). Копия в обоих случаях уходит в `.pero/trash/sync/<время>/`.
 * Проект перечитывает изменённый файл.
 */
export async function resolveSyncConflict(
  project: Project,
  c: SyncConflict,
  keep: 'original' | 'copy',
  now = new Date(),
): Promise<void> {
  const fs = project.fs;
  if (!(await fs.exists(c.path))) return;
  const stamp = trashStamp(now);
  if (keep === 'copy') {
    const copy = await fs.readText(c.path);
    if (await fs.exists(c.original)) {
      const cur = await fs.readText(c.original);
      if (cur !== copy) await writeAtomic(fs, `${SYNC_TRASH_DIR}/${stamp}/${c.original}`, cur);
    }
    await writeAtomic(fs, c.original, copy);
  }
  await moveToTrash(fs, c.path, stamp);
  await project.reloadPath(c.original);
  // Копия могла быть загружена как отдельная сцена (имя вида «s_x-PC»): после переноса её нет.
  await project.reloadPath(c.path);
}

/** Строки `.gitignore` для проекта под Git: корзина, временные файлы и журналы, которые различаются на устройствах. */
export const GITIGNORE_LINES = ['.pero/trash/', '.pero/mcp-log.jsonl', '.pero/stats.json', '*.tmp'];

/** Дописывает в `.gitignore` недостающие строки; возвращает true, если файл изменён. */
export async function ensureGitignore(fs: FsAdapter): Promise<boolean> {
  const cur = (await fs.exists('.gitignore')) ? await fs.readText('.gitignore') : '';
  const have = new Set(cur.split(/\r?\n/).map((l) => l.trim()));
  const add = GITIGNORE_LINES.filter((l) => !have.has(l));
  if (add.length === 0) return false;
  const head =
    cur === '' ? '# Перо: файлы, которые не нужно синхронизировать\n' : cur.endsWith('\n') ? cur : `${cur}\n`;
  await writeAtomic(fs, '.gitignore', `${head}${add.join('\n')}\n`);
  return true;
}
