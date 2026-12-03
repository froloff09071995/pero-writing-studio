import { matchIssues, wordsRe } from '../helpers.js';
import type { Rule } from '../types.js';

const RE = wordsRe([
  'very',
  'really',
  'just',
  'quite',
  'rather',
  'somewhat',
  'actually',
  'basically',
  'literally',
  'totally',
  'simply',
  'kind of',
  'sort of',
  'a bit',
  'a little bit',
]);

export const filler: Rule = {
  id: 'filler',
  title: 'Filler words',
  explanation:
    '“Very”, “really”, “just” and “kind of” pad a sentence without adding meaning. ' +
    'Cut them or pick a stronger word: not “very tired” but “exhausted”.',
  severity: 'info',
  check: (text) =>
    matchIssues(text, RE, (m) => ({
      message: `“${m[0]}” is a filler word`,
      suggestion: 'Delete it or choose a more precise word',
    })),
};
