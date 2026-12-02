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

export function rulesFor(language: string): readonly Rule[] {
  // Пока есть только русский набор; для других языков правила появятся позже.
  return language.startsWith('ru') || !language ? RU_RULES : [];
}

export function getRule(id: string): Rule | undefined {
  return RU_RULES.find((r) => r.id === id);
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
export { fixTypography, applyReplacements } from './ru/typography.js';
