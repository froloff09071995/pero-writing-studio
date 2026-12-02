/**
 * Стеммер Snowball для русского языка (алгоритм Мартина Портера, snowballstem.org/algorithms/russian).
 * Отрезает окончания и суффиксы, чтобы разные формы слова сводились к одной основе:
 * «маяка», «маяком», «маяке» → «маяк». Основа — не корень и не словарная форма, это ключ для сравнения.
 */

const VOWELS = new Set('аеиоуыэюя');

const PERFECTIVE_GERUND_1 = ['в', 'вши', 'вшись']; // после а/я
const PERFECTIVE_GERUND_2 = ['ив', 'ивши', 'ившись', 'ыв', 'ывши', 'ывшись'];
const ADJECTIVE = [
  'ее',
  'ие',
  'ые',
  'ое',
  'ими',
  'ыми',
  'ей',
  'ий',
  'ый',
  'ой',
  'ем',
  'им',
  'ым',
  'ом',
  'его',
  'ого',
  'ему',
  'ому',
  'их',
  'ых',
  'ую',
  'юю',
  'ая',
  'яя',
  'ою',
  'ею',
];
const PARTICIPLE_1 = ['ем', 'нн', 'вш', 'ющ', 'щ']; // после а/я
const PARTICIPLE_2 = ['ивш', 'ывш', 'ующ'];
const REFLEXIVE = ['ся', 'сь'];
const VERB_1 = [
  'ла',
  'на',
  'ете',
  'йте',
  'ли',
  'й',
  'л',
  'ем',
  'н',
  'ло',
  'но',
  'ет',
  'ют',
  'ны',
  'ть',
  'ешь',
  'нно',
]; // после а/я
const VERB_2 = [
  'ила',
  'ыла',
  'ена',
  'ейте',
  'уйте',
  'ите',
  'или',
  'ыли',
  'ей',
  'уй',
  'ил',
  'ыл',
  'им',
  'ым',
  'ен',
  'ило',
  'ыло',
  'ено',
  'ят',
  'ует',
  'уют',
  'ит',
  'ыт',
  'ены',
  'ить',
  'ыть',
  'ишь',
  'ую',
  'ю',
];
const NOUN = [
  'а',
  'ев',
  'ов',
  'ие',
  'ье',
  'е',
  'иями',
  'ями',
  'ами',
  'еи',
  'ии',
  'и',
  'ией',
  'ей',
  'ой',
  'ий',
  'й',
  'иям',
  'ям',
  'ием',
  'ем',
  'ам',
  'ом',
  'о',
  'у',
  'ах',
  'иях',
  'ях',
  'ы',
  'ь',
  'ию',
  'ью',
  'ю',
  'ия',
  'ья',
  'я',
];
const SUPERLATIVE = ['ейш', 'ейше'];
const DERIVATIONAL = ['ост', 'ость'];

const byLengthDesc = (list: string[]): string[] => [...list].sort((a, b) => b.length - a.length);
const L = {
  pg1: byLengthDesc(PERFECTIVE_GERUND_1),
  pg2: byLengthDesc(PERFECTIVE_GERUND_2),
  adj: byLengthDesc(ADJECTIVE),
  part1: byLengthDesc(PARTICIPLE_1),
  part2: byLengthDesc(PARTICIPLE_2),
  refl: byLengthDesc(REFLEXIVE),
  verb1: byLengthDesc(VERB_1),
  verb2: byLengthDesc(VERB_2),
  noun: byLengthDesc(NOUN),
  sup: byLengthDesc(SUPERLATIVE),
  der: byLengthDesc(DERIVATIONAL),
};

/**
 * Самое длинное окончание из списков, целиком лежащее в области начиная с `start`.
 * Для групп «после а/я» перед окончанием должна стоять «а» или «я» (тоже в области).
 * Возвращает длину отрезаемой части или 0.
 */
function suffix(w: string, start: number, afterAYa: string[] | null, plain: string[] | null): number {
  let best = 0;
  if (afterAYa) {
    for (const e of afterAYa) {
      if (e.length <= best) break;
      const pos = w.length - e.length;
      if (pos - 1 >= start && w.endsWith(e) && (w[pos - 1] === 'а' || w[pos - 1] === 'я')) {
        best = e.length;
        break;
      }
    }
  }
  if (plain) {
    for (const e of plain) {
      if (e.length <= best) break;
      if (w.length - e.length >= start && w.endsWith(e)) {
        best = e.length;
        break;
      }
    }
  }
  return best;
}

function regions(w: string): { rv: number; r2: number } {
  let rv = w.length;
  for (let i = 0; i < w.length; i++) {
    if (VOWELS.has(w[i]!)) {
      rv = i + 1;
      break;
    }
  }
  const after = (from: number): number => {
    for (let i = from + 1; i < w.length; i++) {
      if (!VOWELS.has(w[i]!) && VOWELS.has(w[i - 1]!)) return i + 1;
    }
    return w.length;
  };
  const r1 = after(0);
  return { rv, r2: r1 >= w.length ? w.length : after(r1) };
}

export function stem(word: string): string {
  let w = word.toLowerCase().replace(/ё/g, 'е');
  const { rv, r2 } = regions(w);
  if (rv >= w.length) return w;
  const cut = (n: number): void => {
    w = w.slice(0, w.length - n);
  };

  // Шаг 1.
  const pg = suffix(w, rv, L.pg1, L.pg2);
  if (pg) {
    cut(pg);
  } else {
    const r = suffix(w, rv, null, L.refl);
    if (r) cut(r);
    const adj = suffix(w, rv, null, L.adj);
    if (adj) {
      cut(adj);
      const part = suffix(w, rv, L.part1, L.part2);
      if (part) cut(part);
    } else {
      const verb = suffix(w, rv, L.verb1, L.verb2);
      if (verb) cut(verb);
      else {
        const noun = suffix(w, rv, null, L.noun);
        if (noun) cut(noun);
      }
    }
  }

  // Шаг 2.
  if (w.length - 1 >= rv && w.endsWith('и')) cut(1);

  // Шаг 3.
  const der = suffix(w, r2, null, L.der);
  if (der) cut(der);

  // Шаг 4.
  if (w.length - 2 >= rv && w.endsWith('нн')) {
    cut(1);
  } else {
    const sup = suffix(w, rv, null, L.sup);
    if (sup) {
      cut(sup);
      if (w.length - 2 >= rv && w.endsWith('нн')) cut(1);
    } else if (w.length - 1 >= rv && w.endsWith('ь')) {
      cut(1);
    }
  }
  return w;
}
