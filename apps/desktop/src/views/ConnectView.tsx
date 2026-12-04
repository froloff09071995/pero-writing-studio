import {
  ClaudeConfigError,
  MCP_CLIENTS,
  type McpClient,
  type McpJsonClient,
  type McpMode,
  backupName,
  genericMcpSnippet,
  getMcpClient,
  mcpAddCommand,
  mcpServerEntry,
  mergeMcpConfig,
} from '@pero/core';
import { useEffect, useState } from 'react';
import { DiffView } from '../components/DiffView';
import { Modal } from '../components/Modal';
import { t } from '../i18n';
import {
  copyToClipboard,
  getPref,
  mcpClientConfigFile,
  readTextIfExists,
  setPref,
  sidecarPath,
  writeWithBackup,
} from '../platform/native';
import { appStore, useApp } from '../store/app-store';
import x from './Exchange.module.css';
import styles from './Views.module.css';

interface Pending {
  path: string;
  before: string;
  after: string;
  replaced: boolean;
  exists: boolean;
}

function CopyBlock({ text, attr }: { text: string; attr: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    setCopied(await copyToClipboard(text));
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <>
      <pre className={x.code} {...{ [attr]: true }}>
        {text}
      </pre>
      <div className={x.row}>
        <button className="btn" onClick={() => void copy()}>
          {copied ? t('connect.copied') : t('connect.copy')}
        </button>
      </div>
    </>
  );
}

/**
 * «Подключить ИИ» (SPEC 6.5): встроенный MCP-сервер дописывается в конфиг выбранной программы
 * (Claude Desktop, LM Studio, Cursor, Windsurf, VS Code, Gemini CLI) или подключается командой
 * (Claude Code, Codex CLI). Для остальных программ — запись в общем формате `mcpServers`.
 */
export function ConnectView() {
  const root = useApp((s) => s.root)!;
  const [server, setServer] = useState<string | undefined | null>(null);
  const [mode, setModeState] = useState<McpMode>(() => {
    const m = getPref('mcpMode');
    return m === 'readonly' || m === 'direct' ? m : 'propose';
  });
  const [client, setClientState] = useState<McpClient>(
    () => getMcpClient(getPref('mcpClient') ?? '') ?? MCP_CLIENTS[0]!,
  );
  const [pending, setPending] = useState<Pending>();
  const [result, setResult] = useState<{ path: string; backup?: string }>();
  const [error, setError] = useState<string>();
  const [configPath, setConfigPath] = useState<string>();

  useEffect(() => {
    void sidecarPath().then(setServer);
  }, []);

  useEffect(() => {
    setConfigPath(undefined);
    if (client.kind === 'json') void mcpClientConfigFile(client).then(setConfigPath);
  }, [client]);

  const setMode = (m: McpMode) => {
    setModeState(m);
    setPref('mcpMode', m);
    setResult(undefined);
  };
  const setClient = (c: McpClient) => {
    setClientState(c);
    setPref('mcpClient', c.id);
    setResult(undefined);
    setError(undefined);
  };

  const command = server ?? 'pero-mcp';
  const entry = mcpServerEntry(command, root, mode);
  const name = client.name;

  const prepare = async (c: McpJsonClient) => {
    setError(undefined);
    setResult(undefined);
    try {
      const path = await mcpClientConfigFile(c);
      const before = await readTextIfExists(path);
      const merged = mergeMcpConfig(before, entry, c);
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
      setError(
        e instanceof ClaudeConfigError ? e.message : t('connect.readError', { name, error: String(e) }),
      );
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
      setError(t('connect.writeError', { name, error: String(e) }));
      setPending(undefined);
    }
  };

  const modes: McpMode[] = ['readonly', 'propose', 'direct'];

  return (
    <div className={`${styles.view} ${x.connect}`}>
      <div className={styles.head}>
        <h2>{t('view.connect')}</h2>
      </div>
      <section className={x.block} aria-labelledby="assistant-title" data-connect-assistant>
        <h3 id="assistant-title">{t('connect.assistant')}</h3>
        <p>{t('connect.assistantLead')}</p>
        <div className={x.row}>
          <button className="btn btn-primary" onClick={() => appStore.getState().setUi({ assistant: true })}>
            {t('connect.assistantOpen')}
          </button>
        </div>
      </section>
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

      <section className={x.block} aria-labelledby="client-title">
        <h3 id="client-title">{t('connect.client')}</h3>
        <p className={styles.muted}>{t('connect.clientHint')}</p>
        <div className={x.clients} role="radiogroup" aria-labelledby="client-title" data-clients>
          {MCP_CLIENTS.map((c) => (
            <label key={c.id} data-client={c.id}>
              <input
                type="radio"
                name="mcp-client"
                checked={client.id === c.id}
                onChange={() => setClient(c)}
              />
              <span>
                {c.name}
                {c.kind === 'json' && c.local && <small>{t('connect.local')}</small>}
              </span>
            </label>
          ))}
        </div>

        {client.kind === 'json' ? (
          <>
            <p className={styles.muted}>
              {t('connect.jsonHint', { name, path: configPath ?? client.path.join('/') })}
            </p>
            {client.id === 'lm-studio' && <p className={styles.muted}>{t('connect.lmHint')}</p>}
            <div className={x.row}>
              <button
                className="btn btn-primary"
                disabled={!server}
                onClick={() => void prepare(client)}
                data-connect
              >
                {t('connect.jsonButton', { name })}
              </button>
            </div>
            {result && (
              <p className={x.ok} role="status">
                {result.backup
                  ? t('connect.doneBackup', { name, path: result.path, backup: result.backup })
                  : t('connect.done', { name, path: result.path })}
              </p>
            )}
            {error && (
              <p className={x.error} role="alert">
                {error}
              </p>
            )}
          </>
        ) : (
          <>
            <p className={styles.muted}>{t('connect.commandHint', { name })}</p>
            <CopyBlock text={mcpAddCommand(client, entry)} attr="data-cli" />
          </>
        )}
      </section>

      <section className={x.block} aria-labelledby="generic-title">
        <h3 id="generic-title">{t('connect.generic')}</h3>
        <p className={styles.muted}>{t('connect.genericHint')}</p>
        <CopyBlock text={genericMcpSnippet(entry)} attr="data-generic" />
      </section>

      {pending && (
        <Modal
          title={t('connect.confirmTitle', { name })}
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
