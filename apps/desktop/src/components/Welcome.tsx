import { useState } from 'react';
import { t } from '../i18n';
import { type RecentProject, loadRecent, pickFolder, prepareExample, saveRecent } from '../platform/native';
import { appStore, useApp } from '../store/app-store';
import { Modal } from './Modal';
import { LangSwitch } from './LangSwitch';
import styles from './Welcome.module.css';

/** Стартовый экран: открыть папку, создать проект, открыть пример, недавние проекты. */
export function Welcome({ onOpened }: { onOpened(path: string): void }) {
  const openError = useApp((s) => s.openError);
  const [recent, setRecent] = useState<RecentProject[]>(loadRecent);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState(t('welcome.untitled'));
  const [error, setError] = useState<string>();
  const firstRun = recent.length === 0;

  const run = async (fn: () => Promise<string | undefined>) => {
    setBusy(true);
    setError(undefined);
    try {
      const path = await fn();
      if (path) onOpened(path);
    } catch (e) {
      setError(t('error.generic', { error: (e as Error).message ?? String(e) }));
    } finally {
      setBusy(false);
    }
  };

  const open = (path: string) =>
    run(async () => ((await appStore.getState().openProject(path)) ? path : undefined));

  const openFolder = () =>
    run(async () => {
      const path = await pickFolder(t('welcome.open'));
      if (!path) return undefined;
      return (await appStore.getState().openProject(path)) ? path : undefined;
    });

  const openExample = () =>
    run(async () => {
      const path = await prepareExample();
      return (await appStore.getState().openProject(path)) ? path : undefined;
    });

  const create = () =>
    run(async () => {
      const path = await pickFolder(t('welcome.createPick'));
      if (!path) return undefined;
      setCreating(false);
      return (await appStore.getState().createProject(path, title.trim() || t('welcome.untitled')))
        ? path
        : undefined;
    });

  const forget = (path: string) => {
    const list = recent.filter((r) => r.path !== path);
    saveRecent(list);
    setRecent(list);
  };

  const shownError = error ?? (openError ? t('error.open', { error: openError }) : undefined);

  return (
    <main className={styles.page}>
      <div className={styles.lang}>
        <LangSwitch />
      </div>
      <div className={styles.card}>
        <h1 className={styles.logo}>{t('app.name')}</h1>
        <p className={styles.lead}>{t('welcome.lead')}</p>

        <div className={styles.actions}>
          {firstRun && (
            <div className={styles.example}>
              <button className="btn btn-primary" onClick={openExample} disabled={busy} data-autofocus>
                {t('welcome.example')}
              </button>
              <p className={styles.hint}>{t('welcome.exampleHint')}</p>
            </div>
          )}
          <div className={styles.row}>
            <button className={`btn ${firstRun ? '' : 'btn-primary'}`} onClick={openFolder} disabled={busy}>
              {t('welcome.open')}
            </button>
            <button className="btn" onClick={() => setCreating(true)} disabled={busy}>
              {t('welcome.create')}
            </button>
            {!firstRun && (
              <button className="btn" onClick={openExample} disabled={busy}>
                {t('welcome.example')}
              </button>
            )}
          </div>
        </div>

        {shownError && (
          <p className={styles.error} role="alert">
            {shownError}
          </p>
        )}

        {recent.length > 0 && (
          <section className={styles.recent} aria-labelledby="recent-title">
            <h2 id="recent-title">{t('welcome.recent')}</h2>
            <ul>
              {recent.map((r) => (
                <li key={r.path}>
                  <button className={styles.recentItem} onClick={() => open(r.path)} disabled={busy}>
                    <span className={styles.recentTitle}>{r.title}</span>
                    <span className={styles.recentPath}>{r.path}</span>
                  </button>
                  <button
                    className="icon-btn"
                    onClick={() => forget(r.path)}
                    aria-label={`${t('welcome.forget')}: ${r.title}`}
                    title={t('welcome.forget')}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {creating && (
        <Modal
          title={t('welcome.create')}
          onClose={() => setCreating(false)}
          actions={
            <>
              <button className="btn" onClick={() => setCreating(false)}>
                {t('common.cancel')}
              </button>
              <button className="btn btn-primary" onClick={create} disabled={busy || !title.trim()}>
                {t('welcome.createPick')}
              </button>
            </>
          }
        >
          <label className={styles.field}>
            <span>{t('welcome.createTitle')}</span>
            <input
              data-autofocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && title.trim() && void create()}
            />
          </label>
        </Modal>
      )}
    </main>
  );
}
