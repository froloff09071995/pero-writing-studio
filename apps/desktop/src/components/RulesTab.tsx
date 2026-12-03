import { type RuleIssue, getRule } from '@pero/core';
import { useState } from 'react';
import { applyEdits, revealRange } from '../editor/bridge';
import { formatNumber, t } from '../i18n';
import { appStore, useApp } from '../store/app-store';
import styles from './Inspector.module.css';

/** Вкладка «Правила»: замечания проверки, переход к фрагменту, исправление типографики, метрики. */
export function RulesTab() {
  const issues = useApp((s) => s.issues);
  const metrics = useApp((s) => s.metrics);
  const highlight = useApp((s) => s.ui.highlight);
  const fresh = useApp((s) => s.issuesText !== undefined && s.issuesText === s.draft?.text);
  const text = useApp((s) => s.issuesText ?? '');
  const language = useApp((s) => s.project?.meta.settings.language);
  const [open, setOpen] = useState<string>();

  const fixable = issues.filter((i) => i.replacement !== undefined);
  const fix = (list: RuleIssue[]) =>
    applyEdits(list.map((i) => ({ from: i.from, to: i.to, insert: i.replacement ?? '' })));

  return (
    <div className={styles.pane}>
      <label className={styles.toggle}>
        <input
          type="checkbox"
          checked={highlight}
          onChange={(e) => appStore.getState().setUi({ highlight: e.target.checked })}
        />
        {t('rules.highlight')}
      </label>

      <p className={styles.muted} aria-live="polite">
        {!fresh
          ? t('rules.pending')
          : issues.length === 0
            ? t('rules.none')
            : t('rules.count', { count: issues.length })}
      </p>

      {fresh && fixable.length > 1 && (
        <button className="btn" onClick={() => fix(fixable)}>
          {t('rules.fixAll')}
        </button>
      )}

      <ul className={styles.issues}>
        {issues.map((i) => {
          const rule = getRule(i.ruleId, language);
          const key = `${i.ruleId}:${i.from}`;
          const fragment = text.slice(i.from, i.to);
          return (
            <li key={key} className={`${styles.issue} ${styles[`sev_${i.severity}`]}`}>
              <button className={styles.issueMain} onClick={() => revealRange(i.from, i.to)}>
                <span className={styles.issueRule}>
                  {rule?.title ?? i.ruleId}
                  <span className={styles.sev}>{t(`severity.${i.severity}`)}</span>
                </span>
                <span className={styles.fragment}>
                  «{fragment.length > 80 ? `${fragment.slice(0, 80)}…` : fragment}»
                </span>
                <span>{i.message}</span>
                {i.suggestion && (
                  <span className={styles.muted}>{t('rules.suggestion', { text: i.suggestion })}</span>
                )}
              </button>
              <div className={styles.issueActions}>
                {i.replacement !== undefined && fresh && (
                  <button className="btn" onClick={() => fix([i])}>
                    {t('rules.fix')}
                  </button>
                )}
                {rule && (
                  <button
                    className={styles.linkBtn}
                    aria-expanded={open === key}
                    onClick={() => setOpen(open === key ? undefined : key)}
                  >
                    {t('rules.why')}
                  </button>
                )}
              </div>
              {open === key && rule && <p className={styles.explain}>{rule.explanation}</p>}
            </li>
          );
        })}
      </ul>

      {metrics && metrics.words > 0 && (
        <section className={styles.metrics} aria-labelledby="metrics-title">
          <h3 id="metrics-title">{t('rules.metrics')}</h3>
          <p>{t('editor.words', { words: formatNumber(metrics.words) })}</p>
          <p>{t('rules.avgSentence', { value: metrics.avgSentenceWords.toFixed(1) })}</p>
          <p>{t('rules.dialogue', { value: Math.round(metrics.dialogueShare * 100) })}</p>
          <p>{t('rules.readability', { value: Math.round(metrics.readability) })}</p>
        </section>
      )}
    </div>
  );
}
