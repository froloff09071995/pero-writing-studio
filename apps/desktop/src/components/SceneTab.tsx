import {
  SCENE_OUTCOMES,
  SCENE_STATUSES,
  type Scene,
  getTemplate,
  sceneChecklist,
  untaggedMentions,
} from '@pero/core';
import { type CSSProperties, useMemo } from 'react';
import { assistant } from '../assistant/instance';
import { chatReady, loadSettings } from '../assistant/settings';
import { localized, t } from '../i18n';
import { appStore, useApp } from '../store/app-store';
import { readableOn } from '../styles/contrast';
import styles from './Inspector.module.css';
import { SceneImages } from './SceneImages';

type TextKey = 'synopsis' | 'goal' | 'conflict' | 'outcome' | 'storyDate' | 'beat';

const opt = (v: string): string | undefined => (v.trim() ? v : undefined);

/** Вкладка «Сцена»: метаданные, персонажи с подсказкой упоминаний, арки, чек-лист. */
export function SceneTab() {
  const draft = useApp((s) => s.draft)!;
  const project = useApp((s) => s.project)!;
  useApp((s) => s.rev);
  const edit = (patch: Partial<Scene>) => appStore.getState().editMeta(patch);

  const characters = [...project.characters.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  const world = [...project.world.values()].sort(
    (a, b) => Number(b.type === 'place') - Number(a.type === 'place') || a.name.localeCompare(b.name, 'ru'),
  );
  const nameOf = (id: string) => project.characters.get(id)?.name ?? id;

  // Подсказка пересчитывается по сохранённому тексту, чтобы не искать упоминания на каждое нажатие клавиши.
  const savedText = useApp((s) => (s.save === 'saved' ? s.draft?.text : undefined));
  const { characters: tagged, pov } = draft;
  const mentions = useMemo(
    () =>
      savedText === undefined
        ? []
        : untaggedMentions({ text: savedText, characters: tagged, pov }, [...project.characters.values()]),
    [savedText, tagged, pov, project],
  );
  const checklist = sceneChecklist(draft);
  const template = getTemplate(project.meta.structureTemplate);
  const beat = template?.beats.find((b) => b.id === draft.beat);

  const text = (key: TextKey, label: string, multiline = true, placeholder?: string) => (
    <label className={styles.field}>
      <span>{label}</span>
      {multiline ? (
        <textarea
          rows={2}
          value={draft[key] ?? ''}
          placeholder={placeholder}
          onChange={(e) => edit({ [key]: opt(e.target.value) })}
        />
      ) : (
        <input
          type="text"
          value={draft[key] ?? ''}
          placeholder={placeholder}
          onChange={(e) => edit({ [key]: opt(e.target.value) })}
        />
      )}
    </label>
  );

  /** Открыть помощника и попросить заполнить цель, конфликт и исход по тексту сцены. */
  const fillWithAssistant = () => {
    appStore.getState().setUi({ assistant: true });
    if (chatReady(loadSettings()) && !assistant.store.getState().busy) {
      void assistant.send(t('assistant.ask.sceneMeta'));
    }
  };

  const addCharacter = (id: string) => {
    if (id && !draft.characters.includes(id)) edit({ characters: [...draft.characters, id] });
  };

  return (
    <div className={styles.pane}>
      <section className={styles.checklist} aria-labelledby="checklist-title">
        <h3 id="checklist-title">{t('scene.checklist')}</h3>
        <ul>
          {checklist.map((c) => (
            <li key={c.key} className={c.done ? styles.done : styles.todo}>
              <span aria-hidden="true">{c.done ? '✓' : '○'}</span> {t(`check.${c.key}`)}
            </li>
          ))}
        </ul>
      </section>

      <label className={styles.field}>
        <span>{t('scene.title')}</span>
        <input type="text" value={draft.title} onChange={(e) => edit({ title: e.target.value })} />
      </label>

      {text('synopsis', t('scene.synopsis'))}

      <div className={styles.two}>
        <label className={styles.field}>
          <span>{t('scene.status')}</span>
          <select value={draft.status} onChange={(e) => edit({ status: e.target.value as Scene['status'] })}>
            {SCENE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span>{t('scene.pov')}</span>
          <select value={draft.pov ?? ''} onChange={(e) => edit({ pov: opt(e.target.value) })}>
            <option value="">{t('common.none')}</option>
            {characters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            {draft.pov && !project.characters.has(draft.pov) && (
              <option value={draft.pov}>{draft.pov}</option>
            )}
          </select>
        </label>
      </div>

      <div className={styles.field}>
        <span id="chars-label">{t('scene.characters')}</span>
        <ul className={styles.chips} aria-labelledby="chars-label">
          {draft.characters.map((id) => (
            <li key={id} className={styles.chip}>
              {nameOf(id)}
              <button
                className={styles.chipX}
                aria-label={t('scene.removeCharacter', { name: nameOf(id) })}
                title={t('scene.removeCharacter', { name: nameOf(id) })}
                onClick={() => edit({ characters: draft.characters.filter((x) => x !== id) })}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
        <select value="" onChange={(e) => addCharacter(e.target.value)} aria-label={t('scene.addCharacter')}>
          <option value="">{t('scene.addCharacter')}</option>
          {characters
            .filter((c) => !draft.characters.includes(c.id))
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </select>
        {mentions.length > 0 && (
          <div className={styles.suggest} role="note">
            <span>{t('scene.mentioned')}</span>
            {mentions.map((m) => (
              <button key={m.id} className="btn" onClick={() => addCharacter(m.id)}>
                + {nameOf(m.id)} <span className={styles.muted}>×{m.count}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <label className={styles.field}>
        <span>{t('scene.place')}</span>
        <select value={draft.place ?? ''} onChange={(e) => edit({ place: opt(e.target.value) })}>
          <option value="">{t('common.none')}</option>
          {world.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
          {draft.place && !project.world.has(draft.place) && (
            <option value={draft.place}>{draft.place}</option>
          )}
        </select>
      </label>

      <SceneImages sceneId={draft.id} images={draft.images ?? []} />

      {project.meta.arcs.length > 0 && (
        <fieldset className={styles.field}>
          <legend>{t('scene.arcs')}</legend>
          <div className={styles.arcs}>
            {project.meta.arcs.map((a) => {
              const on = draft.arcs.includes(a.id);
              return (
                <button
                  key={a.id}
                  className={`${styles.arc} ${on ? styles.arcOn : ''}`}
                  style={
                    {
                      '--arc': a.color ?? 'var(--accent)',
                      '--arc-ink': readableOn(a.color ?? ''),
                    } as CSSProperties
                  }
                  aria-pressed={on}
                  onClick={() =>
                    edit({ arcs: on ? draft.arcs.filter((x) => x !== a.id) : [...draft.arcs, a.id] })
                  }
                >
                  {a.name}
                </button>
              );
            })}
          </div>
        </fieldset>
      )}

      <div className={styles.two}>
        {text('storyDate', t('scene.storyDate'), false, t('scene.storyDateHint'))}
        {template ? (
          <label className={styles.field}>
            <span>{t('scene.beat')}</span>
            <select
              value={draft.beat ?? ''}
              title={beat ? localized(beat.hint) : undefined}
              onChange={(e) => edit({ beat: opt(e.target.value) })}
            >
              <option value="">{t('common.none')}</option>
              {draft.beat && !beat && (
                <option value={draft.beat}>{t('scene.beatUnknown', { id: draft.beat })}</option>
              )}
              {template.beats.map((b) => (
                <option key={b.id} value={b.id}>
                  {t('scene.beatOption', { name: localized(b.name), at: b.at })}
                </option>
              ))}
            </select>
          </label>
        ) : (
          text('beat', t('scene.beat'), false, t('scene.beatNoTemplate'))
        )}
      </div>

      {text('goal', t('scene.goal'), true, t('scene.goalHint'))}
      {text('conflict', t('scene.conflict'), true, t('scene.conflictHint'))}
      <fieldset className={styles.field}>
        <legend>{t('scene.outcome')}</legend>
        <div className={styles.arcs} role="group" aria-label={t('scene.outcomeType')}>
          {SCENE_OUTCOMES.map((o) => {
            const on = draft.outcomeType === o;
            return (
              <button
                key={o}
                type="button"
                className={`${styles.arc} ${on ? styles.arcOn : ''}`}
                aria-pressed={on}
                style={{ '--arc': 'var(--accent)' } as CSSProperties}
                title={t(`scene.outcomeHint.${o}`)}
                onClick={() => edit({ outcomeType: on ? undefined : o })}
                data-outcome={o}
              >
                {t(`scene.outcome.${o}`)}
              </button>
            );
          })}
        </div>
        <textarea
          rows={2}
          aria-label={t('scene.outcome')}
          value={draft.outcome ?? ''}
          placeholder={t('scene.outcomeHint')}
          onChange={(e) => edit({ outcome: opt(e.target.value) })}
        />
      </fieldset>
      <div className={styles.rowGap}>
        <button className="btn" onClick={fillWithAssistant} data-scene-meta-assistant>
          {t('scene.metaAssistant')}
        </button>
      </div>
    </div>
  );
}
