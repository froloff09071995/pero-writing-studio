import { useEffect } from 'react';
import { t } from '../i18n';
import { appStore, useApp } from '../store/app-store';
import styles from './Toast.module.css';

const TIMEOUT_MS = 6000;

/** Короткое сообщение внизу окна (например, «Файл сохранён»). Скрывается само. */
export function Toast() {
  const text = useApp((s) => s.toast);
  useEffect(() => {
    if (!text) return;
    const id = setTimeout(() => appStore.getState().showToast(undefined), TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [text]);
  if (!text) return null;
  return (
    <div className={styles.toast} role="status">
      <span>{text}</span>
      <button
        className="icon-btn"
        onClick={() => appStore.getState().showToast(undefined)}
        aria-label={t('common.close')}
      >
        ×
      </button>
    </div>
  );
}
