import { countWords } from '../../analysis/words.js';
import { matchIssues, q, wordRe } from '../helpers.js';
import type { Rule } from '../types.js';

/** Вычурные глаголы-атрибуции диалога (основы прошедшего времени). */
const TAGS = [
  'прошипел',
  'прорычал',
  'процедил',
  'воскликнул',
  'рявкнул',
  'взвизгнул',
  'пробасил',
  'прохрипел',
  'взревел',
  'простонал',
  'пролепетал',
  'выпалил',
  'проскрипел',
  'промурлыкал',
  'взвыл',
  'прогремел',
  'гаркнул',
  'провизжал',
  'выплюнул',
  'отчеканил',
  'выдавил',
].map((t) => `${t}(?:а|и)?`);
const RE = wordRe(TAGS.join('|'));

export const fancyTags: Rule = {
  id: 'fancy_tags',
  title: 'Вычурные атрибуции диалога',
  explanation:
    '«Прошипел», «процедил», «воскликнул» в каждой реплике утомляют и отвлекают от самих слов героя. ' +
    'Чаще всего хватает «сказал» и «спросил» — они незаметны; яркие глаголы оставьте для редких случаев.',
  severity: 'info',
  check: (text, settings) => {
    const found = matchIssues(text, RE, (m) => ({
      message: `${q(m[0])} — вычурная атрибуция`,
      suggestion: 'Замените на «сказал(а)» или уберите атрибуцию, если ясно, кто говорит',
    }));
    if (found.length < 2) return [];
    const words = countWords(text);
    const per1000 = (found.length / Math.max(words, 1)) * 1000;
    if (per1000 <= settings.fancyTagsPer1000) return [];
    const density = `${found.length} на ${words} слов, порог — ${settings.fancyTagsPer1000} на 1000`;
    return found.map((i) => ({ ...i, message: `${i.message} (${density})` }));
  },
};
