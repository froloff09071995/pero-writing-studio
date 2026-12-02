import { stem } from '../../text/stemmer.js';
import { words } from '../../text/tokens.js';
import type { Issue, Rule } from '../types.js';

/**
 * Служебные и частые слова, повтор которых — норма. Сравниваются по основе,
 * поэтому достаточно одной формы.
 */
const STOP_WORDS = [
  'который',
  'потому',
  'чтобы',
  'когда',
  'только',
  'теперь',
  'тогда',
  'сейчас',
  'через',
  'после',
  'перед',
  'между',
  'около',
  'будто',
  'словно',
  'этого',
  'этому',
  'этот',
  'этих',
  'своего',
  'своей',
  'свой',
  'может',
  'можно',
  'нужно',
  'тоже',
  'также',
  'если',
  'хотя',
  'всего',
  'всегда',
  'никогда',
  'ничего',
  'никто',
  'какой',
  'какая',
  'какие',
  'такой',
  'такая',
  'такие',
  'должен',
  'должна',
  'совсем',
  'снова',
  'опять',
  'потом',
  'затем',
  'сразу',
  'почти',
  'именно',
  'однако',
  'сказал',
  'сказала',
  'спросил',
  'спросила',
  'ответил',
  'ответила',
  'говорить',
  'говорил',
  'сейчас',
  'здесь',
  'оттуда',
  'другой',
  'другая',
  'каждый',
  'каждая',
  'самый',
  'самая',
  'больше',
  'меньше',
  'вокруг',
  'против',
  'потому',
  'поэтому',
  'вместе',
  'кроме',
  'несколько',
  'ничто',
  'нечто',
  'вдвоём',
];
const STOP = new Set(STOP_WORDS.map(stem));

export const repetition: Rule = {
  id: 'repetition',
  title: 'Повторы',
  explanation:
    'Одно и то же слово рядом режет слух, даже если стоит в другой форме («маяк… у маяка»). ' +
    'Замените второе синонимом, местоимением или перестройте фразу. Намеренный повтор для ритма — не ошибка.',
  severity: 'info',
  check: (text, settings) => {
    const out: Issue[] = [];
    const ws = words(text);
    /** Основа → индекс последнего вхождения. */
    const last = new Map<string, number>();
    for (let i = 0; i < ws.length; i++) {
      const w = ws[i]!;
      // Короткие слова, числа и имена собственные (с заглавной не в начале текста) не проверяем.
      if (w.text.length < settings.repetitionMinLength || /\d/.test(w.text)) continue;
      if (/^\p{Lu}/u.test(w.text) && !isSentenceStart(text, w.from)) continue;
      const st = stem(w.norm);
      if (STOP.has(st) || st.length < 3) continue;
      const prev = last.get(st);
      if (prev !== undefined && i - prev <= settings.repetitionWindow) {
        const p = ws[prev]!;
        out.push({
          from: w.from,
          to: w.to,
          message: `Повтор: «${w.text}» уже было ${i - prev} слов назад («${p.text}»)`,
          suggestion: 'Замените синонимом, местоимением или перестройте фразу',
        });
      }
      last.set(st, i);
    }
    return out;
  },
};

/** Слово стоит в начале предложения или абзаца (тогда заглавная буква не означает имя). */
function isSentenceStart(text: string, pos: number): boolean {
  const before = text.slice(Math.max(0, pos - 4), pos);
  return pos === 0 || /(?:[.!?…]["»]?\s+|\n\s*|[—–-]\s+)$/.test(before);
}
