import { type DiffPart, diffText } from '@pero/core';
import { useMemo } from 'react';
import styles from './DiffView.module.css';

/** Разница «было → стало»: добавленное — зелёным, удалённое — зачёркнутым. */
export function DiffView({ before, after, parts }: { before?: string; after?: string; parts?: DiffPart[] }) {
  const d = useMemo(() => parts ?? diffText(before ?? '', after ?? ''), [parts, before, after]);
  return (
    <div className={styles.diff}>
      {d.map((p, i) =>
        p.type === 'eq' ? (
          <span key={i}>{p.text}</span>
        ) : p.type === 'add' ? (
          <ins key={i} className={styles.add}>
            {p.text}
          </ins>
        ) : (
          <del key={i} className={styles.del}>
            {p.text}
          </del>
        ),
      )}
    </div>
  );
}
