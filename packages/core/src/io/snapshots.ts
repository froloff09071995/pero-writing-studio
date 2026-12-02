import { writeAtomic } from './atomic.js';
import type { FsAdapter } from './fs.js';

export const HISTORY_DIR = '.pero/history';

export interface SnapshotInfo {
  sceneId: string;
  /** Имя файла снапшота, служит его идентификатором. */
  name: string;
  /** Время создания в ISO 8601. */
  createdAt: string;
}

/**
 * Имя файла из времени: ISO 8601, где `:` заменены на `-` (двоеточие запрещено в именах файлов Windows).
 * Пример: `2026-12-02T21-11-20.123Z.md`.
 */
export function snapshotName(date: Date): string {
  return `${date.toISOString().replace(/:/g, '-')}.md`;
}

export function snapshotDate(name: string): Date | undefined {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2}(?:\.\d+)?Z)(?:-\d+)?\.md$/.exec(name);
  if (!m) return undefined;
  const d = new Date(`${m[1]}:${m[2]}:${m[3]}`);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export async function listSnapshots(fs: FsAdapter, sceneId: string): Promise<SnapshotInfo[]> {
  const names = await fs.listFiles(`${HISTORY_DIR}/${sceneId}`);
  const out: SnapshotInfo[] = [];
  for (const name of names) {
    const d = snapshotDate(name);
    if (d) out.push({ sceneId, name, createdAt: d.toISOString() });
  }
  // Новые сверху; при равном времени выше тот, у кого больше суффикс (-1, -2…).
  const seq = (name: string): number => Number(/-(\d+)\.md$/.exec(name)?.[1] ?? 0);
  return out.sort((a, b) =>
    a.createdAt !== b.createdAt ? (a.createdAt < b.createdAt ? 1 : -1) : seq(b.name) - seq(a.name),
  );
}

export async function readSnapshot(fs: FsAdapter, sceneId: string, name: string): Promise<string> {
  return fs.readText(`${HISTORY_DIR}/${sceneId}/${name}`);
}

export interface SnapshotOptions {
  now?: Date;
  /** Не создавать снапшот, если последний моложе этого интервала (мс). 0 — всегда. */
  minIntervalMs?: number;
}

/**
 * Сохраняет содержимое файла сцены как снапшот. Возвращает имя или `undefined`,
 * если снапшот пропущен (слишком рано или содержимое совпадает с последним).
 */
export async function createSnapshot(
  fs: FsAdapter,
  sceneId: string,
  content: string,
  opts: SnapshotOptions = {},
): Promise<string | undefined> {
  const now = opts.now ?? new Date();
  const existing = await listSnapshots(fs, sceneId);
  const latest = existing[0];
  if (latest) {
    const age = now.getTime() - new Date(latest.createdAt).getTime();
    if (opts.minIntervalMs && age >= 0 && age < opts.minIntervalMs) return undefined;
    if ((await readSnapshot(fs, sceneId, latest.name)) === content) return undefined;
  }
  let name = snapshotName(now);
  const taken = new Set(existing.map((s) => s.name));
  for (let i = 1; taken.has(name); i++) name = snapshotName(now).replace(/\.md$/, `-${i}.md`);
  await writeAtomic(fs, `${HISTORY_DIR}/${sceneId}/${name}`, content);
  return name;
}
