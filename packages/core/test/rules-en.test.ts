import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULE_SETTINGS,
  EN_RULES,
  RU_RULES,
  checkText,
  fixTypography,
  getRule,
  ruleLanguage,
  rulesFor,
} from '../src/rules/index.js';
import { stemEn } from '../src/rules/en/repetition.js';
import { sceneMetrics, syllablesEn } from '../src/rules/metrics.js';

const S = DEFAULT_RULE_SETTINGS;
const CLEAN = readFileSync(new URL('./fixtures/clean-en.md', import.meta.url), 'utf8');
const EXAMPLE = readFileSync(new URL('./fixtures/example-en.md', import.meta.url), 'utf8');

/** Срабатывания одного правила на тексте: найденные фрагменты. */
function hits(id: string, text: string, settings = S): string[] {
  const rule = getRule(id, 'en')!;
  expect(rule, id).toBeDefined();
  return rule.check(text, settings).map((i) => text.slice(i.from, i.to));
}

const longText = (n: number): string => Array.from({ length: n }, (_, i) => `w${i.toString(36)}x`).join(' ');

/** Для каждого правила: ≥3 текста, где оно срабатывает, и ≥2, где нет. */
const CASES: Record<string, { yes: string[]; no: string[] }> = {
  filler: {
    yes: ['She was very tired.', 'He just stood there.', 'It was kind of strange.'],
    no: ['She was exhausted.', 'The justice of it stung.'],
  },
  suddenly: {
    yes: ['Suddenly the lamp went out.', 'All of a sudden, he laughed.', 'A shape rose out of nowhere.'],
    no: ['The lamp went out.', 'The suddenness of it scared her.'],
  },
  bureaucratese: {
    yes: [
      'He ran in order to catch the boat.',
      'Due to the fact that it rained, we stayed.',
      'Prior to dawn she woke.',
    ],
    no: ['He ran to catch the boat.', 'Because it rained, we stayed.'],
  },
  filter_verbs: {
    yes: ['She saw the boat sink.', 'He felt the cold.', 'She could hear the waves.'],
    no: ['The boat sank.', 'Cold bit his fingers.'],
  },
  named_emotions: {
    yes: ['She was angry.', 'He felt a wave of fear.', 'They grew very nervous.'],
    no: ['Her jaw tightened.', 'He was a fearless sailor.'],
  },
  speech_adverbs: {
    yes: ['“Go,” she said quietly.', '“Why?” he asked angrily.', 'She softly whispered his name.'],
    no: ['“Go,” she said.', '“Only you,” he said only once.'],
  },
  fancy_tags: {
    yes: [
      '“No,” she hissed. “Yes,” he retorted. “Fine,” she snapped.',
      '“Run!” he bellowed. “Where?” she exclaimed.',
      '“Never,” he growled. “Always,” she sneered.',
    ],
    no: ['“No,” she said. “Yes,” he said.', `“No,” she hissed. ${longText(600)}`],
  },
  was_density: {
    yes: [
      'It was late. It was cold. It was dark. It was wet. It was quiet.',
      'They were tired, were hungry, were cold, were lost and were afraid.',
      'He was there and she was there and it was over and we were done and you were right.',
    ],
    no: ['It was late. The cold bit. The dark pressed in.', 'Night came. Wind rose. She waited.'],
  },
  passive_voice: {
    yes: [
      'The door was opened by the keeper.',
      'The letters were written in haste.',
      'The boat had been taken.',
    ],
    no: ['The keeper opened the door.', 'She was tired.'],
  },
  long_sentence: {
    yes: [`${longText(40)}.`, `${longText(36)}!`, `Short one. ${longText(50)}.`],
    no: [`${longText(20)}.`, 'One. Two. Three.'],
  },
  long_paragraph: {
    yes: [longText(160), `Intro.\n\n${longText(200)}`, `${longText(151)}\n\nEnd.`],
    no: [longText(100), `${longText(100)}\n\n${longText(100)}`],
  },
  repetition: {
    yes: [
      'The lantern swung. She lifted the lantern again.',
      'He smiled, and his smiling face turned away.',
      'The stones were cold; every stone was wet.',
    ],
    no: ['The lantern swung. She lifted the lamp again.', 'Vera ran. Later Vera smiled.'],
  },
  typography: {
    yes: ['She said "hello".', 'Wait... no.', "It's late -- too late."],
    no: ['She said “hello”.', 'It’s late — too late…'],
  },
};

describe('английские правила письма', () => {
  it('набор: те же id, что у русских, плюс страдательный залог; язык по коду', () => {
    const ru = new Set(RU_RULES.map((r) => r.id));
    expect(EN_RULES.map((r) => r.id).filter((id) => !ru.has(id))).toEqual(['passive_voice']);
    expect(Object.keys(CASES).sort()).toEqual(EN_RULES.map((r) => r.id).sort());
    expect(rulesFor('en-GB')).toBe(EN_RULES);
    expect(rulesFor('ru')).toBe(RU_RULES);
    expect(rulesFor(undefined)).toBe(RU_RULES);
    expect(rulesFor('de')).toEqual([]);
    expect(ruleLanguage('EN')).toBe('en');
    expect(getRule('filler', 'en')!.title).toBe('Filler words');
    expect(getRule('filler')!.title).not.toBe('Filler words');
  });

  for (const [id, { yes, no }] of Object.entries(CASES)) {
    describe(id, () => {
      it.each(yes)('срабатывает: %s', (text) => {
        expect(hits(id, text).length).toBeGreaterThan(0);
      });
      it.each(no)('не срабатывает: %s', (text) => {
        expect(hits(id, text)).toEqual([]);
      });
    });
  }

  it('многословные обороты заменяются с сохранением регистра', () => {
    const issues = getRule('bureaucratese', 'en')!.check('In order to win, utilize it.', S);
    expect(issues.map((i) => i.replacement)).toEqual(['To', 'use']);
  });

  it('типографика исправляется автоматически', () => {
    expect(fixTypography('She said "it\'s late" -- and left...', 'en')).toBe(
      'She said “it’s late” — and left…',
    );
    expect(fixTypography("'Run,' he said.", 'en')).toBe('‘Run,’ he said.');
    expect(fixTypography('- Привет, "друг"...', 'ru')).toBe('— Привет, «друг»…');
  });

  it('стеммер и слоги', () => {
    expect(stemEn('stopped')).toBe(stemEn('stop'));
    expect(stemEn('smiling')).toBe(stemEn('smiled'));
    expect(stemEn('stories')).toBe(stemEn('story'));
    expect(syllablesEn('cake')).toBe(1);
    expect(syllablesEn('lighthouse')).toBe(2);
    expect(syllablesEn('beautiful')).toBe(3);
  });

  it('пример: каждое правило срабатывает хотя бы раз', () => {
    const fired = new Set(checkText(EXAMPLE, S, EN_RULES).map((i) => i.ruleId));
    expect(EN_RULES.map((r) => r.id).filter((id) => !fired.has(id))).toEqual([]);
  });

  it('на эталонном чистом тексте нет ни одного замечания; метрики правдоподобны', () => {
    const issues = checkText(CLEAN, S, EN_RULES);
    expect(issues.map((i) => `${i.ruleId}: ${CLEAN.slice(i.from, i.to)}`)).toEqual([]);
    const m = sceneMetrics(CLEAN, 'en');
    expect(m.words).toBeGreaterThan(120);
    expect(m.dialogueShare).toBeGreaterThan(0);
    expect(m.dialogueShare).toBeLessThan(0.3);
    expect(m.readability).toBeGreaterThan(60);
  });
});
