/**
 * Поиск упоминаний персонажей и записей мира в тексте по имени и вариантам имени.
 *
 * Русские имена склоняются, поэтому каждое слово варианта превращается в «основу + падежное окончание»:
 * «Вера» находит «Веры», «Вере», «Верой»; «Ильдар Мансурович» — «Ильдару Мансуровичу».
 * Варианты с заглавной буквы ищутся с учётом регистра (чтобы «Вера» не находила «вера»),
 * варианты со строчной — без учёта (чтобы «маяк» находил «Маяк» в начале предложения).
 */

const VOWEL_END = /[аяоеёиыуюьй]$/i;
/** Падежные окончания существительных и прилагательных (единственное и множественное число). */
const ENDINGS = [
  'а',
  'я',
  'у',
  'ю',
  'ы',
  'и',
  'е',
  'ё',
  'о',
  'ь',
  'й',
  'ой',
  'ей',
  'ою',
  'ею',
  'ом',
  'ем',
  'ём',
  'ам',
  'ям',
  'ах',
  'ях',
  'ов',
  'ев',
  'ью',
  'ий',
  'ия',
  'ию',
  'ии',
  'ые',
  'ых',
  'ым',
  'ая',
  'ую',
  'ого',
  'его',
  'ому',
  'ему',
  'ами',
  'ями',
  'ыми',
  'ими',
];
const ENDING_GROUP = `(?:${[...ENDINGS].sort((a, b) => b.length - a.length).join('|')})?`;

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function wordPattern(word: string): string {
  // Сокращения и инициалы («Т.», «П.») и короткие слова — как есть.
  if (word.includes('.') || word.length < 3 || !/^[\p{L}-]+$/u.test(word)) return escapeRe(word);
  const stem = word.length >= 4 && VOWEL_END.test(word) ? word.slice(0, -1) : word;
  return escapeRe(stem) + ENDING_GROUP;
}

function aliasPattern(alias: string): string {
  return alias.trim().split(/\s+/).map(wordPattern).join('\\s+');
}

export interface MentionTarget {
  id: string;
  name: string;
  aliases: string[];
}

export interface Mention {
  id: string;
  from: number;
  to: number;
}

export class MentionMatcher {
  private readonly matchers: { id: string; re: RegExp }[] = [];

  constructor(targets: MentionTarget[]) {
    for (const t of targets) {
      const variants = [...new Set([t.name, ...t.aliases].map((v) => v.trim()).filter((v) => v.length > 1))];
      const sensitive = variants.filter((v) => v[0] !== v[0]!.toLowerCase());
      const insensitive = variants.filter((v) => v[0] === v[0]!.toLowerCase());
      // Длинные варианты раньше коротких: «Ильдар Мансурович» целиком, а не только «Ильдар».
      const byLen = (a: string, b: string): number => b.length - a.length;
      const build = (vs: string[], flags: string): RegExp | undefined =>
        vs.length === 0
          ? undefined
          : new RegExp(
              `(?<![\\p{L}\\p{N}])(?:${vs.sort(byLen).map(aliasPattern).join('|')})(?![\\p{L}\\p{N}])`,
              flags,
            );
      const a = build(sensitive, 'gu');
      const b = build(insensitive, 'giu');
      if (a) this.matchers.push({ id: t.id, re: a });
      if (b) this.matchers.push({ id: t.id, re: b });
    }
  }

  /** Все упоминания в тексте, без пересечений, по возрастанию позиции. */
  find(text: string): Mention[] {
    const all: Mention[] = [];
    for (const { id, re } of this.matchers) {
      re.lastIndex = 0;
      for (const m of text.matchAll(re)) all.push({ id, from: m.index, to: m.index + m[0].length });
    }
    all.sort((x, y) => x.from - y.from || y.to - x.to);
    const out: Mention[] = [];
    let end = -1;
    for (const m of all) {
      if (m.from >= end) {
        out.push(m);
        end = m.to;
      }
    }
    return out;
  }

  /** Сколько раз упомянут каждый ID. */
  count(text: string): Map<string, number> {
    const counts = new Map<string, number>();
    for (const m of this.find(text)) counts.set(m.id, (counts.get(m.id) ?? 0) + 1);
    return counts;
  }
}
