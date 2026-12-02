import { diffStats, diffText } from '@pero/core';
import { useEffect, useMemo, useState } from 'react';
import { formatDateTime, t } from '../i18n';
import { appStore, useApp } from '../store/app-store';
import { DiffView } from './DiffView';
import styles from './Inspector.module.css';
import { Modal } from './Modal';

/** Вкладка «Версии»: снапшоты сцены, сравнение с текущим текстом, восстановление. */
export function VersionsTab() {
  const sceneId = useApp((s) => s.sceneId);
  const snapshots = useApp((s) => s.snapshots);
  const current = useApp((s) => s.draft?.text ?? '');
  const [selected, setSelected] = useState<string>();
  const [snapText, setSnapText] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState<string>();

  useEffect(() => {
    setSelected(undefined);
    void appStore.getState().loadSnapshots();
  }, [sceneId]);

  useEffect(() => {
    setSnapText(undefined);
    if (!selected) return;
    let alive = true;
    void appStore
      .getState()
      .readSnapshotText(selected)
      .then((x) => alive && setSnapText(x));
    return () => {
      alive = false;
    };
  }, [selected]);

  const parts = useMemo(
    () => (snapText === undefined ? undefined : diffText(snapText, current)),
    [snapText, current],
  );
  const stats = parts && diffStats(parts);

  const saveNow = async () => {
    const name = await appStore.getState().snapshotNow();
    setNote(name ? t('versions.saved') : t('versions.same'));
  };

  const restore = async () => {
    if (!selected) return;
    setConfirm(false);
    await appStore.getState().restoreSnapshot(selected);
    setSelected(undefined);
    setNote(t('versions.restored'));
  };

  return (
    <div className={styles.pane}>
      <div className={styles.rowGap}>
        <button className="btn" onClick={() => void saveNow()}>
          {t('versions.saveNow')}
        </button>
        {note && (
          <span className={styles.muted} role="status">
            {note}
          </span>
        )}
      </div>

      {snapshots.length === 0 ? (
        <p className={styles.muted}>{t('versions.empty')}</p>
      ) : (
        <ul className={styles.versions}>
          {snapshots.map((s) => (
            <li key={s.name}>
              <button
                className={`${styles.version} ${selected === s.name ? styles.versionOn : ''}`}
                aria-pressed={selected === s.name}
                onClick={() => setSelected(selected === s.name ? undefined : s.name)}
              >
                {formatDateTime(s.createdAt)}
              </button>
            </li>
          ))}
        </ul>
      )}

      {selected && parts && stats && (
        <section aria-labelledby="compare-title" className={styles.compare}>
          <h3 id="compare-title">{t('versions.compare')}</h3>
          <p className={styles.muted}>
            {stats.added + stats.removed === 0 && parts.every((p) => p.type === 'eq')
              ? t('versions.identical')
              : `${t('versions.stats', { added: stats.added, removed: stats.removed })} · ${t('diff.legend')}`}
          </p>
          <DiffView parts={parts} />
          <button className="btn btn-primary" onClick={() => setConfirm(true)}>
            {t('versions.restore')}
          </button>
        </section>
      )}

      {confirm && (
        <Modal
          title={t('versions.restore')}
          onClose={() => setConfirm(false)}
          actions={
            <>
              <button className="btn" onClick={() => setConfirm(false)} data-autofocus>
                {t('common.cancel')}
              </button>
              <button className="btn btn-primary" onClick={() => void restore()}>
                {t('versions.restore')}
              </button>
            </>
          }
        >
          <p>{t('versions.restoreConfirm')}</p>
        </Modal>
      )}
    </div>
  );
}
