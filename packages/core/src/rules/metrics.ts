import { paragraphs, sentences, syllables, words } from '../text/tokens.js';

export interface SceneMetrics {
  words: number;
  sentences: number;
  paragraphs: number;
  /** Средняя длина предложения в словах. */
  avgSentenceWords: number;
  /** Среднее число слогов в слове. */
  avgWordSyllables: number;
  /** Доля слов в репликах (0…1). */
  dialogueShare: number;
  /**
   * Индекс читаемости Флеша; для русского — адаптация (формула Оборневой):
   * 206,835 − 1,3 × (слов в предложении) − 60,1 × (слогов в слове).
   * Чем выше, тем легче текст: 80–100 — очень легко, 50–80 — художественная проза, ниже 30 — трудно.
   */
  readability: number;
}

const round = (n: number, d = 1): number => Math.round(n * 10 ** d) / 10 ** d;

/**
 * Слова в репликах. Реплика — строка, начинающаяся с тире (или дефиса); внутри неё
 * чередуются речь и слова автора, разделённые « — »: «— Привет, — сказал он. — Как дела?».
 * Плюс прямая речь в кавычках «…» внутри повествования не считается — это обычно цитаты и названия.
 */
function dialogueWords(text: string): number {
  let n = 0;
  for (const line of text.split('\n')) {
    const m = /^\s*[—–-]\s+/.exec(line);
    if (!m) continue;
    const parts = line.slice(m[0].length).split(/\s[—–-]\s/);
    parts.forEach((part, i) => {
      if (i % 2 === 0) n += words(part).length;
    });
  }
  return n;
}

/** Слова внутри кавычек “…” или "…" — реплики в английской прозе. */
function quotedWords(text: string): number {
  let n = 0;
  for (const m of text.matchAll(/“([^”]*)”|"([^"]*)"/g)) n += words(m[1] ?? m[2] ?? '').length;
  return n;
}

/** Слоги английского слова: группы гласных, без немого e на конце (cake, smile), минимум один. */
export function syllablesEn(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return 0;
  const groups = w.replace(/(?:[^laeiouy]es|[^laeiouy]ed|[^laeiouy]e)$/, '').match(/[aeiouy]+/g);
  return Math.max(1, groups ? groups.length : 0);
}

export function sceneMetrics(text: string, language = 'ru'): SceneMetrics {
  const en = language.toLowerCase().startsWith('en');
  const ws = words(text).filter((w) => /\p{L}/u.test(w.text));
  const sents = sentences(text).length;
  const syl = ws.reduce((s, w) => s + Math.max(1, en ? syllablesEn(w.text) : syllables(w.text)), 0);
  const asl = sents ? ws.length / sents : 0;
  const asw = ws.length ? syl / ws.length : 0;
  return {
    words: ws.length,
    sentences: sents,
    paragraphs: paragraphs(text).length,
    avgSentenceWords: round(asl),
    avgWordSyllables: round(asw, 2),
    dialogueShare: ws.length ? round((en ? quotedWords(text) : dialogueWords(text)) / ws.length, 2) : 0,
    // Для английского — исходная формула Флеша.
    readability: ws.length
      ? round(en ? 206.835 - 1.015 * asl - 84.6 * asw : 206.835 - 1.3 * asl - 60.1 * asw)
      : 0,
  };
}
