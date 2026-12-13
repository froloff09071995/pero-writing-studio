import {
  CHARACTER_ROLES,
  type Character,
  type CharacterImageKind,
  type CharacterRole,
  type Relationship,
  characterUsage,
  relationshipGraph,
} from '@pero/core';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { freeVideo } from '../assistant/freevideo';
import { Modal } from '../components/Modal';
import { t } from '../i18n';
import { isMobile } from '../platform/native';
import { appStore, useApp } from '../store/app-store';
import { ListInput, TextField } from './fields';
import { FreeVideoViews } from './FreeVideoViews';
import { useAnalysis, useDraft } from './hooks';
import { pickImageFile, useAssetUrl } from './images';
import { RelationGraph } from './RelationGraph';
import styles from './Views.module.css';

type Edit = (patch: Partial<Character>) => void;
type TextKey =
  | 'appearance'
  | 'speech'
  | 'sensory'
  | 'want'
  | 'need'
  | 'flaw'
  | 'lie'
  | 'fear'
  | 'arcStart'
  | 'arcEnd'
  | 'secrets';

function SceneButton({ id }: { id: string }) {
  const project = useApp((s) => s.project)!;
  const s = project.getScene(id);
  const order = project.scenePosition(id)?.order;
  return (
    <button className={styles.link} onClick={() => void appStore.getState().openScene(id)}>
      {order !== undefined ? `${order + 1}. ` : ''}
      {s?.title || id}
    </button>
  );
}

