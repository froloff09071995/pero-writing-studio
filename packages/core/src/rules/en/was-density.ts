import { words } from '../../text/tokens.js';
import type { Issue, Rule } from '../types.js';

const WAS = new Set(['was', 'were']);

export const wasDensity: Rule = {
  id: 'was_density',
  title: 'Too many “was/were”',
  explanation:
    'Frequent “was” turns a scene into a list of states: “it was cold, it was quiet”. ' +
    'Replace some with active verbs: not “it was cold” but “the cold bit through his coat”.',
  severity: 'info',
  check: (text, settings) => {
    const all = words(text);
    const hits = all.map((w, i) => (WAS.has(w.norm) ? i : -1)).filter((i) => i >= 0);
    const flagged = new Set<number>();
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
        message: `“${w.text}” — more than ${settings.wasPer100} “was/were” per 100 words`,
        suggestion: 'Replace some of them with active verbs',
      });
    }
    return out;
  },
};
