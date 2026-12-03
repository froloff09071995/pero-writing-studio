import { countWords } from '../../analysis/words.js';
import { matchIssues, wordsRe } from '../helpers.js';
import type { Rule } from '../types.js';

const RE = wordsRe([
  'exclaimed',
  'retorted',
  'hissed',
  'growled',
  'snapped',
  'barked',
  'snarled',
  'chortled',
  'interjected',
  'opined',
  'queried',
  'intoned',
  'proclaimed',
  'bellowed',
  'purred',
  'quipped',
  'sneered',
  'spat',
  'expostulated',
  'articulated',
  'cooed',
  'chirped',
  'thundered',
]);

export const fancyTags: Rule = {
  id: 'fancy_tags',
  title: 'Fancy dialogue tags',
  explanation:
    '“Hissed”, “retorted”, “exclaimed” on every line tire the reader and pull attention from the words. ' +
    '“Said” and “asked” are invisible; save the vivid verbs for rare moments.',
  severity: 'info',
  check: (text, settings) => {
    const found = matchIssues(text, RE, (m) => ({
      message: `“${m[0]}” is a fancy dialogue tag`,
      suggestion: 'Use “said”, or drop the tag when the speaker is clear',
    }));
    if (found.length < 2) return [];
    const words = countWords(text);
    const per1000 = (found.length / Math.max(words, 1)) * 1000;
    if (per1000 <= settings.fancyTagsPer1000) return [];
    const density = `${found.length} in ${words} words, limit ${settings.fancyTagsPer1000} per 1000`;
    return found.map((i) => ({ ...i, message: `${i.message} (${density})` }));
  },
};
