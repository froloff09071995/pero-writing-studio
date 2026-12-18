import { countWords } from '../analysis/words.js';
import {
  characterFromMd,
  characterToMeta,
  noteFromMd,
  noteToMeta,
  sceneFromMd,
  sceneToMeta,
  worldFromMd,
  worldToMeta,
} from '../model/codec.js';
import { isValidId, newId } from '../model/ids.js';
import type {
  Arc,
  ChapterNode,
  Character,
  Note,
  ProjectIssue,
  ProjectMeta,
  Scene,
  ScenePosition,
  Shot,
  VolumeNode,
  WorldEntry,
  WorldMap,
} from '../model/types.js';
import { deepEqual } from '../util/equal.js';
import {
  CHARACTER_ASSETS_DIR,
  type CharacterImageKind,
  MAP_ASSETS_DIR,
  SCENE_ASSETS_DIR,
  SHOT_ASSETS_DIR,
  checkImage,
  clampUnit,
  isAssetPath,
} from './assets.js';
import { writeAtomic } from './atomic.js';
import { type MdFile, parseMd, serializeMd } from './frontmatter.js';
import { type FsAdapter, normalizeRelPath } from './fs.js';
import {
  type SnapshotInfo,
  type SnapshotOptions,
  createSnapshot,
  listSnapshots,
  readSnapshot,
} from './snapshots.js';

export const PROJECT_FILE = 'project.json';
export const DIRS = { scenes: 'scenes', characters: 'characters', world: 'world', notes: 'notes' } as const;

/** Снапшоты из приложения — не чаще раза в 5 минут (SPEC, раздел 3). */
export const DEFAULT_SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;

/**
 * - `auto` — снапшот при изменении текста, не чаще `snapshotIntervalMs` (приложение);
 * - `always` — снапшот при каждом изменении текста (MCP, восстановление версии);
 * - `never` — без снапшота (например, правка только метаданных).
 */
export type SnapshotMode = 'auto' | 'always' | 'never';

export interface SaveSceneOptions {
  snapshot?: SnapshotMode;
  now?: Date;
  /**
   * Не перезаписывать файл, если его изменили снаружи с момента последнего чтения или записи:
   * вместо записи бросается `SceneConflictError` с содержимым диска.
   */
  checkConflict?: boolean;
}

export interface SaveResult {
  /** Файл действительно перезаписан (содержимое изменилось). */
  written: boolean;
  /** Имя созданного снапшота, если он был сделан. */
  snapshot?: string;
}

export interface ProjectOptions {
  snapshotIntervalMs?: number;
}

export class ProjectError extends Error {}

/** Палитра арок: различимы в светлой и тёмной теме. */
export const ARC_COLORS = [
  '#2f4bd8',
  '#c2410c',
  '#15803d',
  '#9333ea',
  '#be123c',
  '#0e7490',
  '#a16207',
  '#4d7c0f',
];

/** Что произошло с файлом при перечитывании. */
export type ReloadResult = 'changed' | 'unchanged' | 'removed' | 'ignored';

/** Файл сцены изменён снаружи, а в памяти есть своя версия. */
export class SceneConflictError extends ProjectError {
  constructor(
    readonly sceneId: string,
    /** Содержимое файла на диске (frontmatter + текст). */
    readonly diskRaw: string,
  ) {
    super(`Сцена ${sceneId} изменена на диске`);
  }
}

/** Корзина: сюда приложение переносит файлы удалённых сцен. */
export const TRASH_DIR = '.pero/trash';

type Kind = keyof typeof DIRS;

/**
 * Открытый проект: всё содержимое в памяти, запись — через FsAdapter.
 * Порядок сцен хранится только в project.json (meta.volumes).
 */
export class Project {
  readonly fs: FsAdapter;
  meta: ProjectMeta;
  readonly scenes = new Map<string, Scene>();
  readonly characters = new Map<string, Character>();
  readonly world = new Map<string, WorldEntry>();
  readonly notes = new Map<string, Note>();
  issues: ProjectIssue[] = [];

  private readonly snapshotIntervalMs: number;
  /** Последнее известное содержимое каждого файла (то, что мы прочитали или записали). */
  private readonly files = new Map<string, MdFile>();
  private projectRaw: string | undefined;
  private readonly words = new Map<string, number>();
  private readonly queues = new Map<string, Promise<unknown>>();

  private constructor(fs: FsAdapter, meta: ProjectMeta, opts: ProjectOptions) {
    this.fs = fs;
    this.meta = meta;
    this.snapshotIntervalMs = opts.snapshotIntervalMs ?? DEFAULT_SNAPSHOT_INTERVAL_MS;
  }

  // ---------- Открытие и создание ----------

