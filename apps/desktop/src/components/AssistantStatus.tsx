import { useCallback, useEffect, useState } from 'react';
import { loadSettings } from '../assistant/settings';
import {
  type Health,
  type LmsAction,
  type Probe,
  lmStudioInstalled,
  portOf,
  probeChat,
  probeImage,
  runLmStudio,
} from '../assistant/status';
import { type MessageKey, hasKey, t } from '../i18n';
import styles from './AssistantPanel.module.css';

const HEALTH_CLASS: Record<Health, string | undefined> = {
  ok: styles.dotOk,
  warn: styles.dotWarn,
  down: styles.dotDown,
  off: styles.dotOff,
};

function probeText(p: Probe): string {
  const key = `assistant.status.${p.key}`;
  return hasKey(key) ? t(key as MessageKey, p.params) : p.key;
}

function Dot({ health }: { health?: Health }) {
  return <span className={`${styles.dot} ${health ? HEALTH_CLASS[health] : ''}`} aria-hidden />;
}

/**
 * Статус помощника: связь с моделью чата и с тем, чем рисовать, плюс команды LM Studio
 * (запустить сервер, загрузить и выгрузить модель). `rev` меняется, когда закрыли настройки.
 */
export function AssistantStatus({ rev }: { rev: number }) {
  const [open, setOpen] = useState(false);
  const [chat, setChat] = useState<Probe>();
  const [image, setImage] = useState<Probe>();
  const [checking, setChecking] = useState(false);
  const [lms, setLms] = useState(false);
  const [running, setRunning] = useState<LmsAction>();
  const [note, setNote] = useState<{ ok: boolean; text: string }>();

  const check = useCallback(async () => {
    const s = loadSettings();
    setChecking(true);
    try {
      const [c, i] = await Promise.all([probeChat(s), probeImage(s)]);
      setChat(c);
      setImage(i);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void check();
    void lmStudioInstalled().then(setLms);
  }, [check, rev]);

  const s = loadSettings();
  const local = s.chat === 'local';

  const run = async (action: LmsAction) => {
    setRunning(action);
    setNote(undefined);
    try {
      await runLmStudio(action, { model: chat?.model, port: portOf(s.localUrl) });
      setNote({ ok: true, text: t('assistant.status.lms.done') });
    } catch (e) {
      const raw = String(e);
      const text = raw === 'lmstudio:not_installed' ? t('assistant.status.lms.notInstalled') : raw;
      setNote({ ok: false, text: t('assistant.status.lms.failed', { message: text }) });
    } finally {
      setRunning(undefined);
      await check();
    }
  };

  const serverDown = local && chat?.key === 'local.down';
  const canLoad = local && !!chat?.model && chat.loaded === false && chat.key !== 'local.missing';
  const canUnload = local && chat?.loaded === true;
  const vramHint = local && chat?.loaded === true && s.image === 'freevideo';
  const label = (a: LmsAction) =>
    running === a ? t('assistant.status.lms.running') : t(`assistant.status.lms.${a}`);

  return (
    <section className={styles.status} data-assistant-status-panel>
      <button
        type="button"
        className={styles.statusSummary}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        data-status-toggle
      >
        <span>
          <Dot health={chat?.health} /> {t('assistant.status.chat')}
        </span>
        <span>
          <Dot health={image?.health} /> {t('assistant.status.image')}
        </span>
        <span className={styles.statusMore}>{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div className={styles.statusBody}>
          <p data-status-chat={chat?.key}>
            <Dot health={chat?.health} /> {chat ? probeText(chat) : t('assistant.status.checking')}
          </p>
          {local && lms && (
            <div className={styles.row}>
              {serverDown && (
                <button
                  className="btn"
                  disabled={!!running}
                  onClick={() => void run('server_start')}
                  data-lms="server_start"
                >
                  {label('server_start')}
                </button>
              )}
              {canLoad && (
                <button className="btn" disabled={!!running} onClick={() => void run('load')} data-lms="load">
                  {label('load')}
                </button>
              )}
              {canUnload && (
                <button
                  className="btn"
                  disabled={!!running}
                  onClick={() => void run('unload')}
                  data-lms="unload"
                >
                  {label('unload')}
                </button>
              )}
            </div>
          )}
          <p data-status-image={image?.key}>
            <Dot health={image?.health} /> {image ? probeText(image) : t('assistant.status.checking')}
          </p>
          {vramHint && <p className={styles.muted}>{t('assistant.status.vramHint')}</p>}
          {note && (
            <p className={note.ok ? styles.muted : styles.error} role={note.ok ? undefined : 'alert'}>
              {note.text}
            </p>
          )}
          <div className={styles.row}>
            <button
              className="btn"
              disabled={checking || !!running}
              onClick={() => void check()}
              data-status-check
            >
              {checking ? t('assistant.status.checking') : t('assistant.status.check')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