function Relationships({ c, edit }: { c: Character; edit: Edit }) {
  const project = useApp((s) => s.project)!;
  const others = [...project.characters.values()].filter((x) => x.id !== c.id);
  const set = (i: number, patch: Partial<Relationship>) =>
    edit({ relationships: c.relationships.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  return (
    <div className={styles.groupBody}>
      {c.relationships.length === 0 && <p className={styles.muted}>{t('characters.noRelations')}</p>}
      {c.relationships.map((r, i) => (
        <div key={i} className={styles.rel}>
          <select
            value={r.with}
            aria-label={t('characters.relWith')}
            onChange={(e) => set(i, { with: e.target.value })}
          >
            {!project.characters.has(r.with) && <option value={r.with}>{r.with}</option>}
            {others.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={r.type}
            placeholder={t('characters.relTypePh')}
            aria-label={t('characters.relType')}
            onChange={(e) => set(i, { type: e.target.value })}
          />
          <input
            type="text"
            value={r.description ?? ''}
            placeholder={t('characters.relDescPh')}
            aria-label={t('characters.relDesc')}
            onChange={(e) => set(i, { description: e.target.value || undefined })}
          />
          <button
            className="icon-btn"
            aria-label={t('characters.relRemove')}
            title={t('characters.relRemove')}
            onClick={() => edit({ relationships: c.relationships.filter((_, j) => j !== i) })}
          >
            ×
          </button>
        </div>
      ))}
      {others.length > 0 && (
        <div>
          <button
            className="btn"
            onClick={() => edit({ relationships: [...c.relationships, { with: others[0]!.id, type: '' }] })}
          >
            {t('characters.relAdd')}
          </button>
        </div>
      )}
    </div>
  );
}

function Usage({ id }: { id: string }) {
  const ctx = useAnalysis();
  const u = useMemo(() => characterUsage(ctx, id)[0], [ctx, id]);
  if (!u) return null;
  const max = Math.max(1, ...u.byChapter.map((c) => c.total));
  const title = (sid?: string) => (sid ? ctx.project.getScene(sid)?.title || sid : t('common.none'));
  return (
    <div className={styles.groupBody}>
      <dl className={styles.stats}>
        <div>
          <dt>{t('characters.scenes')}</dt>
          <dd data-stat="scenes">{u.scenes.length}</dd>
        </div>
        <div>
          <dt>{t('characters.povScenes')}</dt>
          <dd data-stat="pov">{u.povScenes.length}</dd>
        </div>
        <div>
          <dt>{t('characters.mentions')}</dt>
          <dd>{u.mentions}</dd>
        </div>
        <div>
          <dt>{t('characters.first')}</dt>
          <dd>{title(u.firstSceneId)}</dd>
        </div>
        <div>
          <dt>{t('characters.last')}</dt>
          <dd>{title(u.lastSceneId)}</dd>
        </div>
        <div>
          <dt>{t('characters.gap')}</dt>
          <dd>{t('characters.gapValue', { n: Math.max(u.longestGap.scenes, u.absentAtEnd) })}</dd>
        </div>
      </dl>

      {u.byChapter.length > 0 && (
        <div>
          <h4 className={styles.muted}>{t('characters.presence')}</h4>
          <div className={styles.presence} role="img" aria-label={t('characters.presence')}>
            {u.byChapter.map((c) => (
              <div
                key={c.chapterId}
                className={styles.bar}
                title={t('characters.presenceBar', { chapter: c.title, n: c.scenes, total: c.total })}
              >
                <span className={styles.barFill} style={{ height: `${(c.scenes / max) * 70}%` }} />
                <span className={styles.barLabel}>{c.title}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {u.scenes.length > 0 && (
        <div>
          <h4 className={styles.muted}>{t('characters.sceneList')}</h4>
          <ul className={styles.sceneList}>
            {u.scenes.map((s) => (
              <li key={s}>
                <SceneButton id={s} />
                {u.povScenes.includes(s) && <span className={styles.muted}> ★</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {u.mentionedOnly.length > 0 && (
        <div>
          <h4 className={styles.muted}>{t('characters.mentionedOnly')}</h4>
          <ul className={styles.sceneList}>
            {u.mentionedOnly.map((s) => (
              <li key={s}>
                <SceneButton id={s} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Портрет или изображение в полный рост: выбор файла, замена, удаление, просмотр крупно. */
function ImageSlot({
  id,
  kind,
  path,
  onChange,
}: {
  id: string;
  kind: CharacterImageKind;
  path: string | undefined;
  onChange: (path: string | undefined) => void;
}) {
  const url = useAssetUrl(path);
  const [big, setBig] = useState(false);
  const label = t(`character.${kind}`);
  const choose = async () => {
    const file = await pickImageFile();
    if (!file) return;
    try {
      onChange(await appStore.getState().setCharacterImage(id, kind, file.bytes));
    } catch (e) {
      appStore.getState().showToast(t('image.error', { message: (e as Error).message }));
    }
  };
  const clear = async () => {
    await appStore.getState().clearCharacterImage(id, kind);
    onChange(undefined);
  };
  return (
    <figure
      className={`${styles.imageSlot} ${kind === 'fullBody' ? styles.imageTall : ''}`}
      data-image={kind}
    >
      {url ? (
        <button
          className={styles.imageFrame}
          aria-label={t('image.enlarge', { what: label })}
          title={t('image.enlarge', { what: label })}
          onClick={() => setBig(true)}
        >
          <img src={url} alt={label} />
        </button>
      ) : (
        <button className={`${styles.imageFrame} ${styles.imageEmpty}`} onClick={() => void choose()}>
          {path ? t('image.missing') : t('image.add')}
        </button>
      )}
      <figcaption>
        <span>{label}</span>
        {path && (
          <span className={styles.imageActions}>
            <button className={styles.link} onClick={() => void choose()}>
              {t('image.replace')}
            </button>
            <button className={styles.link} onClick={() => void clear()}>
              {t('image.remove')}
            </button>
          </span>
        )}
      </figcaption>
      {big && url && (
        <Modal
          title={label}
          wide
          onClose={() => setBig(false)}
          actions={
            <button className="btn" onClick={() => setBig(false)}>
              {t('common.close')}
            </button>
          }
        >
          <img className={styles.imageBig} src={url} alt={label} />
        </Modal>
      )}
    </figure>
  );
}

/** Маленький портрет в списке персонажей; без портрета — первая буква имени. */
function Avatar({ c }: { c: Character }) {
  const url = useAssetUrl(c.portrait);
  return (
    <span className={styles.avatar} aria-hidden="true">
      {url ? <img src={url} alt="" /> : (c.name.trim()[0] ?? '?').toUpperCase()}
    </span>
  );
}

/** Кнопка «Виды из FreeVideo» — только если FreeVideo установлен на этом компьютере (не в телефоне и не в браузере). */
function useFreeVideoInstalled(): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    let alive = true;
    if (isMobile() || !('__TAURI_INTERNALS__' in window)) return;
    freeVideo
      .info()
      .then((i) => alive && setOk(i.installed))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return ok;
}

function Profile({ id }: { id: string }) {
  const project = useApp((s) => s.project)!;
  useApp((s) => s.rev);
  const stored = project.characters.get(id);
  const save = useCallback((c: Character) => appStore.getState().saveCharacter(c), []);
  const [c, edit] = useDraft(stored, save);
  const [fv, setFv] = useState(false);
  const fvEnabled = useFreeVideoInstalled();
  // Граф строится по сохранённым персонажам (после автосохранения); он маленький, считаем на каждый рендер.
  const graph = relationshipGraph(project);
  if (!c) return null;
  const text = (key: TextKey, multiline = false) => (
    <TextField
      label={t(`character.${key}`)}
      value={c[key]}
      multiline={multiline}
      onChange={(v) => edit({ [key]: v })}
    />
  );
  return (
    <div className={styles.profileInner}>
      <input
        className={styles.nameInput}
        value={c.name}
        aria-label={t('character.name')}
        onChange={(e) => edit({ name: e.target.value })}
        onBlur={(e) => !e.target.value.trim() && edit({ name: stored?.name || t('default.character') })}
      />
      <div className={styles.images}>
        <ImageSlot id={id} kind="portrait" path={c.portrait} onChange={(p) => edit({ portrait: p })} />
        <ImageSlot id={id} kind="fullBody" path={c.fullBody} onChange={(p) => edit({ fullBody: p })} />
        {fvEnabled && (
          <button className={`btn ${styles.fvOpen}`} data-fv-open onClick={() => setFv(true)}>
            {t('freevideo.open')}
          </button>
        )}
      </div>
      {fv && (
        <FreeVideoViews
          character={c}
          onPicked={(kind, p) => edit({ [kind]: p })}
          onClose={() => setFv(false)}
        />
      )}
      <div className={styles.fields}>
        <label className={styles.field}>
          <span>{t('character.role')}</span>
          <select
            value={c.role ?? ''}
            onChange={(e) => edit({ role: (e.target.value || undefined) as CharacterRole | undefined })}
          >
            <option value="">{t('common.none')}</option>
            {CHARACTER_ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`role.${r}`)}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span>{t('character.age')}</span>
          <input
            type="number"
            min={0}
            value={c.age ?? ''}
            onChange={(e) => edit({ age: e.target.value === '' ? undefined : Number(e.target.value) })}
          />
        </label>
        <TextField
          label={t('character.born')}
          value={c.born}
          placeholder="1971-05-12"
          onChange={(v) => edit({ born: v })}
        />
        <TextField
          label={t('character.died')}
          value={c.died}
          placeholder="1998-08"
          onChange={(v) => edit({ died: v })}
        />
        <ListInput
          label={t('character.aliases')}
          value={c.aliases}
          placeholder={t('character.aliasesPh')}
          onChange={(v) => edit({ aliases: v })}
        />
      </div>

      <details className={styles.group} open>
        <summary>{t('characters.groupLook')}</summary>
        <div className={styles.groupBody}>
          {text('appearance', true)}
          {text('speech', true)}
          {text('sensory')}
        </div>
      </details>
      <details className={styles.group} open>
        <summary>{t('characters.groupMotive')}</summary>
        <div className={styles.groupBody}>
          {text('want')}
          {text('need')}
          {text('flaw')}
          {text('lie')}
          {text('fear')}
        </div>
      </details>
      <details className={styles.group}>
        <summary>{t('characters.groupArc')}</summary>
        <div className={styles.groupBody}>
          {text('arcStart', true)}
          {text('arcEnd', true)}
        </div>
      </details>
      <details className={styles.group}>
        <summary>{t('characters.groupSecrets')}</summary>
        <div className={styles.groupBody}>
          {text('secrets', true)}
          <TextField
            label={t('character.notes')}
            value={c.notes}
            multiline
            onChange={(v) => edit({ notes: v ?? '' })}
          />
        </div>
      </details>
      <details className={styles.group} open>
        <summary>{t('characters.groupRelations', { n: c.relationships.length })}</summary>
        <Relationships c={c} edit={edit} />
        {graph.edges.length > 0 && (
          <div className={styles.groupBody}>
            <RelationGraph
              graph={graph}
              selected={id}
              onSelect={(x) => appStore.getState().setUi({ characterId: x })}
            />
          </div>
        )}
      </details>
      <details className={styles.group} open>
        <summary>{t('characters.groupUsage')}</summary>
        <Usage id={id} />
      </details>
    </div>
  );
}

/** Персонажи: список с фильтром по роли и профиль с отношениями и использованием в истории. */
export function CharactersView() {
  const project = useApp((s) => s.project)!;
  useApp((s) => s.rev);
  const selected = useApp((s) => s.ui.characterId);
  const [role, setRole] = useState<CharacterRole | ''>('');
  const [name, setName] = useState('');
  const all = [...project.characters.values()];
  const list = all.filter((c) => !role || c.role === role);
  const current = selected && project.characters.has(selected) ? selected : list[0]?.id;

  const create = async () => {
    await appStore.getState().createCharacter(name);
    setName('');
  };

  return (
    <div className={styles.split}>
      <aside className={styles.list} aria-label={t('view.characters')}>
        <label className={styles.field}>
          <span>{t('characters.role')}</span>
          <select value={role} onChange={(e) => setRole(e.target.value as CharacterRole | '')}>
            <option value="">{t('characters.allRoles')}</option>
            {CHARACTER_ROLES.map((r) => (
              <option key={r} value={r}>
                {t(`role.${r}`)}
              </option>
            ))}
          </select>
        </label>
        <ul>
          {list.map((c) => (
            <li key={c.id}>
              <button
                className={styles.item}
                aria-current={c.id === current ? 'true' : undefined}
                onClick={() => appStore.getState().setUi({ characterId: c.id })}
              >
                <span className={styles.itemRow}>
                  <Avatar c={c} />
                  <span className={styles.itemText}>
                    <span>{c.name}</span>
                    <span className={styles.itemSub}>{c.role ? t(`role.${c.role}`) : t('common.none')}</span>
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {list.length === 0 && all.length > 0 && (
          <p className={styles.muted}>{t('characters.noneWithRole')}</p>
        )}
        <form
          className={styles.newRow}
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <input
            type="text"
            value={name}
            placeholder={t('characters.newPh')}
            autoFocus={project.characters.size === 0}
            aria-label={t('characters.newPh')}
            onChange={(e) => setName(e.target.value)}
          />
          <button className="btn" type="submit">
            {t('characters.add')}
          </button>
        </form>
      </aside>
      <section className={styles.profile} aria-label={t('characters.profile')}>
        {current ? (
          <Profile key={current} id={current} />
        ) : (
          <div className={styles.empty}>
            <p>{t('characters.empty')}</p>
          </div>
        )}
      </section>
    </div>
  );
}
