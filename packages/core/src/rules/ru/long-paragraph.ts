import { paragraphs, words } from '../../text/tokens.js';
import type { Issue, Rule } from '../types.js';

export const longParagraph: Rule = {
  id: 'long_paragraph',
  title: 'Абзацы-простыни',
  explanation:
    'Сплошной блок текста выглядит тяжело и отпугивает ещё до чтения. ' +
    'Делите абзац там, где меняется действие, мысль или говорящий.',
  severity: 'info',
  check: (text, settings) => {
    const out: Issue[] = [];
    for (const p of paragraphs(text)) {
      const n = words(text, p).length;
      if (n > settings.longParagraphWords) {
        out.push({
          ...p,
          message: `Абзац из ${n} слов (порог — ${settings.longParagraphWords})`,
          suggestion: 'Разделите там, где меняется действие или мысль',
        });
      }
    }
    return out;
  },
};
