import { matchIssues, wordRe } from '../helpers.js';
import type { Rule } from '../types.js';

const ADJ = [
  'angry',
  'sad',
  'happy',
  'afraid',
  'scared',
  'frightened',
  'terrified',
  'nervous',
  'anxious',
  'jealous',
  'ashamed',
  'embarrassed',
  'guilty',
  'lonely',
  'furious',
  'excited',
  'disappointed',
  'relieved',
  'upset',
  'worried',
  'depressed',
  'miserable',
];
const NOUNS = [
  'anger',
  'fear',
  'sadness',
  'joy',
  'guilt',
  'shame',
  'relief',
  'dread',
  'panic',
  'rage',
  'grief',
  'jealousy',
];
const VERBS = '(?:felt|feel|feels|feeling|was|were|became|grew|got)';
const DEG = '(?:(?:so|very|really|quite|a little|a bit|deeply|suddenly|incredibly|extremely)\\s+)?';
const RE = wordRe(
  `${VERBS}\\s+${DEG}(?:${ADJ.join('|')})|(?:felt|feel|feels|feeling)\\s+(?:a\\s+(?:wave|surge|pang|rush|flash|stab)\\s+of\\s+)?(?:${NOUNS.join('|')})`,
);

export const namedEmotions: Rule = {
  id: 'named_emotions',
  title: 'Named emotions',
  explanation:
    '“She was angry”, “he felt fear” name the feeling, so the reader does not feel it. ' +
    'Show it through the body, actions and dialogue: clenched jaw, a slammed door, a curt answer.',
  severity: 'warn',
  check: (text) =>
    matchIssues(text, RE, (m) => ({
      message: `“${m[0]}” names the emotion instead of showing it`,
      suggestion: 'Show the feeling through action, body or speech',
    })),
};
