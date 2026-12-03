import { sentences, words } from '../../text/tokens.js';
import type { Issue, Rule } from '../types.js';

export const longSentence: Rule = {
  id: 'long_sentence',
  title: 'Long sentences',
  explanation:
    'In a very long sentence the reader loses the thread and forgets the beginning by the end. ' +
    'Split it, or keep it long on purpose — for rhythm, not by inertia.',
  severity: 'info',
  check: (text, settings) => {
    const out: Issue[] = [];
    for (const s of sentences(text)) {
      const n = words(text, s).length;
      if (n > settings.longSentenceWords) {
        out.push({
          ...s,
          message: `A sentence of ${n} words (limit ${settings.longSentenceWords})`,
          suggestion: 'Split it into several sentences',
        });
      }
    }
    return out;
  },
};
