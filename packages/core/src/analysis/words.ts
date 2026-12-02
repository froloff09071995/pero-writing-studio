/**
 * Слово — непрерывная последовательность букв или цифр, допускающая внутренний дефис
 * и апостроф («кто-нибудь», «О'Нил»). Markdown-разметка и знаки препинания не считаются.
 */
const WORD_RE = /[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu;

export function countWords(text: string): number {
  if (!text) return 0;
  let n = 0;
  for (const _ of text.matchAll(WORD_RE)) n++;
  return n;
}
