import {
  BEAT_TOLERANCE,
  RULE_LANGUAGES,
  type RuleLanguage,
  SCENE_STATUSES,
  STRUCTURE_TEMPLATES,
  continuityReport,
  localDay,
  manuscriptRibbon,
  overview,
  wordsByDay,
} from '@pero/core';
import { useEffect, useMemo, useState } from 'react';
import { formatNumber, locale, localized, t } from '../i18n';
import { appStore, useApp } from '../store/app-store';
import { useAnalysis } from './hooks';
import o from './Overview.module.css';
import styles from './Views.module.css';
import { Warnings } from './Warnings';

const DAYS = 30;

/** Язык текста книги: от него зависят правила письма, типографика и метаданные экспорта. */
function BookLanguage() {
  const language = useApp((s) => s.project?.meta.settings.language || 'ru');
  return (
    <label className={o.setting}>
      <span>{t('overview.bookLanguage')}</span>
      <select
        value={RULE_LANGUAGES.includes(language as RuleLanguage) ? language : ''}
        onChange={(e) => void appStore.getState().updateMeta({ language: e.target.value })}
        data-book-language
      >
        {!RULE_LANGUAGES.includes(language as RuleLanguage) && <option value="">{language}</option>}
        {RULE_LANGUAGES.map((l) => (
          <option key={l} value={l}>
            {t(`lang.${l}`)}
          </option>
        ))}
      </select>
    </label>
  );
}

function TargetInput({ value }: { value?: number }) {
  const [text, setText] = useState(value ? String(value) : '');
  useEffect(() => setText(value ? String(value) : ''), [value]);
  const commit = () => {
    const n = Number(text.replace(/\s/g, ''));
    const next = text.trim() === '' ? null : Number.isInteger(n) && n > 0 ? n : undefined;
    if (next === undefined) setText(value ? String(value) : '');
    else if (next !== (value ?? null)) void appStore.getState().updateMeta({ wordTarget: next });
  };
  return (
    <label className={o.setting}>
      <span>{t('overview.target')}</span>
      <input
        type="number"
        min={1}
        step={1000}
        value={text}
        placeholder={t('overview.targetPh')}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
    </label>
  );
}

function Progress({ words, target }: { words: number; target?: number }) {
  const pct = target ? Math.round((words / target) * 100) : undefined;
  return (
    <div className={o.card}>
      <span className={o.cardLabel}>{t('overview.progress')}</span>
      <strong className={o.big}>
        {formatNumber(words)}
        {target ? <span className={o.of}> / {formatNumber(target)}</span> : null}
      </strong>
      {target ? (
        <>
          <span
            className={o.meter}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={target}
            aria-valuenow={words}
            aria-label={t('overview.progress')}
          >
            <span style={{ width: `${Math.min(100, pct!)}%` }} />
          </span>
          <span className={o.cardSub}>{t('overview.percent', { n: pct! })}</span>
        </>
      ) : (
        <span className={o.cardSub}>{t('overview.noTarget')}</span>
      )}
    </div>
  );
}

function Days() {
  const stats = useApp((s) => s.stats);
  const series = useMemo(() => (stats ? wordsByDay(stats, DAYS) : []), [stats]);
  const today = series.at(-1)?.written ?? 0;
  const week = series.slice(-7).reduce((n, d) => n + d.written, 0);
  const max = Math.max(1, ...series.map((d) => d.written));
  const fmt = new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short' });
  const label = (day: string) => fmt.format(new Date(`${day}T12:00:00`));
  return (
    <>
      <div className={o.card}>
        <span className={o.cardLabel}>{t('overview.today')}</span>
        <strong className={o.big}>{formatNumber(today)}</strong>
        <span className={o.cardSub}>{t('overview.week', { n: formatNumber(week) })}</span>
      </div>
      <section className={`${o.card} ${o.wideCard}`} aria-labelledby="days-title">
        <span id="days-title" className={o.cardLabel}>
          {t('overview.byDay', { n: DAYS })}
        </span>
        {series.every((d) => d.written === 0) ? (
          <p className={styles.muted}>{t('overview.noDays')}</p>
        ) : (
          <div className={o.days} role="img" aria-label={t('overview.byDay', { n: DAYS })}>
            {series.map((d) => (
              <span
                key={d.day}
                className={`${o.day} ${d.written < 0 ? o.dayNeg : ''} ${d.day === localDay(new Date()) ? o.dayToday : ''}`}
                style={{ height: `${(Math.max(0, d.written) / max) * 100}%` }}
                title={`${label(d.day)}: ${t('overview.dayWords', { n: formatNumber(d.written) })}`}
              />
            ))}
          </div>
        )}
      </section>
    </>
  );
}

