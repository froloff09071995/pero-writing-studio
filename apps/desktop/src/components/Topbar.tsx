import { countWords } from '@pero/core';
import { useState } from 'react';
import { formatNumber, t } from '../i18n';
import { isMobile } from '../platform/native';
import { appStore, useApp } from '../store/app-store';
import { VIEWS } from '../store/store';
import { ExportDialog } from './ExportDialog';
import { ImportDialog } from './ImportDialog';
import { LangSwitch } from './LangSwitch';
import styles from './Topbar.module.css';

/** Верхняя панель: название проекта, прогресс слов, состояние сохранения, переключатели. */
export function Topbar({ onToggleTheme, onClose }: { onToggleTheme(): void; onClose(): void }) {
  const project = useApp((s) => s.project)!;
  useApp((s) => s.rev);
  const ui = useApp((s) => s.ui);
  const syncConflicts = useApp((s) => s.syncConflicts.length);
  const save = useApp((s) => s.save);
  const saveError = useApp((s) => s.saveError);
  const sceneId = useApp((s) => s.sceneId);
  const draftText = useApp((s) => s.draft?.text);

  // Слова проекта: сохранённые плюс поправка на несохранённый текст текущей сцены.
  let total = project.totalWords();
  if (sceneId && draftText !== undefined && project.sceneOrder().includes(sceneId)) {
    total += countWords(draftText) - project.wordCount(sceneId);
  }
  const target = project.meta.wordTarget;
  const ratio = target ? Math.min(1, total / target) : 0;
  const setUi = appStore.getState().setUi;
  const [dialog, setDialog] = useState<'import' | 'export'>();

  return (
    <header className={styles.topbar}>
      <button
        className="icon-btn"
        aria-pressed={ui.tree}
        onClick={() => setUi({ tree: !ui.tree })}
        title={t('top.toggleTree')}
        aria-label={t('top.toggleTree')}
      >
        ☰
      </button>
      <h1 className={styles.title}>{project.meta.title}</h1>

      <div className={styles.progress}>
        {target ? (
          <>
            <span>{t('top.progress', { words: formatNumber(total), target: formatNumber(target) })}</span>
            <span
              className={styles.bar}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={target}
              aria-valuenow={total}
              aria-label={t('top.progress', { words: formatNumber(total), target: formatNumber(target) })}
            >
              <span style={{ width: `${ratio * 100}%` }} />
            </span>
          </>
        ) : (
          <span>{t('top.words', { words: formatNumber(total) })}</span>
        )}
      </div>

      <nav className={styles.views} aria-label={t('view.label')}>
        {VIEWS.map((v, i) => (
          <button
            key={v}
            className={styles.view}
            aria-current={ui.view === v ? 'page' : undefined}
            onClick={() => void appStore.getState().setView(v)}
            title={`${t(`view.${v}`)} (Ctrl+${i + 1})`}
          >
            {t(`view.${v}`)}
          </button>
        ))}
      </nav>

      <span className={`${styles.save} ${styles[`save_${save}`]}`} role="status" title={saveError}>
        {save === 'error' ? t('save.error', { error: saveError ?? '' }) : t(`save.${save}`)}
      </span>

      <div className={styles.tools}>
        <button
          className="icon-btn"
          aria-pressed={ui.view === 'search'}
          onClick={() => void appStore.getState().setView('search')}
          title={t('top.search')}
          aria-label={t('top.search')}
        >
          ⌕
        </button>
        <button
          className="icon-btn"
          onClick={() => setDialog('import')}
          title={t('top.import')}
          aria-label={t('top.import')}
        >
          ⤓
        </button>
        <button
          className="icon-btn"
          onClick={() => setDialog('export')}
          title={t('top.export')}
          aria-label={t('top.export')}
        >
          ⤒
        </button>
        <button
          className={`icon-btn ${styles.sync}`}
          aria-pressed={ui.view === 'sync'}
          onClick={() => void appStore.getState().setView('sync')}
          title={syncConflicts ? t('sync.conflicts', { count: syncConflicts }) : t('top.sync')}
          aria-label={syncConflicts ? t('sync.conflicts', { count: syncConflicts }) : t('top.sync')}
          data-sync-button
        >
          ⇅{syncConflicts > 0 && <span className={styles.badge}>{syncConflicts}</span>}
        </button>
        <button
          className={`icon-btn ${styles.assistant}`}
          aria-pressed={!!ui.assistant}
          onClick={() => setUi({ assistant: !ui.assistant })}
          title={`${t('assistant.title')} (Ctrl+J)`}
          aria-label={t('assistant.title')}
          data-assistant-toggle
        >
          ✦
        </button>
        {!isMobile() && (
          <button
            className={`btn ${styles.claude}`}
            aria-pressed={ui.view === 'connect'}
            onClick={() => void appStore.getState().setView('connect')}
            title={t('top.connect')}
          >
            {t('top.claude')}
          </button>
        )}
        <LangSwitch />
        <button
          className="icon-btn"
          onClick={() => setUi({ focus: true })}
          title={t('top.focus')}
          aria-label={t('top.focus')}
        >
          ⛶
        </button>
        <button
          className="icon-btn"
          onClick={onToggleTheme}
          title={t('top.theme')}
          aria-label={t('top.theme')}
        >
          ◐
        </button>
        <button
          className="icon-btn"
          aria-pressed={ui.inspector}
          onClick={() => setUi({ inspector: !ui.inspector })}
          title={t('top.toggleInspector')}
          aria-label={t('top.toggleInspector')}
        >
          ▤
        </button>
        <button className="icon-btn" onClick={onClose} title={t('top.close')} aria-label={t('top.close')}>
          ×
        </button>
      </div>
      {dialog === 'import' && <ImportDialog onClose={() => setDialog(undefined)} />}
      {dialog === 'export' && <ExportDialog onClose={() => setDialog(undefined)} />}
    </header>
  );
}
