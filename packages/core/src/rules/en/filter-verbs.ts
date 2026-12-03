import { matchIssues, wordRe } from '../helpers.js';
import type { Rule } from '../types.js';

const RE = wordRe(
  '(?:felt|saw|heard|noticed|reali[sz]ed|wondered|watched|thought|could (?:see|hear|feel|smell|sense)|seemed to)',
);

export const filterVerbs: Rule = {
  id: 'filter_verbs',
  title: 'Filter words',
  explanation:
    '“She saw that…”, “he felt…” put the narrator between the reader and the event. ' +
    'Show the event itself: not “she saw his hand shake” but “his hand shook”.',
  severity: 'info',
  check: (text) =>
    matchIssues(text, RE, (m) => ({
      message: `“${m[0]}” filters the experience: telling instead of showing`,
      suggestion: 'Describe what the character sees or feels directly',
    })),
};
