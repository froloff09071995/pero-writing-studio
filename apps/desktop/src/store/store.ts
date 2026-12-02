import {
  type FsAdapter,
  Project,
  type RuleIssue,
  type Scene,
  SceneConflictError,
  type SceneMetrics,
  type SnapshotInfo,
  parseMd,
} from '@pero/core';
import { createStore } from 'zustand/vanilla';
import { t } from '../i18n';

/** Автосохранение через 1 с после паузы ввода (SPEC, раздел 7). */
export const AUTOSAVE_DELAY_MS = 1000;

export type SaveState = 'saved' | 'saving' | 'dirty' | 'error';
export type InspectorTab = 'scene' | 'rules' | 'versions' | 'claude';
export type NodeKind = 'volume' | 'chapter' | 'scene';

export interface Conflict {
  sceneId: string;
  /** Текст сцены на диске. */
  diskText: string;
  diskRaw: string;
}

export interface UiState {
  tree: boolean;
  inspector: boolean;
  focus: boolean;
  tab: InspectorTab;
  highlight: boolean;
}

export interface AppState {
  project?: Project;
  root?: string;
  /** Счётчик изменений проекта в памяти: компоненты перерисовываются по нему. */
  rev: number;
  openError?: string;

  sceneId?: string;
  /** Редактируемая сцена (метаданные и текст). Источник для автосохранения. */
  draft?: Scene;
  /** Меняется, когда текст сцены заменён не из редактора (восстановление, «взять с диска»). */
  textEpoch: number;
  save: SaveState;
  saveError?: string;
  conflict?: Conflict;

  /** Результаты проверки правил для текущего текста. */
  issues: RuleIssue[];
  metrics?: SceneMetrics;
  issuesText?: string;

  snapshots: SnapshotInfo[];
  ui: UiState;
  toast?: string;
}

export interface AppActions {
  openProject(root: string): Promise<Project | undefined>;
  createProject(root: string, title: string): Promise<Project | undefined>;
  closeProject(): Promise<void>;

  selectScene(id: string | undefined): Promise<void>;
  editText(text: string): void;
  editMeta(patch: Partial<Omit<Scene, 'id' | 'text' | 'extra'>>): void;
  /** Сохранить несохранённые правки прямо сейчас. */
  flush(): Promise<void>;
  resolveConflict(choice: 'mine' | 'disk'): Promise<void>;

  createVolume(): Promise<string>;
  createChapter(volumeId: string): Promise<string>;
  createScene(chapterId: string): Promise<string>;
  rename(kind: NodeKind, id: string, title: string): Promise<void>;
  remove(kind: NodeKind, id: string): Promise<void>;
  moveScene(sceneId: string, chapterId: string, position?: number): Promise<void>;
  moveChapter(chapterId: string, volumeId: string, position?: number): Promise<void>;

  loadSnapshots(): Promise<void>;
  snapshotNow(): Promise<string | undefined>;
  readSnapshotText(name: string): Promise<string>;
  restoreSnapshot(name: string): Promise<void>;

  setIssues(text: string, issues: RuleIssue[], metrics: SceneMetrics): void;
  setUi(patch: Partial<UiState>): void;
  showToast(text: string | undefined): void;
}

export type App = AppState & AppActions;

export interface StoreDeps {
  /** Файловый адаптер для папки проекта. */
  fsFor(root: string): FsAdapter;
  /** Задержка автосохранения (в тестах можно уменьшить). */
  autosaveMs?: number;
}

const clone = <T>(x: T): T => structuredClone(x);

