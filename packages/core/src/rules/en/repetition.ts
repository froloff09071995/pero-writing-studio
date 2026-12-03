import { words } from '../../text/tokens.js';
import type { Issue, Rule } from '../types.js';

/** Служебные и частые слова английского, повтор которых — норма. */
const STOP = new Set(
  [
    'about',
    'above',
    'after',
    'again',
    'against',
    'almost',
    'along',
    'already',
    'although',
    'always',
    'among',
    'another',
    'anything',
    'around',
    'because',
    'before',
    'behind',
    'below',
    'beneath',
    'beside',
    'between',
    'beyond',
    'could',
    'didn',
    'doesn',
    'during',
    'either',
    'enough',
    'every',
    'everything',
    'first',
    'from',
    'having',
    'herself',
    'himself',
    'itself',
    'maybe',
    'might',
    'myself',
    'never',
    'nothing',
    'other',
    'others',
    'ourselves',
    'perhaps',
    'quite',
    'rather',
    'really',
    'should',
    'since',
    'something',
    'still',
    'their',
    'theirs',
    'them',
    'themselves',
    'then',
    'there',
    'these',
    'they',
    'thing',
    'things',
    'those',
    'though',
    'through',
    'toward',
    'towards',
    'under',
    'until',
    'where',
    'whether',
    'which',
    'while',
    'would',
    'yourself',
    'asked',
    'answered',
    'replied',
    'said',
    'says',
    'within',
    'without',
    'into',
    'onto',
    'upon',
    'over',
    'once',
    'only',
    'very',
    'what',
    'when',
    'with',
    'your',
    'yours',
    'that',
    'this',
    'than',
    'have',
    'been',
    'were',
    'will',
    'just',
    'even',
  ].map((w) => stemEn(w)),
);

/** Простой английский стеммер: снимает частые окончания (-ing, -ed, -es, -s, -ly, -’s). */
export function stemEn(word: string): string {
  let w = word.toLowerCase().replace(/[’']s$/, '');
  for (const [suf, repl] of [
    ['ies', 'y'],
    ['ing', ''],
    ['ed', ''],
    ['ly', ''],
    ['es', ''],
    ['s', ''],
  ] as const) {
    if (w.endsWith(suf) && w.length - suf.length >= 3) {
      w = w.slice(0, -suf.length) + repl;
      break;
    }
  }
  // Удвоенная согласная после снятия окончания: stopped → stopp → stop.
  if (/([b-df-hj-np-tv-z])\1$/.test(w) && w.length > 3) w = w.slice(0, -1);
  // Немое e: smile/smiled/smiling → smil.
  if (w.endsWith('e') && w.length > 3) w = w.slice(0, -1);
  return w;
}

export const repetition: Rule = {
  id: 'repetition',
  title: 'Repetition',
  explanation:
    'The same word close together jars the ear, even in another form (“light… lighting”). ' +
    'Use a synonym or a pronoun, or rebuild the sentence. Deliberate repetition for rhythm is fine.',
  severity: 'info',
  check: (text, settings) => {
    const out: Issue[] = [];
    const ws = words(text);
    const last = new Map<string, number>();
    for (let i = 0; i < ws.length; i++) {
      const w = ws[i]!;
      if (w.text.length < settings.repetitionMinLength || /\d/.test(w.text)) continue;
      if (/^\p{Lu}/u.test(w.text) && !isSentenceStart(text, w.from)) continue;
      const st = stemEn(w.text);
      if (STOP.has(st) || st.length < 3) continue;
      const prev = last.get(st);
      if (prev !== undefined && i - prev <= settings.repetitionWindow) {
        const p = ws[prev]!;
        out.push({
          from: w.from,
          to: w.to,
          message: `Repetition: “${w.text}” already appeared ${i - prev} words ago (“${p.text}”)`,
          suggestion: 'Use a synonym or a pronoun, or rebuild the sentence',
        });
      }
      last.set(st, i);
    }
    return out;
  },
};

function isSentenceStart(text: string, pos: number): boolean {
  const before = text.slice(Math.max(0, pos - 4), pos);
  return pos === 0 || /(?:[.!?…]["”’]?\s+|\n\s*|[—–-]\s+|["“]\s*)$/.test(before);
}
