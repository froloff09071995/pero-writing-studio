import { words } from '../../text/tokens.js';
import type { Issue, Rule } from '../types.js';

const WAS = new Set(['был', 'была', 'было', 'были']);

export const wasDensity: Rule = {
  id: 'was_density',
  title: 'Слишком много «был/была/было/были»',
  explanation:
    'Частое «было» превращает сцену в перечень состояний: «было тихо, было холодно». ' +
    'Замените часть на активные глаголы: не «было холодно», а «холод пробирал до костей».',
  severity: 'info',
  check: (text, settings) => {
    const all = words(text);
    const hits = all.map((w, i) => (WAS.has(w.norm) ? i : -1)).filter((i) => i >= 0);
    const flagged = new Set<number>();
    // Скользящее окно в 100 слов: если в нём больше порога — отмечаем все «был» в окне.
    let left = 0;
    for (let right = 0; right < hits.length; right++) {
      while (hits[right]! - hits[left]! >= 100) left++;
      if (right - left + 1 > settings.wasPer100) {
        for (let k = left; k <= right; k++) flagged.add(hits[k]!);
      }
    }
    const out: Issue[] = [];
    for (const i of [...flagged].sort((a, b) => a - b)) {
      const w = all[i]!;
      out.push({
        from: w.from,
        to: w.to,
        message: `«${w.text}» — больше ${settings.wasPer100} «был/было» на 100 слов`,
        suggestion: 'Замените часть «было» активными глаголами',
      });
    }
    return out;
  },
};
