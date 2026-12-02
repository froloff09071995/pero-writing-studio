import type { Issue, Rule } from '../types.js';

/**
 * Типографика: дефис вместо тире, прямые кавычки вместо «ёлочек», три точки вместо многоточия.
 * У каждого замечания есть точная замена (`replacement`) — для автоисправления.
 */
function findTypography(text: string): Issue[] {
  const out: Issue[] = [];

  // Дефис в начале реплики: «- Привет» → «— Привет».
  for (const m of text.matchAll(/^([ \t]*)(-{1,2}|–)(?=[ \t])/gmu)) {
    const from = m.index + m[1]!.length;
    out.push({
      from,
      to: from + m[2]!.length,
      message: 'Дефис вместо тире в начале реплики',
      suggestion: 'Поставьте тире «—»',
      replacement: '—',
    });
  }
  // Дефис между словами: «слово - слово» → «слово — слово».
  for (const m of text.matchAll(/(?<=\S[ \t])(-{1,2}|–)(?=[ \t]+\S)/gu)) {
    out.push({
      from: m.index,
      to: m.index + m[0].length,
      message: 'Дефис вместо тире между словами',
      suggestion: 'Поставьте тире «—»',
      replacement: '—',
    });
  }
  // Три точки → многоточие.
  for (const m of text.matchAll(/\.{3}/g)) {
    out.push({
      from: m.index,
      to: m.index + 3,
      message: 'Три точки вместо многоточия',
      suggestion: 'Поставьте «…»',
      replacement: '…',
    });
  }
  // Прямые кавычки: открывающая — после начала строки, пробела или открывающей скобки/тире.
  for (const m of text.matchAll(/"/g)) {
    const prev = m.index === 0 ? '' : text[m.index - 1]!;
    const opening = prev === '' || /[\s([«—–-]/.test(prev);
    out.push({
      from: m.index,
      to: m.index + 1,
      message: 'Прямая кавычка вместо «ёлочки»',
      suggestion: opening ? 'Поставьте «' : 'Поставьте »',
      replacement: opening ? '«' : '»',
    });
  }
  return out.sort((a, b) => a.from - b.from);
}

export const typography: Rule = {
  id: 'typography',
  title: 'Типографика',
  explanation:
    'В русском тексте реплики и паузы оформляют тире «—», цитаты — «ёлочками», а многоточие — одним знаком «…». ' +
    'Это правило умеет исправлять текст автоматически.',
  severity: 'info',
  check: (text) => findTypography(text),
};

/** Применяет все автоисправления типографики и возвращает новый текст. */
export function fixTypography(text: string): string {
  return applyReplacements(text, findTypography(text));
}

/** Применяет замены (`replacement`) к тексту; пересекающиеся замены пропускаются. */
export function applyReplacements(text: string, issues: Issue[]): string {
  let out = '';
  let pos = 0;
  for (const i of [...issues].sort((a, b) => a.from - b.from)) {
    if (i.replacement === undefined || i.from < pos) continue;
    out += text.slice(pos, i.from) + i.replacement;
    pos = i.to;
  }
  return out + text.slice(pos);
}
