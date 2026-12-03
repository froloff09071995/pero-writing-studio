import {
  type TranslationState,
  addTranslationLanguage,
  countWords,
  readTranslation,
  translationLanguages,
  translationState,
  writeTranslation,
} from '@pero/core';
import { useEffect, useRef, useState } from 'react';
import { formatNumber, t } from '../i18n';
import { appStore, useApp } from '../store/app-store';
import styles from './Editor.module.css';

const SAVE_MS = 1000;
const ADD = '__add';

interface Draft {
  sceneId: string;
  lang: string;
  title: string;
  text: string;
  /** Есть несохранённые изменения. */
  dirty: boolean;
}

/**
 * Параллельный перевод сцены: справа от текста оригинала — перевод на выбранный язык.
 * Пишется в `translations/<язык>/<сцена>.md` с автосохранением; оригинал не меняется.
 */
export function TranslationPane({ lang }: { lang: string }) {
  const project = useApp((s) => s.project)!;
  const sceneId = useApp((s) => s.sceneId)!;
  const original = useApp((s) => s.draft?.text ?? '');
  const extRev = useApp((s) => s.translationsRev);
  useApp((s) => s.rev);
  const [draft, setDraft] = useState<Draft>();
  const [state, setState] = useState<TranslationState>('missing');
  const [error, setError] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [newLang, setNewLang] = useState('');
  const draftRef = useRef<Draft>();
  const timer = useRef<ReturnType<typeof setTimeout>>();
  draftRef.current = draft;

  const save = async (d: Draft | undefined, markCurrent = false): Promise<void> => {
    if (!d || (!d.dirty && !markCurrent)) return;
    try {
      const saved = await writeTranslation(project, {
        sceneId: d.sceneId,
        lang: d.lang,
        text: d.text,
        ...(d.title.trim() ? { title: d.title } : {}),
      });
      setDraft((cur) =>
        cur && cur.sceneId === d.sceneId && cur.lang === d.lang ? { ...cur, dirty: false } : cur,
      );
      const scene = project.getScene(d.sceneId);
      if (scene) setState(translationState(scene.text, saved));
      setError(undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  // Загрузка перевода при смене сцены, языка или внешней записи; перед этим — сохранить прежний.
  useEffect(() => {
    let alive = true;
    const prev = draftRef.current;
    if (timer.current) clearTimeout(timer.current);
    void (async () => {
      if (prev?.dirty) await save(prev);
      const tr = await readTranslation(project.fs, lang, sceneId).catch(() => undefined);
      if (!alive) return;
      setDraft({ sceneId, lang, title: tr?.title ?? '', text: tr?.text ?? '', dirty: false });
      setState(translationState(project.getScene(sceneId)?.text ?? '', tr));
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, sceneId, lang, extRev]);

  // Состояние «устарел» пересчитывается при правке оригинала.
  useEffect(() => {
    if (!draft || draft.dirty) return;
    void readTranslation(project.fs, lang, sceneId)
      .then((tr) => setState(translationState(original, tr)))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [original]);

  // Сохранить несохранённое при закрытии панели.
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      void save(draftRef.current);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const edit = (patch: Partial<Pick<Draft, 'title' | 'text'>>) => {
    if (!draft) return;
    const next = { ...draft, ...patch, dirty: true };
    setDraft(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(next), SAVE_MS);
  };

  const languages = translationLanguages(project);
  const switchLang = (value: string) => {
    if (value === ADD) setAdding(true);
    else appStore.getState().setUi({ translation: value });
  };
  const addLang = async () => {
    const code = newLang.trim().toLowerCase();
    if (!code) return;
    try {
      await addTranslationLanguage(project, code);
      setAdding(false);
      setNewLang('');
      appStore.getState().setUi({ translation: code });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const words = draft ? countWords(draft.text) : 0;

  return (
    <section className={styles.translation} aria-label={t('tr.title', { lang })} data-translation={lang}>
      <div className={styles.trHead}>
        <label>
          <span className="visually-hidden">{t('tr.language')}</span>
          <select value={lang} onChange={(e) => switchLang(e.target.value)} data-tr-lang>
            {[...new Set([...languages, lang])].map((l) => (
              <option key={l} value={l}>
                {t('tr.option', { lang: l.toUpperCase() })}
              </option>
            ))}
            <option value={ADD}>{t('tr.add')}</option>
          </select>
        </label>
        {adding && (
          <form
            className={styles.trAdd}
            onSubmit={(e) => {
              e.preventDefault();
              void addLang();
            }}
          >
            <input
              value={newLang}
              onChange={(e) => setNewLang(e.target.value)}
              placeholder={t('tr.addPlaceholder')}
              aria-label={t('tr.addPrompt')}
              size={8}
              autoFocus
              data-tr-new
            />
            <button className="btn btn-small" type="submit">
              {t('tr.addButton')}
            </button>
          </form>
        )}
        <span className={`${styles.trState} ${styles[`tr_${state}`] ?? ''}`} data-tr-state={state}>
          {draft?.dirty ? t('tr.saving') : t(`tr.state.${state}`)}
        </span>
        {state === 'stale' && !draft?.dirty && (
          <button className="btn btn-small" onClick={() => void save(draftRef.current, true)} data-tr-current>
            {t('tr.markCurrent')}
          </button>
        )}
        <button
          className={`btn btn-small ${styles.trClose}`}
          onClick={() => appStore.getState().setUi({ translation: undefined })}
          aria-label={t('tr.close')}
          title={t('tr.close')}
        >
          ×
        </button>
      </div>
      {draft && (
        <>
          <input
            className={styles.trTitle}
            value={draft.title}
            placeholder={project.getScene(sceneId)?.title ?? ''}
            onChange={(e) => edit({ title: e.target.value })}
            aria-label={t('tr.sceneTitle')}
            lang={lang}
          />
          <textarea
            className={styles.trText}
            value={draft.text}
            onChange={(e) => edit({ text: e.target.value })}
            placeholder={t('tr.placeholder')}
            aria-label={t('tr.text')}
            spellCheck
            lang={lang}
            data-tr-text
          />
        </>
      )}
      {error && (
        <p className={styles.trError} role="alert">
          {error}
        </p>
      )}
      <div className={styles.footer}>
        <span>{t('editor.words', { words: formatNumber(words) })}</span>
      </div>
    </section>
  );
}
