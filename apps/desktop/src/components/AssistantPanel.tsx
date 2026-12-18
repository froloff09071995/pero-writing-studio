import { type AssistantFocus, type Project, type StructureItem, changeFields } from '@pero/core';
import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { assistant } from '../assistant/instance';
import { freeVideo } from '../assistant/freevideo';
import { type Card, type ChatItem, currentFocus, imageShape } from '../assistant/session';
import {
  type AssistantSettings,
  CLAUDE_MODELS,
  chatReady,
  imageReady,
  isLocalUrl,
  loadSettings,
  saveSettings,
} from '../assistant/settings';
import { type MessageKey, hasKey, t } from '../i18n';
import { appStore, useApp } from '../store/app-store';
import styles from './AssistantPanel.module.css';
import { AssistantStatus } from './AssistantStatus';
import { Modal } from './Modal';

function focusLabel(f: AssistantFocus): string {
  const p = appStore.getState().project;
  if (!p) return '';
  switch (f.kind) {
    case 'character':
      return t('assistant.focus.character', { name: p.characters.get(f.id)?.name ?? f.id });
    case 'world':
      return t('assistant.focus.world', { name: p.world.get(f.id)?.name ?? f.id });
    case 'scene':
      return t('assistant.focus.scene', { name: p.getScene(f.id)?.title ?? f.id });
    case 'volume':
    case 'chapter':
      return t(`assistant.focus.${f.kind}`, { name: nodeTitle(p, f.kind, f.id) });
    default:
      return t('assistant.focus.project');
  }
}

function nodeTitle(p: Project, kind: 'volume' | 'chapter' | 'scene', id: string): string {
  if (kind === 'scene') return p.getScene(id)?.title || id;
  if (kind === 'chapter') return p.findChapter(id)?.chapter.title || id;
  return p.meta.volumes.find((v) => v.id === id)?.title || id;
}

/** Предложенные тома, главы и сцены — деревом, с пересказами. */
function StructureTree({ items }: { items: StructureItem[] }) {
  return (
    <ul className={styles.tree}>
      {items.map((it, i) => (
        <li key={i}>
          <strong>{it.title}</strong>
          {it.synopsis && <span className={styles.muted}> — {it.synopsis}</span>}
          {it.children && <StructureTree items={it.children} />}
        </li>
      ))}
    </ul>
  );
}

const SUGGESTIONS: Record<AssistantFocus['kind'], MessageKey[]> = {
  character: ['assistant.ask.look', 'assistant.ask.portrait', 'assistant.ask.depth'],
  world: ['assistant.ask.place', 'assistant.ask.details'],
  scene: [
    'assistant.ask.sceneMeta',
    'assistant.ask.shots',
    'assistant.ask.weak',
    'assistant.ask.style',
    'assistant.ask.sceneImage',
  ],
  volume: ['assistant.ask.volumeSynopsis', 'assistant.ask.volumeChapters'],
  chapter: ['assistant.ask.chapterSynopsis', 'assistant.ask.chapterScenes'],
  project: ['assistant.ask.missing', 'assistant.ask.newCharacter', 'assistant.ask.volumes'],
};

/** Найден ли FreeVideo и запущен ли он (адрес и токен «Перо» берёт из его папки само). */
function FreeVideoStatus() {
  const [info, setInfo] = useState<{ installed: boolean; running: boolean }>();
  useEffect(() => {
    let alive = true;
    freeVideo
      .info()
      .then((i) => alive && setInfo(i))
      .catch(() => alive && setInfo({ installed: false, running: false }));
    return () => {
      alive = false;
    };
  }, []);
  const key = !info
    ? 'freevideo.status.checking'
    : !info.installed
      ? 'freevideo.status.missing'
      : info.running
        ? 'freevideo.status.running'
        : 'freevideo.status.stopped';
  return (
    <p className={styles.muted} data-freevideo-status={key}>
      {t(key)} {t('assistant.settings.freevideoHint')}
    </p>
  );
}

function fieldLabel(kind: 'character' | 'world' | 'scene', field: string): string {
  const key = `${kind}.${field}`;
  if (field === 'aliases') return t('assistant.field.aliases');
  return hasKey(key) ? t(key) : field;
}

