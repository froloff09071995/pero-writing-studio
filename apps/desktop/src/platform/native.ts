import { documentDir, join, resolveResource } from '@tauri-apps/api/path';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open } from '@tauri-apps/plugin-dialog';
import { copyFile, exists, mkdir, readDir, watch } from '@tauri-apps/plugin-fs';

/** Диалог выбора папки. `undefined` — пользователь передумал. */
export async function pickFolder(title: string): Promise<string | undefined> {
  const r = await open({ directory: true, multiple: false, title });
  return typeof r === 'string' ? r : undefined;
}

async function copyDir(src: string, dest: string): Promise<void> {
  await mkdir(dest, { recursive: true });
  for (const e of await readDir(src)) {
    const from = await join(src, e.name);
    const to = await join(dest, e.name);
    if (e.isDirectory) await copyDir(from, to);
    else if (e.isFile) await copyFile(from, to);
  }
}

/**
 * Пример «Маяк на Северном мысу» поставляется с приложением как ресурс (только для чтения).
 * При первом открытии он копируется в «Документы/Перо/», дальше открывается эта копия.
 */
export async function prepareExample(): Promise<string> {
  const dest = await join(await documentDir(), 'Перо', 'Маяк на Северном мысу');
  if (await exists(await join(dest, 'project.json'))) return dest;
  await copyDir(await resolveResource('examples/lighthouse'), dest);
  return dest;
}

export async function setWindowTitle(title: string): Promise<void> {
  try {
    await getCurrentWindow().setTitle(title);
  } catch {
    // Не в Tauri (например, в браузере при разработке) — заголовок окна не важен.
  }
}

export interface RecentProject {
  path: string;
  title: string;
}

const RECENT_KEY = 'pero.recent';

export function loadRecent(): RecentProject[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown;
    return Array.isArray(raw)
      ? raw.filter((x): x is RecentProject => typeof x?.path === 'string' && typeof x?.title === 'string')
      : [];
  } catch {
    return [];
  }
}

export function saveRecent(list: RecentProject[]): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 8)));
  } catch {
    // Хранилище недоступно — список недавних просто не запомнится.
  }
}

export function rememberRecent(path: string, title: string): RecentProject[] {
  const list = [{ path, title }, ...loadRecent().filter((r) => r.path !== path)];
  saveRecent(list);
  return list;
}

export function getPref(key: string): string | null {
  try {
    return localStorage.getItem(`pero.${key}`);
  } catch {
    return null;
  }
}

export function setPref(key: string, value: string): void {
  try {
    localStorage.setItem(`pero.${key}`, value);
  } catch {
    // ignore
  }
}

/** Действие перед закрытием окна (например, дописать несохранённое). Возвращает отписку. */
export function onWindowClose(fn: () => Promise<void>): () => void {
  let unlisten: (() => void) | undefined;
  let cancelled = false;
  try {
    void getCurrentWindow()
      .onCloseRequested(async () => {
        await fn();
      })
      .then((u) => {
        if (cancelled) u();
        else unlisten = u;
      })
      .catch(() => undefined);
  } catch {
    // Не в Tauri.
  }
  return () => {
    cancelled = true;
    unlisten?.();
  };
}

/**
 * Следит за папкой проекта и сообщает изменённые пути (относительно папки, через `/`).
 * События приходят пачками раз в ~300 мс. Возвращает функцию остановки.
 */
export async function watchProject(root: string, onChange: (paths: string[]) => void): Promise<() => void> {
  const norm = (p: string): string => p.split('\\').join('/');
  const base = `${norm(root).replace(/\/+$/, '')}/`;
  const lower = base.toLowerCase();
  return watch(
    root,
    (event) => {
      const rel = event.paths
        .map(norm)
        .filter((p) => p.toLowerCase().startsWith(lower))
        .map((p) => p.slice(base.length))
        .filter(Boolean);
      if (rel.length) onChange(rel);
    },
    { recursive: true, delayMs: 300 },
  );
}
