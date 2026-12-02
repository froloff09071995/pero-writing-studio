import type { Warning } from '@pero/core';
import { t, warningText } from '../i18n';
import { appStore } from '../store/app-store';
import styles from './Views.module.css';

/** Предупреждения аналитики. Клик ведёт к сцене или к персонажу. */
export function Warnings({ items, title }: { items: Warning[]; title?: string }) {
  const open = (w: Warning) => {
    const s = appStore.getState();
    if (w.sceneId) void s.openScene(w.sceneId);
    else if (w.characterId) {
      s.setUi({ characterId: w.characterId });
      void s.setView('characters');
    }
  };
  return (
    <section className={styles.warnings} aria-labelledby="warnings-title">
      <h3 id="warnings-title">{title ?? t('warnings.title')}</h3>
      {items.length === 0 ? (
        <p className={styles.muted}>{t('warnings.none')}</p>
      ) : (
        <ul>
          {items.map((w, i) => (
            <li key={i} className={styles[`w_${w.severity}`]}>
              {w.sceneId || w.characterId ? (
                <button className={styles.warnBtn} onClick={() => open(w)}>
                  {warningText(w)}
                </button>
              ) : (
                <span className={styles.warnText}>{warningText(w)}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