function valueText(field: string, v: string | undefined): string | undefined {
  if (v === undefined) return undefined;
  if (field === 'role' && hasKey(`role.${v}`)) return t(`role.${v}` as MessageKey);
  if (field === 'type' && hasKey(`wtype.${v}`)) return t(`wtype.${v}` as MessageKey);
  if (field === 'outcomeType' && hasKey(`scene.outcome.${v}`)) return t(`scene.outcome.${v}` as MessageKey);
  return v;
}

function ImagePreview({ bytes }: { bytes: Uint8Array }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const made = URL.createObjectURL(new Blob([bytes as BlobPart]));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [bytes]);
  return url ? <img className={styles.preview} src={url} alt={t('assistant.image.preview')} /> : null;
}

function ChangeCard({ card }: { card: Card }) {
  const project = useApp((s) => s.project)!;
  useApp((s) => s.rev);
  const { change } = card;
  const done = card.status !== 'pending';
  let title: string;
  let body: React.ReactNode = null;

  if (change.kind === 'character' || change.kind === 'world') {
    const name =
      (change.id
        ? change.kind === 'character'
          ? project.characters.get(change.id)?.name
          : project.world.get(change.id)?.name
        : change.patch.name) ?? '';
    title = t(change.id ? `assistant.card.${change.kind}` : `assistant.card.new.${change.kind}`, { name });
    // После применения показываем, что было предложено (сейчас «было» уже совпадает со «стало»).
    const fields = done && card.fields ? card.fields : changeFields(project, change);
    body = (
      <dl className={styles.fields}>
        {fields.map((f) => (
          <div key={f.field}>
            <dt>{fieldLabel(change.kind as 'character' | 'world', f.field)}</dt>
            {f.before && !done && <dd className={styles.before}>{valueText(f.field, f.before)}</dd>}
            <dd className={styles.after}>{valueText(f.field, f.after) ?? t('assistant.card.cleared')}</dd>
          </div>
        ))}
        {fields.length === 0 && <p className={styles.muted}>{t('assistant.card.same')}</p>}
      </dl>
    );
  } else if (change.kind === 'sceneMeta') {
    title = t('assistant.card.sceneMeta', {
      name: project.getScene(change.sceneId)?.title || change.sceneId,
    });
    const fields = done && card.fields ? card.fields : changeFields(project, change);
    body = (
      <dl className={styles.fields}>
        {fields.map((f) => (
          <div key={f.field}>
            <dt>{fieldLabel('scene', f.field)}</dt>
            {f.before && !done && <dd className={styles.before}>{valueText(f.field, f.before)}</dd>}
            <dd className={styles.after}>{valueText(f.field, f.after) ?? t('assistant.card.cleared')}</dd>
          </div>
        ))}
        {fields.length === 0 && <p className={styles.muted}>{t('assistant.card.same')}</p>}
      </dl>
    );
  } else if (change.kind === 'synopsis') {
    title = t(`assistant.card.synopsis.${change.target}`, {
      name: nodeTitle(project, change.target, change.id),
    });
    const before = done ? card.fields?.[0]?.before : changeFields(project, change)[0]?.before;
    body = (
      <dl className={styles.fields}>
        <div>
          <dt>{t('node.synopsis')}</dt>
          {before && !done && <dd className={styles.before}>{before}</dd>}
          <dd className={styles.after}>{change.synopsis}</dd>
        </div>
      </dl>
    );
  } else if (change.kind === 'structure') {
    const { parent } = change;
    title =
      parent.kind === 'project'
        ? t('assistant.card.structure.project')
        : t(`assistant.card.structure.${parent.kind}`, { name: nodeTitle(project, parent.kind, parent.id) });
    body = <StructureTree items={change.items} />;
  } else if (change.kind === 'shots') {
    title = t('assistant.card.shots', {
      name: project.getScene(change.sceneId)?.title || change.sceneId,
      n: change.shots.length,
    });
    body = (
      <ol className={styles.tree}>
        {change.shots.map((sh, i) => (
          <li key={i}>
            {sh.title && <strong>{sh.title}</strong>}
            {sh.title && sh.description && ' — '}
            {sh.description}
          </li>
        ))}
      </ol>
    );
  } else if (change.kind === 'image' || change.kind === 'sceneImage') {
    if (change.kind === 'image') {
      const name = project.characters.get(change.characterId)?.name ?? change.characterId;
      title = t('assistant.card.image', { kind: t(`character.${change.image}`), name });
    } else {
      const name = project.getScene(change.sceneId)?.title || change.sceneId;
      const shot = change.shotId
        ? project.getScene(change.sceneId)?.shots?.find((s) => s.id === change.shotId)
        : undefined;
      title = change.shotId
        ? t('assistant.card.shotImage', { name, shot: shot?.title || shot?.description || change.shotId })
        : t('assistant.card.sceneImage', { name });
    }
    const settings = loadSettings();
    body = (
      <>
        <label className={styles.promptLabel}>
          <span>{t('assistant.image.prompt')}</span>
          <textarea
            value={card.prompt ?? change.prompt}
            onChange={(e) => assistant.setPrompt(card.id, e.target.value)}
            rows={4}
            disabled={done || card.generating}
          />
        </label>
        {card.image && <ImagePreview bytes={card.image} />}
        {!done && (
          <div className={styles.row}>
            {imageReady(settings) ? (
              <button
                className="btn"
                disabled={card.generating}
                onClick={() => void assistant.generate(card.id)}
                data-assistant-generate
              >
                {card.generating
                  ? t('assistant.image.generating')
                  : card.image
                    ? t('assistant.image.again')
                    : t('assistant.image.generate')}
              </button>
            ) : (
              <span className={styles.muted}>{t('assistant.image.notSet')}</span>
            )}
          </div>
        )}
      </>
    );
  } else {
    title = t('assistant.card.scene', {
      name: project.getScene(change.sceneId)?.title ?? change.sceneId,
      n: change.edits.length,
    });
    body = (
      <ul className={styles.edits}>
        {change.edits.slice(0, 5).map((e, i) => (
          <li key={i}>
            <del>{e.find}</del> → <ins>{e.replace || '∅'}</ins>
          </li>
        ))}
        {change.edits.length > 5 && <li>…</li>}
      </ul>
    );
  }

  const reason = change.kind === 'scene' ? change.comment : change.reason;
  const canApply = !imageShape(change) || !!card.image;

  return (
    <article className={`${styles.card} ${done ? styles.cardDone : ''}`} data-assistant-card={change.kind}>
      <h4>{title}</h4>
      {reason && <p className={styles.muted}>{reason}</p>}
      {body}
      {card.error && (
        <p className={styles.error} role="alert">
          {card.error}
        </p>
      )}
      {done ? (
        <p className={styles.status} data-assistant-status={card.status}>
          {card.status === 'applied'
            ? change.kind === 'scene'
              ? t('assistant.card.sentToProposals')
              : t('assistant.card.applied')
            : t('assistant.card.rejected')}
        </p>
      ) : (
        <div className={styles.row}>
          <button className="btn" onClick={() => assistant.reject(card.id)} data-assistant-reject>
            {t('assistant.reject')}
          </button>
          <button
            className="btn btn-primary"
            disabled={!canApply || card.applying}
            onClick={() => void assistant.apply(card.id)}
            data-assistant-apply
          >
            {change.kind === 'scene' ? t('assistant.toProposals') : t('assistant.apply')}
          </button>
        </div>
      )}
    </article>
  );
}

