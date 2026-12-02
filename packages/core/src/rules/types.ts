/** Замечание правила к фрагменту текста `[from, to)`. */
export interface Issue {
  from: number;
  to: number;
  message: string;
  /** Совет, как исправить (для человека). */
  suggestion?: string;
  /** Точная замена фрагмента — для автоисправления. */
  replacement?: string;
}

export type Severity = 'info' | 'warn';

/** Пороги и включённые правила. Хранятся в project.json → settings.rules. */
export interface RuleSettings {
  /** ID выключенных правил. */
  disabled: string[];
  /** Длинное предложение — больше стольких слов. */
  longSentenceWords: number;
  /** Абзац-простыня — больше стольких слов. */
  longParagraphWords: number;
  /** Вычурных атрибуций диалога допустимо столько на 1000 слов. */
  fancyTagsPer1000: number;
  /** «Был/была/было/были» допустимо столько на любые 100 слов подряд. */
  wasPer100: number;
  /** Окно (в словах), в котором ищутся повторы. */
  repetitionWindow: number;
  /** Минимальная длина слова для поиска повторов. */
  repetitionMinLength: number;
}

export const DEFAULT_RULE_SETTINGS: RuleSettings = {
  disabled: [],
  longSentenceWords: 35,
  longParagraphWords: 150,
  fancyTagsPer1000: 5,
  wasPer100: 4,
  repetitionWindow: 30,
  repetitionMinLength: 5,
};

export interface Rule {
  id: string;
  title: string;
  /** 1–2 предложения: почему это важно и как исправить. */
  explanation: string;
  severity: Severity;
  check(text: string, settings: RuleSettings): Issue[];
}

/** Замечание с указанием правила — то, что видит пользователь. */
export interface RuleIssue extends Issue {
  ruleId: string;
  severity: Severity;
}

/** Читает настройки правил из произвольного объекта (settings.rules), подставляя значения по умолчанию. */
export function resolveRuleSettings(raw: unknown): RuleSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const num = (k: keyof RuleSettings): number => {
    const v = r[k];
    return typeof v === 'number' && v > 0 ? v : (DEFAULT_RULE_SETTINGS[k] as number);
  };
  return {
    disabled: Array.isArray(r.disabled) ? r.disabled.filter((x): x is string => typeof x === 'string') : [],
    longSentenceWords: num('longSentenceWords'),
    longParagraphWords: num('longParagraphWords'),
    fancyTagsPer1000: num('fancyTagsPer1000'),
    wasPer100: num('wasPer100'),
    repetitionWindow: num('repetitionWindow'),
    repetitionMinLength: num('repetitionMinLength'),
  };
}
