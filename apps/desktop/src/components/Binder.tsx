import { type ChapterNode, type Project, type SceneStatus, type VolumeNode, pendingCounts } from '@pero/core';
import { type DragEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { formatNumber, t } from '../i18n';
import { appStore, useApp } from '../store/app-store';
import type { NodeKind } from '../store/store';
import styles from './Binder.module.css';
import { Modal } from './Modal';

interface Ref {
  kind: NodeKind;
  id: string;
}

const keyOf = (r: Ref): string => `${r.kind}:${r.id}`;

/** Сцены главы или тома — для подсчёта при удалении. */
function scenesUnder(p: Project, r: Ref): number {
  if (r.kind === 'scene') return 1;
  let n = 0;
  for (const v of p.meta.volumes) {
    for (const c of v.chapters) {
      if ((r.kind === 'volume' && v.id === r.id) || (r.kind === 'chapter' && c.id === r.id))
        n += c.scenes.length;
    }
  }
  return n;
}

function titleOf(p: Project, r: Ref): string {
  if (r.kind === 'scene') return p.getScene(r.id)?.title ?? r.id;
  if (r.kind === 'chapter') return p.findChapter(r.id)?.chapter.title ?? r.id;
  return p.meta.volumes.find((v) => v.id === r.id)?.title ?? r.id;
}

/** Все главы по порядку — для перемещения через границы глав и томов. */
function allChapters(p: Project): { volume: VolumeNode; chapter: ChapterNode }[] {
  return p.meta.volumes.flatMap((volume) => volume.chapters.map((chapter) => ({ volume, chapter })));
}

/** Ключи строк, которые сейчас видны в дереве (с учётом свёрнутых томов и глав). */
function visibleKeys(p: Project, collapsed: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const v of p.meta.volumes) {
    out.add(keyOf({ kind: 'volume', id: v.id }));
    if (collapsed.has(v.id)) continue;
    for (const c of v.chapters) {
      out.add(keyOf({ kind: 'chapter', id: c.id }));
      if (collapsed.has(c.id)) continue;
      for (const id of c.scenes) out.add(keyOf({ kind: 'scene', id }));
    }
  }
  for (const id of p.unplacedScenes()) out.add(keyOf({ kind: 'scene', id }));
  return out;
}