function Message({ item }: { item: ChatItem }) {
  return (
    <div className={item.role === 'user' ? styles.user : styles.reply} data-assistant-msg={item.role}>
      {item.text && <p className={styles.text}>{item.text}</p>}
      {item.cards.map((c) => (
        <ChangeCard key={c.id} card={c} />
      ))}
      {item.error && (
        <p className={styles.error} role="alert">
          {item.error}
        </p>
      )}
    </div>
  );
}

function SettingsDialog({ onClose }: { onClose(): void }) {
  const [s, setS] = useState<AssistantSettings>(loadSettings);
  const set = (patch: Partial<AssistantSettings>) => setS((x) => ({ ...x, ...patch }));
  const localBad = s.chat === 'local' && !isLocalUrl(s.localUrl);
  const sdBad = (s.image === 'a1111' || s.image === 'comfyui') && !isLocalUrl(s.sdUrl);
  const save = () => {
    saveSettings(s);
    onClose();
  };
  return (
    <Modal
      title={t('assistant.settings')}
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button className="btn btn-primary" onClick={save} disabled={localBad || sdBad} data-assistant-save>
            {t('assistant.settings.save')}
          </button>
        </>
      }
    >
      <form
        className={styles.settings}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <fieldset>
          <legend>{t('assistant.settings.chat')}</legend>
          <label className={styles.radio}>
            <input type="radio" checked={s.chat === 'claude'} onChange={() => set({ chat: 'claude' })} />
            {t('assistant.settings.claude')}
          </label>
          <label className={styles.radio}>
            <input type="radio" checked={s.chat === 'local'} onChange={() => set({ chat: 'local' })} />
            {t('assistant.settings.local')}
          </label>
          {s.chat === 'claude' ? (
            <>
              <label>
                <span>{t('assistant.settings.claudeKey')}</span>
                <input
                  type="password"
                  autoComplete="off"
                  value={s.claudeKey}
                  onChange={(e) => set({ claudeKey: e.target.value })}
                  placeholder="sk-ant-…"
                  data-assistant-key
                />
              </label>
              <label>
                <span>{t('assistant.settings.model')}</span>
                <select value={s.claudeModel} onChange={(e) => set({ claudeModel: e.target.value })}>
                  {CLAUDE_MODELS.map((m) => (
                    <option key={m} value={m}>
                      {t(`assistant.model.${m}` as MessageKey)}
                    </option>
                  ))}
                </select>
              </label>
              <p className={styles.muted}>{t('assistant.settings.claudeHint')}</p>
            </>
          ) : (
            <>
              <label>
                <span>{t('assistant.settings.localUrl')}</span>
                <input
                  value={s.localUrl}
                  onChange={(e) => set({ localUrl: e.target.value })}
                  aria-invalid={localBad}
                />
              </label>
              <label>
                <span>{t('assistant.settings.localModel')}</span>
                <input
                  value={s.localModel}
                  onChange={(e) => set({ localModel: e.target.value })}
                  placeholder={t('assistant.settings.localModelPh')}
                />
              </label>
              <p className={styles.muted}>{t('assistant.settings.localHint')}</p>
            </>
          )}
        </fieldset>
        <fieldset>
          <legend>{t('assistant.settings.images')}</legend>
          <label>
            <span>{t('assistant.settings.imageEngine')}</span>
            <select
              value={s.image}
              onChange={(e) => {
                const image = e.target.value as AssistantSettings['image'];
                set({
                  image,
                  ...(image === 'comfyui' && s.sdUrl === 'http://127.0.0.1:7860'
                    ? { sdUrl: 'http://127.0.0.1:8188' }
                    : {}),
                  ...(image === 'a1111' && s.sdUrl === 'http://127.0.0.1:8188'
                    ? { sdUrl: 'http://127.0.0.1:7860' }
                    : {}),
                });
              }}
            >
              <option value="none">{t('assistant.settings.image.none')}</option>
              <option value="openai">{t('assistant.settings.image.openai')}</option>
              <option value="a1111">{t('assistant.settings.image.a1111')}</option>
              <option value="comfyui">{t('assistant.settings.image.comfyui')}</option>
              <option value="freevideo">{t('assistant.settings.image.freevideo')}</option>
            </select>
          </label>
          {s.image === 'freevideo' && <FreeVideoStatus />}
          {s.image === 'openai' && (
            <>
              <label>
                <span>{t('assistant.settings.openaiKey')}</span>
                <input
                  type="password"
                  autoComplete="off"
                  value={s.openaiKey}
                  onChange={(e) => set({ openaiKey: e.target.value })}
                  placeholder="sk-…"
                />
              </label>
              <label>
                <span>{t('assistant.settings.openaiModel')}</span>
                <input value={s.openaiModel} onChange={(e) => set({ openaiModel: e.target.value })} />
              </label>
            </>
          )}
          {(s.image === 'a1111' || s.image === 'comfyui') && (
            <>
              <label>
                <span>{t('assistant.settings.sdUrl')}</span>
                <input
                  value={s.sdUrl}
                  onChange={(e) => set({ sdUrl: e.target.value })}
                  aria-invalid={sdBad}
                />
              </label>
              {s.image === 'comfyui' && (
                <label>
                  <span>{t('assistant.settings.checkpoint')}</span>
                  <input
                    value={s.comfyCheckpoint}
                    onChange={(e) => set({ comfyCheckpoint: e.target.value })}
                    placeholder={t('assistant.settings.localModelPh')}
                  />
                </label>
              )}
              <p className={styles.muted}>
                {s.image === 'a1111' ? t('assistant.settings.a1111Hint') : t('assistant.settings.comfyHint')}
              </p>
            </>
          )}
        </fieldset>
        {(localBad || sdBad) && (
          <p className={styles.error} role="alert">
            {t('assistant.settings.onlyLocal')}
          </p>
        )}
        <p className={styles.muted}>{t('assistant.settings.privacy')}</p>
      </form>
    </Modal>
  );
}

