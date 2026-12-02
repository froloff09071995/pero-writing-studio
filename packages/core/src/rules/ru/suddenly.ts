import { matchIssues, q, wordsRe } from '../helpers.js';
import type { Rule } from '../types.js';

const RE = wordsRe(['вдруг', 'внезапно']);

export const suddenly: Rule = {
  id: 'suddenly',
  title: '«Вдруг» и «внезапно»',
  explanation:
    'Слово «вдруг» сообщает о неожиданности, но не создаёт её. Покажите внезапность ритмом: ' +
    'короткой фразой, обрывом, новым абзацем.',
  severity: 'warn',
  check: (text) =>
    matchIssues(text, RE, (m) => ({
      message: `${q(m[0])} называет внезапность вместо того, чтобы её показать`,
      suggestion: 'Уберите слово и передайте неожиданность ритмом',
    })),
};
