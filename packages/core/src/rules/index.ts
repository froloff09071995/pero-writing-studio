import { bureaucratese } from './ru/bureaucratese.js';
import { fancyTags } from './ru/fancy-tags.js';
import { filler } from './ru/filler.js';
import { filterVerbs } from './ru/filter-verbs.js';
import { kotoryChain } from './ru/kotory-chain.js';
import { longParagraph } from './ru/long-paragraph.js';
import { longSentence } from './ru/long-sentence.js';
import { namedEmotions } from './ru/named-emotions.js';
import { repetition } from './ru/repetition.js';
import { speechAdverbs } from './ru/speech-adverbs.js';
import { startVerb } from './ru/start-verb.js';
import { suddenly } from './ru/suddenly.js';
import { typography } from './ru/typography.js';
import { wasDensity } from './ru/was-density.js';
import { fancyTags as fancyTagsEn } from './en/fancy-tags.js';
import { filler as fillerEn } from './en/filler.js';
import { filterVerbs as filterVerbsEn } from './en/filter-verbs.js';
import { longParagraph as longParagraphEn } from './en/long-paragraph.js';
import { longSentence as longSentenceEn } from './en/long-sentence.js';
import { namedEmotions as namedEmotionsEn } from './en/named-emotions.js';
import { passiveVoice } from './en/passive.js';
import { repetition as repetitionEn } from './en/repetition.js';
import { speechAdverbs as speechAdverbsEn } from './en/speech-adverbs.js';
import { suddenly as suddenlyEn } from './en/suddenly.js';
import { findTypographyEn, typographyEn } from './en/typography.js';
import { wasDensity as wasDensityEn } from './en/was-density.js';
import { wordy } from './en/wordy.js';
import { applyReplacements, fixTypography as fixTypographyRu } from './ru/typography.js';
import { type Rule, type RuleIssue, type RuleSettings, DEFAULT_RULE_SETTINGS } from './types.js';

/** Правила для русского языка в порядке из ТЗ (раздел 5). */
export const RU_RULES: readonly Rule[] = [
  filler,
  suddenly,
  startVerb,
  bureaucratese,
  filterVerbs,
  namedEmotions,
  speechAdverbs,
  fancyTags,
  wasDensity,
  kotoryChain,
  longSentence,
  longParagraph,
  repetition,
  typography,
];

/** Правила для английского языка. Те же ID, что у русских аналогов, — настройки общие. */
export const EN_RULES: readonly Rule[] = [
  fillerEn,
  suddenlyEn,
  wordy,
  filterVerbsEn,
  namedEmotionsEn,
  speechAdverbsEn,
  fancyTagsEn,
  wasDensityEn,
  passiveVoice,
  longSentenceEn,
  longParagraphEn,
  repetitionEn,
  typographyEn,
];

/** Языки текста, для которых есть правила письма. */
export const RULE_LANGUAGES = ['ru', 'en'] as const;
export type RuleLanguage = (typeof RULE_LANGUAGES)[number];

/** Язык правил по коду языка проекта (`ru`, `en-GB`…). Неизвестный язык — `undefined`. */
export function ruleLanguage(language: string | undefined): RuleLanguage | undefined {
  const base = (language || 'ru').toLowerCase().split('-')[0];
  return (RULE_LANGUAGES as readonly string[]).includes(base!) ? (base as RuleLanguage) : undefined;
}

export function rulesFor(language: string | undefined): readonly Rule[] {
  const lang = ruleLanguage(language);
  return lang === 'en' ? EN_RULES : lang === 'ru' ? RU_RULES : [];
}

export function getRule(id: string, language?: string): Rule | undefined {
  return rulesFor(language).find((r) => r.id === id);
}

/** Автоисправление типографики по правилам языка текста. */
export function fixTypography(text: string, language?: string): string {
  return ruleLanguage(language) === 'en'
    ? applyReplacements(text, findTypographyEn(text))
    : fixTypographyRu(text);
}

/** Проверяет текст включёнными правилами. Замечания — по возрастанию позиции. */
export function checkText(
  text: string,
  settings: RuleSettings = DEFAULT_RULE_SETTINGS,
  rules: readonly Rule[] = RU_RULES,
): RuleIssue[] {
  const out: RuleIssue[] = [];
  for (const rule of rules) {
    if (settings.disabled.includes(rule.id)) continue;
    for (const issue of rule.check(text, settings)) {
      out.push({ ...issue, ruleId: rule.id, severity: rule.severity });
    }
  }
  return out.sort((a, b) => a.from - b.from || a.to - b.to);
}

export * from './types.js';
export { applyReplacements };
