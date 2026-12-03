import { paragraphs, words } from '../../text/tokens.js';
import type { Issue, Rule } from '../types.js';

export const longParagraph: Rule = {
  id: 'long_paragraph',
  title: 'Walls of text',
  explanation:
    'A solid block of text looks heavy and puts the reader off before they start. ' +
    'Break the paragraph where the action, the thought or the speaker changes.',
  severity: 'info',
  check: (text, settings) => {
    const out: Issue[] = [];
    for (const p of paragraphs(text)) {
      const n = words(text, p).length;
      if (n > settings.longParagraphWords) {
        out.push({
          ...p,
          message: `A paragraph of ${n} words (limit ${settings.longParagraphWords})`,
          suggestion: 'Break it where the action or thought changes',
        });
      }
    }
    return out;
  },
};
