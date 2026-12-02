import { type WarningKind, continuityReport, timeline } from '@pero/core';
import { useMemo } from 'react';
import { t } from '../i18n';
import { appStore } from '../store/app-store';
import { useAnalysis } from './hooks';
import styles from './Views.module.css';
import { Warnings } from './Warnings';

const DATE_WARNINGS: WarningKind[] = ['invalid_date', 'before_birth', 'after_death'];

function SceneLink({ id, title }: { id: string; title: string }) {
  return (
    <button className={styles.link} onClick={() => void appStore.getState().openScene(id)}>
      {title || t('common.none')}
    </button>
  );
}

/** Хронология: сцены по дате внутри истории, рядом номер в порядке повествования (флешбэки видны). */
export function TimelineView() {
  const ctx = useAnalysis();
  const tl = useMemo(() => timeline(ctx), [ctx]);
  const warnings = useMemo(() => continuityReport(ctx).filter((w) => DATE_WARNINGS.includes(w.kind)), [ctx]);

  if (ctx.scenes.length === 0) {
    return (
      <div className={styles.view}>
        <div className={styles.empty}>
          <p>{t('timeline.emptyProject')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.view}>
      <div className={styles.head}>
        <h2>{t('view.timeline')}</h2>
      </div>
      <p className={styles.muted} style={{ marginBottom: 12 }}>
        {t('timeline.hint')}
      </p>

      {tl.dated.length === 0 ? (
        <p className={styles.muted}>{t('timeline.noDates')}</p>
      ) : (
        <table className={styles.table} data-timeline="dated">
          <thead>
            <tr>
              <th scope="col">{t('timeline.date')}</th>
              <th scope="col">{t('timeline.order')}</th>
              <th scope="col">{t('timeline.scene')}</th>
              <th scope="col">{t('timeline.chapter')}</th>
              <th scope="col">{t('timeline.ages')}</th>
            </tr>
          </thead>
          <tbody>
            {tl.dated.map((e) => (
              <tr key={e.sceneId} data-scene={e.sceneId}>
                <td className={styles.num}>{e.storyDate}</td>
                <td className={styles.num}>{e.order + 1}</td>
                <td>
                  <SceneLink id={e.sceneId} title={e.title} />
                  {e.flashback && (
                    <span className={styles.flashback} title={t('timeline.flashbackHint')}>
                      {t('timeline.flashback')}
                    </span>
                  )}
                </td>
                <td>{e.chapterTitle}</td>
                <td>{e.ages.map((a) => t('timeline.age', { name: a.name, age: a.age })).join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {tl.undated.length > 0 && (
        <section className={styles.section} aria-labelledby="undated">
          <h3 id="undated">{t('timeline.undated', { n: tl.undated.length })}</h3>
          <ul className={styles.sceneList}>
            {tl.undated.map((u) => (
              <li key={u.sceneId}>
                <span className={styles.num}>{u.order + 1}. </span>
                <SceneLink id={u.sceneId} title={u.title} />
                {u.storyDate && <span className={styles.muted}> ({u.storyDate})</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <Warnings items={warnings} title={t('timeline.warnings')} />
    </div>
  );
}
