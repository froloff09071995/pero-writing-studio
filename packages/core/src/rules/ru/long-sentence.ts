import { sentences, words } from '../../text/tokens.js';
import type { Issue, Rule } from '../types.js';

export const longSentence: Rule = {
  id: 'long_sentence',
  title: 'Длинные предложения',
  explanation:
    'В очень длинном предложении читатель теряет нить и забывает начало к концу. ' +
    'Разбейте его на два-три или оставьте длинным намеренно — ради ритма, а не по инерции.',
  severity: 'info',
  check: (text, settings) => {
    const out: Issue[] = [];
    for (const s of sentences(text)) {
      const n = words(text, s).length;
      if (n > settings.longSentenceWords) {
        out.push({
          ...s,
          message: `Предложение из ${n} слов (порог — ${settings.longSentenceWords})`,
          suggestion: 'Разбейте на несколько предложений',
        });
      }
    }
    return out;
  },
};
