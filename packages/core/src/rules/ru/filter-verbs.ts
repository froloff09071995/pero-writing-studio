import { matchIssues, q, wordRe } from '../helpers.js';
import type { Rule } from '../types.js';

const STEMS = ['почувствовал', 'ощутил', 'увидел', 'услышал', 'заметил', 'понял', 'подумал'];
const RE = wordRe(`(?:${STEMS.join('|')})(?:а|о|и)?`);

export const filterVerbs: Rule = {
  id: 'filter_verbs',
  title: 'Фильтры восприятия',
  explanation:
    '«Она увидела, как…», «он почувствовал, что…» ставят между читателем и событием рассказчика. ' +
    'Покажите само событие: не «увидела, как дрожит рука», а «рука дрожала».',
  severity: 'info',
  check: (text) =>
    matchIssues(text, RE, (m) => ({
      message: `${q(m[0])} — фильтр восприятия: рассказ вместо показа`,
      suggestion: 'Опишите то, что персонаж видит или чувствует, напрямую',
    })),
};
