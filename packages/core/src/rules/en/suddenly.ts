import { matchIssues, wordsRe } from '../helpers.js';
import type { Rule } from '../types.js';

const RE = wordsRe(['suddenly', 'all of a sudden', 'all at once', 'out of nowhere']);

export const suddenly: Rule = {
  id: 'suddenly',
  title: '“Suddenly”',
  explanation:
    '“Suddenly” announces surprise instead of creating it. Show it through rhythm: ' +
    'a short sentence, a break, a new paragraph.',
  severity: 'warn',
  check: (text) =>
    matchIssues(text, RE, (m) => ({
      message: `“${m[0]}” names the surprise instead of showing it`,
      suggestion: 'Remove it and let the rhythm carry the surprise',
    })),
};