/** Помощник: чат о книге с учётом открытого экрана; изменения — только по кнопке «Применить». */
export function AssistantPanel() {
  const items = useStore(assistant.store, (s) => s.items);
  const busy = useStore(assistant.store, (s) => s.busy);
  // Перерисовка — только когда меняется экран автора, а не на каждую набранную букву.
  useApp((s) => `${s.ui.view}|${s.ui.characterId}|${s.ui.worldId}|${s.sceneId}|${s.rev}`);
  const focus = currentFocus(appStore.getState());
  const [text, setText] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsRev, setSettingsRev] = useState(0);
  const ready = chatReady(loadSettings());
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [items]);
  useEffect(() => {
    input.current?.focus();
  }, []);

  const send = (msg = text) => {
    if (!msg.trim() || busy) return;
    setText('');
    void assistant.send(msg);
  };

  return (
    <aside className={styles.panel} aria-label={t('assistant.title')} data-assistant>
      <header className={styles.head}>
        <h2>{t('assistant.title')}</h2>
        <button
          className="icon-btn"
          onClick={() => setSettingsOpen(true)}
          title={t('assistant.settings')}
          aria-label={t('assistant.settings')}
          data-assistant-settings
        >
          ⚙
        </button>
        <button
          className="icon-btn"
          onClick={() => assistant.reset()}
          title={t('assistant.newChat')}
          aria-label={t('assistant.newChat')}
          disabled={items.length === 0}
        >
          ⟲
        </button>
        <button
          className="icon-btn"
          onClick={() => appStore.getState().setUi({ assistant: false })}
          title={t('common.close')}
          aria-label={t('common.close')}
        >
          ×
        </button>
      </header>
      <p className={styles.focus} data-assistant-focus={focus.kind}>
        {focusLabel(focus)}
      </p>
      {ready && <AssistantStatus rev={settingsRev} />}

      <div className={styles.list} ref={list} aria-live="polite">
        {!ready ? (
          <div className={styles.intro}>
            <p>{t('assistant.intro')}</p>
            <button className="btn btn-primary" onClick={() => setSettingsOpen(true)}>
              {t('assistant.setup')}
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className={styles.intro}>
            <p className={styles.muted}>{t('assistant.hint')}</p>
            <div className={styles.suggestions}>
              {SUGGESTIONS[focus.kind].map((k) => (
                <button key={k} className="btn" onClick={() => send(t(k))}>
                  {t(k)}
                </button>
              ))}
            </div>
          </div>
        ) : (
          items.map((i) => <Message key={i.id} item={i} />)
        )}
        {busy && <p className={styles.muted}>{t('assistant.thinking')}</p>}
      </div>

      <form
        className={styles.compose}
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <textarea
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          rows={3}
          placeholder={t('assistant.placeholder')}
          aria-label={t('assistant.placeholder')}
          disabled={!ready}
          data-assistant-input
        />
        {busy ? (
          <button className="btn" type="button" onClick={() => assistant.stop()}>
            {t('assistant.stop')}
          </button>
        ) : (
          <button
            className="btn btn-primary"
            type="submit"
            disabled={!ready || !text.trim()}
            data-assistant-send
          >
            {t('assistant.send')}
          </button>
        )}
      </form>
      {settingsOpen && (
        <SettingsDialog
          onClose={() => {
            setSettingsOpen(false);
            setSettingsRev((n) => n + 1);
          }}
        />
      )}
    </aside>
  );
}
