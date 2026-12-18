import type { Shot } from '@pero/core';
import { useEffect, useRef, useState } from 'react';
import { askAssistant } from '../assistant/ask';
import { t } from '../i18n';
import { appStore, useApp } from '../store/app-store';
import { pickImageFile, useAssetUrl } from '../views/images';
import { Modal } from './Modal';
import styles from './SceneShots.module.css';

/** Кадры сцены под текстом: раскадровка — что в кадре и, по желанию, картинка. */
export function SceneShots() {
  const sceneId = useApp((s) => s.sceneId)!;
  const shots = useApp((s) => s.draft?.shots) ?? [];
  const closed = useApp((s) => !!s.ui.shotsClosed);
  const target = useApp((s) => s.ui.shotId);
  const list = useRef<HTMLOListElement>(null);
  const app = appStore.getState;

  // Кадр выбран в дереве — прокручиваем к нему и ставим курсор в название.
  useEffect(() => {
    if (!target || closed) return;
    const el = list.current?.querySelector<HTMLElement>(`[data-shot="${target}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    el.querySelector<HTMLInputElement>('input')?.focus();
    app().setUi({ shotId: undefined });
  }, [target, closed, shots.length, app]);

  const add = async () => {
    const id = await app().addShot(sceneId);
    if (id) app().setUi({ shotId: id, shotsClosed: false });
  };

  return (
    <section
      className={`${styles.shots} ${closed ? styles.closed : ''}`}
      aria-labelledby="shots-title"
      data-shots
    >
      <div className={styles.head}>
        <button
          className={styles.toggle}
          onClick={() => app().setUi({ shotsClosed: !closed })}
          aria-expanded={!closed}
          id="shots-title"
        >
          {closed ? '▸' : '▾'} {t('shots.title')}
          {shots.length > 0 && <span className={styles.count}>{shots.length}</span>}
        </button>
        <span className={styles.spacer} />
        <button
          className="btn btn-small"
          onClick={() => askAssistant(t('assistant.ask.shots'))}
          data-shots-split
        >
          {t('shots.split')}
        </button>
        <button className="btn btn-small" onClick={() => void add()} data-shot-add>
          {t('shots.add')}
        </button>
      </div>
      {!closed &&
        (shots.length === 0 ? (
          <p className={styles.hint}>{t('shots.hint')}</p>
        ) : (
          <ol ref={list} className={styles.list}>
            {shots.map((shot, i) => (
              <ShotCard key={shot.id} sceneId={sceneId} shot={shot} n={i + 1} last={i === shots.length - 1} />
            ))}
          </ol>
        ))}
    </section>
  );
}

function ShotCard({ sceneId, shot, n, last }: { sceneId: string; shot: Shot; n: number; last: boolean }) {
  const url = useAssetUrl(shot.image);
  const [big, setBig] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const app = appStore.getState;
  const name = shot.title || t('shots.number', { n });
  const fail = (e: unknown) => app().showToast(t('image.error', { message: (e as Error).message }));

  const pick = async () => {
    const file = await pickImageFile();
    if (file) await app().setShotImage(sceneId, shot.id, file.bytes).catch(fail);
  };
  const remove = async () => {
    setConfirm(false);
    await app().removeShot(sceneId, shot.id);
  };

  return (
    <li className={styles.card} data-shot={shot.id}>
      <div className={styles.num} aria-hidden>
        {n}
      </div>
      <div className={styles.body}>
        <input
          className={styles.titleInput}
          value={shot.title ?? ''}
          placeholder={t('shots.number', { n })}
          aria-label={t('shots.titleLabel', { n })}
          onChange={(e) => app().editShot(shot.id, { title: e.target.value })}
        />
        <textarea
          className={styles.desc}
          rows={3}
          value={shot.description ?? ''}
          placeholder={t('shots.descriptionHint')}
          aria-label={t('shots.descriptionLabel', { n })}
          onChange={(e) => app().editShot(shot.id, { description: e.target.value })}
        />
        <div className={styles.tools}>
          <button className="btn btn-small" onClick={() => void pick()} data-shot-image-add>
            {shot.image ? t('shots.imageReplace') : t('shots.imageAdd')}
          </button>
          <button
            className="btn btn-small"
            onClick={() => askAssistant(t('assistant.ask.shotImage', { name, id: shot.id }))}
            data-shot-image-create
          >
            {t('scene.imageCreate')}
          </button>
          <span className={styles.spacer} />
          <button
            className="icon-btn"
            disabled={n === 1}
            onClick={() => void app().moveShot(sceneId, shot.id, n - 2)}
            aria-label={t('shots.up', { name })}
            title={t('shots.up', { name })}
          >
            ↑
          </button>
          <button
            className="icon-btn"
            disabled={last}
            onClick={() => void app().moveShot(sceneId, shot.id, n)}
            aria-label={t('shots.down', { name })}
            title={t('shots.down', { name })}
          >
            ↓
          </button>
          <button
            className="icon-btn"
            onClick={() => (shot.description || shot.image ? setConfirm(true) : void remove())}
            aria-label={t('shots.remove', { name })}
            title={t('shots.remove', { name })}
            data-shot-remove
          >
            🗑
          </button>
        </div>
      </div>
      {shot.image && (
        <button
          className={styles.frame}
          onClick={() => setBig(true)}
          aria-label={t('image.enlarge', { what: name })}
          title={t('image.enlarge', { what: name })}
        >
          {url ? <img src={url} alt={name} /> : <span>{t('scene.imageMissing')}</span>}
        </button>
      )}
      {big && (
        <Modal
          title={name}
          wide
          onClose={() => setBig(false)}
          actions={
            <>
              <button
                className="btn"
                onClick={() => {
                  setBig(false);
                  void app().clearShotImage(sceneId, shot.id);
                }}
              >
                {t('image.remove')}
              </button>
              <button className="btn" onClick={() => setBig(false)} data-autofocus>
                {t('common.close')}
              </button>
            </>
          }
        >
          {url && <img className={styles.big} src={url} alt={name} />}
        </Modal>
      )}
      {confirm && (
        <Modal
          title={t('shots.removeTitle')}
          onClose={() => setConfirm(false)}
          actions={
            <>
              <button className="btn" onClick={() => setConfirm(false)} data-autofocus>
                {t('common.cancel')}
              </button>
              <button className="btn btn-danger" onClick={() => void remove()}>
                {t('delete.confirm')}
              </button>
            </>
          }
        >
          <p>{t('shots.removeText', { name })}</p>
        </Modal>
      )}
    </li>
  );
}
