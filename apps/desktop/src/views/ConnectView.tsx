import {
  ClaudeConfigError,
  type McpMode,
  backupName,
  claudeCodeCommand,
  mcpServerEntry,
  mergeClaudeDesktopConfig,
} from '@pero/core';
import { useEffect, useState } from 'react';
import { DiffView } from '../components/DiffView';
import { Modal } from '../components/Modal';
import { t } from '../i18n';
import {
  claudeDesktopConfigFile,
  copyToClipboard,
  getPref,
  readTextIfExists,
  setPref,
  sidecarPath,
  writeWithBackup,
} from '../platform/native';
import { useApp } from '../store/app-store';
import x from './Exchange.module.css';
import styles from './Views.module.css';

interface Pending {
  path: string;
  before: string;
  after: string;
  replaced: boolean;
  exists: boolean;
}

/** «Подключить к Claude» (SPEC 6.5): Claude Desktop одной кнопкой, команда для Claude Code, режимы доступа. */
export function ConnectView() {
  const root = useApp((s) => s.root)!;
  const [server, setServer] = useState<string | undefined | null>(null);
  const [mode, setModeState] = useState<McpMode>(() => {
    const m = getPref('mcpMode');
    return m === 'readonly' || m === 'direct' ? m : 'propose';
  });
  const [pending, setPending] = useState<Pending>();
  const [result, setResult] = useState<{ path: string; backup?: string }>();
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    void sidecarPath().then(setServer);
  }, []);

  const setMode = (m: McpMode) => {
    setModeState(m);
    setPref('mcpMode', m);
    setResult(undefined);
  };

  const command = server ?? 'pero-mcp';
  const entry = mcpServerEntry(command, root, mode);
  const cli = claudeCodeCommand(entry);

  const prepare = async () => {
    setError(undefined);
    setResult(undefined);
    try {
      const path = await claudeDesktopConfigFile();
      const before = await readTextIfExists(path);
      const merged = mergeClaudeDesktopConfig(before, entry);
      if (!merged.changed) {
        setResult({ path });
        return;
      }
      setPending({
        path,
        before: before ?? '',
        after: merged.text,
        replaced: merged.replaced,
        exists: before !== undefined,
      });
    } catch (e) {
      setError(e instanceof ClaudeConfigError ? e.message : t('connect.readError', { error: String(e) }));
    }
  };

  const write = async () => {
    if (!pending) return;
    try {
      const backup = pending.exists ? backupName(pending.path) : undefined;
      await writeWithBackup(pending.path, pending.after, backup);
      setResult({ path: pending.path, ...(backup ? { backup } : {}) });
      setPending(undefined);
    } catch (e) {
      setError(t('connect.writeError', { error: String(e) }));
      setPending(undefined);
    }
  };

  const copy = async () => {
    setCopied(await copyToClipboard(cli));
    setTimeout(() => setCopied(false), 2000);
  };

  const modes: McpMode[] = ['readonly', 'propose', 'direct'];

  return (
    <div className={`${styles.view} ${x.connect}`}>
      <div className={styles.head}>
        <h2>{t('view.connect')}</h2>
      </div>
      <p>{t('connect.lead')}</p>

      <section className={x.block} aria-labelledby="mode-title">
        <h3 id="mode-title">{t('connect.mode')}</h3>
        <div className={x.mode} role="radiogroup" aria-labelledby="mode-title">
          {modes.map((m) => (
            <label key={m}>
              <input type="radio" name="mcp-mode" checked={mode === m} onChange={() => setMode(m)} />
              <span>
                {t(`connect.mode.${m}`)}
                <small>{t(`connect.modeHint.${m}`)}</small>
              </span>
            </label>
          ))}
        </div>
      </section>

      <section className={x.block} aria-labelledby="server-title">
        <h3 id="server-title">{t('connect.server')}</h3>
        {server === null ? (
          <p className={styles.muted}>…</p>
        ) : server ? (
          <code className={x.code} data-sidecar>
            {server}
          </code>
        ) : (
          <p className={x.error}>{t('connect.noServer')}</p>
        )}
        <p className={styles.muted}>{t('connect.project', { path: root })}</p>
      </section>

      <section className={x.block} aria-labelledby="desktop-title">
        <h3 id="desktop-title">{t('connect.desktop')}</h3>
        <p className={styles.muted}>{t('connect.desktopHint')}</p>
        <div className={x.row}>
          <button className="btn btn-primary" disabled={!server} onClick={() => void prepare()} data-connect>
            {t('connect.desktopButton')}
          </button>
        </div>
        {result && (
          <p className={x.ok} role="status">
            {result.backup
              ? t('connect.doneBackup', { path: result.path, backup: result.backup })
              : t('connect.done', { path: result.path })}
          </p>
        )}
        {error && (
          <p className={x.error} role="alert">
            {error}
          </p>
        )}
      </section>

      <section className={x.block} aria-labelledby="code-title">
        <h3 id="code-title">{t('connect.code')}</h3>
        <p className={styles.muted}>{t('connect.codeHint')}</p>
        <code className={x.code} data-cli>
          {cli}
        </code>
        <div className={x.row}>
          <button className="btn" onClick={() => void copy()}>
            {copied ? t('connect.copied') : t('connect.copy')}
          </button>
        </div>
      </section>

      {pending && (
        <Modal
          title={t('connect.confirmTitle')}
          onClose={() => setPending(undefined)}
          wide
          actions={
            <>
              <button className="btn" onClick={() => setPending(undefined)}>
                {t('common.cancel')}
              </button>
              <button className="btn btn-primary" onClick={() => void write()} data-autofocus>
                {t('connect.write')}
              </button>
            </>
          }
        >
          <p>{t('connect.confirmText', { path: pending.path })}</p>
          {pending.replaced && <p>{t('connect.replaces')}</p>}
          {pending.exists ? (
            <p className={styles.muted}>{t('connect.backupNote')}</p>
          ) : (
            <p>{t('connect.newFile')}</p>
          )}
          <p className={styles.muted}>{t('diff.legendConfig')}</p>
          <div className={x.diffBox} data-config-diff>
            <DiffView before={pending.before} after={pending.after} />
          </div>
        </Modal>
      )}
    </div>
  );
}