function Statuses({ byStatus, words }: { byStatus: ReturnType<typeof overview>['byStatus']; words: number }) {
  const scenes = SCENE_STATUSES.reduce((n, s) => n + byStatus[s].scenes, 0);
  return (
    <section className={`${o.card} ${o.wideCard}`} aria-labelledby="status-title">
      <span id="status-title" className={o.cardLabel}>
        {t('overview.statuses')}
      </span>
      <div className={o.stack} aria-hidden>
        {SCENE_STATUSES.map((s) =>
          byStatus[s].scenes ? (
            <span
              key={s}
              className={o[`st_${s}`]}
              style={{ flexGrow: words ? byStatus[s].words || 0.5 : byStatus[s].scenes }}
            />
          ) : null,
        )}
      </div>
      <ul className={o.legend}>
        {SCENE_STATUSES.map((s) => (
          <li key={s}>
            <span className={`${o.swatch} ${o[`st_${s}`]}`} />
            {t(`status.${s}`)}:{' '}
            {t('overview.statusLine', { scenes: byStatus[s].scenes, words: formatNumber(byStatus[s].words) })}
          </li>
        ))}
      </ul>
      <span className={o.cardSub}>{t('overview.scenesTotal', { n: scenes })}</span>
    </section>
  );
}

function RibbonView() {
  const ctx = useAnalysis();
  const sceneId = useApp((s) => s.sceneId);
  const templateId = ctx.project.meta.structureTemplate;
  const r = useMemo(() => manuscriptRibbon(ctx), [ctx]);
  const chapterStart = new Set<string>();
  let lastChapter = '';
  for (const s of r.segments) {
    if (s.chapterId !== lastChapter) chapterStart.add(s.sceneId);
    lastChapter = s.chapterId;
  }

  return (
    <section className={o.section} aria-labelledby="ribbon-title">
      <div className={o.sectionHead}>
        <h3 id="ribbon-title">{t('overview.ribbon')}</h3>
        <label className={o.setting}>
          <span>{t('overview.template')}</span>
          <select
            value={templateId ?? ''}
            onChange={(e) =>
              void appStore.getState().updateMeta({ structureTemplate: e.target.value || null })
            }
          >
            <option value="">{t('overview.noTemplate')}</option>
            {STRUCTURE_TEMPLATES.map((x) => (
              <option key={x.id} value={x.id}>
                {localized(x.name)}
              </option>
            ))}
            {templateId && !r.template && <option value={templateId}>{templateId}</option>}
          </select>
        </label>
      </div>
      <p className={styles.muted}>{t('overview.ribbonHint', { n: BEAT_TOLERANCE })}</p>

      {r.segments.length === 0 ? (
        <p className={styles.muted}>{t('overview.noScenes')}</p>
      ) : (
        <div className={o.ribbonWrap}>
          {r.template && (
            <div className={o.ideal} aria-hidden>
              {r.beats.map((b, i) => (
                <span
                  key={b.beat.id}
                  className={`${o.idealMark} ${b.off ? o.markOff : ''}`}
                  style={{ left: `${b.beat.at}%` }}
                  title={`${i + 1}. ${localized(b.beat.name)} — ${b.beat.at} %`}
                >
                  {i + 1}
                </span>
              ))}
            </div>
          )}
          <div className={o.ribbon} data-ribbon>
            {r.segments.map((s) => (
              <button
                key={s.sceneId}
                className={`${o.seg} ${o[`st_${s.status}`]} ${s.planned ? o.planned : ''} ${
                  chapterStart.has(s.sceneId) ? o.chapterStart : ''
                } ${s.sceneId === sceneId ? o.segCurrent : ''}`}
                style={{ left: `${s.start}%`, width: `${s.end - s.start}%` }}
                data-scene={s.sceneId}
                title={`${s.title} — ${
                  s.planned
                    ? t('overview.plannedWords', { n: formatNumber(s.weight) })
                    : t('overview.words', { n: formatNumber(s.words) })
                } · ${s.start}–${s.end} %`}
                aria-label={t('grid.openScene', { title: s.title })}
                onClick={() => void appStore.getState().openScene(s.sceneId)}
              />
            ))}
          </div>
          {r.template && (
            <div className={o.actual} aria-hidden>
              {r.beats.flatMap((b, i) =>
                b.scenes.map((s) => (
                  <span
                    key={`${b.beat.id}-${s.sceneId}`}
                    className={`${o.actualMark} ${b.off ? o.markOff : ''}`}
                    style={{ left: `${(s.start + s.end) / 2}%` }}
                    title={`${i + 1}. ${localized(b.beat.name)}: ${s.title}`}
                  >
                    {i + 1}
                  </span>
                )),
              )}
            </div>
          )}
          <div className={o.scale} aria-hidden>
            {[0, 25, 50, 75, 100].map((x) => (
              <span key={x} style={{ left: `${x}%` }}>
                {x} %
              </span>
            ))}
          </div>
        </div>
      )}

      {r.template ? (
        <table className={`${styles.table} ${o.beats}`} data-beats>
          <thead>
            <tr>
              <th scope="col">№</th>
              <th scope="col">{t('overview.beat')}</th>
              <th scope="col">{t('overview.ideal')}</th>
              <th scope="col">{t('overview.scene')}</th>
              <th scope="col">{t('overview.actual')}</th>
              <th scope="col">{t('overview.deviation')}</th>
            </tr>
          </thead>
          <tbody>
            {r.beats.map((b, i) => (
              <tr key={b.beat.id} data-beat={b.beat.id} className={b.off ? o.rowOff : ''}>
                <td className={styles.num}>{i + 1}</td>
                <td title={localized(b.beat.hint)}>{localized(b.beat.name)}</td>
                <td className={styles.num}>{b.beat.at} %</td>
                <td>
                  {b.scenes.length === 0 ? (
                    <span className={styles.muted}>{t('overview.beatMissing')}</span>
                  ) : (
                    b.scenes.map((s) => (
                      <button
                        key={s.sceneId}
                        className={styles.link}
                        onClick={() => void appStore.getState().openScene(s.sceneId)}
                      >
                        {s.title}
                      </button>
                    ))
                  )}
                </td>
                <td className={styles.num}>
                  {b.scenes.map((s) => `${Math.round(s.start)}–${Math.round(s.end)} %`).join(', ')}
                </td>
                <td className={styles.num}>
                  {b.deviation === undefined
                    ? ''
                    : b.deviation === 0
                      ? t('overview.onSpot')
                      : `${b.off ? '⚠ ' : ''}${Math.round(b.deviation)} %`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className={styles.muted}>{t('overview.pickTemplate')}</p>
      )}
    </section>
  );
}

/** Обзор: прогресс, статусы, слова по дням, лента рукописи с битами шаблона и все предупреждения. */
export function OverviewView() {
  const ctx = useAnalysis();
  const ov = useMemo(() => overview(ctx), [ctx]);
  const warnings = useMemo(() => continuityReport(ctx), [ctx]);

  useEffect(() => {
    void appStore.getState().loadStats();
  }, []);

  return (
    <div className={styles.view}>
      <div className={styles.head}>
        <h2>{t('view.overview')}</h2>
        <BookLanguage />
        <TargetInput {...(ov.wordTarget ? { value: ov.wordTarget } : {})} />
      </div>
      <div className={o.cards}>
        <Progress words={ov.words} {...(ov.wordTarget ? { target: ov.wordTarget } : {})} />
        <Days />
        <Statuses byStatus={ov.byStatus} words={ov.words} />
      </div>
      <RibbonView />
      <Warnings items={warnings} title={t('overview.warnings', { n: warnings.length })} />
    </div>
  );
}
