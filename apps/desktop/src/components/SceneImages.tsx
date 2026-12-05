import { useState } from 'react';
import { assistant } from '../assistant/instance';
import { chatReady, loadSettings } from '../assistant/settings';
import { t } from '../i18n';
import { appStore } from '../store/app-store';
import { pickImageFile, useAssetUrl } from '../views/images';
import styles from './Inspector.module.css';
import { Modal } from './Modal';

/** Изображения сцены во вкладке «Сцена»: комнаты, места, предметы — из файла или через помощника. */
export function SceneImages({ sceneId, images }: { sceneId: string; images: string[] }) {
  const add = async () => {
    const file = await pickImageFile();
    if (!file) return;
    try {
      await appStore.getState().addSceneImage(sceneId, file.bytes);
    } catch (e) {
      appStore.getState().showToast(t('image.error', { message: (e as Error).message }));
    }
  };

  const create = () => {
    appStore.getState().setUi({ assistant: true });
    if (chatReady(loadSettings()) && !assistant.store.getState().busy) {
      void assistant.send(t('assistant.ask.sceneImage'));
    }
  };

  return (
    <div className={styles.field} data-scene-images>
      <span id="scene-images-label">{t('scene.images')}</span>
      {images.length > 0 ? (
        <ul className={styles.sceneImages} aria-labelledby="scene-images-label">
          {images.map((path, i) => (
            <SceneImage key={path} sceneId={sceneId} path={path} n={i + 1} />
          ))}
        </ul>
      ) : (
        <p className={styles.muted}>{t('scene.imagesHint')}</p>
      )}
      <div className={styles.rowGap}>
        <button className="btn" onClick={() => void add()} data-scene-image-add>
          {t('scene.imageAdd')}
        </button>
        <button className="btn" onClick={create} data-scene-image-create>
          {t('scene.imageCreate')}
        </button>
      </div>
    </div>
  );
}

function SceneImage({ sceneId, path, n }: { sceneId: string; path: string; n: number }) {
  const url = useAssetUrl(path);
  const [big, setBig] = useState(false);
  const label = t('scene.imageAlt', { n });
  const remove = async () => {
    setBig(false);
    await appStore.getState().removeSceneImage(sceneId, path);
  };
  return (
    <li className={styles.sceneImage}>
      <button
        className={styles.sceneImageFrame}
        aria-label={t('image.enlarge', { what: label })}
        title={t('image.enlarge', { what: label })}
        onClick={() => setBig(true)}
      >
        {url ? <img src={url} alt={label} /> : <span>{t('scene.imageMissing')}</span>}
      </button>
      <button
        className={styles.sceneImageX}
        aria-label={`${t('image.remove')}: ${label}`}
        title={t('image.remove')}
        onClick={() => void remove()}
      >
        ×
      </button>
      {big && (
        <Modal
          title={label}
          wide
          onClose={() => setBig(false)}
          actions={
            <>
              <button className="btn" onClick={() => void remove()}>
                {t('image.remove')}
              </button>
              <button className="btn" onClick={() => setBig(false)} data-autofocus>
                {t('common.close')}
              </button>
            </>
          }
        >
          {url && <img className={styles.sceneImageBig} src={url} alt={label} />}
        </Modal>
      )}
    </li>
  );
}
