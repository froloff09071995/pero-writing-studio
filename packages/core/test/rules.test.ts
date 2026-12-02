import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULE_SETTINGS,
  RU_RULES,
  applyReplacements,
  checkText,
  fixTypography,
  getRule,
  resolveRuleSettings,
} from '../src/rules/index.js';
import { sceneMetrics } from '../src/rules/metrics.js';
import type { RuleSettings } from '../src/rules/types.js';

const S = DEFAULT_RULE_SETTINGS;
const words = (n: number, w = 'слово'): string => Array.from({ length: n }, (_, i) => `${w}${i}`).join(' ');

/** Абзац из `n` разных слов без повторов основ (для правил длины). */
function uniqueWords(n: number): string {
  const base = [
    'берег',
    'ветер',
    'камень',
    'лодка',
    'волна',
    'чайка',
    'песок',
    'тропа',
    'скала',
    'фонарь',
    'туман',
    'сосна',
    'гравий',
    'причал',
    'крыша',
    'стекло',
    'вереск',
    'кабель',
    'журнал',
    'лестница',
  ];
  const s = Array.from({ length: n }, (_, i) => base[i % base.length]).join(' ');
  return s[0]!.toUpperCase() + s.slice(1);
}

/**
 * Для каждого правила: минимум 3 текста, где оно срабатывает, и 2, где не должно (SPEC, раздел 5).
 * Срабатывания проверяются по нужному фрагменту, а не просто по наличию замечания.
 */
