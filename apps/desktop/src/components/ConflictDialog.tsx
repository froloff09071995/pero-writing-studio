import { useState } from 'react';
import { t } from '../i18n';
import { appStore, useApp } from '../store/app-store';
import { DiffView } from './DiffView';
import { Modal } from './Modal';

/** Файл сцены изменён снаружи при несохранённых правках: оставить свою версию, взять с диска или сравнить. */
export function ConflictDialog() {
  const conflict = useApp((s) => s.conflict);
  const draft = useApp((s) => s.draft);
  const [compare, setCompare] = useState(false);
  if (!conflict || !draft) return null;

  const resolve = (choice: 'mine' | 'disk') => {
    setCompare(false);
    void appStore.getState().resolveConflict(choice);
  };

  return (
    <Modal
      title={t('conflict.title')}
      wide={compare}
      onClose={() => setCompare(false)}
      actions={
        <>
          {!compare && (
            <button className="btn" onClick={() => setCompare(true)}>
              {t('conflict.compare')}
            </button>
          )}
          <button className="btn" onClick={() => resolve('disk')}>
            {t('conflict.disk')}
          </button>
          <button className="btn btn-primary" onClick={() => resolve('mine')} data-autofocus>
            {t('conflict.mine')}
          </button>
        </>
      }
    >
      <p>{t('conflict.text', { title: draft.title })}</p>
      {compare && (
        <>
          <p>{t('conflict.legend')}</p>
          <DiffView before={conflict.diskText} after={draft.text} />
        </>
      )}
    </Modal>
  );
}
