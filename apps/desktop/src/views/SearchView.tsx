import { SCENE_STATUSES, type SceneStatus, type SearchFilters, type SearchKind, search } from '@pero/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { revealWhenReady } from '../editor/bridge';
import { formatNumber, t } from '../i18n';
import { appStore, useApp } from '../store/app-store';
import x from './Exchange.module.css';
import styles from './Views.module.css';

const KINDS: SearchKind[] = ['scene', 'character', 'world', 'note'];
const LIMIT = 200;

/** Полнотекстовый поиск по проекту с фильтрами по сценам (SPEC 4.8). */
export function SearchView() {
  const project = useApp((s) => s.project)!;
  const rev = useApp((s) => s.rev);
  const saved = useApp((s) => s.ui.searchQuery ?? '');
  const [query, setQuery] = useState(saved);
  const [kinds, setKinds] = useState<SearchKind[]>(KINDS);
  const [status, setStatus] = useState<SceneStatus | ''>('');
  const [pov, setPov] = useState('');
  const [chapterId, setChapterId] = useState('');
  const [arc, setArc] = useState('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    const id = setTimeout(() => appStore.getState().setUi({ searchQuery: query }), 300);
    return () => clearTimeout(id);
  }, [query]);

  const sceneFilter = !!(status || pov || chapterId || arc);
  const result = useMemo(() => {
    void rev;
    const f: SearchFilters = { kinds, limit: LIMIT };
    if (status) f.status = [status];
    if (pov) f.pov = pov;
    if (chapterId) f.chapterId = chapterId;
    if (arc) f.arc = arc;
    return search(project, query, f);
  }, [project, rev, query, kinds, status, pov, chapterId, arc]);

  const toggleKind = (k: SearchKind) =>
    setKinds((ks) => (ks.includes(k) ? ks.filter((y) => y !== k) : [...ks, k]));

  const open = async (kind: SearchKind, id: string, field: string, from: number) => {
    const s = appStore.getState();
    if (kind === 'scene') {
      // Редактор создаётся после переключения вида — найденное выделится, когда он откроется.
      if (field === 'text') revealWhenReady(from, from + query.trim().length);
      await s.openScene(id);
    } else if (kind === 'character') {
      s.setUi({ characterId: id });
      await s.setView('characters');
    } else if (kind === 'world') {
      s.setUi({ worldId: id });
      await s.setView('world');
    }
  };

  const chapters = project.meta.volumes.flatMap((v) => v.chapters);
  const characters = [...project.characters.values()];

  return (
    <div className={styles.view}>
      <div className={styles.head}>
        <h2>{t('view.search')}</h2>
      </div>
      <input
        ref={input}
        type="search"
        className={x.searchInput}
        value={query}
        placeholder={t('search.placeholder')}
        aria-label={t('search.placeholder')}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className={styles.filters}>
        <fieldset className={x.kinds}>
          <legend className="visually-hidden">{t('search.kinds')}</legend>
          {KINDS.map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={kinds.includes(k)}
                disabled={sceneFilter && k !== 'scene'}
                onChange={() => toggleKind(k)}
              />{' '}
              {t(`search.kind.${k}`)}
            </label>
          ))}
        </fieldset>
        <label>
          {t('board.status')}{' '}
          <select value={status} onChange={(e) => setStatus(e.target.value as SceneStatus | '')}>
            <option value="">{t('board.any')}</option>
            {SCENE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('scene.pov')}{' '}
          <select value={pov} onChange={(e) => setPov(e.target.value)}>
            <option value="">{t('board.any')}</option>
            {characters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('timeline.chapter')}{' '}
          <select value={chapterId} onChange={(e) => setChapterId(e.target.value)}>
            <option value="">{t('board.any')}</option>
            {chapters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('board.arc')}{' '}
          <select value={arc} onChange={(e) => setArc(e.target.value)}>
            <option value="">{t('board.any')}</option>
            {project.meta.arcs.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        {sceneFilter && (
          <button
            className="btn"
            onClick={() => {
              setStatus('');
              setPov('');
              setChapterId('');
              setArc('');
            }}
          >
            {t('board.reset')}
          </button>
        )}
      </div>
      {sceneFilter && <p className={styles.muted}>{t('search.sceneOnly')}</p>}

      {!query.trim() ? (
        <p className={styles.muted}>{t('search.hint')}</p>
      ) : result.total === 0 ? (
        <p className={styles.muted}>{t('search.none')}</p>
      ) : (
        <>
          <p className={styles.muted} role="status">
            {result.total > result.hits.length
              ? t('search.countLimited', { n: formatNumber(result.total), shown: result.hits.length })
              : t('search.count', { n: formatNumber(result.total) })}
          </p>
          <ul className={x.results} data-search-results>
            {result.hits.map((h, i) => {
              const q = query.trim().length;
              const m = h.snippet
                .toLowerCase()
                .replace(/ё/g, 'е')
                .indexOf(query.trim().toLowerCase().replace(/ё/g, 'е'));
              const clickable = h.kind !== 'note';
              const body = (
                <>
                  <span className={x.hitHead}>
                    <span className={x.kind}>{t(`search.one.${h.kind}`)}</span>
                    <strong>{h.title}</strong>
                    <span className={styles.muted}>· {fieldLabel(h.field)}</span>
                  </span>
                  <span className={x.snippet}>
                    {m < 0 ? (
                      h.snippet
                    ) : (
                      <>
                        {h.snippet.slice(0, m)}
                        <mark>{h.snippet.slice(m, m + q)}</mark>
                        {h.snippet.slice(m + q)}
                      </>
                    )}
                  </span>
                </>
              );
              return (
                <li key={`${h.kind}-${h.id}-${h.field}-${h.from}-${i}`}>
                  {clickable ? (
                    <button className={x.hit} onClick={() => void open(h.kind, h.id, h.field, h.from)}>
                      {body}
                    </button>
                  ) : (
                    <div className={x.hit}>{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

function fieldLabel(field: string): string {
  switch (field) {
    case 'text':
      return t('search.field.text');
    case 'title':
    case 'name':
      return t('search.field.title');
    case 'synopsis':
      return t('scene.synopsis');
    case 'goal':
      return t('scene.goal');
    case 'conflict':
      return t('scene.conflict');
    case 'outcome':
      return t('scene.outcome');
    case 'aliases':
      return t('search.field.aliases');
    case 'appearance':
      return t('character.appearance');
    case 'speech':
      return t('character.speech');
    case 'secrets':
      return t('character.secrets');
    case 'description':
      return t('world.description');
    default:
      return t('search.field.notes');
  }
}
