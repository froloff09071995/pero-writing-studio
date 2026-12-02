import type { Issue } from './types.js';

/**
 * Текст для поиска: «ё» → «е». Длина строки не меняется, поэтому позиции совпадений
 * совпадают с позициями в исходном тексте. Шаблоны правил пишутся через «е».
 */
export function fold(text: string): string {
  return text.replace(/ё/g, 'е').replace(/Ё/g, 'Е');
}

const B = '(?<![\\p{L}\\p{N}])';
const E = '(?![\\p{L}\\p{N}])';

/** Регулярное выражение «целое слово или фраза из списка», без учёта регистра. Пробелы — любые пробельные. */
export function wordsRe(list: readonly string[]): RegExp {
  const alts = [...list]
    .sort((a, b) => b.length - a.length)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+'));
  return new RegExp(`${B}(?:${alts.join('|')})${E}`, 'giu');
}

/** Обёртка шаблона в границы слова. */
export function wordRe(source: string, flags = 'giu'): RegExp {
  return new RegExp(`${B}(?:${source})${E}`, flags);
}

/** Все совпадения регулярного выражения как замечания. */
export function matchIssues(
  text: string,
  re: RegExp,
  make: (m: RegExpMatchArray) => Omit<Issue, 'from' | 'to'> & Partial<Pick<Issue, 'from' | 'to'>>,
): Issue[] {
  const out: Issue[] = [];
  for (const m of fold(text).matchAll(re)) {
    const from = m.index!;
    const original = text.slice(from, from + m[0].length);
    const issue = make(Object.assign([original, ...m.slice(1)], { index: from }) as RegExpMatchArray);
    out.push({ from, to: from + m[0].length, ...issue });
  }
  return out;
}

/** «Слово» в кавычках для сообщений. */
export const q = (s: string): string => `«${s}»`;