  static async open(fs: FsAdapter, opts: ProjectOptions = {}): Promise<Project> {
    if (!(await fs.exists(PROJECT_FILE))) {
      throw new ProjectError('В папке нет project.json — это не проект «Перо»');
    }
    const raw = await fs.readText(PROJECT_FILE);
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      throw new ProjectError(`project.json повреждён: ${(e as Error).message}`);
    }
    const project = new Project(fs, normalizeMeta(parsed), opts);
    project.projectRaw = raw;
    await project.loadAll();
    project.validateStructure();
    return project;
  }

  /** Создаёт пустой проект в пустой папке. */
  static async create(fs: FsAdapter, title: string, opts: ProjectOptions = {}): Promise<Project> {
    if (await fs.exists(PROJECT_FILE)) throw new ProjectError('В папке уже есть проект');
    const meta = normalizeMeta({ version: 1, title });
    const project = new Project(fs, meta, opts);
    for (const dir of Object.values(DIRS)) await fs.mkdir(dir);
    await project.saveMeta();
    return project;
  }

  private async loadAll(): Promise<void> {
    await Promise.all([
      // ID всегда берётся из имени файла, даже если внутри написано другое.
      this.loadDir('scenes', (meta, body, id) => this.putScene({ ...sceneFromMd(meta, body, id), id })),
      this.loadDir('characters', (meta, body, id) =>
        this.characters.set(id, { ...characterFromMd(meta, body, id), id }),
      ),
      this.loadDir('world', (meta, body, id) => this.world.set(id, { ...worldFromMd(meta, body, id), id })),
      this.loadDir('notes', (meta, body, id) => this.notes.set(id, { ...noteFromMd(meta, body, id), id })),
    ]);
  }

  private async loadDir(
    kind: Kind,
    put: (meta: Record<string, unknown>, body: string, id: string) => void,
  ): Promise<void> {
    const dir = DIRS[kind];
    const names = (await this.fs.listFiles(dir)).filter((n) => n.endsWith('.md')).sort();
    await Promise.all(
      names.map(async (name) => {
        const id = name.slice(0, -3);
        const path = `${dir}/${name}`;
        if (!isValidId(id)) {
          this.issues.push({ kind: 'parse_error', path, message: `Недопустимое имя файла: ${name}` });
          return;
        }
        try {
          const md = parseMd(await this.fs.readText(path));
          if (md.meta.id !== undefined && md.meta.id !== id) {
            this.issues.push({
              kind: 'id_mismatch',
              path,
              id,
              message: `id в файле (${String(md.meta.id)}) не совпадает с именем файла; используется ${id}`,
            });
          }
          this.files.set(path, md);
          put(md.meta, md.body, id);
        } catch (e) {
          this.issues.push({ kind: 'parse_error', path, id, message: (e as Error).message });
        }
      }),
    );
  }

  private validateStructure(): void {
    const seen = new Set<string>();
    for (const vol of this.meta.volumes) {
      for (const ch of vol.chapters) {
        for (const id of ch.scenes) {
          if (seen.has(id)) {
            this.issues.push({
              kind: 'duplicate_in_structure',
              id,
              message: `Сцена ${id} встречается в структуре больше одного раза`,
            });
          }
          seen.add(id);
          if (!this.scenes.has(id) && !this.issues.some((i) => i.id === id && i.kind === 'parse_error')) {
            this.issues.push({
              kind: 'missing_scene_file',
              id,
              path: scenePath(id),
              message: `В структуре есть сцена ${id}, но файла нет`,
            });
          }
        }
      }
    }
    for (const id of this.scenes.keys()) {
      if (!seen.has(id)) {
        this.issues.push({
          kind: 'unplaced_scene',
          id,
          path: scenePath(id),
          message: `Сцена ${id} не входит ни в одну главу`,
        });
      }
    }
  }

  // ---------- Структура и порядок ----------

  /** ID сцен в порядке повествования (только существующие, без повторов). */
  sceneOrder(): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const vol of this.meta.volumes) {
      for (const ch of vol.chapters) {
        for (const id of ch.scenes) {
          if (!seen.has(id) && this.scenes.has(id)) {
            seen.add(id);
            out.push(id);
          }
        }
      }
    }
    return out;
  }

  /** Сцены, у которых есть файл, но нет места в структуре. */
  unplacedScenes(): string[] {
    const placed = new Set(this.meta.volumes.flatMap((v) => v.chapters.flatMap((c) => c.scenes)));
    return [...this.scenes.keys()].filter((id) => !placed.has(id)).sort();
  }

  scenePosition(sceneId: string): ScenePosition | undefined {
    let order = 0;
    for (const vol of this.meta.volumes) {
      for (const ch of vol.chapters) {
        for (let index = 0; index < ch.scenes.length; index++) {
          const id = ch.scenes[index]!;
          if (!this.scenes.has(id)) continue;
          if (id === sceneId) return { volumeId: vol.id, chapterId: ch.id, index, order };
          order++;
        }
      }
    }
    return undefined;
  }

  findChapter(chapterId: string): { volume: VolumeNode; chapter: ChapterNode } | undefined {
    for (const volume of this.meta.volumes) {
      const chapter = volume.chapters.find((c) => c.id === chapterId);
      if (chapter) return { volume, chapter };
    }
    return undefined;
  }

  async createVolume(title: string, position?: number): Promise<VolumeNode> {
    const vol: VolumeNode = { id: this.freshId('volume'), title, chapters: [] };
    insertAt(this.meta.volumes, vol, position);
    await this.saveMeta();
    return vol;
  }

  async createChapter(volumeId: string, title: string, position?: number): Promise<ChapterNode> {
    const vol = this.meta.volumes.find((v) => v.id === volumeId);
    if (!vol) throw new ProjectError(`Том ${volumeId} не найден`);
    const ch: ChapterNode = { id: this.freshId('chapter'), title, scenes: [] };
    insertAt(vol.chapters, ch, position);
    await this.saveMeta();
    return ch;
  }

  async createScene(
    chapterId: string,
    init: Partial<Omit<Scene, 'id'>> & { title: string },
    position?: number,
  ): Promise<Scene> {
    const loc = this.findChapter(chapterId);
    if (!loc) throw new ProjectError(`Глава ${chapterId} не найдена`);
    const scene: Scene = {
      status: 'idea',
      characters: [],
      arcs: [],
      extra: {},
      text: '',
      ...init,
      id: this.freshId('scene'),
    };
    // Сначала файл, потом ссылка в структуре: так в project.json не появится «висячий» ID.
    await this.saveScene(scene, { snapshot: 'never' });
    insertAt(loc.chapter.scenes, scene.id, position);
    await this.saveMeta();
    return scene;
  }

  /** Переносит сцену в главу `chapterId` на позицию `position` (по умолчанию — в конец). */
  async moveScene(sceneId: string, chapterId: string, position?: number): Promise<void> {
    if (!this.scenes.has(sceneId)) throw new ProjectError(`Сцена ${sceneId} не найдена`);
    const target = this.findChapter(chapterId);
    if (!target) throw new ProjectError(`Глава ${chapterId} не найдена`);
    for (const vol of this.meta.volumes) {
      for (const ch of vol.chapters) ch.scenes = ch.scenes.filter((id) => id !== sceneId);
    }
    insertAt(target.chapter.scenes, sceneId, position);
    this.issues = this.issues.filter((i) => !(i.kind === 'unplaced_scene' && i.id === sceneId));
    await this.saveMeta();
  }

  /** Переносит главу в том `volumeId` на позицию `position` (по умолчанию — в конец). */
  async moveChapter(chapterId: string, volumeId: string, position?: number): Promise<void> {
    const loc = this.findChapter(chapterId);
    if (!loc) throw new ProjectError(`Глава ${chapterId} не найдена`);
    const target = this.meta.volumes.find((v) => v.id === volumeId);
    if (!target) throw new ProjectError(`Том ${volumeId} не найден`);
    loc.volume.chapters = loc.volume.chapters.filter((c) => c.id !== chapterId);
    insertAt(target.chapters, loc.chapter, position);
    await this.saveMeta();
  }

  /** Переносит том на позицию `position`. */
  async moveVolume(volumeId: string, position: number): Promise<void> {
    const vol = this.meta.volumes.find((v) => v.id === volumeId);
    if (!vol) throw new ProjectError(`Том ${volumeId} не найден`);
    this.meta.volumes = this.meta.volumes.filter((v) => v.id !== volumeId);
    insertAt(this.meta.volumes, vol, position);
    await this.saveMeta();
  }

  async renameVolume(volumeId: string, title: string): Promise<void> {
    const vol = this.meta.volumes.find((v) => v.id === volumeId);
    if (!vol) throw new ProjectError(`Том ${volumeId} не найден`);
    vol.title = title;
    await this.saveMeta();
  }

  async renameChapter(chapterId: string, title: string): Promise<void> {
    const loc = this.findChapter(chapterId);
    if (!loc) throw new ProjectError(`Глава ${chapterId} не найдена`);
    loc.chapter.title = title;
    await this.saveMeta();
  }

  /** Короткий пересказ тома или главы; пустая строка или `null` убирает его из project.json. */
  async setSynopsis(kind: 'volume' | 'chapter', id: string, synopsis: string | null): Promise<void> {
    const node =
      kind === 'volume' ? this.meta.volumes.find((v) => v.id === id) : this.findChapter(id)?.chapter;
    if (!node)
      throw new ProjectError(
        `${kind === 'volume' ? 'Том' : 'Глава'} ${id} не найден${kind === 'volume' ? '' : 'а'}`,
      );
    const text = synopsis?.trim();
    if (text) node.synopsis = text;
    else delete node.synopsis;
    await this.saveMeta();
  }

  // ---------- Кадры сцены ----------

  /** Новый ID кадра, которого ещё нет в сцене. */
  newShotId(scene: Pick<Scene, 'shots'>): string {
    for (;;) {
      const id = newId('shot', 6);
      if (!scene.shots?.some((s) => s.id === id)) return id;
    }
  }

  private requireScene(sceneId: string): Scene {
    const scene = this.getScene(sceneId);
    if (!scene) throw new ProjectError(`Сцена ${sceneId} не найдена`);
    return scene;
  }

  private requireShot(scene: Scene, shotId: string): Shot {
    const shot = scene.shots?.find((s) => s.id === shotId);
    if (!shot) throw new ProjectError(`Кадр ${shotId} не найден в сцене ${scene.id}`);
    return shot;
  }

  /** Добавляет кадры в сцену (по умолчанию в конец). Возвращает новые кадры с ID. */
  async addShots(sceneId: string, shots: Omit<Shot, 'id'>[], position?: number): Promise<Shot[]> {
    const scene = structuredClone(this.requireScene(sceneId));
    const list = scene.shots ?? [];
    const added: Shot[] = [];
    for (const init of shots) {
      const shot: Shot = { ...init, id: this.newShotId({ shots: [...list, ...added] }) };
      added.push(shot);
    }
    const at = position === undefined ? list.length : Math.max(0, Math.min(position, list.length));
    list.splice(at, 0, ...added);
    await this.saveScene({ ...scene, shots: list });
    return added;
  }

  /** Меняет название или описание кадра (`null` или пустая строка убирает поле). */
  async updateShot(
    sceneId: string,
    shotId: string,
    patch: { title?: string | null; description?: string | null },
  ): Promise<void> {
    const scene = structuredClone(this.requireScene(sceneId));
    const shot = this.requireShot(scene, shotId);
    for (const key of ['title', 'description'] as const) {
      const v = patch[key];
      if (v === undefined) continue;
      if (v === null || !v.trim()) delete shot[key];
      else shot[key] = v;
    }
    await this.saveScene(scene);
  }

  /** Переносит кадр на позицию внутри сцены. */
  async moveShot(sceneId: string, shotId: string, position: number): Promise<void> {
    const scene = structuredClone(this.requireScene(sceneId));
    const shot = this.requireShot(scene, shotId);
    const rest = scene.shots!.filter((s) => s.id !== shotId);
    rest.splice(Math.max(0, Math.min(position, rest.length)), 0, shot);
    await this.saveScene({ ...scene, shots: rest });
  }

  /** Убирает кадр; его картинка уходит в корзину, если на неё больше никто не ссылается. */
  async removeShot(sceneId: string, shotId: string): Promise<void> {
    const scene = structuredClone(this.requireScene(sceneId));
    const shot = this.requireShot(scene, shotId);
    const rest = scene.shots!.filter((s) => s.id !== shotId);
    await this.saveScene({ ...scene, shots: rest.length ? rest : undefined });
    await this.trashAsset(shot.image);
  }

  /** Ставит картинку кадра (прежняя — в корзину). Возвращает путь нового файла. */
  async setShotImage(sceneId: string, shotId: string, bytes: Uint8Array): Promise<string> {
    const scene = structuredClone(this.requireScene(sceneId));
    const shot = this.requireShot(scene, shotId);
    const path = await this.writeImage(SHOT_ASSETS_DIR, `${sceneId}-${shotId}`, bytes);
    const old = shot.image;
    shot.image = path;
    await this.saveScene(scene);
    await this.trashAsset(old);
    return path;
  }

  /** Убирает картинку кадра (файл — в корзину). */
  async clearShotImage(sceneId: string, shotId: string): Promise<void> {
    const scene = structuredClone(this.requireScene(sceneId));
    const shot = this.requireShot(scene, shotId);
    const old = shot.image;
    if (!old) return;
    delete shot.image;
    await this.saveScene(scene);
    await this.trashAsset(old);
  }

  // ---------- Настройки проекта ----------

  /** Название, цель по словам, шаблон структуры. `null` убирает поле из project.json. */
  async updateMeta(patch: {
    title?: string;
    wordTarget?: number | null;
    structureTemplate?: string | null;
    /** Автор книги для метаданных экспорта (FB2, EPUB). */
    author?: string | null;
    /** Язык текста книги (`ru`, `en`): правила письма, типографика, экспорт. */
    language?: string;
  }): Promise<void> {
    if (patch.author === null || (patch.author !== undefined && !patch.author.trim())) {
      delete this.meta.settings.author;
    } else if (patch.author !== undefined) this.meta.settings.author = patch.author.trim();
    if (patch.language !== undefined) {
      const lang = patch.language.trim().toLowerCase();
      if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(lang)) throw new ProjectError('Неверный код языка');
      this.meta.settings.language = lang;
    }
    if (patch.title !== undefined) {
      const title = patch.title.trim();
      if (!title) throw new ProjectError('Название проекта не может быть пустым');
      this.meta.title = title;
    }
    if (patch.wordTarget === null) delete this.meta.wordTarget;
    else if (patch.wordTarget !== undefined) {
      if (!Number.isInteger(patch.wordTarget) || patch.wordTarget <= 0) {
        throw new ProjectError('Цель по словам — целое число больше нуля');
      }
      this.meta.wordTarget = patch.wordTarget;
    }
    if (patch.structureTemplate === null) delete this.meta.structureTemplate;
    else if (patch.structureTemplate !== undefined) this.meta.structureTemplate = patch.structureTemplate;
    await this.saveMeta();
  }

  // ---------- Арки ----------

  /** Новая арка. Цвет по умолчанию — следующий из палитры, чтобы строки сетки различались. */
  async createArc(name: string, color?: string): Promise<Arc> {
    const arc: Arc = {
      id: this.freshId('arc'),
      name,
      color: color ?? ARC_COLORS[this.meta.arcs.length % ARC_COLORS.length]!,
    };
    this.meta.arcs.push(arc);
    await this.saveMeta();
    return arc;
  }

  async updateArc(arcId: string, patch: { name?: string; color?: string }): Promise<void> {
    const arc = this.meta.arcs.find((a) => a.id === arcId);
    if (!arc) throw new ProjectError(`Арка ${arcId} не найдена`);
    if (patch.name !== undefined) arc.name = patch.name;
    if (patch.color !== undefined) arc.color = patch.color;
    await this.saveMeta();
  }

  async moveArc(arcId: string, position: number): Promise<void> {
    const arc = this.meta.arcs.find((a) => a.id === arcId);
    if (!arc) throw new ProjectError(`Арка ${arcId} не найдена`);
    this.meta.arcs = this.meta.arcs.filter((a) => a.id !== arcId);
    insertAt(this.meta.arcs, arc, position);
    await this.saveMeta();
  }

  /**
   * Удаляет сцену: убирает её из структуры, а файл переносит в `.pero/trash/scenes/`.
   * История версий остаётся в `.pero/history/`, так что сцену можно вернуть вручную.
   */
  async deleteScene(sceneId: string): Promise<void> {
    for (const vol of this.meta.volumes) {
      for (const ch of vol.chapters) ch.scenes = ch.scenes.filter((id) => id !== sceneId);
    }
    await this.trashScene(sceneId);
    await this.saveMeta();
  }

  /** Удаляет главу вместе со сценами (файлы сцен — в корзину). */
  async deleteChapter(chapterId: string): Promise<void> {
    const loc = this.findChapter(chapterId);
    if (!loc) throw new ProjectError(`Глава ${chapterId} не найдена`);
    for (const id of loc.chapter.scenes) await this.trashScene(id);
    loc.volume.chapters = loc.volume.chapters.filter((c) => c.id !== chapterId);
    await this.saveMeta();
  }

  /** Удаляет том вместе с главами и сценами (файлы сцен — в корзину). */
  async deleteVolume(volumeId: string): Promise<void> {
    const vol = this.meta.volumes.find((v) => v.id === volumeId);
    if (!vol) throw new ProjectError(`Том ${volumeId} не найден`);
    for (const ch of vol.chapters) for (const id of ch.scenes) await this.trashScene(id);
    this.meta.volumes = this.meta.volumes.filter((v) => v.id !== volumeId);
    await this.saveMeta();
  }

  private async trashScene(sceneId: string): Promise<void> {
    const path = scenePath(sceneId);
    await this.serial(path, async () => {
      if (await this.fs.exists(path)) {
        await writeAtomic(this.fs, `${TRASH_DIR}/${path}`, await this.fs.readText(path));
        await this.fs.remove(path);
      }
      this.scenes.delete(sceneId);
      this.words.delete(sceneId);
      this.files.delete(path);
    });
    this.issues = this.issues.filter((i) => i.id !== sceneId);
  }

  // ---------- Сцены ----------

  getScene(id: string): Scene | undefined {
    return this.scenes.get(id);
  }

  wordCount(sceneId: string): number {
    return this.words.get(sceneId) ?? 0;
  }

  totalWords(): number {
    let sum = 0;
    for (const id of this.sceneOrder()) sum += this.wordCount(id);
    return sum;
  }

  /**
   * Записывает сцену. Перед записью, меняющей текст, сохраняет снапшот прежней версии файла.
   * Неизвестные поля frontmatter, комментарии и порядок ключей сохраняются.
   */
  async saveScene(scene: Scene, opts: SaveSceneOptions = {}): Promise<SaveResult> {
    if (!isValidId(scene.id)) throw new ProjectError(`Недопустимый ID сцены: ${scene.id}`);
    const path = scenePath(scene.id);
    return this.serial(path, async () => {
      const prev = this.files.get(path);
      const next = serializeMd(sceneToMeta(scene, prev?.meta), scene.text, prev);
      const onDisk = (await this.fs.exists(path)) ? await this.fs.readText(path) : undefined;
      if (opts.checkConflict && onDisk !== undefined && prev && onDisk !== prev.raw && onDisk !== next) {
        throw new SceneConflictError(scene.id, onDisk);
      }

      const result: SaveResult = { written: false };
      if (onDisk !== next) {
        const mode = opts.snapshot ?? 'auto';
        // Пустой прежний текст (только что созданная сцена) хранить незачем.
        const prevBody = onDisk === undefined ? '' : bodyOf(onDisk);
        if (onDisk !== undefined && mode !== 'never' && prevBody !== scene.text && prevBody.trim() !== '') {
          const snapOpts: SnapshotOptions = {
            minIntervalMs: mode === 'always' ? 0 : this.snapshotIntervalMs,
          };
          if (opts.now) snapOpts.now = opts.now;
          const name = await createSnapshot(this.fs, scene.id, onDisk, snapOpts);
          if (name) result.snapshot = name;
        }
        await writeAtomic(this.fs, path, next);
        result.written = true;
      }
      this.files.set(path, parseMd(next));
      this.putScene(structuredClone(scene));
      return result;
    });
  }

  /** Перечитывает сцену с диска (например, после внешнего изменения файла). */
  async reloadScene(id: string): Promise<Scene | undefined> {
    const path = scenePath(id);
    if (!(await this.fs.exists(path))) {
      this.scenes.delete(id);
      this.words.delete(id);
      this.files.delete(path);
      return undefined;
    }
    const md = parseMd(await this.fs.readText(path));
    this.files.set(path, md);
    const scene = sceneFromMd(md.meta, md.body, id);
    scene.id = id;
    this.putScene(scene);
    return scene;
  }

  /** Содержимое файла сцены, каким его последний раз видел проект (для сравнения с диском). */
  lastKnownRaw(path: string): string | undefined {
    return path === PROJECT_FILE ? this.projectRaw : this.files.get(path)?.raw;
  }

  /**
   * Перечитывает один файл проекта, изменённый снаружи (Claude, другой редактор, синхронизация).
   * Свои записи узнаёт по содержимому и пропускает. Поддерживаются project.json и файлы
   * scenes/, characters/, world/, notes/; остальное — `ignored`.
   */
  async reloadPath(path: string): Promise<ReloadResult> {
    let rel: string;
    try {
      rel = normalizeRelPath(path);
    } catch {
      return 'ignored';
    }
    if (rel === PROJECT_FILE) {
      if (!(await this.fs.exists(rel))) return 'ignored';
      const raw = await this.fs.readText(rel);
      if (raw === this.projectRaw) return 'unchanged';
      try {
        this.meta = normalizeMeta(JSON.parse(raw));
      } catch {
        return 'ignored'; // файл дописывается или повреждён — оставляем прежнюю структуру
      }
      this.projectRaw = raw;
      this.revalidate();
      return 'changed';
    }
    const m = /^(scenes|characters|world|notes)\/([^/]+)\.md$/.exec(rel);
    if (!m || !isValidId(m[2])) return 'ignored';
    const kind = m[1] as Kind;
    const id = m[2]!;
    const maps: Record<Kind, Map<string, unknown>> = {
      scenes: this.scenes,
      characters: this.characters,
      world: this.world,
      notes: this.notes,
    };
    if (!(await this.fs.exists(rel))) {
      if (!maps[kind].has(id)) return 'ignored';
      maps[kind].delete(id);
      if (kind === 'scenes') this.words.delete(id);
      this.files.delete(rel);
      this.revalidate();
      return 'removed';
    }
    const raw = await this.fs.readText(rel);
    if (raw === this.files.get(rel)?.raw) return 'unchanged';
    let md: MdFile;
    try {
      md = parseMd(raw);
    } catch {
      return 'ignored';
    }
    this.files.set(rel, md);
    if (kind === 'scenes') this.putScene({ ...sceneFromMd(md.meta, md.body, id), id });
    else if (kind === 'characters') this.characters.set(id, { ...characterFromMd(md.meta, md.body, id), id });
    else if (kind === 'world') this.world.set(id, { ...worldFromMd(md.meta, md.body, id), id });
    else this.notes.set(id, { ...noteFromMd(md.meta, md.body, id), id });
    if (kind === 'scenes') this.revalidate();
    return 'changed';
  }

  /** Пересчитывает проблемы структуры (ошибки разбора файлов сохраняются). */
  private revalidate(): void {
    this.issues = this.issues.filter(
      (i) => (i.kind === 'parse_error' || i.kind === 'id_mismatch') && (!i.id || !this.scenes.has(i.id)),
    );
    this.validateStructure();
  }

  // ---------- Снапшоты ----------

  listSnapshots(sceneId: string): Promise<SnapshotInfo[]> {
    return listSnapshots(this.fs, sceneId);
  }

  readSnapshot(sceneId: string, name: string): Promise<string> {
    return readSnapshot(this.fs, sceneId, name);
  }

  /** Текст сцены из снапшота (без frontmatter). */
  async readSnapshotText(sceneId: string, name: string): Promise<string> {
    return bodyOf(await this.readSnapshot(sceneId, name));
  }

  /**
   * Восстанавливает текст сцены из снапшота. Метаданные остаются текущими.
   * Текущая версия перед этим тоже сохраняется снапшотом, так что восстановление обратимо.
   */
  async restoreSnapshot(sceneId: string, name: string, now?: Date): Promise<SaveResult> {
    const scene = this.scenes.get(sceneId);
    if (!scene) throw new ProjectError(`Сцена ${sceneId} не найдена`);
    const text = await this.readSnapshotText(sceneId, name);
    const opts: SaveSceneOptions = { snapshot: 'always' };
    if (now) opts.now = now;
    return this.saveScene({ ...scene, text }, opts);
  }

  /**
   * Сохраняет текущую версию сцены с диска как снапшот прямо сейчас (кнопка «Сохранить версию»).
   * Возвращает имя или `undefined`, если такая версия уже последняя в истории.
   */
  async snapshotNow(sceneId: string, now?: Date): Promise<string | undefined> {
    const path = scenePath(sceneId);
    return this.serial(path, async () => {
      if (!(await this.fs.exists(path))) throw new ProjectError(`Сцена ${sceneId} не найдена`);
      const opts: SnapshotOptions = { minIntervalMs: 0 };
      if (now) opts.now = now;
      return createSnapshot(this.fs, sceneId, await this.fs.readText(path), opts);
    });
  }

  // ---------- Персонажи, мир, заметки ----------

  async saveCharacter(c: Character): Promise<SaveResult> {
    return this.saveSimple(
      'characters',
      c.id,
      (prev) => serializeMd(characterToMeta(c, prev?.meta), c.notes, prev),
      () => this.characters.set(c.id, structuredClone(c)),
    );
  }

  async saveWorldEntry(w: WorldEntry): Promise<SaveResult> {
    return this.saveSimple(
      'world',
      w.id,
      (prev) => serializeMd(worldToMeta(w, prev?.meta), w.notes, prev),
      () => this.world.set(w.id, structuredClone(w)),
    );
  }

  async saveNote(n: Note): Promise<SaveResult> {
    return this.saveSimple(
      'notes',
      n.id,
      (prev) => serializeMd(noteToMeta(n, prev?.meta), n.text, prev),
      () => this.notes.set(n.id, structuredClone(n)),
    );
  }

  newCharacter(name: string): Character {
    return { id: this.freshId('character'), name, aliases: [], relationships: [], extra: {}, notes: '' };
  }

  newWorldEntry(name: string, type: WorldEntry['type']): WorldEntry {
    return { id: this.freshId('world'), name, type, aliases: [], characters: [], extra: {}, notes: '' };
  }

  // ---------- Изображения ----------

  /** Читает изображение проекта (только из `assets/`). */
  async readAsset(path: string): Promise<Uint8Array> {
    if (!isAssetPath(path)) throw new ProjectError(`Недопустимый путь к изображению: ${String(path)}`);
    if (!this.fs.readBytes) throw new ProjectError('Файловый адаптер не умеет читать изображения');
    return this.fs.readBytes(path);
  }

  /** Записывает портрет или изображение в полный рост; прежний файл уходит в корзину. */
  async setCharacterImage(id: string, kind: CharacterImageKind, bytes: Uint8Array): Promise<Character> {
    const c = this.characters.get(id);
    if (!c) throw new ProjectError(`Персонаж ${id} не найден`);
    const path = await this.writeImage(
      CHARACTER_ASSETS_DIR,
      `${id}-${kind === 'portrait' ? 'portrait' : 'full'}`,
      bytes,
    );
    const old = c[kind];
    const next: Character = { ...structuredClone(c), [kind]: path };
    await this.saveCharacter(next);
    await this.trashAsset(old);
    return next;
  }

  /** Убирает изображение персонажа (файл — в корзину `.pero/trash`). */
  async clearCharacterImage(id: string, kind: CharacterImageKind): Promise<Character> {
    const c = this.characters.get(id);
    if (!c) throw new ProjectError(`Персонаж ${id} не найден`);
    const old = c[kind];
    if (!old) return c;
    const next: Character = structuredClone(c);
    delete next[kind];
    await this.saveCharacter(next);
    await this.trashAsset(old);
    return next;
  }

  /** Добавляет изображение к сцене (в конец списка). Возвращает путь нового файла. */
  async addSceneImage(sceneId: string, bytes: Uint8Array): Promise<string> {
    const scene = this.getScene(sceneId);
    if (!scene) throw new ProjectError(`Сцена ${sceneId} не найдена`);
    const path = await this.writeImage(SCENE_ASSETS_DIR, sceneId, bytes);
    await this.saveScene({ ...structuredClone(scene), images: [...(scene.images ?? []), path] });
    return path;
  }

  /** Убирает изображение из сцены (файл — в корзину `.pero/trash`, если на него больше никто не ссылается). */
  async removeSceneImage(sceneId: string, path: string): Promise<void> {
    const scene = this.getScene(sceneId);
    if (!scene) throw new ProjectError(`Сцена ${sceneId} не найдена`);
    if (!scene.images?.includes(path)) return;
    await this.saveScene({ ...structuredClone(scene), images: scene.images.filter((p) => p !== path) });
    await this.trashAsset(path);
  }

  /**
   * Переносит изображение в корзину, если на него больше никто не ссылается
   * (например, после того как приложение убрало его из открытой сцены и сохранило её).
   */
  async trashUnusedAsset(path: string): Promise<void> {
    await this.trashAsset(path);
  }

  // ---------- Карты ----------

  /** Карты проекта (повреждённые записи в project.json пропускаются). */
  get maps(): WorldMap[] {
    const raw = this.meta.maps;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (m): m is WorldMap =>
        typeof m === 'object' && m !== null && isValidId(m.id) && typeof m.image === 'string',
    );
  }

  getMap(id: string): WorldMap | undefined {
    return this.maps.find((m) => m.id === id);
  }

  /** Карты, на которых отмечена запись мира. */
  mapsWithPin(worldId: string): WorldMap[] {
    return this.maps.filter((m) => m.pins.some((p) => p.worldId === worldId));
  }

  /** Карта, изображающая место (например, план школы для записи «Школа»). */
  mapOfPlace(worldId: string): WorldMap | undefined {
    return this.maps.find((m) => m.placeId === worldId);
  }

  async createMap(name: string, bytes: Uint8Array): Promise<WorldMap> {
    const id = this.freshId('map');
    const image = await this.writeImage(MAP_ASSETS_DIR, id, bytes);
    const map: WorldMap = { id, name: name.trim() || id, image, pins: [] };
    if (!Array.isArray(this.meta.maps)) this.meta.maps = [];
    this.meta.maps.push(map);
    await this.saveMeta();
    return map;
  }

  async updateMap(id: string, patch: { name?: string; placeId?: string | null }): Promise<void> {
    const map = this.requireMap(id);
    if (patch.name !== undefined) map.name = patch.name;
    if (patch.placeId === null) delete map.placeId;
    else if (patch.placeId !== undefined) {
      if (!this.world.has(patch.placeId)) throw new ProjectError(`Запись мира ${patch.placeId} не найдена`);
      map.placeId = patch.placeId;
    }
    await this.saveMeta();
  }

  /** Заменяет изображение карты; метки остаются на тех же долях ширины и высоты. */
  async replaceMapImage(id: string, bytes: Uint8Array): Promise<void> {
    const map = this.requireMap(id);
    const old = map.image;
    map.image = await this.writeImage(MAP_ASSETS_DIR, id, bytes);
    await this.saveMeta();
    await this.trashAsset(old);
  }

  /** Ставит или переносит метку записи мира; x и y — доли ширины и высоты изображения. */
  async setMapPin(mapId: string, worldId: string, x: number, y: number): Promise<void> {
    const map = this.requireMap(mapId);
    if (!this.world.has(worldId)) throw new ProjectError(`Запись мира ${worldId} не найдена`);
    const pin = { worldId, x: clampUnit(x), y: clampUnit(y) };
    const i = map.pins.findIndex((p) => p.worldId === worldId);
    if (i >= 0) map.pins[i] = { ...map.pins[i], ...pin };
    else map.pins.push(pin);
    await this.saveMeta();
  }

  async removeMapPin(mapId: string, worldId: string): Promise<void> {
    const map = this.requireMap(mapId);
    map.pins = map.pins.filter((p) => p.worldId !== worldId);
    await this.saveMeta();
  }

  /** Удаляет карту из проекта; изображение уходит в корзину. */
  async deleteMap(id: string): Promise<void> {
    const map = this.requireMap(id);
    this.meta.maps = (this.meta.maps ?? []).filter((m) => m !== map);
    await this.saveMeta();
    await this.trashAsset(map.image);
  }

  // ---------- project.json ----------

  /** Записывает project.json, если он изменился. Неизвестные поля сохраняются. */
  async saveMeta(): Promise<SaveResult> {
    return this.serial(PROJECT_FILE, async () => {
      if (this.projectRaw !== undefined && deepEqual(JSON.parse(this.projectRaw), this.meta)) {
        return { written: false };
      }
      const next = `${JSON.stringify(this.meta, null, 2)}\n`;
      await writeAtomic(this.fs, PROJECT_FILE, next);
      this.projectRaw = next;
      return { written: true };
    });
  }

  // ---------- Внутреннее ----------

  private putScene(scene: Scene): void {
    this.scenes.set(scene.id, scene);
    this.words.set(scene.id, countWords(scene.text));
  }

  private async saveSimple(
    kind: Exclude<Kind, 'scenes'>,
    id: string,
    build: (prev: MdFile | undefined) => string,
    commit: () => void,
  ): Promise<SaveResult> {
    if (!isValidId(id)) throw new ProjectError(`Недопустимый ID: ${id}`);
    const path = `${DIRS[kind]}/${id}.md`;
    return this.serial(path, async () => {
      const prev = this.files.get(path);
      const next = build(prev);
      const onDisk = (await this.fs.exists(path)) ? await this.fs.readText(path) : undefined;
      const written = onDisk !== next;
      if (written) await writeAtomic(this.fs, path, next);
      this.files.set(path, parseMd(next));
      commit();
      return { written };
    });
  }

  private requireMap(id: string): WorldMap {
    const map = this.getMap(id);
    if (!map) throw new ProjectError(`Карта ${id} не найдена`);
    return map;
  }

  /** Пишет изображение в `dir` под новым именем (старое имя не переиспользуется — кэш не мешает). */
  private async writeImage(dir: string, base: string, bytes: Uint8Array): Promise<string> {
    const ext = checkImage(bytes);
    if (!this.fs.writeBytes) throw new ProjectError('Файловый адаптер не умеет записывать изображения');
    await this.fs.mkdir(dir);
    const path = `${dir}/${base}-${newId('map', 6).slice(2)}.${ext}`;
    const tmp = `${path}.tmp`;
    await this.fs.writeBytes(tmp, bytes);
    try {
      await this.fs.rename(tmp, path);
    } catch (e) {
      await this.fs.remove(tmp).catch(() => undefined);
      throw e;
    }
    return path;
  }

  /** Переносит изображение в корзину, если на него больше никто не ссылается. */
  private async trashAsset(path: string | undefined): Promise<void> {
    if (!isAssetPath(path)) return;
    const used =
      [...this.characters.values()].some((c) => c.portrait === path || c.fullBody === path) ||
      this.maps.some((m) => m.image === path) ||
      [...this.scenes.values()].some(
        (s) => s.images?.includes(path) || s.shots?.some((sh) => sh.image === path),
      );
    if (used || !(await this.fs.exists(path))) return;
    await this.fs.mkdir(TRASH_DIR);
    await this.fs.rename(path, `${TRASH_DIR}/${path.slice(path.lastIndexOf('/') + 1)}`);
  }

  private freshId(kind: Parameters<typeof newId>[0]): string {
    const taken = (id: string): boolean => {
      switch (kind) {
        case 'scene':
          return this.scenes.has(id);
        case 'character':
          return this.characters.has(id);
        case 'world':
          return this.world.has(id);
        case 'note':
          return this.notes.has(id);
        case 'volume':
          return this.meta.volumes.some((v) => v.id === id);
        case 'chapter':
          return this.findChapter(id) !== undefined;
        case 'arc':
          return this.meta.arcs.some((a) => a.id === id);
        case 'map':
          return this.maps.some((m) => m.id === id);
        default:
          return false;
      }
    };
    let id = newId(kind);
    while (taken(id)) id = newId(kind);
    return id;
  }

  /** Записи в один файл выполняются строго по очереди. */
  private serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(key) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    this.queues.set(
      key,
      run.catch(() => undefined),
    );
    return run;
  }
}

