/**
 * Доступ к файлам проекта. Адаптер «привязан» к папке проекта: все пути относительные,
 * через `/`, и не могут выйти за пределы проекта. Так core не зависит от Node или Tauri.
 */
export interface FsAdapter {
  readText(path: string): Promise<string>;
  writeText(path: string, data: string): Promise<void>;
  /** Переименование с заменой существующего файла (для атомарной записи). */
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  /** Имена файлов (не папок) в папке; `''` — корень проекта. Нет папки — пустой список. */
  listFiles(dir: string): Promise<string[]>;
  /** Имена подпапок; `''` — корень проекта. Нет папки — пустой список. */
  listDirs(dir: string): Promise<string[]>;
  /** Создаёт папку вместе с родителями. */
  mkdir(dir: string): Promise<void>;
  /** Дописывает в конец файла (создаёт файл). Необязательно: без него файл переписывается целиком. */
  appendText?(path: string, data: string): Promise<void>;
  /** Двоичное чтение (изображения). Необязательно: без него проект не работает с изображениями. */
  readBytes?(path: string): Promise<Uint8Array>;
  /** Двоичная запись (изображения). */
  writeBytes?(path: string, data: Uint8Array): Promise<void>;
}

export class PathError extends Error {}

/**
 * Проверяет и нормализует относительный путь внутри проекта.
 * Запрещены абсолютные пути, `..`, пустые сегменты, обратные слеши, NUL и двоеточия (диски Windows, ADS).
 */
export function normalizeRelPath(path: string): string {
  if (typeof path !== 'string' || path.length === 0) throw new PathError('Пустой путь');
  if (path.includes('\0')) throw new PathError('Недопустимый символ в пути');
  if (path.includes('\\')) throw new PathError(`Используйте "/" в пути: ${path}`);
  if (path.startsWith('/') || path.includes(':'))
    throw new PathError(`Путь должен быть относительным: ${path}`);
  const parts = path.split('/').filter((p) => p !== '' && p !== '.');
  if (parts.length === 0) throw new PathError('Пустой путь');
  for (const p of parts) {
    if (p === '..') throw new PathError(`Выход за пределы проекта запрещён: ${path}`);
  }
  return parts.join('/');
}

export function joinPath(...parts: string[]): string {
  return parts.filter(Boolean).join('/');
}

export function dirnameOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}
