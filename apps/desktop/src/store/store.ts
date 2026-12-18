import {
  type ApplyImportOptions,
  type AssistantChange,
  applyAssistantChange as applyChange,
  type ApplyImportResult,
  type ImportedBook,
  applyImport,
  type Character,
  type CharacterImageKind,
  type FsAdapter,
  type WorldEntry,
  Project,
  type RuleIssue,
  type Scene,
  SceneConflictError,
  type SceneMetrics,
  type Proposal,
  type SnapshotInfo,
  type StatsFile,
  readStats,
  recordWords,
  applyProposalEdits,
  decide,
  listProposals,
  parseMd,
  saveProposal,
  scenePath,
  type SyncConflict,
  findSyncConflicts,
  looksLikeConflict,
  resolveSyncConflict,
} from '@pero/core';
import { createStore } from 'zustand/vanilla';
import { t } from '../i18n';

/** Автосохранение через 1 с после паузы ввода (SPEC, раздел 7). */
export const AUTOSAVE_DELAY_MS = 1000;

export type SaveState = 'saved' | 'saving' | 'dirty' | 'error';
export type InspectorTab = 'scene' | 'rules' | 'versions' | 'claude';
export type NodeKind = 'volume' | 'chapter' | 'scene';
/** В `ui.worldId` карта выбирается как `map:<id>` (записи мира и карты делят один список). */
export const MAP_PREFIX = 'map:';

