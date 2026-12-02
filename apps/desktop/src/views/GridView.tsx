import {
  type CharacterCell,
  type GridColumn,
  type WarningKind,
  continuityReport,
  plotGrid,
} from '@pero/core';
import { type CSSProperties, useMemo, useState } from 'react';
import { t } from '../i18n';
import { appStore, useApp } from '../store/app-store';
import { useAnalysis } from './hooks';
import styles from './Views.module.css';
import { Warnings } from './Warnings';

/** Предупреждения, которые относятся к сетке (SPEC 4.3). */
const GRID_WARNINGS: WarningKind[] = [
  'arc_stalled',
  'arc_unused',
  'character_absent',
  'character_unused',
  'mentioned_not_tagged',
];

const MARK: Record<Exclude<CharacterCell, null>, string> = {
  pov: styles.markPov!,
  tagged: styles.markTagged!,
  mentioned: styles.markMentioned!,
};

/** Группы столбцов по главам для двухстрочной шапки. */
function chapterGroups(cols: GridColumn[]): { id: string; title: string; span: number }[] {
  const out: { id: string; title: string; span: number }[] = [];
  for (const c of cols) {
    const last = out[out.length - 1];
    if (last && last.id === c.chapterId) last.span++;
    else out.push({ id: c.chapterId, title: c.chapterTitle, span: 1 });
  }
  return out;
}

function Head({ cols, sceneId }: { cols: GridColumn[]; sceneId?: string }) {
  return (
    <thead>
      <tr>
        <th className={styles.rowHead} rowSpan={2} />
        {chapterGroups(cols).map((g) => (
          <th key={g.id} colSpan={g.span} className={styles.chapterHead} title={g.title} scope="colgroup">
            {g.title}
          </th>
        ))}
      </tr>
      <tr>
        {cols.map((c) => (
          <th
            key={c.sceneId}
            scope="col"
            className={`${styles.sceneHead} ${c.sceneId === sceneId ? styles.current : ''}`}
          >
            <button
              title={`${c.order + 1}. ${c.title}`}
              aria-label={t('grid.openScene', { title: c.title })}
              onClick={() => void appStore.getState().openScene(c.sceneId)}
            >
              {c.order + 1}
            </button>
          </th>
        ))}
      </tr>
    </thead>
  );
}

function ArcName({ id, name, color }: { id: string; name: string; color?: string }) {
  const [editing, setEditing] = useState(false);
  const style = { '--arc': color } as CSSProperties;
  if (editing) {
    return (
      <input
        className={styles.inlineInput}
        defaultValue={name}
        aria-label={t('grid.arcName')}
        autoFocus
        onBlur={(e) => {
          setEditing(false);
          const v = e.currentTarget.value.trim();
          if (v && v !== name) void appStore.getState().updateArc(id, { name: v });
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') {
            e.currentTarget.value = name;
            e.currentTarget.blur();
          }
        }}
      />
    );
  }
  return (
    <span className={styles.rowHeadInner}>
      <span className={styles.swatch} style={style} />
      <span title={name} onDoubleClick={() => setEditing(true)}>
        {name}
      </span>
      <input
        type="color"
        className={`${styles.colorInput} ${styles.miniBtn}`}
        value={color ?? '#2f4bd8'}
        aria-label={t('grid.arcColor', { name })}
        onChange={(e) => void appStore.getState().updateArc(id, { color: e.currentTarget.value })}
      />
      <button
        className={styles.miniBtn}
        onClick={() => setEditing(true)}
        aria-label={t('grid.renameArc', { name })}
      >
        ✎
      </button>
    </span>
  );
}

