import { type Project, type SyncConflict, ensureGitignore, readSyncConflict } from '@pero/core';
import { useCallback, useEffect, useState } from 'react';
import { DiffView } from '../components/DiffView';
import { Modal } from '../components/Modal';
import { t } from '../i18n';
import { type GitStatus, gitInit, gitSetRemote, gitStatus, gitSync, isMobile } from '../platform/native';
import { appStore, useApp } from '../store/app-store';
import x from './Exchange.module.css';
import styles from './Views.module.css';

/** Понятное название файла проекта: сцена, персонаж, запись мира, перевод или структура. */
export function conflictLabel(project: Project, path: string): string {
  if (path === 'project.json') return t('sync.file.project');
  const m = /^(scenes|characters|world|notes|translations\/([^/]+))\/([^/]+)\.md$/.exec(path);
  if (!m) return path;
  const id = m[3]!;
  if (m[2]) {
    const title = project.getScene(id)?.title;
    return title ? `${title} (${m[2].toUpperCase()})` : path;
  }
  const name =
    m[1] === 'scenes'
      ? project.getScene(id)?.title
      : m[1] === 'characters'
        ? project.characters.get(id)?.name
        : m[1] === 'world'
          ? project.world.get(id)?.name
          : project.notes.get(id)?.title;
  return name || path;
}

interface Compare {
  conflict: SyncConflict;
  original?: string;
  copy: string;
}

