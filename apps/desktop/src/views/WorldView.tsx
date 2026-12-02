import { WORLD_TYPES, type WorldEntry, type WorldType, glossary, worldUsage } from '@pero/core';
import { useCallback, useMemo, useState } from 'react';
import { t } from '../i18n';
import { appStore, useApp } from '../store/app-store';
import { ListInput, TextField } from './fields';
import { useAnalysis, useDraft } from './hooks';
import styles from './Views.module.css';

function Usage({ id }: { id: string }) {
  const ctx = useAnalysis();
  const u = useMemo(() => worldUsage(ctx, id)[0], [ctx, id]);
  if (!u) return null;
  return (
    <div className={styles.groupBody}>
      <dl className={styles.stats}>
        <div>
          <dt>{t('world.mentions')}</dt>
          <dd data-stat="mentions">{u.mentions}</dd>
        </div>
        <div>
          <dt>{t('world.scenes')}</dt>
          <dd data-stat="scenes">{u.scenes.length}</dd>
        </div>
      </dl>
      {u.scenes.length > 0 ? (
        <ul className={styles.sceneList}>
          {u.scenes.map((s) => (
            <li key={s.id}>
              <button className={styles.link} onClick={() => void appStore.getState().openScene(s.id)}>
                {(ctx.byId.get(s.id)?.order ?? 0) + 1}. {s.title}
              </button>
              <span className={styles.muted}>
                {' '}
                (
                {[
                  s.place ? t('world.isPlace') : '',
                  s.mentions ? t('world.timesMentioned', { n: s.mentions }) : '',
                ]
                  .filter(Boolean)
                  .join(', ')}
                )
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.muted}>{t('world.notUsed')}</p>
      )}
    </div>
  );
}

function Entry({ id }: { id: string }) {
  const project = useApp((s) => s.project)!;
  useApp((s) => s.rev);
  const stored = project.world.get(id);
  const save = useCallback((w: WorldEntry) => appStore.getState().saveWorldEntry(w), []);
  const [w, edit] = useDraft(stored, save);
  if (!w) return null;
  const chars = [...project.characters.values()];
  const free = chars.filter((c) => !w.characters.includes(c.id));
  return (
    <div className={styles.profileInner}>
      <input
        className={styles.nameInput}
        value={w.name}
        aria-label={t('world.name')}
        onChange={(e) => edit({ name: e.target.value })}
        onBlur={(e) => !e.target.value.trim() && edit({ name: stored?.name || t('default.world') })}
      />
      <div className={styles.fields}>
        <label className={styles.field}>
          <span>{t('world.type')}</span>
          <select value={w.type} onChange={(e) => edit({ type: e.target.value as WorldType })}>
            {WORLD_TYPES.map((x) => (
              <option key={x} value={x}>
                {t(`wtype.${x}`)}
              </option>
            ))}
          </select>
        </label>
        <ListInput
          label={t('world.aliases')}
          value={w.aliases}
          placeholder={t('world.aliasesPh')}
          onChange={(v) => edit({ aliases: v })}
        />
        <TextField
          label={t('world.description')}
          value={w.description}
          multiline
          onChange={(v) => edit({ description: v })}
        />
        <div className={`${styles.field} ${styles.wide}`}>
          <span id="world-chars">{t('world.characters')}</span>
          <ul className={styles.chips} aria-labelledby="world-chars">
            {w.characters.map((cid) => (
              <li key={cid} className={styles.chip}>
                {project.characters.get(cid)?.name ?? cid}
                <button
                  className={styles.chipX}
                  aria-label={t('scene.removeCharacter', { name: project.characters.get(cid)?.name ?? cid })}
                  onClick={() => edit({ characters: w.characters.filter((x) => x !== cid) })}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          {free.length > 0 && (
            <select
              value=""
              aria-label={t('scene.addCharacter')}
              onChange={(e) => e.target.value && edit({ characters: [...w.characters, e.target.value] })}
            >
              <option value="">{t('scene.addCharacter')}</option>
              {free.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </div>
        <TextField
          label={t('world.notes')}
          value={w.notes}
          multiline
          onChange={(v) => edit({ notes: v ?? '' })}
        />
      </div>
      <details className={styles.group} open>
        <summary>{t('world.usage')}</summary>
        <Usage id={id} />
      </details>
    </div>
  );
}

function Glossary() {
  const project = useApp((s) => s.project)!;
  useApp((s) => s.rev);
  const terms = glossary(project);
  return (
    <div className={styles.profileInner}>
      <h2 style={{ margin: 0 }}>{t('world.glossary')}</h2>
      {terms.length === 0 ? (
        <p className={styles.muted}>{t('world.noTerms')}</p>
      ) : (
        <dl className={styles.glossary}>
          {terms.map((g) => (
            <div key={g.id}>
              <dt>
                <button className={styles.link} onClick={() => appStore.getState().setUi({ worldId: g.id })}>
                  {g.name}
                </button>
                {g.aliases.length > 0 && <span className={styles.muted}> ({g.aliases.join(', ')})</span>}
              </dt>
              <dd>{g.description ?? <span className={styles.muted}>{t('world.noDescription')}</span>}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

const GLOSSARY = '__glossary';

/** Мир: записи с типами, счётчик упоминаний и сцены; глоссарий из терминов. */
export function WorldView() {
  const project = useApp((s) => s.project)!;
  useApp((s) => s.rev);
  const selected = useApp((s) => s.ui.worldId);
  const [type, setType] = useState<WorldType | ''>('');
  const [name, setName] = useState('');
  const [newType, setNewType] = useState<WorldType>('place');
  const all = [...project.world.values()];
  const list = all.filter((w) => !type || w.type === type);
  const current =
    selected === GLOSSARY ? GLOSSARY : selected && project.world.has(selected) ? selected : list[0]?.id;

  const create = async () => {
    await appStore.getState().createWorldEntry(name, newType);
    setName('');
  };

  return (
    <div className={styles.split}>
      <aside className={styles.list} aria-label={t('view.world')}>
        <label className={styles.field}>
          <span>{t('world.type')}</span>
          <select value={type} onChange={(e) => setType(e.target.value as WorldType | '')}>
            <option value="">{t('world.allTypes')}</option>
            {WORLD_TYPES.map((x) => (
              <option key={x} value={x}>
                {t(`wtype.${x}`)}
              </option>
            ))}
          </select>
        </label>
        <ul>
          {list.map((w) => (
            <li key={w.id}>
              <button
                className={styles.item}
                aria-current={w.id === current ? 'true' : undefined}
                onClick={() => appStore.getState().setUi({ worldId: w.id })}
              >
                <span>{w.name}</span>
                <span className={styles.itemSub}>{t(`wtype.${w.type}`)}</span>
              </button>
            </li>
          ))}
          <li>
            <button
              className={styles.item}
              aria-current={current === GLOSSARY ? 'true' : undefined}
              onClick={() => appStore.getState().setUi({ worldId: GLOSSARY })}
            >
              <span>{t('world.glossary')}</span>
              <span className={styles.itemSub}>{t('world.glossaryHint')}</span>
            </button>
          </li>
        </ul>
        <form
          className={styles.field}
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <span>{t('world.new')}</span>
          <div className={styles.newRow}>
            <input
              type="text"
              value={name}
              placeholder={t('world.newPh')}
              autoFocus={project.world.size === 0}
              aria-label={t('world.newPh')}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className={styles.newRow}>
            <select
              value={newType}
              aria-label={t('world.type')}
              onChange={(e) => setNewType(e.target.value as WorldType)}
            >
              {WORLD_TYPES.map((x) => (
                <option key={x} value={x}>
                  {t(`wtype.${x}`)}
                </option>
              ))}
            </select>
            <button className="btn" type="submit">
              {t('world.add')}
            </button>
          </div>
        </form>
      </aside>
      <section className={styles.profile} aria-label={t('world.entry')}>
        {current === GLOSSARY ? (
          <Glossary />
        ) : current ? (
          <Entry key={current} id={current} />
        ) : (
          <div className={styles.empty}>
            <p>{t('world.empty')}</p>
          </div>
        )}
      </section>
    </div>
  );
}
