import { type FsAdapter, dirnameOf } from './fs.js';

/**
 * Атомарная запись: сначала временный файл рядом с целевым, затем rename.
 * Если процесс упадёт посередине, на диске останется либо старая, либо новая версия, но не обрывок.
 */
export async function writeAtomic(fs: FsAdapter, path: string, data: string): Promise<void> {
  const dir = dirnameOf(path);
  if (dir) await fs.mkdir(dir);
  const rand = Math.random().toString(36).slice(2, 10);
  const tmp = `${path}.${rand}.tmp`;
  await fs.writeText(tmp, data);
  try {
    await fs.rename(tmp, path);
  } catch (e) {
    await fs.remove(tmp).catch(() => undefined);
    throw e;
  }
}
