import type { RelationGraph as Graph } from '@pero/core';
import { t } from '../i18n';
import styles from './Views.module.css';

const W = 560;
const H = 380;

/** Граф отношений: персонажи по кругу, линии — отношения; связи выбранного выделены и подписаны. */
export function RelationGraph({
  graph,
  selected,
  onSelect,
}: {
  graph: Graph;
  selected?: string;
  onSelect(id: string): void;
}) {
  const n = graph.nodes.length;
  if (n === 0) return null;
  const r = n === 1 ? 0 : Math.min(W, H) / 2 - 50;
  const pos = new Map(
    graph.nodes.map((node, i) => {
      const a = (2 * Math.PI * i) / n - Math.PI / 2;
      return [node.id, { x: W / 2 + r * Math.cos(a), y: H / 2 + r * Math.sin(a) }] as const;
    }),
  );
  return (
    <svg className={styles.graph} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={t('characters.graph')}>
      {graph.edges.map((e) => {
        const a = pos.get(e.a)!;
        const b = pos.get(e.b)!;
        const on = selected === e.a || selected === e.b;
        const label =
          e.links
            .filter((l) => !selected || l.from === selected)
            .map((l) => l.type)
            .join(', ') || e.links.map((l) => l.type).join(', ');
        return (
          <g key={`${e.a}-${e.b}`}>
            <line className={`${styles.edge} ${on ? styles.edgeOn : ''}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y}>
              <title>
                {e.links.map((l) => `${l.type}${l.description ? ` — ${l.description}` : ''}`).join('\n')}
              </title>
            </line>
            {on && (
              <text
                className={styles.edgeText}
                x={(a.x + b.x) / 2}
                y={(a.y + b.y) / 2 - 4}
                textAnchor="middle"
              >
                {label}
              </text>
            )}
          </g>
        );
      })}
      {graph.nodes.map((node) => {
        const p = pos.get(node.id)!;
        const on = node.id === selected;
        return (
          <g
            key={node.id}
            className={`${styles.node} ${on ? styles.nodeOn : ''}`}
            role="button"
            tabIndex={0}
            aria-label={node.name}
            aria-pressed={on}
            onClick={() => onSelect(node.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelect(node.id);
              }
            }}
          >
            <circle cx={p.x} cy={p.y} r={on ? 11 : 9} />
            <text className={styles.nodeText} x={p.x} y={p.y + 26} textAnchor="middle">
              {node.name}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
