/** Разбиение текста на слова, предложения и абзацы с позициями в исходной строке. */

export interface Span {
  from: number;
  to: number;
}

export interface WordToken extends Span {
  text: string;
  /** В нижнем регистре, «ё» заменена на «е». */
  norm: string;
}

const WORD_RE = /[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu;

export function normWord(s: string): string {
  return s.toLowerCase().replace(/ё/g, 'е');
}

export function words(text: string, span: Span = { from: 0, to: text.length }): WordToken[] {
  const out: WordToken[] = [];
  const part = text.slice(span.from, span.to);
  for (const m of part.matchAll(WORD_RE)) {
    const from = span.from + m.index;
    out.push({ text: m[0], norm: normWord(m[0]), from, to: from + m[0].length });
  }
  return out;
}

/** Абзацы — блоки, разделённые пустой строкой. Пробелы по краям не входят в абзац. */
export function paragraphs(text: string): Span[] {
  const out: Span[] = [];
  const re = /\n[ \t]*\n/g;
  let start = 0;
  const push = (from: number, to: number): void => {
    const s = text.slice(from, to);
    const lead = s.length - s.trimStart().length;
    const trail = s.length - s.trimEnd().length;
    if (s.trim()) out.push({ from: from + lead, to: to - trail });
  };
  for (const m of text.matchAll(re)) {
    push(start, m.index);
    start = m.index + m[0].length;
  }
  push(start, text.length);
  return out;
}

const END = new Set(['.', '!', '?', '…']);
const CLOSERS = new Set(['»', '"', '”', ')', '’', "'"]);

/**
 * Предложения. Граница — `.`, `!`, `?`, `…` (и их сочетания) перед пробелом и заглавной буквой,
 * тире, кавычкой или цифрой, а также любой перевод строки. Инициалы («Т. П.») границей не считаются.
 */
export function sentences(text: string): Span[] {
  const out: Span[] = [];
  let start = 0;
  const push = (from: number, to: number): void => {
    const s = text.slice(from, to);
    const lead = s.length - s.trimStart().length;
    const trail = s.length - s.trimEnd().length;
    if (/[\p{L}\p{N}]/u.test(s)) out.push({ from: from + lead, to: to - trail });
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '\n') {
      push(start, i);
      start = i + 1;
      continue;
    }
    if (!END.has(ch)) continue;
    let j = i;
    while (j + 1 < text.length && (END.has(text[j + 1]!) || CLOSERS.has(text[j + 1]!))) j++;
    const next = text.slice(j + 1, j + 4);
    let boundary = /^\s+[\p{Lu}\p{N}—–«"-]/u.test(next) || /^\s*$/.test(next) || next.startsWith('\n');
    // «— Кто здесь? — спросила она.» — после ?/!/… тире и слово со строчной: слова автора, предложение продолжается.
    if (boundary && ch !== '.' && /^[ \t]+[—–-][ \t]+\p{Ll}/u.test(text.slice(j + 1, j + 8)))
      boundary = false;
    if (!boundary) {
      i = j;
      continue;
    }
    // Инициал: одна заглавная буква перед точкой («Т. П. сказала»).
    if (ch === '.' && j === i && /(?:^|[^\p{L}])\p{Lu}$/u.test(text.slice(Math.max(0, i - 2), i))) {
      i = j;
      continue;
    }
    push(start, j + 1);
    start = j + 1;
    i = j;
  }
  push(start, text.length);
  return out;
}

/** Число слогов — по числу гласных (для индекса читаемости). */
export function syllables(word: string): number {
  const m = word.toLowerCase().match(/[аеёиоуыэюяaeiouy]/g);
  return m ? m.length : 0;
}
