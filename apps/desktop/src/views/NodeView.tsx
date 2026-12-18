import type { ChapterNode, Project, VolumeNode } from '@pero/core';
import { useCallback } from 'react';
import { askAssistant } from '../assistant/ask';
import { formatNumber, t } from '../i18n';
import { appStore, useApp } from '../store/app-store';
import { useDraft } from './hooks';
import styles from './Views.module.css';

interface Child {
  id: string;
  title: string;
  synopsis?: string;
  words: number;
  open(): void;
}

function childrenOf(p: Project, kind: 'volume' | 'chapter', node: VolumeNode | ChapterNode): Child[] {
  const app = appStore.getState;
  if (kind === 'volume') {
    return (node as VolumeNode).chapters.map((c) => ({
      id: c.id,
      title: c.title,
      synopsis: c.synopsis,
      words: c.scenes.reduce((n, id) => n + p.wordCount(id), 0),
      open: () => void app().openNode('chapter', c.id),
    }));
  }
  return (node as ChapterNode).scenes.map((id) => {
    const s = p.getScene(id);
    return {
      id,
      title: s?.title || t('common.none'),
      synopsis: s?.synopsis,
      words: p.wordCount(id),
      open: () => void app().openScene(id),
    };
  });
}

/** Том или глава в центре рукописи: название, пересказ, состав и помощник. */
export function NodeView({ kind, id }: { kind: 'volume' | 'chapter'; id: string }) {
  const project = useApp((s) => s.project)!;
  useApp((s) => s.rev);
  const node =
    kind === 'volume' ? project.meta.volumes.find((v) => v.id === id) : project.findChapter(id)?.chapter;
  const save = useCallback(
    async (x: { synopsis: string }) => appStore.getState().setSynopsis(kind, id, x.synopsis),
    [kind, id],
  );
  const [draft, edit] = useDraft(node ? { synopsis: node.synopsis ?? '' } : undefined, save);
  if (!node || !draft) {
    return (
      <div className={styles.empty}>
        <p>{t('editor.empty')}</p>
      </div>
    );
  }
  const children = childrenOf(project, kind, node);
  const words = children.reduce((n, c) => n + c.words, 0);
  const childKind = kind === 'volume' ? 'chapter' : 'scene';
  const add = async () => {
    const app = appStore.getState();
    if (kind === 'volume') await app.openNode('chapter', await app.createChapter(id));
    else await app.openScene(await app.createScene(id));
  };

  return (
    <div className={styles.profile} data-node-view={kind}>
      <div className={styles.profileInner}>
        <p className={styles.muted}>
          {t(`node.kind.${kind}`)} · {t(`node.count.${childKind}`, { n: children.length })} ·{' '}
          {t('node.words', { words: formatNumber(words) })}
        </p>
        <input
          key={`${kind}:${id}`}
          className={styles.nameInput}
          defaultValue={node.title}
          aria-label={t('node.title')}
          onBlur={(e) => void appStore.getState().rename(kind, id, e.currentTarget.value)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <label className={styles.field}>
          <span>{t('node.synopsis')}</span>
          <textarea
            rows={5}
            value={draft.synopsis}
            placeholder={t(`node.synopsisHint.${kind}`)}
            onChange={(e) => edit({ synopsis: e.target.value })}
            data-node-synopsis
          />
        </label>
        <div className={styles.head}>
          <button
            className="btn"
            onClick={() => askAssistant(t(`assistant.ask.${kind}Synopsis`))}
            disabled={children.length === 0}
            title={children.length === 0 ? t(`node.emptyHint.${kind}`) : undefined}
            data-node-retell
          >
            {t('node.retell')}
          </button>
          <button
            className="btn"
            onClick={() =>
              askAssistant(
                t(kind === 'volume' ? 'assistant.ask.volumeChapters' : 'assistant.ask.chapterScenes'),
              )
            }
            data-node-generate
          >
            {t(`node.generate.${kind}`)}
          </button>
        </div>

        <section className={styles.section}>
          <h3>{t(`node.children.${kind}`)}</h3>
          {children.length === 0 ? (
            <p className={styles.muted}>{t(`node.emptyHint.${kind}`)}</p>
          ) : (
            <ol className={styles.nodeChildren}>
              {children.map((c) => (
                <li key={c.id}>
                  <button className={styles.link} onClick={c.open}>
                    {c.title}
                  </button>{' '}
                  <span className={styles.muted}>· {formatNumber(c.words)}</span>
                  <p className={c.synopsis ? undefined : styles.muted}>
                    {c.synopsis || t('node.noSynopsis')}
                  </p>
                </li>
              ))}
            </ol>
          )}
          <button className="btn" onClick={() => void add()} data-node-add>
            {t(kind === 'volume' ? 'binder.addChapter' : 'binder.addScene')}
          </button>
        </section>
      </div>
    </div>
  );
}
