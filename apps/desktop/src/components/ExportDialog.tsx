import {
  EXPORT_FORMATS,
  type ExportFormat,
  exportProject,
  loadTranslations,
  projectAuthor,
  translationLanguages,
  translationStatus,
} from '@pero/core';
import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { saveExportFile } from '../platform/native';
import { appStore, useApp } from '../store/app-store';
import x from '../views/Exchange.module.css';
import styles from '../views/Views.module.css';
import { Modal } from './Modal';

/** Экспорт рукописи или выбранных томов, глав и сцен в .md, .txt, .docx, .epub, .fb2. */
export function ExportDialog({ onClose }: { onClose(): void }) {
  const project = useApp((s) => s.project)!;
  const [format, setFormat] = useState<ExportFormat>('docx');
  const [whole, setWhole] = useState(true);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [sceneTitles, setSceneTitles] = useState(false);
  const [author, setAuthor] = useState(() => projectAuthor(project) ?? '');
  /** Язык выгрузки: пусто — оригинал, иначе язык перевода. */
  const [lang, setLang] = useState('');
  const [missing, setMissing] = useState(0);
  const languages = translationLanguages(project);
  const ownLang = (project.meta.settings.language || 'ru').toUpperCase();

  useEffect(() => {
    setMissing(0);
    if (!lang) return;
    let alive = true;
    void translationStatus(project, lang).then((st) => {
      if (alive) setMissing(st.missing);
    });
    return () => {
      alive = false;
    };
  }, [project, lang]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const run = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await appStore.getState().flush();
      const a = author.trim();
      // Автор запоминается в проекте, чтобы не вводить его при каждой выгрузке.
      if (a !== (projectAuthor(project) ?? '')) await appStore.getState().updateMeta({ author: a || null });
      const translation = lang ? { lang, scenes: await loadTranslations(project, lang) } : undefined;
      const r = exportProject(project, format, {
        ids: whole ? [] : [...picked],
        sceneTitles,
        author: a,
        ...(translation ? { translation } : {}),
      });
      const suffix = lang ? ` (${lang.toUpperCase()})` : '';
      const name = `${project.meta.title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'book'}${suffix}.${r.ext}`;
      const path = await saveExportFile(t('export.save'), name, r.ext, format.toUpperCase(), r.data);
      if (path) {
        appStore.getState().showToast(t('export.done', { path, n: r.scenes }));
        onClose();
      } else setBusy(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const nothing = !whole && picked.size === 0;

  return (
    <Modal
      title={t('export.title')}
      onClose={onClose}
      wide
      actions={
        <>
          <button className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button className="btn btn-primary" disabled={busy || nothing} onClick={() => void run()}>
            {t('export.run')}
          </button>
        </>
      }
    >
      <fieldset className={x.formRow}>
        <legend className="visually-hidden">{t('export.format')}</legend>
        {EXPORT_FORMATS.map((f) => (
          <label key={f}>
            <input type="radio" name="fmt" checked={format === f} onChange={() => setFormat(f)} />
            {t(`export.fmt.${f}`)}
          </label>
        ))}
      </fieldset>
      {languages.length > 0 && (
        <div className={x.formRow}>
          <label>
            {t('export.language')}
            <select value={lang} onChange={(e) => setLang(e.target.value)} data-export-lang>
              <option value="">{t('export.original', { lang: ownLang })}</option>
              {languages.map((l) => (
                <option key={l} value={l}>
                  {t('export.translationOpt', { lang: l.toUpperCase() })}
                </option>
              ))}
            </select>
          </label>
          {lang && missing > 0 && <p className={styles.muted}>{t('export.untranslated', { n: missing })}</p>}
        </div>
      )}
      {(format === 'fb2' || format === 'epub' || format === 'docx') && (
        <div className={x.formRow}>
          <label>
            {t('export.author')}
            <input
              type="text"
              value={author}
              placeholder={t('export.authorHint')}
              onChange={(e) => setAuthor(e.target.value)}
            />
          </label>
        </div>
      )}
      <fieldset className={x.formRow}>
        <legend className="visually-hidden">{t('export.scope')}</legend>
        <label>
          <input type="radio" name="scope" checked={whole} onChange={() => setWhole(true)} />
          {t('export.whole')}
        </label>
        <label>
          <input type="radio" name="scope" checked={!whole} onChange={() => setWhole(false)} />
          {t('export.selected')}
        </label>
      </fieldset>
      {!whole && (
        <div className={x.tree} data-export-tree>
          <ul>
            {project.meta.volumes.map((v) => (
              <li key={v.id}>
                <label className={x.treeVolume}>
                  <input type="checkbox" checked={picked.has(v.id)} onChange={() => toggle(v.id)} />
                  {v.title}
                </label>
                <ul>
                  {v.chapters.map((c) => {
                    const vOn = picked.has(v.id);
                    return (
                      <li key={c.id}>
                        <label className={x.treeChapter}>
                          <input
                            type="checkbox"
                            checked={vOn || picked.has(c.id)}
                            disabled={vOn}
                            onChange={() => toggle(c.id)}
                          />
                          {c.title}
                        </label>
                        <ul>
                          {c.scenes.map((id) => {
                            const on = vOn || picked.has(c.id);
                            return (
                              <li key={id}>
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={on || picked.has(id)}
                                    disabled={on}
                                    onChange={() => toggle(id)}
                                  />
                                  {project.scenes.get(id)?.title ?? id}
                                </label>
                              </li>
                            );
                          })}
                        </ul>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className={x.formRow}>
        <label>
          <input type="checkbox" checked={sceneTitles} onChange={(e) => setSceneTitles(e.target.checked)} />
          {t('export.sceneTitles')}
        </label>
      </div>
      <p className={styles.muted}>{t('export.note')}</p>
      {error && (
        <p className={x.error} role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}
