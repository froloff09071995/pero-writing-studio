import { matchIssues, wordsRe } from '../helpers.js';
import type { Rule } from '../types.js';

/** Многословные обороты и их короткие замены (пусто — только перестроить фразу). */
const PHRASES: Record<string, string> = {
  'in order to': 'to',
  'due to the fact that': 'because',
  'owing to the fact that': 'because',
  'in spite of the fact that': 'although',
  'despite the fact that': 'although',
  'at this point in time': 'now',
  'at the present time': 'now',
  'in the event that': 'if',
  'for the purpose of': 'for',
  'in close proximity to': 'near',
  'has the ability to': 'can',
  'is able to': 'can',
  'a large number of': 'many',
  'the majority of': 'most',
  'prior to': 'before',
  'subsequent to': 'after',
  'with regard to': 'about',
  'in regard to': 'about',
  utilize: 'use',
  utilized: 'used',
  commence: 'begin',
  commenced: 'began',
  'the fact that': '',
};
const RE = wordsRe(Object.keys(PHRASES));

const keepCase = (orig: string, repl: string): string =>
  /^[A-Z]/.test(orig) ? repl.charAt(0).toUpperCase() + repl.slice(1) : repl;

export const wordy: Rule = {
  id: 'bureaucratese',
  title: 'Wordy phrases',
  explanation:
    'Phrases like “in order to” and “due to the fact that” sound official and slow the prose down. ' +
    'Use the short word: “to”, “because”, “now”.',
  severity: 'warn',
  check: (text) =>
    matchIssues(text, RE, (m) => {
      const repl = PHRASES[m[0].toLowerCase().replace(/\s+/g, ' ')] ?? '';
      return repl
        ? {
            message: `“${m[0]}” is wordy`,
            suggestion: `Use “${repl}”`,
            replacement: keepCase(m[0], repl),
          }
        : { message: `“${m[0]}” is wordy`, suggestion: 'Rephrase the sentence without it' };
    }),
};