/** Дерево рукописи: тома → главы → сцены → кадры. */
export function Binder() {
  const project = useApp((s) => s.project)!;
  useApp((s) => s.rev);
  const sceneId = useApp((s) => s.sceneId);
  const draftTitle = useApp((s) => s.draft?.title);
  const draftStatus = useApp((s) => s.draft?.status);
  const draftShots = useApp((s) => s.draft?.shots);
  const openNode = useApp((s) => (s.ui.view === 'manuscript' && !s.sceneId ? s.ui.node : undefined));
  // Кадры сцен по умолчанию свёрнуты (в отличие от томов и глав).
  const [shotsOpen, setShotsOpen] = useState<Set<string>>(new Set());
  const proposals = useApp((s) => s.proposals);
  const pending = useMemo(() => pendingCounts(proposals), [proposals]);

  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<Ref>();
  const [confirm, setConfirm] = useState<Ref>();
  const [drag, setDrag] = useState<Ref>();
  const [dropKey, setDropKey] = useState<string>();
  const focusNext = useRef<string>();
  const nav = useRef<HTMLElement>(null);
  // Дерево — одна остановка Tab: фокус получает одна строка, по строкам ходят стрелками.
  const [activeKey, setActiveKey] = useState<string>();

  useEffect(() => {
    if (!focusNext.current) return;
    const el = nav.current?.querySelector<HTMLElement>(`[data-node="${focusNext.current}"]`);
    focusNext.current = undefined;
    el?.focus();
  });

  const app = appStore.getState;
  const toggleShots = (id: string) =>
    setShotsOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const shotsOf = (id: string) => (id === sceneId ? draftShots : project.getScene(id)?.shots) ?? [];
  /** Открыть том или главу: карточка в центре; свёрнутый узел заодно разворачивается. */
  const show = (r: Ref) => {
    if (r.kind === 'scene') return;
    setCollapsed((s) => new Set([...s].filter((x) => x !== r.id)));
    void app().openNode(r.kind, r.id);
  };
  const toggle = (id: string) =>
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const add = async (r: Ref | undefined) => {
    if (!r) {
      const id = await app().createVolume();
      focusNext.current = keyOf({ kind: 'volume', id });
      setEditing({ kind: 'volume', id });
    } else if (r.kind === 'volume') {
      setCollapsed((s) => new Set([...s].filter((x) => x !== r.id)));
      const id = await app().createChapter(r.id);
      setEditing({ kind: 'chapter', id });
    } else if (r.kind === 'chapter') {
      setCollapsed((s) => new Set([...s].filter((x) => x !== r.id)));
      const id = await app().createScene(r.id);
      setEditing({ kind: 'scene', id });
    }
  };

  const commitRename = async (r: Ref, value: string) => {
    setEditing(undefined);
    focusNext.current = keyOf(r);
    await app().rename(r.kind, r.id, value);
  };

  const doDelete = async () => {
    const r = confirm;
    setConfirm(undefined);
    if (r) await app().remove(r.kind, r.id);
  };

  /** Alt+↑/↓: сцена или глава на одну позицию, через границы глав и томов. */
  const shift = async (r: Ref, dir: -1 | 1) => {
    // Фокус возвращаем на ту же строку: она перерисуется уже в другом месте дерева.
    focusNext.current = keyOf(r);
    const chapters = allChapters(project);
    if (r.kind === 'scene') {
      const ci = chapters.findIndex((c) => c.chapter.scenes.includes(r.id));
      if (ci < 0) return;
      const list = chapters[ci]!.chapter.scenes;
      const i = list.indexOf(r.id);
      if (i + dir >= 0 && i + dir < list.length)
        await app().moveScene(r.id, chapters[ci]!.chapter.id, i + dir);
      else {
        const target = chapters[ci + dir];
        if (!target) return;
        await app().moveScene(r.id, target.chapter.id, dir < 0 ? undefined : 0);
      }
    } else if (r.kind === 'chapter') {
      const vi = project.meta.volumes.findIndex((v) => v.chapters.some((c) => c.id === r.id));
      const vol = project.meta.volumes[vi]!;
      const i = vol.chapters.findIndex((c) => c.id === r.id);
      if (i + dir >= 0 && i + dir < vol.chapters.length) await app().moveChapter(r.id, vol.id, i + dir);
      else {
        const target = project.meta.volumes[vi + dir];
        if (!target) return;
        await app().moveChapter(r.id, target.id, dir < 0 ? undefined : 0);
      }
    }
  };

  const onRowKey = (e: KeyboardEvent, r: Ref) => {
    if (editing) return;
    const rows = () => [...(nav.current?.querySelectorAll<HTMLElement>('[data-node]') ?? [])];
    if (e.key === 'F2') {
      e.preventDefault();
      setEditing(r);
    } else if (e.key === 'Delete') {
      e.preventDefault();
      setConfirm(r);
    } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      void shift(r, e.key === 'ArrowUp' ? -1 : 1);
    } else if (!e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      // Перемещение фокуса по видимым строкам.
      e.preventDefault();
      const list = rows();
      const i = list.indexOf(e.currentTarget as HTMLElement);
      list[i + (e.key === 'ArrowUp' ? -1 : 1)]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const list = rows();
      list[e.key === 'Home' ? 0 : list.length - 1]?.focus();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      // Как в дереве файлов: ← сворачивает или переходит к родителю, → разворачивает.
      e.preventDefault();
      const hasShots = r.kind === 'scene' && shotsOf(r.id).length > 0;
      const open = r.kind === 'scene' ? hasShots && shotsOpen.has(r.id) : !collapsed.has(r.id);
      const flip = () => (r.kind === 'scene' ? toggleShots(r.id) : toggle(r.id));
      if (e.key === 'ArrowRight' && (r.kind !== 'scene' || hasShots) && !open) flip();
      else if (e.key === 'ArrowLeft' && open) flip();
      else if (e.key === 'ArrowLeft') {
        const parent =
          r.kind === 'scene'
            ? project.meta.volumes.flatMap((v) => v.chapters).find((c) => c.scenes.includes(r.id))?.id
            : r.kind === 'chapter'
              ? project.findChapter(r.id)?.volume.id
              : undefined;
        const kind: NodeKind = r.kind === 'scene' ? 'chapter' : 'volume';
        if (parent)
          nav.current?.querySelector<HTMLElement>(`[data-node="${keyOf({ kind, id: parent })}"]`)?.focus();
      }
    }
  };

  // ---------- Перетаскивание ----------

  const dragProps = (r: Ref) => ({
    draggable: r.kind !== 'volume' && !editing,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', keyOf(r));
      setDrag(r);
    },
    onDragEnd: () => {
      setDrag(undefined);
      setDropKey(undefined);
    },
  });

  const accepts = (target: Ref): boolean => {
    if (!drag || keyOf(drag) === keyOf(target)) return false;
    if (drag.kind === 'scene') return target.kind === 'scene' || target.kind === 'chapter';
    if (drag.kind === 'chapter') return target.kind === 'chapter' || target.kind === 'volume';
    return false;
  };

  const dropProps = (target: Ref, chapterOfScene?: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!accepts(target)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setDropKey(keyOf(target));
    },
    onDragLeave: () => setDropKey((k) => (k === keyOf(target) ? undefined : k)),
    onDrop: async (e: DragEvent) => {
      e.preventDefault();
      const d = drag;
      setDrag(undefined);
      setDropKey(undefined);
      if (!d || !accepts(target)) return;
      if (d.kind === 'scene') {
        if (target.kind === 'chapter') await app().moveScene(d.id, target.id);
        else if (chapterOfScene) {
          const list = project.findChapter(chapterOfScene)!.chapter.scenes.filter((x) => x !== d.id);
          await app().moveScene(d.id, chapterOfScene, list.indexOf(target.id));
        }
      } else if (d.kind === 'chapter') {
        if (target.kind === 'volume') await app().moveChapter(d.id, target.id);
        else {
          const loc = project.findChapter(target.id)!;
          const list = loc.volume.chapters.filter((c) => c.id !== d.id);
          await app().moveChapter(
            d.id,
            loc.volume.id,
            list.findIndex((c) => c.id === target.id),
          );
        }
      }
    },
  });

  // ---------- Отрисовка ----------

  // Строка, на которую попадает Tab: последняя, где был фокус; если её не видно — текущая сцена, иначе первая.
  const visible = visibleKeys(project, collapsed);
  const tabKey =
    [activeKey, sceneId && keyOf({ kind: 'scene', id: sceneId })].find(
      (k): k is string => !!k && visible.has(k),
    ) ?? visible.values().next().value;

  const nameField = (r: Ref, value: string) => (
    <input
      className={styles.rename}
      defaultValue={value}
      autoFocus
      aria-label={t('binder.rename')}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => void commitRename(r, e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          focusNext.current = keyOf(r);
          setEditing(undefined);
        }
      }}
    />
  );

  const actions = (r: Ref, addLabel?: string) => {
    const tab = keyOf(r) === tabKey ? 0 : -1;
    return (
      <span className={styles.actions}>
        {addLabel && (
          <button
            className="icon-btn"
            title={addLabel}
            aria-label={addLabel}
            tabIndex={tab}
            onClick={() => void add(r)}
          >
            +
          </button>
        )}
        <button
          className="icon-btn"
          title={t('binder.rename')}
          aria-label={t('binder.rename')}
          tabIndex={tab}
          onClick={() => setEditing(r)}
        >
          ✎
        </button>
        <button
          className="icon-btn"
          title={t('binder.delete')}
          aria-label={t('binder.delete')}
          tabIndex={tab}
          onClick={() => setConfirm(r)}
        >
          🗑
        </button>
      </span>
    );
  };

  /** Свойства кнопки-строки для перемещения фокуса по дереву. */
  const rowFocus = (r: Ref) => ({
    'data-node': keyOf(r),
    tabIndex: keyOf(r) === tabKey ? 0 : -1,
    onFocus: () => setActiveKey(keyOf(r)),
  });

  const isEditing = (r: Ref) => editing && keyOf(editing) === keyOf(r);

  const sceneRow = (id: string, chapterId?: string) => {
    const s = project.getScene(id);
    if (!s) return null;
    const r: Ref = { kind: 'scene', id };
    const current = id === sceneId;
    const title = current && draftTitle !== undefined ? draftTitle : s.title;
    const status: SceneStatus = current && draftStatus ? draftStatus : s.status;
    const shots = shotsOf(id);
    const sopen = shots.length > 0 && shotsOpen.has(id);
    return (
      <li key={id} role="none">
        <div
          className={`${styles.row} ${styles.scene} ${shots.length ? styles.sceneTwisty : ''} ${
            current ? styles.current : ''
          } ${
            dropKey === keyOf(r) ? styles.dropBefore : ''
          } ${drag && keyOf(drag) === keyOf(r) ? styles.dragging : ''}`}
          {...dragProps(r)}
          {...dropProps(r, chapterId)}
        >
          {shots.length > 0 && (
            <button
              className={styles.twisty}
              tabIndex={-1}
              onClick={() => toggleShots(id)}
              aria-expanded={sopen}
              aria-label={sopen ? t('binder.shotsCollapse') : t('binder.shotsExpand', { n: shots.length })}
              title={sopen ? t('binder.shotsCollapse') : t('binder.shotsExpand', { n: shots.length })}
            >
              {sopen ? '▾' : '▸'}
            </button>
          )}
          {isEditing(r) ? (
            nameField(r, title)
          ) : (
            <button
              className={styles.label}
              {...rowFocus(r)}
              aria-current={current ? 'true' : undefined}
              onClick={() => void app().selectScene(id)}
              onDoubleClick={() => setEditing(r)}
              onKeyDown={(e) => onRowKey(e, r)}
              title={t('binder.moveHint')}
            >
              <span
                className={`${styles.status} ${styles[`st_${status}`]}`}
                aria-label={t(`status.${status}`)}
                role="img"
              />
              <span className={styles.name}>{title || t('common.none')}</span>
              {!!pending.get(id) && (
                <span className={styles.pending} title={t('binder.pending', { n: pending.get(id)! })}>
                  {pending.get(id)}
                </span>
              )}
              <span className={styles.words}>{formatNumber(project.wordCount(id))}</span>
            </button>
          )}
          {!isEditing(r) && actions(r)}
        </div>
        {sopen && (
          <ul className={styles.group}>
            {shots.map((sh, i) => (
              <li key={sh.id} role="none">
                <div className={`${styles.row} ${styles.shot}`}>
                  <button
                    className={styles.label}
                    data-node={`shot:${id}/${sh.id}`}
                    tabIndex={-1}
                    onClick={() => void openShot(id, sh.id)}
                    onKeyDown={(e) => onShotKey(e, id, sh.id)}
                  >
                    <span className={styles.shotNo}>{i + 1}</span>
                    <span className={styles.name}>{sh.title || sh.description || t('shots.untitled')}</span>
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  };

  const openShot = async (id: string, shotId: string) => {
    await app().openScene(id);
    app().setUi({ shotId, shotsClosed: false });
  };

  const onShotKey = (e: KeyboardEvent, id: string, shotId: string) => {
    const list = [...(nav.current?.querySelectorAll<HTMLElement>('[data-node]') ?? [])];
    const i = list.indexOf(e.currentTarget as HTMLElement);
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      list[i + (e.key === 'ArrowUp' ? -1 : 1)]?.focus();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      nav.current?.querySelector<HTMLElement>(`[data-node="${keyOf({ kind: 'scene', id })}"]`)?.focus();
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      void openShot(id, shotId);
    }
  };

  const chapterWords = (c: ChapterNode) => c.scenes.reduce((sum, id) => sum + project.wordCount(id), 0);
  const unplaced = project.unplacedScenes();

  return (
    <nav ref={nav} className={styles.binder} aria-label={t('binder.label')}>
      <div className={styles.head}>
        <span className={styles.headTitle}>{t('binder.label')}</span>
        <button
          className="icon-btn"
          onClick={() => void add(undefined)}
          title={t('binder.addVolume')}
          aria-label={t('binder.addVolume')}
        >
          +
        </button>
      </div>

      {project.meta.volumes.length === 0 && (
        <div className={styles.empty}>
          <p>{t('binder.empty')}</p>
          <button
            className="btn btn-primary"
            onClick={async () => {
              const vol = await app().createVolume();
              const ch = await app().createChapter(vol);
              await app().createScene(ch);
            }}
          >
            {t('binder.emptyAction')}
          </button>
        </div>
      )}

      <ul className={styles.tree}>
        {project.meta.volumes.map((v) => {
          const r: Ref = { kind: 'volume', id: v.id };
          const open = !collapsed.has(v.id);
          return (
            <li key={v.id} role="none">
              <div
                className={`${styles.row} ${styles.volume} ${dropKey === keyOf(r) ? styles.dropInto : ''} ${
                  openNode?.kind === 'volume' && openNode.id === v.id ? styles.current : ''
                }`}
                {...dropProps(r)}
              >
                <button
                  className={styles.twisty}
                  tabIndex={-1}
                  onClick={() => toggle(v.id)}
                  aria-expanded={open}
                  aria-label={open ? t('binder.collapse') : t('binder.expand')}
                >
                  {open ? '▾' : '▸'}
                </button>
                {isEditing(r) ? (
                  nameField(r, v.title)
                ) : (
                  <button
                    className={styles.label}
                    {...rowFocus(r)}
                    aria-current={openNode?.kind === 'volume' && openNode.id === v.id ? 'true' : undefined}
                    onDoubleClick={() => setEditing(r)}
                    onClick={() => show(r)}
                    onKeyDown={(e) => onRowKey(e, r)}
                  >
                    <span className={styles.name}>{v.title}</span>
                  </button>
                )}
                {!isEditing(r) && actions(r, t('binder.addChapter'))}
              </div>
              {open && (
                <ul className={styles.group}>
                  {v.chapters.map((c) => {
                    const cr: Ref = { kind: 'chapter', id: c.id };
                    const copen = !collapsed.has(c.id);
                    return (
                      <li key={c.id} role="none">
                        <div
                          className={`${styles.row} ${styles.chapter} ${
                            dropKey === keyOf(cr)
                              ? drag?.kind === 'scene'
                                ? styles.dropInto
                                : styles.dropBefore
                              : ''
                          } ${drag && keyOf(drag) === keyOf(cr) ? styles.dragging : ''} ${
                            openNode?.kind === 'chapter' && openNode.id === c.id ? styles.current : ''
                          }`}
                          {...dragProps(cr)}
                          {...dropProps(cr)}
                        >
                          <button
                            className={styles.twisty}
                            tabIndex={-1}
                            onClick={() => toggle(c.id)}
                            aria-expanded={copen}
                            aria-label={copen ? t('binder.collapse') : t('binder.expand')}
                          >
                            {copen ? '▾' : '▸'}
                          </button>
                          {isEditing(cr) ? (
                            nameField(cr, c.title)
                          ) : (
                            <button
                              className={styles.label}
                              {...rowFocus(cr)}
                              aria-current={
                                openNode?.kind === 'chapter' && openNode.id === c.id ? 'true' : undefined
                              }
                              onDoubleClick={() => setEditing(cr)}
                              onClick={() => show(cr)}
                              onKeyDown={(e) => onRowKey(e, cr)}
                              title={t('binder.moveHint')}
                            >
                              <span className={styles.name}>{c.title}</span>
                              <span className={styles.words}>{formatNumber(chapterWords(c))}</span>
                            </button>
                          )}
                          {!isEditing(cr) && actions(cr, t('binder.addScene'))}
                        </div>
                        {copen && (
                          <ul className={styles.group}>{c.scenes.map((id) => sceneRow(id, c.id))}</ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>

      {unplaced.length > 0 && (
        <section className={styles.unplaced}>
          <h3>{t('binder.unplaced')}</h3>
          <ul className={styles.tree}>{unplaced.map((id) => sceneRow(id))}</ul>
        </section>
      )}

      {confirm && (
        <Modal
          title={t('delete.title')}
          onClose={() => setConfirm(undefined)}
          actions={
            <>
              <button className="btn" onClick={() => setConfirm(undefined)} data-autofocus>
                {t('common.cancel')}
              </button>
              <button className="btn btn-danger" onClick={() => void doDelete()}>
                {t('delete.confirm')}
              </button>
            </>
          }
        >
          <p>
            {t(`delete.${confirm.kind}`, {
              title: titleOf(project, confirm),
              count: scenesUnder(project, confirm),
            })}
          </p>
        </Modal>
      )}
    </nav>
  );
}
