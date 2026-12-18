/** Модель проекта «Перо». Источник истины — файлы на диске (SPEC, раздел 3). */

export const SCENE_STATUSES = ['idea', 'outline', 'draft', 'revised', 'final'] as const;
export type SceneStatus = (typeof SCENE_STATUSES)[number];

/** Вид исхода сцены: «да», «да, но», «нет», «нет, и» (циклы «попытка — неудача»). */
export const SCENE_OUTCOMES = ['yes', 'yesBut', 'no', 'noAnd'] as const;
export type SceneOutcome = (typeof SCENE_OUTCOMES)[number];

export const CHARACTER_ROLES = ['protagonist', 'antagonist', 'main', 'secondary', 'episodic'] as const;
export type CharacterRole = (typeof CHARACTER_ROLES)[number];

export const WORLD_TYPES = ['place', 'item', 'organization', 'term', 'event'] as const;
export type WorldType = (typeof WORLD_TYPES)[number];

/** Поля, которых нет в модели, но которые были в файле: сохраняются при записи как есть. */
export type Extra = Record<string, unknown>;

export interface ChapterNode {
  id: string;
  title: string;
  /** Короткий пересказ главы. */
  synopsis?: string;
  scenes: string[];
  [key: string]: unknown;
}

export interface VolumeNode {
  id: string;
  title: string;
  /** Короткий пересказ тома. */
  synopsis?: string;
  chapters: ChapterNode[];
  [key: string]: unknown;
}

export interface Arc {
  id: string;
  name: string;
  color?: string;
  [key: string]: unknown;
}

export interface ProjectSettings {
  language: string;
  rules?: Record<string, unknown>;
  [key: string]: unknown;
}

/** Содержимое project.json. Индексная сигнатура хранит неизвестные поля. */
export interface ProjectMeta {
  version: number;
  title: string;
  wordTarget?: number;
  structureTemplate?: string;
  volumes: VolumeNode[];
  arcs: Arc[];
  /** Карты мест: изображение и метки записей мира. */
  maps?: WorldMap[];
  settings: ProjectSettings;
  [key: string]: unknown;
}

export interface Scene {
  id: string;
  title: string;
  status: SceneStatus;
  pov?: string;
  characters: string[];
  place?: string;
  arcs: string[];
  storyDate?: string;
  beat?: string;
  goal?: string;
  conflict?: string;
  outcome?: string;
  /** Вид исхода: да / да, но / нет / нет, и. Пояснение — в `outcome`. */
  outcomeType?: SceneOutcome;
  synopsis?: string;
  /** Плановый объём в словах (для ленты рукописи, пока сцена пуста). */
  plannedWords?: number;
  /** Изображения сцены (обстановка, комнаты, предметы): пути внутри `assets/scenes/`. */
  images?: string[];
  /** Кадры сцены (раскадровка): что в кадре и, по желанию, картинка. */
  shots?: Shot[];
  extra: Extra;
  text: string;
}

/** Кадр сцены — четвёртая ступень структуры: том → глава → сцена → кадр. */
export interface Shot {
  id: string;
  title?: string;
  /** Что в кадре: место, действие, ракурс, свет. */
  description?: string;
  /** Картинка кадра: путь внутри `assets/shots/`. */
  image?: string;
  [key: string]: unknown;
}

export interface Relationship {
  with: string;
  type: string;
  description?: string;
}

export interface Character {
  id: string;
  name: string;
  /** Варианты имени и формы для поиска упоминаний. */
  aliases: string[];
  role?: CharacterRole;
  age?: number;
  born?: string;
  died?: string;
  /** Портрет: путь к изображению внутри проекта (`assets/characters/…`). */
  portrait?: string;
  /** Изображение в полный рост: путь внутри проекта. */
  fullBody?: string;
  appearance?: string;
  speech?: string;
  want?: string;
  need?: string;
  flaw?: string;
  lie?: string;
  fear?: string;
  arcStart?: string;
  arcEnd?: string;
  sensory?: string;
  secrets?: string;
  relationships: Relationship[];
  extra: Extra;
  /** Свободные заметки — тело файла. */
  notes: string;
}

/** Метка на карте: запись мира и её место на изображении (доли ширины и высоты, 0…1). */
export interface MapPin {
  worldId: string;
  x: number;
  y: number;
}

/** Карта мест: изображение в `assets/maps/` и метки записей мира. */
export interface WorldMap {
  id: string;
  name: string;
  /** Путь к изображению внутри проекта. */
  image: string;
  /** Место, которое изображает карта (например, школа на карте мира раскрывается в свою карту). */
  placeId?: string;
  pins: MapPin[];
  [key: string]: unknown;
}

export interface WorldEntry {
  id: string;
  name: string;
  type: WorldType;
  aliases: string[];
  description?: string;
  characters: string[];
  extra: Extra;
  notes: string;
}

export interface Note {
  id: string;
  title: string;
  extra: Extra;
  text: string;
}

/** Положение сцены в структуре. */
export interface ScenePosition {
  volumeId: string;
  chapterId: string;
  /** Индекс внутри главы. */
  index: number;
  /** Сквозной номер в порядке повествования, с 0. */
  order: number;
}

export type ProjectIssueKind =
  'missing_scene_file' | 'unplaced_scene' | 'duplicate_in_structure' | 'id_mismatch' | 'parse_error';

/** Проблемы, найденные при открытии проекта. Проект при этом открывается. */
export interface ProjectIssue {
  kind: ProjectIssueKind;
  path?: string;
  id?: string;
  message: string;
}
