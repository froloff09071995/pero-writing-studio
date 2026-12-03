import type { Issue, Rule } from '../types.js';

/**
 * Типографика английского текста: длинное тире вместо дефиса между словами и «--»,
 * многоточие одним знаком, «кудрявые» кавычки и апостроф. У каждого замечания есть замена.
 */
export function findTypographyEn(text: string): Issue[] {
  const out: Issue[] = [];
  // «--» где угодно и одиночный дефис между пробелами → «—».
  for (const m of text.matchAll(/--|(?<=\S[ \t])[-–](?=[ \t]+\S)/g)) {
    out.push({
      from: m.index,
      to: m.index + m[0].length,
      message: 'Hyphen instead of a dash',
      suggestion: 'Use an em dash “—”',
      replacement: '—',
    });
  }
  for (const m of text.matchAll(/\.{3}/g)) {
    out.push({
      from: m.index,
      to: m.index + 3,
      message: 'Three dots instead of an ellipsis',
      suggestion: 'Use “…”',
      replacement: '…',
    });
  }
  for (const m of text.matchAll(/"/g)) {
    const prev = m.index === 0 ? '' : text[m.index - 1]!;
    const opening = prev === '' || /[\s([{—–-]/.test(prev);
    out.push({
      from: m.index,
      to: m.index + 1,
      message: 'Straight quotation mark',
      suggestion: opening ? 'Use “' : 'Use ”',
      replacement: opening ? '“' : '”',
    });
  }
  for (const m of text.matchAll(/'/g)) {
    const prev = m.index === 0 ? '' : text[m.index - 1]!;
    const next = text[m.index + 1] ?? '';
    // Апостроф внутри слова или после него (don't, dogs') — ’; открывающая кавычка — ‘.
    const opening = (prev === '' || /[\s([{—–-]/.test(prev)) && /\p{L}/u.test(next);
    out.push({
      from: m.index,
      to: m.index + 1,
      message: opening ? 'Straight single quotation mark' : 'Straight apostrophe',
      suggestion: opening ? 'Use ‘' : 'Use ’',
      replacement: opening ? '‘' : '’',
    });
  }
  return out.sort((a, b) => a.from - b.from);
}

export const typographyEn: Rule = {
  id: 'typography',
  title: 'Typography',
  explanation:
    'Book typography uses an em dash “—” for breaks, curly quotes “…” and apostrophes ’, and a single ellipsis character “…”. ' +
    'This rule can fix the text automatically.',
  severity: 'info',
  check: (text) => findTypographyEn(text),
};