export function createAppStore(deps: StoreDeps) {
  const delay = deps.autosaveMs ?? AUTOSAVE_DELAY_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let saving: Promise<void> | undefined;

  return createStore<App>()((set, get) => {
    const bump = (): void => set((s) => ({ rev: s.rev + 1 }));

    const schedule = (): void => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        void get().flush();
      }, delay);
    };

    const doSave = async (): Promise<void> => {
      const { project, draft, save } = get();
      if (!project || !draft || save === 'saved' || get().conflict) return;
      set({ save: 'saving', saveError: undefined });
      try {
        await project.saveScene(draft, { snapshot: 'auto', checkConflict: true });
        // Если за время записи текст снова поменялся, сохраним ещё раз.
        if (get().draft === draft) set({ save: 'saved' });
        else {
          set({ save: 'dirty' });
          schedule();
        }
        bump();
      } catch (e) {
        if (e instanceof SceneConflictError) {
          const md = parseMd(e.diskRaw);
          set({
            save: 'dirty',
            conflict: { sceneId: e.sceneId, diskRaw: e.diskRaw, diskText: md.body },
          });
        } else {
          set({ save: 'error', saveError: (e as Error).message });
        }
      }
    };

    const flush = async (): Promise<void> => {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      while (saving) await saving;
      if (get().save === 'saved') return;
      saving = doSave().finally(() => {
        saving = undefined;
      });
      await saving;
    };

    const structural = async (fn: (p: Project) => Promise<unknown>): Promise<void> => {
      const p = get().project;
      if (!p) return;
      await fn(p);
      bump();
    };

    const loadProject = (root: string, project: Project): Project => {
      set({
        project,
        root,
        openError: undefined,
        sceneId: undefined,
        draft: undefined,
        save: 'saved',
        conflict: undefined,
        issues: [],
        metrics: undefined,
        issuesText: undefined,
        snapshots: [],
        rev: get().rev + 1,
      });
      return project;
    };

    return {
      rev: 0,
      textEpoch: 0,
      save: 'saved',
      issues: [],
      snapshots: [],
      ui: { tree: true, inspector: true, focus: false, tab: 'scene', highlight: true },

      async openProject(root) {
        await get().closeProject();
        try {
          const project = await Project.open(deps.fsFor(root));
          loadProject(root, project);
          const first = project.sceneOrder()[0];
          if (first) await get().selectScene(first);
          return project;
        } catch (e) {
          set({ openError: (e as Error).message });
          return undefined;
        }
      },

      async createProject(root, title) {
        await get().closeProject();
        try {
          const project = await Project.create(deps.fsFor(root), title);
          const vol = await project.createVolume(t('default.volume', { n: 1 }));
          const ch = await project.createChapter(vol.id, t('default.chapter', { n: 1 }));
          const scene = await project.createScene(ch.id, { title: t('default.scene'), status: 'draft' });
          loadProject(root, project);
          await get().selectScene(scene.id);
          return project;
        } catch (e) {
          set({ openError: (e as Error).message });
          return undefined;
        }
      },

      async closeProject() {
        await flush();
        set({
          project: undefined,
          root: undefined,
          sceneId: undefined,
          draft: undefined,
          conflict: undefined,
          issues: [],
          snapshots: [],
          save: 'saved',
        });
      },

      async selectScene(id) {
        await flush();
        const p = get().project;
        const scene = id ? p?.getScene(id) : undefined;
        set((s) => ({
          sceneId: scene ? id : undefined,
          draft: scene ? clone(scene) : undefined,
          save: 'saved',
          saveError: undefined,
          issues: [],
          metrics: undefined,
          issuesText: undefined,
          snapshots: [],
          textEpoch: s.textEpoch + 1,
        }));
        if (scene && get().ui.tab === 'versions') await get().loadSnapshots();
      },

      editText(text) {
        const d = get().draft;
        if (!d || d.text === text) return;
        set({ draft: { ...d, text }, save: 'dirty' });
        schedule();
      },

      editMeta(patch) {
        const d = get().draft;
        if (!d) return;
        set({ draft: { ...d, ...patch }, save: 'dirty' });
        schedule();
      },

      flush,

      async resolveConflict(choice) {
        const { conflict, project, draft } = get();
        if (!conflict || !project || !draft) return;
        if (choice === 'mine') {
          set({ conflict: undefined });
          await project.saveScene(draft, { snapshot: 'always' });
          set({ save: 'saved' });
        } else {
          set({ conflict: undefined });
          const scene = await project.reloadScene(conflict.sceneId);
          if (scene) set((s) => ({ draft: clone(scene), save: 'saved', textEpoch: s.textEpoch + 1 }));
        }
        bump();
      },

      async createVolume() {
        let id = '';
        await structural(async (p) => {
          const n = p.meta.volumes.length + 1;
          id = (await p.createVolume(t('default.volume', { n }))).id;
        });
        return id;
      },

      async createChapter(volumeId) {
        let id = '';
        await structural(async (p) => {
          const n = p.meta.volumes.reduce((sum, v) => sum + v.chapters.length, 0) + 1;
          id = (await p.createChapter(volumeId, t('default.chapter', { n }))).id;
        });
        return id;
      },

      async createScene(chapterId) {
        let id = '';
        await structural(async (p) => {
          id = (await p.createScene(chapterId, { title: t('default.scene'), status: 'idea' })).id;
        });
        if (id) await get().selectScene(id);
        return id;
      },

      async rename(kind, id, title) {
        const clean = title.trim();
        if (!clean) return;
        if (kind === 'scene') {
          if (get().sceneId === id) {
            get().editMeta({ title: clean });
            await flush();
            return;
          }
          await structural(async (p) => {
            const s = p.getScene(id);
            if (s) await p.saveScene({ ...s, title: clean }, { snapshot: 'never' });
          });
          return;
        }
        await structural((p) => (kind === 'volume' ? p.renameVolume(id, clean) : p.renameChapter(id, clean)));
      },

      async remove(kind, id) {
        const p = get().project;
        if (!p) return;
        const current = get().sceneId;
        const doomed = new Set<string>();
        if (kind === 'scene') doomed.add(id);
        else {
          for (const v of p.meta.volumes) {
            for (const c of v.chapters) {
              if ((kind === 'volume' && v.id === id) || (kind === 'chapter' && c.id === id)) {
                c.scenes.forEach((s) => doomed.add(s));
              }
            }
          }
        }
        if (current && doomed.has(current)) {
          if (timer) clearTimeout(timer);
          timer = undefined;
          set({ sceneId: undefined, draft: undefined, save: 'saved', conflict: undefined });
        }
        await structural((pr) =>
          kind === 'scene'
            ? pr.deleteScene(id)
            : kind === 'chapter'
              ? pr.deleteChapter(id)
              : pr.deleteVolume(id),
        );
      },

      async moveScene(sceneId, chapterId, position) {
        await structural((p) => p.moveScene(sceneId, chapterId, position));
      },

      async moveChapter(chapterId, volumeId, position) {
        await structural((p) => p.moveChapter(chapterId, volumeId, position));
      },

      async loadSnapshots() {
        const { project, sceneId } = get();
        if (!project || !sceneId) return;
        const list = await project.listSnapshots(sceneId);
        if (get().sceneId === sceneId) set({ snapshots: list });
      },

      async snapshotNow() {
        const { project, sceneId } = get();
        if (!project || !sceneId) return undefined;
        await flush();
        const name = await project.snapshotNow(sceneId);
        await get().loadSnapshots();
        return name;
      },

      async readSnapshotText(name) {
        const { project, sceneId } = get();
        if (!project || !sceneId) return '';
        return project.readSnapshotText(sceneId, name);
      },

      async restoreSnapshot(name) {
        const { project, sceneId } = get();
        if (!project || !sceneId) return;
        await flush();
        if (get().conflict) return;
        await project.restoreSnapshot(sceneId, name);
        const scene = project.getScene(sceneId);
        if (scene) set((s) => ({ draft: clone(scene), save: 'saved', textEpoch: s.textEpoch + 1 }));
        bump();
        await get().loadSnapshots();
      },

      setIssues(text, issues, metrics) {
        if (get().draft?.text !== text) return;
        set({ issues, metrics, issuesText: text });
      },

      setUi(patch) {
        set((s) => ({ ui: { ...s.ui, ...patch } }));
      },

      showToast(text) {
        set({ toast: text });
      },
    };
  });
}

export type AppStore = ReturnType<typeof createAppStore>;
