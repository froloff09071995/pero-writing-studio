import { type Localized, type Warning, localized as pickLocalized } from '@pero/core';
import { useSyncExternalStore } from 'react';
import { en } from './en';
import { type MessageKey, ru } from './ru';

export type { MessageKey };

export const LANGS = ['ru', 'en'] as const;
export type Lang = (typeof LANGS)[number];

const DICTS: Record<Lang, Record<MessageKey, string>> = { ru, en };
const LOCALES: Record<Lang, string> = { ru: 'ru-RU', en: 'en-US' };
const PREF = 'pero.lang';

/** Язык по умолчанию — русский (правила письма в «Пере» — для русского текста); выбор запоминается. */
function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(PREF);
    if (saved === 'ru' || saved === 'en') return saved;
  } catch {
    // Хранилище недоступно (например, в тестах) — язык по умолчанию.
  }
  return 'ru';
}

let lang: Lang = initialLang();
let dict = DICTS[lang];
let numberFormat = new Intl.NumberFormat(LOCALES[lang]);
const listeners = new Set<() => void>();

export function getLang(): Lang {
  return lang;
}

export function locale(): string {
  return LOCALES[lang];
}

/** Меняет язык интерфейса и запоминает выбор. Подписанные компоненты перерисовываются. */
export function setLang(next: Lang): void {
  if (next === lang) return;
  lang = next;
  dict = DICTS[next];
  numberFormat = new Intl.NumberFormat(LOCALES[next]);
  try {
    localStorage.setItem(PREF, next);
  } catch {
    // ignore
  }
  if (typeof document !== 'undefined') document.documentElement.lang = next;
  for (const l of listeners) l();
}

/** Текущий язык как состояние React. */
export function useLang(): Lang {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => lang,
  );
}

export function hasKey(key: string): key is MessageKey {
  return key in dict;
}

/** Строка интерфейса по ключу с подстановкой `{name}`. */
export function t(key: MessageKey, params?: Record<string, string | number>): string {
  const s = dict[key] ?? ru[key] ?? key;
  if (!params) return s;
  return s.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m));
}

/** Строка из шаблонов структуры (названия и подсказки битов) на текущем языке. */
export function localized(x: Localized): string {
  return pickLocalized(x, lang);
}

/** Текст предупреждения аналитики на языке интерфейса (запасной вариант — русский текст из core). */
export function warningText(w: Warning): string {
  const key = `warn.${w.code ?? ''}`;
  if (!w.code || !hasKey(key)) return w.message;
  const params: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(w.params ?? {})) params[k] = typeof v === 'object' ? localized(v) : v;
  return t(key, params);
}

export function formatNumber(n: number): string {
  return numberFormat.format(n);
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(LOCALES[lang], {
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(d);
}

/** Сравнение строк для сортировки по алфавиту текущего языка. */
export function compareText(a: string, b: string): number {
  return a.localeCompare(b, lang);
}
