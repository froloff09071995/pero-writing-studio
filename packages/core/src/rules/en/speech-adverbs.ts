import { matchIssues, wordRe } from '../helpers.js';
import type { Rule } from '../types.js';

const SPEECH = '(?:said|says|asked|asks|replied|answered|whispered|shouted|called|muttered|added|repeated)';
/** Слова на -ly, которые не наречия образа действия. */
const NOT_ADVERBS =
  'only|early|daily|family|ugly|holy|reply|apply|supply|July|Emily|Lily|Molly|Billy|Sally|Kelly';
const ADVERB = `(?!(?:${NOT_ADVERBS})\\b)[A-Za-z]+ly`;
const RE = wordRe(`${SPEECH}\\s+${ADVERB}|${ADVERB}\\s+${SPEECH}`);

export const speechAdverbs: Rule = {
  id: 'speech_adverbs',
  title: 'Adverbs in dialogue tags',
  explanation:
    '“She said angrily” tells the reader how to hear the line. Let the words and the action carry the tone, ' +
    'and keep the tag plain: “said”.',
  severity: 'info',
  check: (text) =>
    matchIssues(text, RE, (m) => ({
      message: `“${m[0]}” — an adverb explains the tone of the line`,
      suggestion: 'Drop the adverb; show the tone in the line itself or in an action beat',
    })),
};