export function scenePath(id: string): string {
  return `${DIRS.scenes}/${id}.md`;
}

function bodyOf(content: string): string {
  try {
    return parseMd(content).body;
  } catch {
    return content;
  }
}

function insertAt<T>(arr: T[], item: T, position?: number): void {
  if (position === undefined || position >= arr.length) arr.push(item);
  else arr.splice(Math.max(0, position), 0, item);
}

/** Приводит project.json к ожидаемой форме, не трогая неизвестные поля. */
function normalizeMeta(raw: unknown): ProjectMeta {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new ProjectError('project.json должен содержать объект');
  }
  const m = raw as Record<string, unknown>;
  const meta = m as ProjectMeta;
  if (typeof m.version !== 'number') meta.version = 1;
  if (typeof m.title !== 'string') meta.title = '';
  if (!Array.isArray(m.volumes)) meta.volumes = [];
  if (!Array.isArray(m.arcs)) meta.arcs = [];
  if (typeof m.settings !== 'object' || m.settings === null) meta.settings = { language: 'ru' };
  if (Array.isArray(m.maps)) {
    for (const map of m.maps as unknown[]) {
      if (typeof map !== 'object' || map === null) continue;
      const mm = map as Record<string, unknown>;
      if (!Array.isArray(mm.pins)) mm.pins = [];
      mm.pins = (mm.pins as unknown[]).filter(
        (p) =>
          typeof p === 'object' &&
          p !== null &&
          typeof (p as Record<string, unknown>).worldId === 'string' &&
          Number.isFinite((p as Record<string, unknown>).x) &&
          Number.isFinite((p as Record<string, unknown>).y),
      );
      if (typeof mm.name !== 'string') mm.name = String(mm.id ?? '');
    }
  }
  for (const vol of meta.volumes) {
    if (!Array.isArray(vol.chapters)) vol.chapters = [];
    for (const ch of vol.chapters) if (!Array.isArray(ch.scenes)) ch.scenes = [];
  }
  return meta;
}
