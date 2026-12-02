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
   * Индекс читаемости Флеша, адаптированный для русского языка (формула Оборневой):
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

export function sceneMetrics(text: string): SceneMetrics {
  const ws = words(text).filter((w) => /\p{L}/u.test(w.text));
  const sents = sentences(text).length;
  const syl = ws.reduce((s, w) => s + Math.max(1, syllables(w.text)), 0);
  const asl = sents ? ws.length / sents : 0;
  const asw = ws.length ? syl / ws.length : 0;
  return {
    words: ws.length,
    sentences: sents,
    paragraphs: paragraphs(text).length,
    avgSentenceWords: round(asl),
    avgWordSyllables: round(asw, 2),
    dialogueShare: ws.length ? round(dialogueWords(text) / ws.length, 2) : 0,
    readability: ws.length ? round(206.835 - 1.3 * asl - 60.1 * asw) : 0,
  };
}
