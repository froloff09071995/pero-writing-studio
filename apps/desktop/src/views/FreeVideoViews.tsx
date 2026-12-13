import type { Character, CharacterImageKind } from '@pero/core';
import { useEffect, useRef, useState } from 'react';
import { type FvCard, type FvCardImage, castDescription, freeVideo, sortViews } from '../assistant/freevideo';
import { Modal } from '../components/Modal';
import { hasKey, t } from '../i18n';
import { appStore } from '../store/app-store';
import styles from './Views.module.css';

type State =
  | { step: 'checking' }
  | { step: 'error'; message: string }
  | { step: 'ready'; card?: FvCard }
  | { step: 'working'; card?: FvCard; progress?: number };

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Вид персонажа из FreeVideo: картинка (через Rust) и кнопки «Как портрет» / «Как полный рост». */
function View({
  img,
  onPick,
}: {
  img: FvCardImage;
  onPick: (kind: CharacterImageKind, bytes: Uint8Array) => void;
}) {
  const [url, setUrl] = useState<string>();
  const bytes = useRef<Uint8Array>();
  useEffect(() => {
    let alive = true;
    let made: string | undefined;
    freeVideo
      .picture(img.media.url)
      .then((b) => {
        if (!alive) return;
        bytes.current = b;
        made = URL.createObjectURL(new Blob([b as BlobPart]));
        setUrl(made);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [img.media.url]);
  const key = `freevideo.view.${img.label}`;
  const label = hasKey(key) ? t(key) : img.label;
  return (
    <figure className={styles.fvView} data-fv-view={img.label}>
      <div className={styles.fvViewFrame}>{url ? <img src={url} alt={label} /> : <span>…</span>}</div>
      <figcaption>
        <span>{label}</span>
        <span className={styles.imageActions}>
          <button
            className={styles.link}
            disabled={!url}
            onClick={() => bytes.current && onPick('portrait', bytes.current)}
          >
            {t('freevideo.asPortrait')}
          </button>
          <button
            className={styles.link}
            disabled={!url}
            onClick={() => bytes.current && onPick('fullBody', bytes.current)}
          >
            {t('freevideo.asFullBody')}
          </button>
        </span>
      </figcaption>
    </figure>
  );
}

/**
 * Окно «Виды из FreeVideo»: карточка персонажа в FreeVideo (находится по имени или создаётся
 * по внешности), виды лицо / спереди / сбоку / сзади; выбранный вид становится портретом
 * или изображением в полный рост. Карточка остаётся в FreeVideo — для видео с этим героем.
 */
export function FreeVideoViews({
  character,
  onPicked,
  onClose,
}: {
  character: Character;
  onPicked: (kind: CharacterImageKind, path: string | undefined) => void;
  onClose: () => void;
}) {
  const [state, setState] = useState<State>({ step: 'checking' });
  const abort = useRef<AbortController>();
  const name = character.name.trim();

  useEffect(() => {
    let alive = true;
    (async () => {
      const info = await freeVideo.info();
      if (!info.installed) throw new Error(t('freevideo.err.notInstalled'));
      if (!info.running) throw new Error(t('freevideo.err.notRunning'));
      const found = (await freeVideo.characters()).find((c) => c.name.trim() === name);
      const card = found ? await freeVideo.card(found.id) : undefined;
      if (alive) setState({ step: 'ready', card });
    })().catch((e: unknown) => alive && setState({ step: 'error', message: errText(e) }));
    return () => {
      alive = false;
      abort.current?.abort();
    };
  }, [name]);

  const card = state.step === 'ready' || state.step === 'working' ? state.card : undefined;
  const views = sortViews(card?.images ?? []);

  const generate = async () => {
    const ac = new AbortController();
    abort.current = ac;
    const description = castDescription(character);
    try {
      setState({ step: 'working', card });
      let c = card;
      if (!c) c = await freeVideo.createCharacter(name, description);
      else if ((c.description ?? '') !== description) c = await freeVideo.updateCharacter(c, description);
      setState({ step: 'working', card: c, progress: 0 });
      const done = await freeVideo.generateViews(c.id, {
        replace: views.length > 0,
        signal: ac.signal,
        onProgress: (f) => setState({ step: 'working', card: c, progress: f }),
      });
      setState({ step: 'ready', card: done });
    } catch (e) {
      if ((e as Error).name === 'AbortError') setState({ step: 'ready', card });
      else setState({ step: 'error', message: errText(e) });
    }
  };

  const pick = async (kind: CharacterImageKind, bytes: Uint8Array) => {
    try {
      onPicked(kind, await appStore.getState().setCharacterImage(character.id, kind, bytes));
      appStore.getState().showToast(t('freevideo.picked', { what: t(`character.${kind}`) }));
    } catch (e) {
      appStore.getState().showToast(t('image.error', { message: errText(e) }));
    }
  };

  const working = state.step === 'working';
  return (
    <Modal
      title={t('freevideo.title', { name })}
      wide
      onClose={onClose}
      actions={
        <>
          {working ? (
            <button className="btn" onClick={() => abort.current?.abort()}>
              {t('common.cancel')}
            </button>
          ) : (
            state.step === 'ready' && (
              <button className="btn btn-primary" data-fv-generate onClick={() => void generate()}>
                {views.length ? t('freevideo.regenerate') : t('freevideo.generate')}
              </button>
            )
          )}
          <button className="btn" onClick={onClose}>
            {t('common.close')}
          </button>
        </>
      }
    >
      <div className={styles.fvBody} data-fv-state={state.step}>
        {state.step === 'checking' && <p className={styles.muted}>{t('freevideo.status.checking')}</p>}
        {state.step === 'error' && (
          <p className={styles.fvError} role="alert">
            {state.message}
          </p>
        )}
        {state.step === 'ready' && !views.length && (
          <p className={styles.muted}>
            {card ? t('freevideo.noViews') : t('freevideo.noCard')} {t('freevideo.slow')}
          </p>
        )}
        {working && (
          <p className={styles.muted} role="status">
            {t('freevideo.working')}
            {state.progress !== undefined && ` ${Math.round(state.progress * 100)}%`}
            {' — '}
            {t('freevideo.slow')}
          </p>
        )}
        {views.length > 0 && (
          <div className={styles.fvViews}>
            {views.map((img) => (
              <View key={img.media.url} img={img} onPick={(k, b) => void pick(k, b)} />
            ))}
          </div>
        )}
        {state.step === 'ready' && views.length > 0 && card?.generate_error && (
          <p className={styles.muted} data-fv-partial>
            {t('freevideo.partial')}
          </p>
        )}
        {card && <p className={styles.muted}>{t('freevideo.cardNote')}</p>}
      </div>
    </Modal>
  );
}
