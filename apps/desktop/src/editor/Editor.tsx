import { addTranslationLanguage, countWords, translationLanguages } from '@pero/core';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatNumber, t } from '../i18n';
import { appStore, useApp } from '../store/app-store';
import { attachEditor } from './bridge';
import styles from './Editor.module.css';
import { RulesClient } from './rules-client';
import { ruleMarks, setRuleMarks } from './rule-marks';

const prose = HighlightStyle.define([
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.heading, fontWeight: '700' },
  { tag: tags.processingInstruction, color: 'var(--muted)' },
  { tag: tags.quote, color: 'var(--muted)' },
]);

const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'transparent', color: 'var(--ink)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-prose)', fontSize: '1.15rem', lineHeight: '1.75' },
  '.cm-content': {
    maxWidth: '70ch',
    margin: '0 auto',
    padding: '2rem 1.5rem 40vh',
    caretColor: 'var(--accent)',
  },
  '.cm-line': { padding: '0' },
  '.cm-cursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--selection)',
  },
});

/** Редактор текста текущей сцены. Пересоздаётся при смене сцены или замене текста извне. */
/** Кнопка параллельного перевода: открывает перевод сцены рядом с текстом. */
function TranslationToggle() {
  const open = useApp((s) => s.ui.translation);
  const toggle = async () => {
    const s = appStore.getState();
    const p = s.project;
    if (!p) return;
    if (open) return s.setUi({ translation: undefined });
    let langs = translationLanguages(p);
    if (langs.length === 0) {
      const own = (p.meta.settings.language || 'ru').toLowerCase();
      langs = await addTranslationLanguage(p, own.startsWith('en') ? 'ru' : 'en');
    }
    s.setUi({ translation: langs[0] });
  };
  return (
    <button
      className={`btn btn-small ${styles.trToggle}`}
      aria-pressed={!!open}
      onClick={() => void toggle()}
      data-tr-toggle
    >
      {t('tr.toggle')}
    </button>
  );
}

export function Editor() {
  const sceneId = useApp((s) => s.sceneId);
  const epoch = useApp((s) => s.textEpoch);
  if (!sceneId) return null;
  return <EditorInner key={`${sceneId}:${epoch}`} />;
}

function EditorInner() {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView>();
  const highlight = useApp((s) => s.ui.highlight);
  const text = useApp((s) => s.draft?.text ?? '');
  const metrics = useApp((s) => s.metrics);
  const [selWords, setSelWords] = useState(0);
  // Язык текста книги: проверка орфографии в WebView и правила письма.
  const language = useApp((s) => s.project?.meta.settings.language || 'ru');

  useEffect(() => {
    const app = appStore.getState();
    const settings = () => appStore.getState().project?.meta.settings;
    const client = new RulesClient((r) => {
      appStore.getState().setIssues(r.text, r.issues, r.metrics);
      const v = viewRef.current;
      if (v && appStore.getState().ui.highlight && v.state.doc.toString() === r.text) {
        v.dispatch({ effects: setRuleMarks.of(r.issues) });
      }
    });
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: app.draft?.text ?? '',
        extensions: [
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          markdown(),
          syntaxHighlighting(prose),
          EditorView.lineWrapping,
          theme,
          ruleMarks,
          EditorView.contentAttributes.of({
            'aria-label': t('editor.label'),
            spellcheck: 'true',
            lang: language,
          }),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) {
              const next = u.state.doc.toString();
              appStore.getState().editText(next);
              client.request(next, settings());
            }
            if (u.selectionSet || u.docChanged) {
              const sel = u.state.selection.main;
              setSelWords(sel.empty ? 0 : countWords(u.state.sliceDoc(sel.from, sel.to)));
            }
          }),
        ],
      }),
    });
    viewRef.current = view;
    attachEditor(view);
    client.request(view.state.doc.toString(), settings(), true);
    return () => {
      client.dispose();
      attachEditor(undefined);
      view.destroy();
      viewRef.current = undefined;
    };
    // Смена языка книги пересоздаёт редактор: другой язык проверки орфографии и правил.
  }, [language]);

  // Переключатель подсветки.
  useEffect(() => {
    const v = viewRef.current;
    if (!v) return;
    const s = appStore.getState();
    const fresh = s.issuesText === v.state.doc.toString();
    v.dispatch({ effects: setRuleMarks.of(highlight && fresh ? s.issues : []) });
  }, [highlight]);

  const words = useMemo(() => countWords(text), [text]);

  return (
    <div className={styles.wrap}>
      <div ref={host} className={styles.host} />
      <div className={styles.footer} aria-live="polite">
        <span>{t('editor.words', { words: formatNumber(words) })}</span>
        {selWords > 0 && <span>{t('editor.selection', { words: formatNumber(selWords) })}</span>}
        {metrics && metrics.words > 0 && (
          <span>{t('editor.readability', { value: Math.round(metrics.readability) })}</span>
        )}
        <TranslationToggle />
      </div>
    </div>
  );
}