/** Сюжетная сетка: арки × сцены (клик переключает привязку) и персонажи × сцены. */
export function GridView() {
  const ctx = useAnalysis();
  const sceneId = useApp((s) => s.sceneId);
  const grid = useMemo(() => plotGrid(ctx), [ctx]);
  const warnings = useMemo(() => continuityReport(ctx).filter((w) => GRID_WARNINGS.includes(w.kind)), [ctx]);
  const cols = grid.columns;

  const addArc = async () => {
    await appStore.getState().createArc('');
  };

  if (cols.length === 0) {
    return (
      <div className={styles.view}>
        <div className={styles.empty}>
          <p>{t('grid.empty')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.view}>
      <div className={styles.head}>
        <h2>{t('view.grid')}</h2>
        <button className="btn" onClick={() => void addArc()}>
          {t('grid.addArc')}
        </button>
      </div>

      <section aria-labelledby="grid-arcs">
        <h3 id="grid-arcs" className={styles.muted}>
          {t('grid.arcs')}
        </h3>
        <p className={styles.legend}>{t('grid.arcsHint')}</p>
        {grid.arcs.length === 0 ? (
          <div className={styles.emptyInline}>
            <p className={styles.muted}>{t('grid.noArcs')}</p>
            <button className="btn btn-primary" onClick={() => void addArc()}>
              {t('grid.addArc')}
            </button>
          </div>
        ) : (
          <div className={styles.gridWrap}>
            <table className={styles.grid} data-grid="arcs">
              <Head cols={cols} {...(sceneId ? { sceneId } : {})} />
              <tbody>
                {grid.arcs.map((a) => (
                  <tr key={a.id} data-row={a.id}>
                    <th scope="row" className={styles.rowHead}>
                      <ArcName id={a.id} name={a.name} {...(a.color ? { color: a.color } : {})} />
                    </th>
                    {a.cells.map((on, i) => (
                      <td key={cols[i]!.sceneId}>
                        <button
                          className={`${styles.cell} ${on ? styles.cellOn : ''}`}
                          style={{ '--arc': a.color } as CSSProperties}
                          aria-pressed={on}
                          data-scene={cols[i]!.sceneId}
                          aria-label={t('grid.arcCell', { arc: a.name, scene: cols[i]!.title })}
                          title={`${a.name} · ${cols[i]!.title}`}
                          onClick={() => void appStore.getState().toggleSceneArc(cols[i]!.sceneId, a.id)}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="grid-chars">
        <h3 id="grid-chars" className={styles.muted}>
          {t('grid.characters')}
        </h3>
        {grid.characters.length > 0 && (
          <p className={styles.legend}>
            <span>
              <span className={`${styles.mark} ${styles.markPov}`} aria-hidden /> {t('grid.pov')}
            </span>
            <span>
              <span className={`${styles.mark} ${styles.markTagged}`} aria-hidden /> {t('grid.tagged')}
            </span>
            <span>
              <span className={`${styles.mark} ${styles.markMentioned}`} aria-hidden /> {t('grid.mentioned')}
            </span>
          </p>
        )}
        {grid.characters.length === 0 ? (
          <div className={styles.emptyInline}>
            <p className={styles.muted}>{t('grid.noCharacters')}</p>
            <button
              className="btn btn-primary"
              onClick={() => void appStore.getState().setView('characters')}
            >
              {t('grid.toCharacters')}
            </button>
          </div>
        ) : (
          <div className={styles.gridWrap}>
            <table className={styles.grid} data-grid="characters">
              <Head cols={cols} {...(sceneId ? { sceneId } : {})} />
              <tbody>
                {grid.characters.map((c) => (
                  <tr key={c.id} data-row={c.id}>
                    <th scope="row" className={styles.rowHead}>
                      <button
                        className={styles.link}
                        onClick={() => {
                          const s = appStore.getState();
                          s.setUi({ characterId: c.id });
                          void s.setView('characters');
                        }}
                      >
                        {c.name}
                      </button>
                    </th>
                    {c.cells.map((cell, i) => (
                      <td key={cols[i]!.sceneId} data-scene={cols[i]!.sceneId} data-cell={cell ?? ''}>
                        <span
                          className={`${styles.mark} ${cell ? MARK[cell] : ''}`}
                          role="img"
                          aria-label={`${c.name} · ${cols[i]!.title}: ${t(`grid.cell.${cell ?? 'none'}`)}`}
                          title={`${c.name} · ${cols[i]!.title}: ${t(`grid.cell.${cell ?? 'none'}`)}`}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Warnings items={warnings} />
    </div>
  );
}
