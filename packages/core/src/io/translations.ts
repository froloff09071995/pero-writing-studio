import { isValidId } from '../model/ids.js';
import { writeAtomic } from './atomic.js';
import { parseMd, serializeMd } from './frontmatter.js';
import type { FsAdapter } from './fs.js';
import type { Project } from './project.js';
import { snapshotName } from './snapshots.js';

/**
 * Параллельный перевод: для каждой сцены — отдельный файл `translations/<язык>/<сцена>.md`.
 * Оригинал не меняется; в переводе хранится отпечаток текста оригинала, по которому видно,
 * что оригинал правили после перевода. Прежние версии перевода сохраняются в `.pero/history/translations`.
 */
export const TRANSLATIONS_DIR = 'translations';
export const TRANSLATION_HISTORY_DIR = '.pero/history/translations';

export class TranslationError extends Error {}

export interface Translation {
  sceneId: string;
  lang: string;
  /** Название сцены в переводе. */
  title?: string;
  text: string;
  /** Отпечаток текста оригинала, с которого сделан перевод. */
  source?: string;
  /** Когда перевод записан (ISO). */
  updated?: string;
}

export type TranslationState = 'missing' | 'stale' | 'done';

const LANG_RE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/;

export function checkLang(lang: string): string {
  const l = lang.trim().toLowerCase();
  if (!LANG_RE.test(l)) throw new TranslationError(`Неверный код языка: ${lang}`);
  return l;
}

export function translationPath(lang: string, sceneId: string): string {
  if (!isValidId(sceneId)) throw new TranslationError(`Неверный ID сцены: ${sceneId}`);
  return `${TRANSLATIONS_DIR}/${checkLang(lang)}/${sceneId}.md`;
}

/** Отпечаток текста (FNV-1a по тексту без пробелов по краям строк): правка пробелов не делает перевод устаревшим. */
export function textHash(text: string): string {
  const norm = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .join('\n')
    .trim();
  let h = 0x811c9dc5;
  for (let i = 0; i < norm.length; i++) h = Math.imul(h ^ norm.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

/** Языки перевода проекта (`settings.translations`), без языка самой книги. */
export function translationLanguages(project: Project): string[] {
  const raw = project.meta.settings.translations;
  const own = (project.meta.settings.language || 'ru').toLowerCase();
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((x): x is string => typeof x === 'string' && LANG_RE.test(x) && x !== own))];
}

export async function addTranslationLanguage(project: Project, lang: string): Promise<string[]> {
  const l = checkLang(lang);
  if (l === (project.meta.settings.language || 'ru').toLowerCase())
    throw new TranslationError('Это язык самой книги');
  const list = translationLanguages(project);
  if (!list.includes(l)) {
    project.meta.settings.translations = [...list, l];
    await project.saveMeta();
  }
  return translationLanguages(project);
}

/** Убирает язык из списка; файлы перевода остаются на диске (удалять их приложение не будет). */
export async function removeTranslationLanguage(project: Project, lang: string): Promise<string[]> {
  const l = checkLang(lang);
  project.meta.settings.translations = translationLanguages(project).filter((x) => x !== l);
  await project.saveMeta();
  return translationLanguages(project);
}

export async function readTranslation(
  fs: FsAdapter,
  lang: string,
  sceneId: string,
): Promise<Translation | undefined> {
  const path = translationPath(lang, sceneId);
  if (!(await fs.exists(path))) return undefined;
  const md = parseMd(await fs.readText(path));
  const str = (k: string): string | undefined =>
    typeof md.meta[k] === 'string' ? (md.meta[k] as string) : undefined;
  const t: Translation = { sceneId, lang: checkLang(lang), text: md.body.replace(/\n$/, '') };
  const title = str('title');
  const source = str('source');
  const updated = str('updated');
  if (title) t.title = title;
  if (source) t.source = source;
  if (updated) t.updated = updated;
  return t;
}

export interface WriteTranslationInput {
  sceneId: string;
  lang: string;
  text: string;
  title?: string;
  /** Текст оригинала, с которого сделан перевод (по умолчанию — текущий текст сцены). */
  sourceText?: string;
}

/**
 * Записывает перевод сцены. Сцена должна существовать. Если перевод уже был и отличается,
 * прежняя версия сохраняется в истории.
 */
export async function writeTranslation(
  project: Project,
  input: WriteTranslationInput,
  now = new Date(),
): Promise<Translation> {
  const scene = project.getScene(input.sceneId);
  if (!scene) throw new TranslationError(`Сцена ${input.sceneId} не найдена`);
  const lang = checkLang(input.lang);
  const path = translationPath(lang, input.sceneId);
  const fs = project.fs;
  let prevRaw: string | undefined;
  if (await fs.exists(path)) prevRaw = await fs.readText(path);
  const meta: Record<string, unknown> = { scene: input.sceneId, lang };
  const title = input.title?.trim();
  if (title) meta.title = title;
  meta.source = textHash(input.sourceText ?? scene.text);
  meta.updated = now.toISOString();
  const body = input.text.replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  const raw = serializeMd(meta, body ? `${body}\n` : '');
  if (prevRaw !== undefined && prevRaw !== raw) {
    const prevBody = (() => {
      try {
        return parseMd(prevRaw).body;
      } catch {
        return prevRaw;
      }
    })();
    if (prevBody.trim() !== body.trim()) {
      const dir = `${TRANSLATION_HISTORY_DIR}/${lang}/${input.sceneId}`;
      await fs.mkdir(dir);
      await writeAtomic(fs, `${dir}/${snapshotName(now)}.md`, prevRaw);
    }
  }
  await fs.mkdir(`${TRANSLATIONS_DIR}/${lang}`);
  await writeAtomic(fs, path, raw);
  const t: Translation = { sceneId: input.sceneId, lang, text: body, source: meta.source as string };
  if (title) t.title = title;
  t.updated = meta.updated as string;
  return t;
}

export function translationState(sourceText: string, t: Translation | undefined): TranslationState {
  if (!t || !t.text.trim()) return 'missing';
  return t.source && t.source !== textHash(sourceText) ? 'stale' : 'done';
}

export interface TranslationStatusItem {
  sceneId: string;
  title: string;
  state: TranslationState;
}

export interface TranslationStatus {
  lang: string;
  items: TranslationStatusItem[];
  done: number;
  stale: number;
  missing: number;
}

/** Состояние перевода всех сцен в порядке рукописи. */
export async function translationStatus(project: Project, lang: string): Promise<TranslationStatus> {
  const l = checkLang(lang);
  const items: TranslationStatusItem[] = [];
  for (const id of project.sceneOrder()) {
    const s = project.getScene(id)!;
    const t = await readTranslation(project.fs, l, id).catch(() => undefined);
    items.push({ sceneId: id, title: t?.title || s.title, state: translationState(s.text, t) });
  }
  const count = (st: TranslationState): number => items.filter((i) => i.state === st).length;
  return { lang: l, items, done: count('done'), stale: count('stale'), missing: count('missing') };
}

/** Тексты и названия перевода для выгрузки: ID сцены → перевод (только непустые). */
export async function loadTranslations(project: Project, lang: string): Promise<Map<string, Translation>> {
  const out = new Map<string, Translation>();
  for (const id of project.sceneOrder()) {
    const t = await readTranslation(project.fs, lang, id).catch(() => undefined);
    if (t && t.text.trim()) out.set(id, t);
  }
  return out;
}