/** Виды центральной области (Ctrl+1…7). */
export const VIEWS = ['manuscript', 'board', 'grid', 'characters', 'world', 'timeline', 'overview'] as const;
/** Виды вне переключателя: поиск (Ctrl+Shift+F), подключение ИИ и синхронизация. */
export const EXTRA_VIEWS = ['search', 'connect', 'sync'] as const;
export type View = (typeof VIEWS)[number] | (typeof EXTRA_VIEWS)[number];
export type ScenePatch = Partial<Omit<Scene, 'id' | 'text' | 'extra'>>;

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
  view: View;
  /** Выбранный персонаж и запись мира в своих видах. */
  characterId?: string;
  worldId?: string;
  /** Метка, которую нужно выделить при открытии карты (ID записи мира). */
  mapPin?: string;
  /** Последний поисковый запрос (сохраняется при переключении видов). */
  searchQuery?: string;
  /** Язык перевода, открытого рядом с текстом сцены (параллельный перевод). */
  translation?: string;
  /** Открыта панель помощника. */
  assistant?: boolean;
  /** Открытый в рукописи том или глава (карточка с пересказом); при выборе сцены сбрасывается. */
  node?: { kind: 'volume' | 'chapter'; id: string };
  /** Панель кадров под текстом сцены свёрнута. */
  shotsClosed?: boolean;
  /** Кадр, к которому нужно прокрутить панель кадров (выбран в дереве). */
  shotId?: string;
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
  /** Меняется, когда файлы переводов изменились снаружи (например, их записал ИИ). */
  translationsRev: number;
  /** Копии-конфликты облачной папки или Git, которые ждут решения автора. */
  syncConflicts: SyncConflict[];
  save: SaveState;
  saveError?: string;
  conflict?: Conflict;

  /** Результаты проверки правил для текущего текста. */
  issues: RuleIssue[];
  metrics?: SceneMetrics;
  issuesText?: string;

  snapshots: SnapshotInfo[];
  /** Непросмотренные предложения правок и заметки Claude по всему проекту. */
  proposals: Proposal[];
  ui: UiState;
  toast?: string;
  /** Слова по дням из .pero/stats.json. */
  stats?: StatsFile;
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
  /** Открыть том или главу в рукописи (карточка с пересказом и составом). */
  openNode(kind: 'volume' | 'chapter', id: string): Promise<void>;
  setSynopsis(kind: 'volume' | 'chapter', id: string, synopsis: string): Promise<void>;
  /** Кадры сцены. Текст кадра правится через `editShot` (автосохранение черновика), остальное — сразу. */
  addShot(sceneId: string, position?: number): Promise<string | undefined>;
  editShot(shotId: string, patch: { title?: string; description?: string }): void;
  moveShot(sceneId: string, shotId: string, position: number): Promise<void>;
  removeShot(sceneId: string, shotId: string): Promise<void>;
  setShotImage(sceneId: string, shotId: string, bytes: Uint8Array): Promise<void>;
  clearShotImage(sceneId: string, shotId: string): Promise<void>;
  remove(kind: NodeKind, id: string): Promise<void>;
  moveScene(sceneId: string, chapterId: string, position?: number): Promise<void>;
  moveChapter(chapterId: string, volumeId: string, position?: number): Promise<void>;

  loadSnapshots(): Promise<void>;
  snapshotNow(): Promise<string | undefined>;
  readSnapshotText(name: string): Promise<string>;
  restoreSnapshot(name: string): Promise<void>;

  loadProposals(): Promise<void>;
  /**
   * Принять и отклонить правки предложения. Принятые применяются к тексту сцены (с версией до правки).
   * Возвращает правки, которые не удалось найти в текущем тексте.
   */
  decideEdits(proposalId: string, accept: string[], reject: string[]): Promise<{ stale: string[] }>;
  /** Закрыть заметку на полях. */
  resolveComment(proposalId: string): Promise<void>;
  /** Файлы проекта изменились снаружи (пути относительно папки проекта). */
  syncFromDisk(paths: string[]): Promise<void>;
  /** Найти копии-конфликты синхронизации заново. */
  scanSyncConflicts(): Promise<void>;
  /** Разобрать копию-конфликт: оставить текущий файл или взять копию. */
  resolveSyncConflict(c: SyncConflict, keep: 'original' | 'copy'): Promise<void>;

  /** Название, цель по словам, шаблон структуры, автор, язык книги (null убирает). */
  updateMeta(patch: Parameters<Project['updateMeta']>[0]): Promise<void>;
  loadStats(): Promise<void>;
  /** Переключить вид; несохранённый текст сцены дописывается, чтобы аналитика видела его. */
  setView(view: View): Promise<void>;
  /** Открыть сцену в рукописи (из доски, сетки, хронологии, профилей). */
  openScene(id: string): Promise<void>;
  /** Изменить метаданные любой сцены (для открытой — через черновик). */
  patchScene(sceneId: string, patch: ScenePatch): Promise<void>;
  toggleSceneArc(sceneId: string, arcId: string): Promise<void>;
  createArc(name: string): Promise<string>;
  updateArc(arcId: string, patch: { name?: string; color?: string }): Promise<void>;
  createCharacter(name: string): Promise<string>;
  saveCharacter(c: Character): Promise<void>;
  createWorldEntry(name: string, type: WorldEntry['type']): Promise<string>;
  saveWorldEntry(w: WorldEntry): Promise<void>;
  /** Портрет или полный рост: записывает файл и возвращает путь к нему. */
  setCharacterImage(id: string, kind: CharacterImageKind, bytes: Uint8Array): Promise<string | undefined>;
  /** Применить предложение помощника (для изображения — с байтами картинки). Возвращает ID сущности или предложения правок. */
  applyAssistantChange(change: AssistantChange, image?: Uint8Array): Promise<string | undefined>;
  clearCharacterImage(id: string, kind: CharacterImageKind): Promise<void>;
  /** Прикрепить изображение к сцене (в конец списка); возвращает путь файла. */
  addSceneImage(sceneId: string, bytes: Uint8Array): Promise<string | undefined>;
  /** Убрать изображение из сцены (файл — в корзину проекта). */
  removeSceneImage(sceneId: string, path: string): Promise<void>;
  /** Новая карта из изображения; выбирается в виде «Мир». */
  createMap(name: string, bytes: Uint8Array): Promise<string>;
  updateMap(id: string, patch: { name?: string; placeId?: string | null }): Promise<void>;
  replaceMapImage(id: string, bytes: Uint8Array): Promise<void>;
  setMapPin(mapId: string, worldId: string, x: number, y: number): Promise<void>;
  removeMapPin(mapId: string, worldId: string): Promise<void>;
  deleteMap(id: string): Promise<void>;
  /** Добавить в рукопись разобранный файл (новые тома, главы и сцены — в конец). */
  importBook(book: ImportedBook, opts: ApplyImportOptions): Promise<ApplyImportResult | undefined>;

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
  /** Внешние изменения обрабатываются строго по очереди. */
  let syncing: Promise<void> = Promise.resolve();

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
        const before = project.wordCount(draft.id);
        await project.saveScene(draft, { snapshot: 'auto', checkConflict: true });
        // Статистика по дням: прирост слов от правок автора. Ошибка записи статистики не мешает сохранению.
        const delta = project.wordCount(draft.id) - before;
        if (delta !== 0) {
          try {
            const stats = await recordWords(project.fs, delta, project.totalWords());
            if (get().project === project) set({ stats });
          } catch {
            // Статистика вспомогательная: без неё текст всё равно сохранён.
          }
        }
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

    /** Список изображений сцены поменялся на диске — переносим его в открытый черновик, не трогая правки. */
    const syncDraftImages = (sceneId: string): void => {
      const d = get().draft;
      const s = get().project?.getScene(sceneId);
      if (d && s && d.id === sceneId) set({ draft: { ...d, images: s.images } });
    };

    /** Кадры или синопсис открытой сцены изменились в файле — переносим в черновик. */
    const syncDraftShots = (sceneId: string): void => {
      const d = get().draft;
      const s = get().project?.getScene(sceneId);
      if (d && s && d.id === sceneId) set({ draft: { ...d, shots: s.shots, synopsis: s.synopsis } });
    };

    /** Цель, конфликт и исход открытой сцены изменил помощник — переносим их в черновик. */
    const syncDraftMeta = (sceneId: string): void => {
      const d = get().draft;
      const s = get().project?.getScene(sceneId);
      if (d && s && d.id === sceneId) {
        set({
          draft: { ...d, goal: s.goal, conflict: s.conflict, outcome: s.outcome, outcomeType: s.outcomeType },
        });
      }
    };

    const structural = async (fn: (p: Project) => Promise<unknown>): Promise<void> => {
      const p = get().project;
      if (!p) return;
      await fn(p);
      bump();
    };

    /** Открытую сцену изменили снаружи (например, Claude через MCP). */
    const onCurrentSceneChanged = (p: Project, id: string): void => {
      const disk = p.getScene(id);
      const { save, draft, conflict } = get();
      if (!draft) return;
      if (!disk) {
        // Файл удалён снаружи: если правок нет — закрываем сцену; иначе они сохранятся при записи.
        if (save === 'saved') set({ sceneId: undefined, draft: undefined });
        return;
      }
      if (save === 'saved' && !conflict) {
        const textChanged = disk.text !== draft.text;
        set((s) => ({ draft: clone(disk), textEpoch: textChanged ? s.textEpoch + 1 : s.textEpoch }));
        return;
      }
      // Есть несохранённые правки — спрашиваем автора, не дожидаясь сохранения (SPEC, раздел 7).
      if (timer) clearTimeout(timer);
      timer = undefined;
      set({ conflict: { sceneId: id, diskRaw: p.lastKnownRaw(scenePath(id)) ?? '', diskText: disk.text } });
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
        proposals: [],
        rev: get().rev + 1,
        ui: { ...get().ui, view: 'manuscript', characterId: undefined, worldId: undefined },
        stats: undefined,
        syncConflicts: [],
      });
      void get().loadProposals();
      void get().scanSyncConflicts();
      void get().loadStats();
      return project;
    };

    return {
      rev: 0,
      textEpoch: 0,
      translationsRev: 0,
      syncConflicts: [],
      save: 'saved',
      issues: [],
      snapshots: [],
      proposals: [],
      ui: { tree: true, inspector: true, focus: false, tab: 'scene', highlight: true, view: 'manuscript' },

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
          proposals: [],
          stats: undefined,
          syncConflicts: [],
          save: 'saved',
        });
      },

      async selectScene(id) {
        await flush();
        const p = get().project;
        const scene = id ? p?.getScene(id) : undefined;
        set((s) => ({
          ui: scene ? { ...s.ui, node: undefined } : s.ui,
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

      async loadProposals() {
        const p = get().project;
        if (!p) return;
        const all = await listProposals(p.fs);
        if (get().project === p) set({ proposals: all.filter((x) => x.status === 'pending') });
      },

      async decideEdits(proposalId, accept, reject) {
        const p = get().project;
        const proposal = get().proposals.find((x) => x.id === proposalId);
        if (!p || !proposal) return { stale: [] };
        if (get().sceneId === proposal.sceneId) {
          await flush();
          if (get().conflict) return { stale: [] };
        }
        await p.reloadPath(scenePath(proposal.sceneId));
        const scene = p.getScene(proposal.sceneId);
        let applied: string[] = [];
        let stale: string[] = [];
        if (scene && accept.length) {
          const edits = proposal.edits.filter((e) => accept.includes(e.id) && e.status === 'pending');
          const r = applyProposalEdits(scene.text, edits);
          applied = r.applied;
          stale = r.stale;
          // Принятие создаёт версию (SPEC 6.4): прежний текст остаётся в истории.
          if (applied.length) await p.saveScene({ ...scene, text: r.text }, { snapshot: 'always' });
        }
        const next = decide(proposal, applied, reject);
        await saveProposal(p.fs, next);
        set((s) => ({
          proposals:
            next.status === 'pending'
              ? s.proposals.map((x) => (x.id === next.id ? next : x))
              : s.proposals.filter((x) => x.id !== next.id),
        }));
        const fresh = p.getScene(proposal.sceneId);
        if (applied.length && fresh && get().sceneId === proposal.sceneId) {
          set((s) => ({ draft: clone(fresh), save: 'saved', textEpoch: s.textEpoch + 1 }));
          if (get().ui.tab === 'versions') await get().loadSnapshots();
        }
        bump();
        return { stale };
      },

      async resolveComment(proposalId) {
        const p = get().project;
        const c = get().proposals.find((x) => x.id === proposalId);
        if (!p || !c) return;
        await saveProposal(p.fs, decide(c, [], []));
        set((s) => ({ proposals: s.proposals.filter((x) => x.id !== proposalId) }));
      },

      async scanSyncConflicts() {
        const p = get().project;
        if (!p) return;
        const before = get().syncConflicts.length;
        const list = await findSyncConflicts(p.fs).catch(() => []);
        if (get().project !== p) return;
        set({ syncConflicts: list });
        if (list.length > before) get().showToast(t('sync.toast', { count: list.length }));
      },

      async resolveSyncConflict(c, keep) {
        const p = get().project;
        if (!p) return;
        await get().flush();
        await resolveSyncConflict(p, c, keep);
        const id = get().sceneId;
        if (id && c.original === scenePath(id)) onCurrentSceneChanged(p, id);
        if (c.original.startsWith('translations/')) set((s) => ({ translationsRev: s.translationsRev + 1 }));
        bump();
        set((s) => ({ syncConflicts: s.syncConflicts.filter((x) => x.path !== c.path) }));
        await get().scanSyncConflicts();
      },

      syncFromDisk(paths) {
        const run = async (): Promise<void> => {
          const p = get().project;
          if (!p) return;
          let changed = false;
          let proposals = false;
          let translations = false;
          let conflicts = false;
          for (const path of [...new Set(paths)]) {
            if (looksLikeConflict(path)) {
              conflicts = true;
              continue;
            }
            if (path.startsWith('translations/')) {
              translations = true;
              continue;
            }
            if (path.startsWith('.pero/proposals/')) {
              proposals = true;
              continue;
            }
            if (path.startsWith('.pero/') || path.endsWith('.tmp')) continue;
            const r = await p.reloadPath(path);
            if (r !== 'changed' && r !== 'removed') continue;
            changed = true;
            const id = get().sceneId;
            if (id && path === scenePath(id)) onCurrentSceneChanged(p, id);
          }
          if (changed) bump();
          if (translations) set((s) => ({ translationsRev: s.translationsRev + 1 }));
          if (proposals) await get().loadProposals();
          if (conflicts) await get().scanSyncConflicts();
        };
        syncing = syncing.then(run, run);
        return syncing;
      },

      async updateMeta(patch) {
        await structural((p) => p.updateMeta(patch));
      },

      async loadStats() {
        const p = get().project;
        if (!p) return;
        const stats = await readStats(p.fs);
        if (get().project === p) set({ stats });
      },

      async setView(view) {
        await flush();
        set((s) => ({ ui: { ...s.ui, view, focus: view === 'manuscript' ? s.ui.focus : false } }));
      },

      async openScene(id) {
        if (get().sceneId !== id) await get().selectScene(id);
        set((s) => ({ ui: { ...s.ui, view: 'manuscript', node: undefined } }));
      },

      async patchScene(sceneId, patch) {
        if (get().sceneId === sceneId) {
          get().editMeta(patch);
          await flush();
          bump();
          return;
        }
        await structural(async (p) => {
          const sc = p.getScene(sceneId);
          if (sc) await p.saveScene({ ...sc, ...patch }, { snapshot: 'never' });
        });
      },

      async toggleSceneArc(sceneId, arcId) {
        const p = get().project;
        const sc = get().sceneId === sceneId ? get().draft : p?.getScene(sceneId);
        if (!sc) return;
        const arcs = sc.arcs.includes(arcId) ? sc.arcs.filter((a) => a !== arcId) : [...sc.arcs, arcId];
        await get().patchScene(sceneId, { arcs });
      },

      async createArc(name) {
        let id = '';
        await structural(async (p) => {
          id = (await p.createArc(name.trim() || t('default.arc', { n: p.meta.arcs.length + 1 }))).id;
        });
        return id;
      },

      async importBook(book, opts) {
        let res: ApplyImportResult | undefined;
        await structural(async (p) => {
          res = await applyImport(p, book, opts);
        });
        return res;
      },

      async updateArc(arcId, patch) {
        await structural((p) => p.updateArc(arcId, patch));
      },

      async createCharacter(name) {
        let id = '';
        await structural(async (p) => {
          const c = p.newCharacter(name.trim() || t('default.character'));
          await p.saveCharacter(c);
          id = c.id;
        });
        if (id) get().setUi({ characterId: id });
        return id;
      },

      async saveCharacter(c) {
        await structural((p) => p.saveCharacter(c));
      },

      async createWorldEntry(name, type) {
        let id = '';
        await structural(async (p) => {
          const w = p.newWorldEntry(name.trim() || t('default.world'), type);
          await p.saveWorldEntry(w);
          id = w.id;
        });
        if (id) get().setUi({ worldId: id });
        return id;
      },

      async saveWorldEntry(w) {
        await structural((p) => p.saveWorldEntry(w));
      },

      async setCharacterImage(id, kind, bytes) {
        let path: string | undefined;
        await structural(async (p) => {
          path = (await p.setCharacterImage(id, kind, bytes))[kind];
        });
        return path;
      },

      async applyAssistantChange(change, image) {
        await get().flush();
        let id: string | undefined;
        await structural(async (p) => {
          id = (await applyChange(p, change, image ? { image } : {})).id;
        });
        if (change.kind === 'scene') await get().loadProposals();
        if (change.kind === 'sceneImage') syncDraftImages(change.sceneId);
        if (change.kind === 'sceneMeta') syncDraftMeta(change.sceneId);
        if (change.kind === 'shots' || (change.kind === 'sceneImage' && change.shotId)) {
          syncDraftShots(change.sceneId);
        }
        if (change.kind === 'synopsis' && change.target === 'scene') syncDraftShots(change.id);
        return id;
      },

      async clearCharacterImage(id, kind) {
        await structural((p) => p.clearCharacterImage(id, kind));
      },

      async addSceneImage(sceneId, bytes) {
        await get().flush();
        let path: string | undefined;
        await structural(async (p) => {
          path = await p.addSceneImage(sceneId, bytes);
        });
        syncDraftImages(sceneId);
        return path;
      },

      async removeSceneImage(sceneId, path) {
        await get().flush();
        await structural((p) => p.removeSceneImage(sceneId, path));
        syncDraftImages(sceneId);
      },

      async createMap(name, bytes) {
        let id = '';
        await structural(async (p) => {
          id = (await p.createMap(name.trim() || t('map.default', { n: p.maps.length + 1 }), bytes)).id;
        });
        if (id) get().setUi({ worldId: `${MAP_PREFIX}${id}` });
        return id;
      },

      async updateMap(id, patch) {
        await structural((p) => p.updateMap(id, patch));
      },

      async replaceMapImage(id, bytes) {
        await structural((p) => p.replaceMapImage(id, bytes));
      },

      async setMapPin(mapId, worldId, x, y) {
        await structural((p) => p.setMapPin(mapId, worldId, x, y));
      },

      async removeMapPin(mapId, worldId) {
        await structural((p) => p.removeMapPin(mapId, worldId));
      },

      async deleteMap(id) {
        await structural((p) => p.deleteMap(id));
        if (get().ui.worldId === `${MAP_PREFIX}${id}`) get().setUi({ worldId: undefined });
      },

      setIssues(text, issues, metrics) {
        if (get().draft?.text !== text) return;
        set({ issues, metrics, issuesText: text });
      },

      async openNode(kind, id) {
        await get().selectScene(undefined);
        get().setUi({ view: 'manuscript', node: { kind, id } });
      },

      async setSynopsis(kind, id, synopsis) {
        await structural((p) => p.setSynopsis(kind, id, synopsis));
      },

      async addShot(sceneId, position) {
        await get().flush();
        let id: string | undefined;
        await structural(async (p) => {
          id = (await p.addShots(sceneId, [{}], position))[0]?.id;
        });
        syncDraftShots(sceneId);
        return id;
      },

      editShot(shotId, patch) {
        const d = get().draft;
        if (!d?.shots) return;
        const shots = d.shots.map((s) => {
          if (s.id !== shotId) return s;
          const next = { ...s, ...patch };
          for (const k of ['title', 'description'] as const) if (next[k] === '') delete next[k];
          return next;
        });
        get().editMeta({ shots });
      },

      async moveShot(sceneId, shotId, position) {
        await get().flush();
        await structural((p) => p.moveShot(sceneId, shotId, position));
        syncDraftShots(sceneId);
      },

      async removeShot(sceneId, shotId) {
        await get().flush();
        await structural((p) => p.removeShot(sceneId, shotId));
        syncDraftShots(sceneId);
      },

      async setShotImage(sceneId, shotId, bytes) {
        await get().flush();
        await structural((p) => p.setShotImage(sceneId, shotId, bytes));
        syncDraftShots(sceneId);
      },

      async clearShotImage(sceneId, shotId) {
        await get().flush();
        await structural((p) => p.clearShotImage(sceneId, shotId));
        syncDraftShots(sceneId);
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
