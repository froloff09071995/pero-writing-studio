import { type ImportedBook, parseImport, summarizeImport } from '@pero/core';
import { useState } from 'react';
import { t } from '../i18n';
import { pickImportFile } from '../platform/native';
import { appStore, useApp } from '../store/app-store';
import x from '../views/Exchange.module.css';
import styles from '../views/Views.module.css';
import { Modal } from './Modal';

const NEW = '__new';

/** Импорт .md, .txt, .docx: выбор файла, предпросмотр структуры, куда положить. */
export function ImportDialog({ onClose }: { onClose(): void }) {
  const project = useApp((s) => s.project)!;
  const [file, setFile] = useState<{ name: string; book: ImportedBook }>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState(NEW);
  const [volumeTitle, setVolumeTitle] = useState('');

  const pick = async () => {
    setError(undefined);
    try {
      const f = await pickImportFile(t('import.pick'), t('import.filter'));
      if (!f) return;
      const book = await parseImport(f.name, f.bytes);
      if (summarizeImport(book).scenes === 0) throw new Error(t('import.empty'));
      setFile({ name: f.name, book });
      setVolumeTitle(book.title || f.name.replace(/\.[^.]+$/, ''));
    } catch (e) {
      setFile(undefined);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const run = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const res = await appStore.getState().importBook(file.book, {
        volumeTitle: volumeTitle.trim() || file.name,
        ...(target !== NEW ? { volumeId: target } : {}),
      });
      onClose();
      const first = res?.sceneIds[0];
      if (first) await appStore.getState().openScene(first);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const sum = file ? summarizeImport(file.book) : undefined;
  const unnamed = file?.book.volumes.some((v) => !v.title);

  return (
    <Modal
      title={t('import.title')}
      onClose={onClose}
      wide
      actions={
        <>
          <button className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button className="btn btn-primary" disabled={!file || busy} onClick={() => void run()}>
            {t('import.run')}
          </button>
        </>
      }
    >
      <p>{t('import.lead')}</p>
      <div className={x.formRow}>
        <button className="btn" onClick={() => void pick()} data-autofocus>
          {t('import.pick')}
        </button>
        {file && <span>{file.name}</span>}
      </div>
      {error && (
        <p className={x.error} role="alert">
          {error}
        </p>
      )}
      {file && sum && (
        <>
          <p className={x.summary} data-import-summary>
            {t('import.summary', { volumes: sum.volumes, chapters: sum.chapters, scenes: sum.scenes })}
          </p>
          <div className={x.tree}>
            <ul>
              {file.book.volumes.map((v, vi) => (
                <li key={vi}>
                  {v.title && <span className={x.treeVolume}>{v.title}</span>}
                  <ul>
                    {v.chapters.map((c, ci) => (
                      <li key={ci}>
                        <span className={x.treeChapter}>{c.title}</span>
                        <ul>
                          {c.scenes.map((s, si) => (
                            <li key={si}>{s.title}</li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </div>
          {unnamed && (
            <div className={x.formRow}>
              <label>
                {t('import.target')}
                <select value={target} onChange={(e) => setTarget(e.target.value)}>
                  <option value={NEW}>{t('import.newVolume')}</option>
                  {project.meta.volumes.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title}
                    </option>
                  ))}
                </select>
              </label>
              {target === NEW && (
                <label>
                  {t('import.volumeTitle')}
                  <input type="text" value={volumeTitle} onChange={(e) => setVolumeTitle(e.target.value)} />
                </label>
              )}
            </div>
          )}
          <p className={styles.muted}>{t('import.note')}</p>
        </>
      )}
    </Modal>
  );
}
