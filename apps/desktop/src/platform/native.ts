import { IMPORT_EXTENSIONS, type McpJsonClient } from '@pero/core';
import { invoke } from '@tauri-apps/api/core';
import { configDir, dirname, documentDir, homeDir, join, resolveResource } from '@tauri-apps/api/path';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open, save } from '@tauri-apps/plugin-dialog';
import {
  copyFile,
  exists,
  mkdir,
  readDir,
  readFile,
  readTextFile,
  watch,
  writeFile,
  writeTextFile,
} from '@tauri-apps/plugin-fs';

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

// ---------- Импорт и экспорт ----------

export interface PickedFile {
  name: string;
  path: string;
  bytes: Uint8Array;
}

/** Диалог выбора файла для импорта (.md, .txt, .docx, .fb2, .fb2.zip). */
export async function pickImportFile(title: string, filterName: string): Promise<PickedFile | undefined> {
  const path = await open({
    multiple: false,
    directory: false,
    title,
    filters: [{ name: filterName, extensions: [...IMPORT_EXTENSIONS] }],
  });
  if (typeof path !== 'string') return undefined;
  const name = path.split(/[\\/]/).pop() ?? path;
  return { name, path, bytes: await readFile(path) };
}

/** Диалог «Сохранить как» и запись файла. Возвращает путь или `undefined`, если пользователь передумал. */
export async function saveExportFile(
  title: string,
  defaultName: string,
  ext: string,
  filterName: string,
  data: Uint8Array,
): Promise<string | undefined> {
  const path = await save({
    title,
    defaultPath: await join(await documentDir(), defaultName),
    filters: [{ name: filterName, extensions: [ext] }],
  });
  if (!path) return undefined;
  await writeFile(path, data);
  return path;
}

// ---------- Подключение к Claude ----------

/** Путь к встроенному MCP-серверу (sidecar) или `undefined`, если его нет рядом с приложением. */
export async function sidecarPath(): Promise<string | undefined> {
  try {
    return (await invoke<string | null>('sidecar_path')) ?? undefined;
  } catch {
    return undefined;
  }
}

/** `claude_desktop_config.json` в системной папке настроек (Windows — %APPDATA%\Claude, Linux — ~/.config/Claude). */
export async function claudeDesktopConfigFile(): Promise<string> {
  return join(await configDir(), 'Claude', 'claude_desktop_config.json');
}

/** Конфиг MCP-серверов программы с ИИ (LM Studio, Cursor, VS Code…) в её обычном месте. */
export async function mcpClientConfigFile(client: McpJsonClient): Promise<string> {
  const base = client.base === 'home' ? await homeDir() : await configDir();
  return join(base, ...client.path);
}

export async function readTextIfExists(path: string): Promise<string | undefined> {
  return (await exists(path)) ? readTextFile(path) : undefined;
}

/** Пишет конфиг: сначала резервная копия старого файла (если он был), потом новый текст. */
export async function writeWithBackup(path: string, text: string, backup: string | undefined): Promise<void> {
  await mkdir(await dirname(path), { recursive: true });
  if (backup && (await exists(path))) await copyFile(path, backup);
  await writeTextFile(path, text);
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// ---------- Синхронизация через Git ----------

export interface GitStatus {
  installed: boolean;
  repo: boolean;
  branch?: string | null;
  remote?: string | null;
  changes: number;
  ahead: number;
  behind: number;
}

export interface GitSyncResult {
  committed: boolean;
  pulled: boolean;
  pushed: boolean;
  /** Файлы, правленные на двух устройствах: чужая версия лежит рядом копией. */
  conflicts: string[];
}

const NO_GIT: GitStatus = { installed: false, repo: false, changes: 0, ahead: 0, behind: 0 };

/** Состояние Git в папке проекта; без Tauri или без git — «не установлен». */
export async function gitStatus(root: string): Promise<GitStatus> {
  try {
    return await invoke<GitStatus>('git_status', { root });
  } catch {
    return NO_GIT;
  }
}

export function gitInit(root: string): Promise<GitStatus> {
  return invoke<GitStatus>('git_init', { root });
}

export function gitSetRemote(root: string, url: string): Promise<GitStatus> {
  return invoke<GitStatus>('git_set_remote', { root, url });
}

/** Записать изменения, получить чужие и отправить свои (вход — через менеджер учётных данных git). */
export function gitSync(root: string, message: string): Promise<GitSyncResult> {
  return invoke<GitSyncResult>('git_sync', { root, message });
}