const CASES: Record<string, { hit: [string, string][]; miss: string[]; settings?: Partial<RuleSettings> }> = {
  filler: {
    hit: [
      ['Было очень холодно.', 'очень'],
      ['Она как бы улыбнулась.', 'как бы'],
      ['Это совершенно невозможно, абсолютно.', 'совершенно'],
      ['Действительно, вышло довольно глупо.', 'Действительно'],
    ],
    miss: ['Было холодно до звона в ушах.', 'Простой человек, простота во всём.'],
  },
  suddenly: {
    hit: [
      ['Вдруг погас свет.', 'Вдруг'],
      ['Она внезапно обернулась.', 'внезапно'],
      ['И тут вдруг — стук.', 'вдруг'],
    ],
    miss: ['Свет погас. Стук.', 'Внезапность пугала его больше темноты.'],
  },
  start_verb: {
    hit: [
      ['Она начала плакать.', 'начала плакать'],
      ['Он стал искать ключи.', 'стал искать'],
      ['Они начали подниматься по лестнице.', 'начали подниматься'],
      ['Ветер стал стихать.', 'стал стихать'],
    ],
    miss: ['Она заплакала.', 'Он стал отцом, а она стала матерью. Они начали путь.'],
  },
  bureaucratese: {
    hit: [
      ['Маяк является памятником.', 'является'],
      ['В связи с погодой рейс отменили.', 'В связи с'],
      ['Данный порядок осуществляется смотрителем.', 'Данный'],
      ['Проверка производилась ночью в целях безопасности.', 'производилась'],
      ['Наличие следа говорило само за себя.', 'Наличие'],
    ],
    miss: ['Маяк — памятник.', 'Ей дали ключ, и данное слово она сдержала.'.replace('данное', 'своё')],
  },
  filter_verbs: {
    hit: [
      ['Она увидела, как дрожит рука.', 'увидела'],
      ['Он услышал шаги.', 'услышал'],
      ['Вера почувствовала холод.', 'почувствовала'],
      ['Он понял, что опоздал.', 'понял'],
    ],
    miss: ['Рука дрожала.', 'Видение исчезло, и понятие времени тоже.'],
  },
  named_emotions: {
    hit: [
      ['Ей стало страшно.', 'Ей стало страшно'],
      ['Он посмотрел с грустью.', 'с грустью'],
      ['Она испытывала злость.', 'испытывала злость'],
      ['Мне было одиноко.', 'Мне было одиноко'],
    ],
    miss: ['У неё затряслись руки.', 'Он пришёл с братом, и стало тихо.'],
  },
  speech_adverbs: {
    hit: [
      ['— Да, — сказал он тихо.', 'сказал он тихо'],
      ['— Нет, — ответила Тамара Павловна зло.', 'ответила Тамара Павловна зло'],
      ['— Кто там? — испуганно спросила она.', 'испуганно спросила'],
      ['— Иди, — раздражённо бросил он.', 'раздражённо бросил'],
    ],
    miss: ['— Да, — сказал он и отвернулся.', 'Она тихо вошла и сказала: «Привет».'],
  },
  fancy_tags: {
    hit: [
      ['— Нет, — прошипела она. — Уходи, — процедила она.', 'прошипела'],
      ['— Стой! — воскликнул он. — Назад! — рявкнул он.', 'воскликнул'],
      ['— Вон, — прорычал он. — Сейчас же, — прохрипел он. — Ну?', 'прорычал'],
    ],
    miss: [`— Нет, — прошипела она. ${words(400)}`, '— Нет, — сказала она. — Уходи, — сказала она.'],
  },
  was_density: {
    hit: [
      ['Был отлив. Было тихо. Было холодно. Были слышны чайки. Море было серым.', 'Был'],
      ['Он был там, была ночь, было поздно, были звёзды, был ветер.', 'был'],
      [`${words(20)} Был вечер, было тепло, была луна, были гости, был чай.`, 'Был'],
    ],
    miss: [
      'Был отлив. Море серело. Ветер стих. Было тихо.',
      `Был вечер. ${words(60)} Было тихо. ${words(60)} Была ночь. ${words(60)} Были звёзды. ${words(60)} Был рассвет.`,
    ],
  },
  kotory_chain: {
    hit: [
      [
        'Запись, которая была сделана в ночь, которая стала последней.',
        'которая была сделана в ночь, которая',
      ],
      ['Дом, в котором жил человек, которого я знал.', 'котором жил человек, которого'],
      ['Лодки, которые шли к берегу, который был пуст, которым никто не правил.', 'которые'],
    ],
    miss: ['Запись, которая была сделана ночью. Ночь, которая стала последней.', 'Дом стоял у самой воды.'],
  },
  long_sentence: {
    hit: [
      [`${uniqueWords(36)}.`, 'Берег'],
      [`Коротко. ${uniqueWords(40)}.`, 'Берег'],
      [`${uniqueWords(20)}.`, 'Берег'],
    ],
    settings: { longSentenceWords: 10 },
    miss: [`${uniqueWords(10)}.`, `${uniqueWords(9)}. ${uniqueWords(9)}.`],
  },
  long_paragraph: {
    hit: [
      [uniqueWords(151), 'Берег'],
      [`Короткий.\n\n${uniqueWords(200)}`, 'Берег'],
      [`${uniqueWords(160)}\n\nЕщё.`, 'Берег'],
    ],
    miss: [uniqueWords(150), `${uniqueWords(100)}\n\n${uniqueWords(100)}`],
  },
  repetition: {
    hit: [
      ['У окна сидел старик. Старика знали все.', 'Старика'],
      ['Кабель перерезан, кабель цел.', 'кабель'],
      ['Она читала журнал, а потом снова открыла журнала обложку.', 'журнала'],
    ],
    miss: [
      `У окна сидел старик. ${words(31)} Старика знали все.`,
      'Вера смотрела на Веру в зеркале. Сказала она, сказала я.',
    ],
  },
  typography: {
    hit: [
      ['- Опять ты, - сказала она.', '-'],
      ['Он сказал "нет" и ушёл.', '"'],
      ['Ну...', '...'],
      ['Москва - столица.', '-'],
    ],
    miss: ['— Опять ты, — сказала она. «Нет»… Кто-то пришёл.', 'Счёт 3-2, страница 10-12.'],
  },
};

