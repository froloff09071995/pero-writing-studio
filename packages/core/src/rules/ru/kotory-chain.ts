import { sentences, words } from '../../text/tokens.js';
import type { Issue, Rule } from '../types.js';

const KOTORY = /^котор(?:ый|ая|ое|ые|ого|ой|ому|ом|ую|ым|ых|ыми)$/;

export const kotoryChain: Rule = {
  id: 'kotory_chain',
  title: 'Цепочки «который»',
  explanation:
    'Два «который» в одном предложении путают читателя: непонятно, к чему относится второе. ' +
    'Разбейте предложение или замените придаточное причастием или отдельной фразой.',
  severity: 'warn',
  check: (text) => {
    const out: Issue[] = [];
    for (const s of sentences(text)) {
      const ks = words(text, s).filter((w) => KOTORY.test(w.norm));
      if (ks.length < 2) continue;
      out.push({
        from: ks[0]!.from,
        to: ks.at(-1)!.to,
        message: `${ks.length} раза «который» в одном предложении`,
        suggestion: 'Разбейте предложение или замените придаточное причастием',
      });
    }
    return out;
  },
};
