import { matchIssues, wordRe } from '../helpers.js';
import type { Rule } from '../types.js';

const BE = '(?:am|is|are|was|were|be|been|being)';
const IRREGULAR =
  'known|seen|done|given|taken|made|written|told|found|thrown|shown|broken|chosen|driven|eaten|forgotten|hidden|held|kept|lost|paid|sent|built|caught|brought|bought|taught|won|beaten|bitten|stolen|torn|worn|sold|struck|hit|hurt|cut|shot|killed';
/** Причастия на -ed, которые обычно работают как прилагательные (состояние, а не действие). */
const ADJECTIVES =
  'tired|interested|excited|scared|bored|worried|used|supposed|married|pleased|surprised|amazed|annoyed|confused|convinced|determined|exhausted|frightened|relieved|satisfied|shocked|terrified|embarrassed|ashamed|disappointed|engaged|dressed|prepared|located|related|concerned|involved|aged|naked|wicked|sacred|crooked|beloved|learned|ragged|blessed|cursed|indeed|need|feed|seed|speed|bed|red|shed|hundred|kindred|bred|fled|led|wed';
const PARTICIPLE = `(?:(?!(?:${ADJECTIVES})\\b)[a-z]+ed|${IRREGULAR})`;
const RE = wordRe(`${BE}\\s+(?:[a-z]+ly\\s+)?${PARTICIPLE}(?:\\s+by)?`);

export const passiveVoice: Rule = {
  id: 'passive_voice',
  title: 'Passive voice',
  explanation:
    '“The door was opened by her” hides who acts and slows the sentence. ' +
    'Put the actor first: “She opened the door.” Passive is fine when the actor is unknown or unimportant.',
  severity: 'info',
  check: (text) =>
    matchIssues(text, RE, (m) => ({
      message: `“${m[0]}” — passive voice`,
      suggestion: 'Rewrite with the actor as the subject',
    })),
};