describe('правила письма', () => {
  it('14 правил, у каждого есть название, объяснение и тесты', () => {
    expect(RU_RULES).toHaveLength(14);
    for (const r of RU_RULES) {
      expect(r.title.length).toBeGreaterThan(3);
      expect(r.explanation.length).toBeGreaterThan(40);
      expect(['info', 'warn']).toContain(r.severity);
      const c = CASES[r.id];
      expect(c, `нет тестов для ${r.id}`).toBeDefined();
      expect(c!.hit.length).toBeGreaterThanOrEqual(3);
      expect(c!.miss.length).toBeGreaterThanOrEqual(2);
    }
  });

  for (const [id, c] of Object.entries(CASES)) {
    describe(id, () => {
      const rule = getRule(id)!;
      const settings = { ...S, ...c.settings };
      it.each(c.hit)('срабатывает: %s', (text, fragment) => {
        const issues = rule.check(text, settings);
        expect(issues.length).toBeGreaterThan(0);
        expect(issues.map((i) => text.slice(i.from, i.to)).some((f) => f.startsWith(fragment))).toBe(true);
        for (const i of issues) {
          expect(i.from).toBeGreaterThanOrEqual(0);
          expect(i.to).toBeGreaterThan(i.from);
          expect(i.to).toBeLessThanOrEqual(text.length);
          expect(i.message.length).toBeGreaterThan(0);
        }
      });
      it.each(c.miss)('не срабатывает: %s', (text) => {
        expect(rule.check(text, settings).map((i) => text.slice(i.from, i.to))).toEqual([]);
      });
    });
  }
});

describe('настройки и запуск', () => {
  it('выключенные правила не проверяются', () => {
    const text = 'Вдруг было очень холодно.';
    expect(checkText(text).map((i) => i.ruleId)).toEqual(['suddenly', 'filler']);
    const s = resolveRuleSettings({ disabled: ['filler'] });
    expect(checkText(text, s).map((i) => i.ruleId)).toEqual(['suddenly']);
  });

  it('пороги читаются из настроек проекта с подстановкой по умолчанию', () => {
    const s = resolveRuleSettings({ longSentenceWords: 20, wasPer100: 'много', disabled: [1, 'x'] });
    expect(s).toEqual({ ...S, longSentenceWords: 20, disabled: ['x'] });
    expect(resolveRuleSettings(undefined)).toEqual(S);
  });

  it('у замечаний есть правило и важность, порядок — по позиции', () => {
    const issues = checkText('Ей стало страшно. Вдруг погас свет.');
    expect(issues.map((i) => [i.ruleId, i.severity])).toEqual([
      ['named_emotions', 'warn'],
      ['suddenly', 'warn'],
    ]);
  });
});

describe('автоисправление типографики', () => {
  it('исправляет тире, кавычки и многоточие', () => {
    const text = '- Опять ты, - сказала она. - "Нет"...\nСлово - другое, кто-то.';
    expect(fixTypography(text)).toBe('— Опять ты, — сказала она. — «Нет»…\nСлово — другое, кто-то.');
    expect(fixTypography(fixTypography(text))).toBe(fixTypography(text));
  });

  it('пропускает пересекающиеся замены', () => {
    expect(
      applyReplacements('abc', [
        { from: 0, to: 2, message: '', replacement: 'X' },
        { from: 1, to: 3, message: '', replacement: 'Y' },
      ]),
    ).toBe('Xc');
  });
});

describe('метрики сцены', () => {
  it('слова, предложения, диалог, читаемость', () => {
    const text = 'Маяк погас.\n\n— Кто здесь? — спросила она. — Отзовись.\n\nНикто не ответил.';
    const m = sceneMetrics(text);
    expect(m.words).toBe(10);
    expect(m.sentences).toBe(4);
    expect(m.paragraphs).toBe(3);
    expect(m.dialogueShare).toBeCloseTo(3 / 10, 2);
    expect(m.readability).toBeGreaterThan(50);
    expect(sceneMetrics('')).toMatchObject({ words: 0, readability: 0, dialogueShare: 0 });
  });

  it('сложный текст читается хуже простого', () => {
    const simple = sceneMetrics('Свет погас. Она встала. Ветер выл. Дверь хлопнула.');
    const hard = sceneMetrics(
      'Вышеуказанная административно-хозяйственная деятельность осуществлялась неукоснительно ' +
        'в соответствии с утверждёнными нормативно-правовыми документами соответствующего ведомства.',
    );
    expect(simple.readability).toBeGreaterThan(hard.readability);
  });
});