function CloudSection() {
  const project = useApp((s) => s.project)!;
  const conflicts = useApp((s) => s.syncConflicts);
  useApp((s) => s.rev);
  const [compare, setCompare] = useState<Compare>();
  const [error, setError] = useState<string>();

  const open = async (c: SyncConflict) => {
    try {
      setCompare({ conflict: c, ...(await readSyncConflict(project.fs, c)) });
    } catch (e) {
      setError(String(e));
    }
  };
  const resolve = async (c: SyncConflict, keep: 'original' | 'copy') => {
    setError(undefined);
    try {
      await appStore.getState().resolveSyncConflict(c, keep);
      setCompare(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section className={x.block} aria-labelledby="cloud-title">
      <h3 id="cloud-title">{t('sync.cloud')}</h3>
      <p>{isMobile() ? t('sync.cloudMobile') : t('sync.cloudLead')}</p>
      <p className={styles.muted}>{t('sync.cloudTip')}</p>
      <div className={x.row}>
        <button className="btn" onClick={() => void appStore.getState().scanSyncConflicts()}>
          {t('sync.rescan')}
        </button>
        <span className={styles.muted} aria-live="polite" data-sync-count={conflicts.length}>
          {conflicts.length === 0 ? t('sync.noConflicts') : t('sync.conflicts', { count: conflicts.length })}
        </span>
      </div>
      {conflicts.length > 0 && (
        <ul className={x.conflicts} data-sync-conflicts>
          {conflicts.map((c) => (
            <li key={c.path}>
              <span>
                <strong>{conflictLabel(project, c.original)}</strong>
                <small className={styles.muted}>{c.path}</small>
              </span>
              <span className={x.row}>
                <button className="btn" onClick={() => void open(c)} data-sync-compare>
                  {t('sync.compare')}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className={x.error} role="alert">
          {error}
        </p>
      )}
      {compare && (
        <Modal
          title={t('sync.compareTitle', { name: conflictLabel(project, compare.conflict.original) })}
          onClose={() => setCompare(undefined)}
          wide
          actions={
            <>
              <button className="btn" onClick={() => setCompare(undefined)}>
                {t('common.cancel')}
              </button>
              <button
                className="btn"
                onClick={() => void resolve(compare.conflict, 'copy')}
                data-sync-take-copy
              >
                {t('sync.takeCopy')}
              </button>
              <button
                className="btn btn-primary"
                onClick={() => void resolve(compare.conflict, 'original')}
                data-sync-keep
                data-autofocus
              >
                {t('sync.keepOriginal')}
              </button>
            </>
          }
        >
          <p className={styles.muted}>{t('sync.compareHint')}</p>
          <div className={x.diffBox}>
            <DiffView before={compare.original ?? ''} after={compare.copy} />
          </div>
          <p className={styles.muted}>{t('sync.trashNote')}</p>
        </Modal>
      )}
    </section>
  );
}

function GitSection() {
  const project = useApp((s) => s.project)!;
  const root = useApp((s) => s.root)!;
  const [st, setSt] = useState<GitStatus>();
  const [busy, setBusy] = useState(false);
  const [remote, setRemote] = useState('');
  const [message, setMessage] = useState('');
  const [note, setNote] = useState<string>();
  const [error, setError] = useState<string>();

  const refresh = useCallback(async () => setSt(await gitStatus(root)), [root]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = async (fn: () => Promise<string | undefined>) => {
    setBusy(true);
    setError(undefined);
    setNote(undefined);
    try {
      setNote(await fn());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  const enable = () =>
    run(async () => {
      await ensureGitignore(project.fs);
      await gitInit(root);
      await appStore.getState().flush();
      await gitSync(root, t('sync.git.firstCommit'));
      return t('sync.git.enabled');
    });

  const saveRemote = () =>
    run(async () => {
      await gitSetRemote(root, remote);
      setRemote('');
      return t('sync.git.remoteSaved');
    });

  const sync = () =>
    run(async () => {
      await appStore.getState().flush();
      await ensureGitignore(project.fs);
      const r = await gitSync(root, message.trim() || t('sync.git.defaultMessage'));
      setMessage('');
      if (r.conflicts.length > 0) await appStore.getState().scanSyncConflicts();
      const parts = [
        r.committed ? t('sync.git.committed') : t('sync.git.nothing'),
        r.pulled ? t('sync.git.pulled') : '',
        r.pushed ? t('sync.git.pushed') : '',
        r.conflicts.length > 0 ? t('sync.git.conflicts', { count: r.conflicts.length }) : '',
      ];
      return parts.filter(Boolean).join(' ');
    });

  return (
    <section className={x.block} aria-labelledby="git-title" data-git>
      <h3 id="git-title">{t('sync.git')}</h3>
      <p>{t('sync.gitLead')}</p>
      {!st ? (
        <p className={styles.muted}>…</p>
      ) : !st.installed ? (
        <p className={styles.muted} data-git-missing>
          {t('sync.git.missing')}
        </p>
      ) : !st.repo ? (
        <div className={x.row}>
          <button className="btn btn-primary" disabled={busy} onClick={() => void enable()} data-git-init>
            {t('sync.git.enable')}
          </button>
        </div>
      ) : (
        <>
          <p className={styles.muted} data-git-status>
            {t('sync.git.status', {
              branch: st.branch ?? '—',
              changes: st.changes,
              ahead: st.ahead,
              behind: st.behind,
            })}
          </p>
          <form
            className={x.row}
            onSubmit={(e) => {
              e.preventDefault();
              void saveRemote();
            }}
          >
            <label className={x.grow}>
              <span>{st.remote ? t('sync.git.remote', { url: st.remote }) : t('sync.git.noRemote')}</span>
              <input
                value={remote}
                onChange={(e) => setRemote(e.target.value)}
                placeholder="https://github.com/…/….git"
                aria-label={t('sync.git.remoteLabel')}
                data-git-remote
              />
            </label>
            <button className="btn" type="submit" disabled={busy || !remote.trim()}>
              {st.remote ? t('sync.git.changeRemote') : t('sync.git.setRemote')}
            </button>
          </form>
          <form
            className={x.row}
            onSubmit={(e) => {
              e.preventDefault();
              void sync();
            }}
          >
            <label className={x.grow}>
              <span>{t('sync.git.message')}</span>
              <input
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={t('sync.git.defaultMessage')}
              />
            </label>
            <button className="btn btn-primary" type="submit" disabled={busy} data-git-sync>
              {busy ? t('sync.git.busy') : st.remote ? t('sync.git.sync') : t('sync.git.commit')}
            </button>
          </form>
          <p className={styles.muted}>{t('sync.git.authHint')}</p>
        </>
      )}
      {note && (
        <p className={x.ok} role="status">
          {note}
        </p>
      )}
      {error && (
        <p className={x.error} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** Синхронизация: копии-конфликты облачной папки и Git (по желанию). */
export function SyncView() {
  return (
    <div className={`${styles.view} ${x.connect}`}>
      <div className={styles.head}>
        <h2>{t('view.sync')}</h2>
      </div>
      <CloudSection />
      {!isMobile() && <GitSection />}
    </div>
  );
}
