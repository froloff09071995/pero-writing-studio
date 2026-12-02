import { type BoardCard, type BoardFilter, SCENE_STATUSES, type SceneStatus, board } from '@pero/core';
import { type CSSProperties, type DragEvent, type KeyboardEvent, useMemo, useState } from 'react';
import { formatNumber, t } from '../i18n';
import { appStore, useApp } from '../store/app-store';
import { useAnalysis } from './hooks';
import styles from './Views.module.css';

interface Drop {
  chapterId: string;
  /** Перед какой сценой; нет — в конец главы. */
  before?: string;
}

/** Доска: карточки сцен по главам, перетаскивание меняет порядок, фильтры по статусу, POV, арке и персонажу. */
export function BoardView() {
  const ctx = useAnalysis();
  const project = ctx.project;
  const sceneId = useApp((s) => s.sceneId);
  const [filter, setFilter] = useState<BoardFilter>({});
  const [drag, setDrag] = useState<string>();
  const [drop, setDrop] = useState<Drop>();
  const columns = useMemo(() => board(ctx, filter), [ctx, filter]);
  const chars = [...project.characters.values()];
  const arcs = project.meta.arcs;
  const arcColor = new Map(arcs.map((a) => [a.id, a.color]));
  const filtered = Object.values(filter).some(Boolean);

  const set = (k: keyof BoardFilter, v: string) =>
    setFilter((f) => {
      const next = { ...f };
      if (v) (next as Record<string, string>)[k] = v;
      else delete next[k];
      return next;
    });

  /** Позиция в полном списке сцен главы (фильтр мог скрыть часть карточек). */
  const move = async (id: string, to: Drop) => {
    const ch = project.findChapter(to.chapterId)?.chapter;
    if (!ch) return;
    let pos = to.before ? ch.scenes.indexOf(to.before) : ch.scenes.length;
    const from = ch.scenes.indexOf(id);
    if (from >= 0 && from < pos) pos--;
    if (to.before === id) return;
    await appStore.getState().moveScene(id, to.chapterId, pos < 0 ? undefined : pos);
  };

  const onDrop = (e: DragEvent, to: Drop) => {
    e.preventDefault();
    e.stopPropagation();
    const id = drag ?? e.dataTransfer.getData('text/x-pero-scene');
    setDrag(undefined);
    setDrop(undefined);
    if (id) void move(id, to);
  };

  const onCardKey = (e: KeyboardEvent, card: BoardCard, colIndex: number) => {
    if (!e.altKey) return;
    const col = columns[colIndex]!;
    const ch = project.findChapter(col.chapterId)!.chapter;
    const i = ch.scenes.indexOf(card.id);
    let target: Drop | undefined;
    if (e.key === 'ArrowUp' && i > 0) target = { chapterId: col.chapterId, before: ch.scenes[i - 1]! };
    else if (e.key === 'ArrowDown' && i < ch.scenes.length - 1) {
      const after = ch.scenes[i + 2];
      target = after ? { chapterId: col.chapterId, before: after } : { chapterId: col.chapterId };
    } else if (e.key === 'ArrowLeft' && colIndex > 0)
      target = { chapterId: columns[colIndex - 1]!.chapterId };
    else if (e.key === 'ArrowRight' && colIndex < columns.length - 1)
      target = { chapterId: columns[colIndex + 1]!.chapterId };
    if (!target) return;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    void move(card.id, target).then(() =>
      requestAnimationFrame(
        () => document.querySelector<HTMLElement>(`[data-card="${card.id}"]`)?.focus() ?? el.focus(),
      ),
    );
  };

  if (columns.length === 0) {
    return (
      <div className={styles.view}>
        <div className={styles.empty}>
          <p>{t('board.empty')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.view}>
      <div className={styles.head}>
        <h2>{t('view.board')}</h2>
        <div className={styles.filters} role="group" aria-label={t('board.filters')}>
          <label>
            {t('board.status')}
            <select value={filter.status ?? ''} onChange={(e) => set('status', e.target.value)}>
              <option value="">{t('board.any')}</option>
              {SCENE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`status.${s}`)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('scene.pov')}
            <select value={filter.pov ?? ''} onChange={(e) => set('pov', e.target.value)}>
              <option value="">{t('board.any')}</option>
              {chars.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('board.arc')}
            <select value={filter.arc ?? ''} onChange={(e) => set('arc', e.target.value)}>
              <option value="">{t('board.any')}</option>
              {arcs.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('board.character')}
            <select value={filter.character ?? ''} onChange={(e) => set('character', e.target.value)}>
              <option value="">{t('board.any')}</option>
              {chars.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          {filtered && (
            <button className="btn" onClick={() => setFilter({})}>
              {t('board.reset')}
            </button>
          )}
        </div>
      </div>
      <p className={styles.muted} style={{ marginBottom: 12 }}>
        {t('board.hint')}
      </p>

      <div className={styles.board}>
        {columns.map((col, ci) => (
          <section
            key={col.chapterId}
            className={`${styles.column} ${drop && drop.chapterId === col.chapterId && !drop.before ? styles.dropEnd : ''}`}
            aria-label={col.title}
            onDragOver={(e) => {
              if (!drag) return;
              e.preventDefault();
              if (drop?.chapterId !== col.chapterId || drop.before) setDrop({ chapterId: col.chapterId });
            }}
            onDrop={(e) => onDrop(e, { chapterId: col.chapterId })}
          >
            <div className={styles.columnHead}>
              <strong>{col.title}</strong>
              <span>
                {col.volumeTitle} ·{' '}
                {filtered
                  ? t('board.countFiltered', { shown: col.cards.length, total: col.total })
                  : t('board.count', { n: col.total })}
              </span>
            </div>
            <ul className={styles.cards}>
              {col.cards.map((c) => (
                <li
                  key={c.id}
                  className={drop?.before === c.id ? styles.dropBefore : ''}
                  onDragOver={(e) => {
                    if (!drag) return;
                    e.preventDefault();
                    e.stopPropagation();
                    if (drop?.before !== c.id) setDrop({ chapterId: col.chapterId, before: c.id });
                  }}
                  onDrop={(e) => onDrop(e, { chapterId: col.chapterId, before: c.id })}
                >
                  <button
                    className={`${styles.card} ${c.id === sceneId ? styles.cardCurrent : ''} ${drag === c.id ? styles.dragging : ''}`}
                    data-card={c.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/x-pero-scene', c.id);
                      e.dataTransfer.effectAllowed = 'move';
                      setDrag(c.id);
                    }}
                    onDragEnd={() => {
                      setDrag(undefined);
                      setDrop(undefined);
                    }}
                    onClick={() => void appStore.getState().openScene(c.id)}
                    onKeyDown={(e) => onCardKey(e, c, ci)}
                    title={t('board.cardHint')}
                  >
                    <span className={styles.cardTitle}>{c.title || t('common.none')}</span>
                    {c.synopsis && <p className={styles.cardSynopsis}>{c.synopsis}</p>}
                    <span className={styles.cardMeta}>
                      <span className={`${styles.status} ${styles[`st_${c.status as SceneStatus}`]}`}>
                        {t(`status.${c.status}`)}
                      </span>
                      {c.pov && <span>{project.characters.get(c.pov)?.name ?? c.pov}</span>}
                      <span>{t('board.words', { n: formatNumber(c.words) })}</span>
                    </span>
                    {c.arcs.length > 0 && (
                      <span className={styles.arcBars} aria-hidden>
                        {c.arcs.map((a) => (
                          <span key={a} style={{ '--arc': arcColor.get(a) } as CSSProperties} />
                        ))}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
