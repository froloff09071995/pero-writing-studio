/**
 * Помощник в приложении: контекст для модели, инструменты и предложения правок.
 *
 * Здесь нет сети: запросы к модели и генерация картинок — в приложении. Ядро только
 * описывает инструменты, выполняет читающие и превращает «пишущие» в предложения,
 * которые автор применяет или отклоняет.
 */
import { buildContext } from '../analysis/context.js';
import { overview } from '../analysis/overview.js';
import { search } from '../analysis/search.js';
import { CHARACTER_IMAGE_KINDS, type CharacterImageKind } from '../io/assets.js';
import { PROJECT_FILE, type Project } from '../io/project.js';
import { type EditInput, createEditProposal, resolveEdits, saveProposal } from '../io/proposals.js';
import {
  CHARACTER_ROLES,
  type Character,
  type CharacterRole,
  SCENE_OUTCOMES,
  type SceneOutcome,
  WORLD_TYPES,
  type WorldEntry,
  type WorldType,
} from '../model/types.js';
import { craftPrompt, craftSection, craftTopics } from './craft.js';

export { type CraftTopic, craftMemo, craftPrompt, craftSection, craftTopics } from './craft.js';

/** На что смотрит автор, когда пишет в чат. */
export type AssistantFocus =
  | { kind: 'project' }
  | { kind: 'scene'; id: string; selection?: string }
  | { kind: 'character'; id: string }
  | { kind: 'world'; id: string }
  | { kind: 'volume'; id: string }
  | { kind: 'chapter'; id: string };

export const CHARACTER_TEXT_FIELDS = [
  'born',
  'died',
  'appearance',
  'speech',
  'want',
  'need',
  'flaw',
  'lie',
  'fear',
  'arcStart',
  'arcEnd',
  'sensory',
  'secrets',
  'notes',
] as const;
export type CharacterTextField = (typeof CHARACTER_TEXT_FIELDS)[number];

export interface CharacterPatch extends Partial<Record<CharacterTextField, string>> {
  name?: string;
  aliases?: string[];
  role?: CharacterRole;
  age?: number;
}

export const WORLD_TEXT_FIELDS = ['description', 'notes'] as const;

export interface WorldPatch {
  name?: string;
  type?: WorldType;
  aliases?: string[];
  description?: string;
  notes?: string;
}

/** Поля сцены по схеме «цель → конфликт → исход» (Суэйн), которые помощник может предложить. */
export const SCENE_META_FIELDS = ['goal', 'conflict', 'outcome'] as const;
export type SceneMetaField = (typeof SCENE_META_FIELDS)[number];
export interface SceneMetaPatch extends Partial<Record<SceneMetaField, string>> {
  outcomeType?: SceneOutcome;
}

/** Чей пересказ: тома, главы или сцены (у сцены это поле «Синопсис»). */
export type SynopsisTarget = 'volume' | 'chapter' | 'scene';

/** Куда добавить новые элементы структуры: в книгу (тома), в том (главы) или в главу (сцены). */
export type StructureParent =
  { kind: 'project' } | { kind: 'volume'; id: string } | { kind: 'chapter'; id: string };

/** Новый том, глава или сцена из предложения; вложенные — главы тома или сцены главы. */
export interface StructureItem {
  title: string;
  synopsis?: string;
  children?: StructureItem[];
}

/** Предложение помощника. Ничего не меняется, пока автор не нажмёт «Применить». */
export type AssistantChange =
  | { kind: 'character'; id?: string; patch: CharacterPatch; reason?: string }
  | { kind: 'world'; id?: string; patch: WorldPatch; reason?: string }
  | { kind: 'image'; characterId: string; image: CharacterImageKind; prompt: string; reason?: string }
  | { kind: 'sceneImage'; sceneId: string; shotId?: string; prompt: string; reason?: string }
  | { kind: 'synopsis'; target: SynopsisTarget; id: string; synopsis: string; reason?: string }
  | { kind: 'structure'; parent: StructureParent; items: StructureItem[]; reason?: string }
  | { kind: 'shots'; sceneId: string; shots: { title?: string; description?: string }[]; reason?: string }
  | { kind: 'sceneMeta'; sceneId: string; patch: SceneMetaPatch; reason?: string }
  | { kind: 'scene'; sceneId: string; edits: { find: string; replace: string }[]; comment?: string };

/** Описание инструмента в виде JSON Schema — его понимают и Claude, и OpenAI-совместимые модели. */
export interface AssistantTool {
  name: string;
  description: string;
  input_schema: { type: 'object'; properties: Record<string, unknown>; required: string[] };
}

const str = (description: string) => ({ type: 'string', description });

const characterFields = {
  type: 'object',
  description: 'Только поля, которые нужно задать или изменить; остальные не передавать',
  properties: {
    name: str('Имя'),
    aliases: { type: 'array', items: { type: 'string' }, description: 'Варианты имени' },
    role: { type: 'string', enum: [...CHARACTER_ROLES] },
    age: { type: 'integer', minimum: 0 },
    born: str('Год или дата рождения'),
    died: str('Год или дата смерти'),
    appearance: str('Внешность'),
    speech: str('Манера речи'),
    want: str('Чего хочет'),
    need: str('Что на самом деле нужно'),
    flaw: str('Изъян'),
    lie: str('Ложь, в которую верит'),
    fear: str('Страх'),
    arcStart: str('Арка: в начале'),
    arcEnd: str('Арка: в конце'),
    sensory: str('Сенсорная подпись: запах, звук, жест'),
    secrets: str('Скрытые истины'),
    notes: str('Свободные заметки (заменяют прежние целиком)'),
  },
};

const worldFields = {
  type: 'object',
  description: 'Только поля, которые нужно задать или изменить',
  properties: {
    name: str('Название'),
    type: { type: 'string', enum: [...WORLD_TYPES] },
    aliases: { type: 'array', items: { type: 'string' } },
    description: str('Описание'),
    notes: str('Заметки (заменяют прежние целиком)'),
  },
};

export const ASSISTANT_TOOLS: AssistantTool[] = [
  {
    name: 'get_overview',
    description:
      'Сводка по книге: объём, сцены по статусам, число персонажей и записей мира, предупреждения.',
    input_schema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'get_character',
    description: 'Карточка персонажа целиком.',
    input_schema: { type: 'object', properties: { id: str('ID персонажа') }, required: ['id'] },
  },
  {
    name: 'get_world_entry',
    description: 'Запись мира целиком (место, предмет, организация, термин, событие).',
    input_schema: { type: 'object', properties: { id: str('ID записи') }, required: ['id'] },
  },
  {
    name: 'read_scene',
    description: 'Метаданные и текст сцены.',
    input_schema: { type: 'object', properties: { id: str('ID сцены') }, required: ['id'] },
  },
  {
    name: 'search',
    description: 'Поиск по тексту сцен, персонажам, миру и заметкам.',
    input_schema: { type: 'object', properties: { query: str('Что искать') }, required: ['query'] },
  },
  {
    name: 'get_craft_guide',
    description:
      'Тема из руководства по ремеслу писателя (лор, сюжет и структура, сцены, персонажи, приёмы, советы известных авторов). ' +
      'topic — номер раздела («2») или подраздела («3.1») из списка тем в инструкции.',
    input_schema: {
      type: 'object',
      properties: { topic: str('Номер темы, например «3.1»') },
      required: ['topic'],
    },
  },
  {
    name: 'get_structure',
    description:
      'Структура книги: тома → главы → сцены с ID, названиями, пересказами (synopsis), статусом, объёмом и числом кадров.',
    input_schema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'propose_synopsis',
    description:
      'Предложить короткий пересказ (2–6 предложений) тома, главы или сцены — по её содержимому: для сцены — по тексту, ' +
      'для главы — по пересказам и текстам её сцен, для тома — по пересказам глав. Автор применит или отклонит.',
    input_schema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['volume', 'chapter', 'scene'] },
        id: str('ID тома, главы или сцены'),
        synopsis: str('Пересказ'),
        reason: str('Коротко: на что опирался'),
      },
      required: ['kind', 'id', 'synopsis'],
    },
  },
  {
    name: 'propose_structure',
    description:
      'Предложить новые тома, главы или сцены по описанию: parentKind project — тома (в children — их главы, в их children — сцены), ' +
      'volume — главы этого тома (в children — сцены), chapter — сцены этой главы. У каждого элемента — название и короткий пересказ. ' +
      'Существующее не меняется: новые элементы добавятся в конец. Автор применит или отклонит.',
    input_schema: {
      type: 'object',
      properties: {
        parentKind: { type: 'string', enum: ['project', 'volume', 'chapter'] },
        parentId: str('ID тома или главы (для project не нужен)'),
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: str('Название'),
              synopsis: str('Короткий пересказ'),
              children: {
                type: 'array',
                items: { type: 'object' },
                description: 'Вложенные элементы того же вида',
              },
            },
            required: ['title'],
          },
        },
        reason: str('Коротко: замысел'),
      },
      required: ['parentKind', 'items'],
    },
  },
  {
    name: 'propose_shots',
    description:
      'Предложить кадры (раскадровку) сцены по её тексту: каждый кадр — короткое название и описание «что в кадре» ' +
      '(место, кто и что делает, ракурс, свет). Кадры добавятся в конец списка сцены. Автор применит или отклонит.',
    input_schema: {
      type: 'object',
      properties: {
        sceneId: str('ID сцены'),
        shots: {
          type: 'array',
          items: {
            type: 'object',
            properties: { title: str('Название кадра'), description: str('Что в кадре') },
          },
        },
        reason: str('Коротко: как разбил сцену'),
      },
      required: ['sceneId', 'shots'],
    },
  },
  {
    name: 'propose_character',
    description:
      'Предложить новые значения полей персонажа (с id) или нового персонажа (без id, нужно name). ' +
      'Автор увидит было/стало и сам применит или отклонит.',
    input_schema: {
      type: 'object',
      properties: {
        id: str('ID существующего персонажа'),
        fields: characterFields,
        reason: str('Коротко: зачем'),
      },
      required: ['fields'],
    },
  },
  {
    name: 'propose_world_entry',
    description:
      'Предложить изменения записи мира (с id) или новую запись (без id, нужны name и type). Автор решит сам.',
    input_schema: {
      type: 'object',
      properties: { id: str('ID существующей записи'), fields: worldFields, reason: str('Коротко: зачем') },
      required: ['fields'],
    },
  },
  {
    name: 'propose_image',
    description:
      'Предложить изображение персонажа: портрет (portrait) или в полный рост (fullBody). Напиши подробный ' +
      'промпт для генератора картинок на английском по карточке персонажа: внешность, возраст, одежда, ' +
      'эпоха, свет, стиль; без текста и подписей на изображении. Автор сам запустит генерацию и решит, ставить ли картинку.',
    input_schema: {
      type: 'object',
      properties: {
        characterId: str('ID персонажа'),
        kind: { type: 'string', enum: [...CHARACTER_IMAGE_KINDS] },
        prompt: str('Промпт на английском'),
        reason: str('Коротко: что получится'),
      },
      required: ['characterId', 'kind', 'prompt'],
    },
  },
  {
    name: 'propose_scene_image',
    description:
      'Предложить изображение к сцене: комната, место действия, обстановка, важный предмет, вид из окна. ' +
      'Напиши подробный промпт для генератора картинок на английском по тексту сцены и описанию места из мира: ' +
      'что в кадре, эпоха, время суток, свет, настроение, стиль; без текста и подписей на изображении; ' +
      'людей — только если автор просит. Автор сам запустит генерацию и решит, прикреплять ли картинку к сцене.',
    input_schema: {
      type: 'object',
      properties: {
        sceneId: str('ID сцены'),
        shotId: str('ID кадра сцены, если картинка — для кадра'),
        prompt: str('Промпт на английском'),
        reason: str('Коротко: что будет на картинке'),
      },
      required: ['sceneId', 'prompt'],
    },
  },
  {
    name: 'propose_scene_meta',
    description:
      'Предложить поля сцены «Цель», «Конфликт» и «Исход» по её тексту (схема Суэйна, руководство 3.1 и 2.8). ' +
      'goal — чего хочет персонаж точки зрения в этой сцене (конкретно, достижимо в сцене); ' +
      'conflict — что или кто ему мешает; outcome — чем кончилось; outcomeType — вид исхода (yesBut и noAnd двигают сюжет лучше, чем просто yes или no). ' +
      'Передавай только поля, которые нужно задать или изменить; каждое — одна-две фразы. Автор применит или отклонит.',
    input_schema: {
      type: 'object',
      properties: {
        sceneId: str('ID сцены'),
        fields: {
          type: 'object',
          description: 'Только поля, которые нужно задать или изменить',
          properties: {
            goal: str('Цель персонажа в сцене'),
            conflict: str('Что мешает'),
            outcome: str('Исход: что произошло, одна-две фразы'),
            outcomeType: {
              type: 'string',
              enum: [...SCENE_OUTCOMES],
              description:
                'Вид исхода: yes — да, цель достигнута; yesBut — да, но (новая проблема); no — нет; noAnd — нет, и стало хуже',
            },
          },
        },
        reason: str('Коротко: на что опирался'),
      },
      required: ['sceneId', 'fields'],
    },
  },
  {
    name: 'propose_scene_edits',
    description:
      'Предложить правки текста сцены: каждая — точный фрагмент find (как в тексте) и замена replace. ' +
      'Правки появятся у автора во вкладке предложений, он примет или отклонит каждую.',
    input_schema: {
      type: 'object',
      properties: {
        sceneId: str('ID сцены'),
        edits: {
          type: 'array',
          items: {
            type: 'object',
            properties: { find: str('Точный фрагмент текста'), replace: str('Чем заменить') },
            required: ['find', 'replace'],
          },
        },
        comment: str('Пояснение для автора'),
      },
      required: ['sceneId', 'edits'],
    },
  },
];

export const PROPOSE_TOOLS = new Set([
  'propose_character',
  'propose_world_entry',
  'propose_image',
  'propose_scene_image',
  'propose_scene_meta',
  'propose_synopsis',
  'propose_structure',
  'propose_shots',
  'propose_scene_edits',
]);

const MAX_FIELD = 20_000;
const MAX_SCENE = 60_000;

export class AssistantInputError extends Error {}

function obj(v: unknown, what: string): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new AssistantInputError(`${what}: нужен объект`);
  return v as Record<string, unknown>;
}

function optText(v: unknown, what: string, max = MAX_FIELD): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw new AssistantInputError(`${what}: нужна строка`);
  if (v.length > max) throw new AssistantInputError(`${what}: слишком длинно`);
  return v;
}

function reqText(v: unknown, what: string, max = MAX_FIELD): string {
  const s = optText(v, what, max);
  if (!s?.trim()) throw new AssistantInputError(`${what}: обязательное поле`);
  return s;
}

function strList(v: unknown, what: string): string[] | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || x.length > 200) || v.length > 50) {
    throw new AssistantInputError(`${what}: нужен список строк`);
  }
  return v.map((x: string) => x.trim()).filter(Boolean);
}

function oneOf<T extends string>(v: unknown, list: readonly T[], what: string): T | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string' || !(list as readonly string[]).includes(v)) {
    throw new AssistantInputError(`${what}: одно из ${list.join(', ')}`);
  }
  return v as T;
}

function clean<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

/** Проверяет поля персонажа от модели; неизвестные поля — ошибка (модель увидит её и исправится). */
export function parseCharacterPatch(raw: unknown): CharacterPatch {
  const f = obj(raw, 'fields');
  const known = new Set<string>(['name', 'aliases', 'role', 'age', ...CHARACTER_TEXT_FIELDS]);
  const unknown = Object.keys(f).filter((k) => !known.has(k));
  if (unknown.length) throw new AssistantInputError(`Неизвестные поля персонажа: ${unknown.join(', ')}`);
  let age: number | undefined;
  if (f.age !== undefined && f.age !== null) {
    if (typeof f.age !== 'number' || !Number.isInteger(f.age) || f.age < 0 || f.age > 100_000) {
      throw new AssistantInputError('age: целое число');
    }
    age = f.age;
  }
  const patch: CharacterPatch = {
    name: optText(f.name, 'name', 200)?.trim() || undefined,
    aliases: strList(f.aliases, 'aliases'),
    role: oneOf(f.role, CHARACTER_ROLES, 'role'),
    age,
  };
  for (const k of CHARACTER_TEXT_FIELDS) patch[k] = optText(f[k], k);
  const out = clean(patch);
  if (Object.keys(out).length === 0) throw new AssistantInputError('Нет ни одного поля для изменения');
  return out;
}

const MAX_STRUCTURE_ITEMS = 100;

/** Новые элементы структуры от модели: глубина ограничена видом родителя, всего — не больше 100. */
function parseItems(raw: unknown, what: string, depth: number, count: { n: number }): StructureItem[] {
  if (!Array.isArray(raw) || raw.length === 0)
    throw new AssistantInputError(`${what}: нужен непустой список`);
  return raw.map((x, i) => {
    const o = obj(x, `${what}[${i}]`);
    if (++count.n > MAX_STRUCTURE_ITEMS) {
      throw new AssistantInputError(`Слишком много элементов (больше ${MAX_STRUCTURE_ITEMS})`);
    }
    const item: StructureItem = {
      title: reqText(o.title, `${what}[${i}].title`, 200).trim(),
      synopsis: optText(o.synopsis, `${what}[${i}].synopsis`, 4000)?.trim() || undefined,
    };
    if (
      o.children !== undefined &&
      o.children !== null &&
      !(Array.isArray(o.children) && !o.children.length)
    ) {
      if (depth <= 1) throw new AssistantInputError(`${what}[${i}].children: у сцен вложенных элементов нет`);
      item.children = parseItems(o.children, `${what}[${i}].children`, depth - 1, count);
    }
    return clean(item);
  });
}

function nodeExists(project: Project, kind: SynopsisTarget, id: string): boolean {
  if (kind === 'scene') return !!project.getScene(id);
  if (kind === 'chapter') return !!project.findChapter(id);
  return project.meta.volumes.some((v) => v.id === id);
}

/** Структура книги для модели: компактно, без текста сцен. */
export function structureOf(project: Project): unknown {
  return project.meta.volumes.map((v) =>
    clean({
      id: v.id,
      title: v.title,
      synopsis: v.synopsis,
      chapters: v.chapters.map((c) =>
        clean({
          id: c.id,
          title: c.title,
          synopsis: c.synopsis,
          scenes: c.scenes.map((id) => {
            const s = project.getScene(id);
            return clean({
              id,
              title: s?.title,
              status: s?.status,
              synopsis: s?.synopsis,
              words: project.wordCount(id),
              shots: s?.shots?.length || undefined,
            });
          }),
        }),
      ),
    }),
  );
}

/** Поля «цель / конфликт / исход» от модели: непустые строки, другие поля — ошибка. */
export function parseSceneMetaPatch(raw: unknown): SceneMetaPatch {
  const f = obj(raw, 'fields');
  const allowed = [...SCENE_META_FIELDS, 'outcomeType'];
  const unknown = Object.keys(f).filter((k) => !allowed.includes(k));
  if (unknown.length) {
    throw new AssistantInputError(
      `Неизвестные поля сцены: ${unknown.join(', ')}; можно ${allowed.join(', ')}`,
    );
  }
  const txt = (k: SceneMetaField) => optText(f[k], k, 2000)?.trim() || undefined;
  // Порядок — как в карточке: цель, конфликт, вид итога, итог.
  const patch: SceneMetaPatch = {
    goal: txt('goal'),
    conflict: txt('conflict'),
    outcomeType: oneOf(f.outcomeType, SCENE_OUTCOMES, 'outcomeType'),
    outcome: txt('outcome'),
  };
  const out = clean(patch);
  if (Object.keys(out).length === 0) throw new AssistantInputError('Нет ни одного поля для изменения');
  return out;
}

export function parseWorldPatch(raw: unknown): WorldPatch {
  const f = obj(raw, 'fields');
  const known = new Set(['name', 'type', 'aliases', ...WORLD_TEXT_FIELDS]);
  const unknown = Object.keys(f).filter((k) => !known.has(k));
  if (unknown.length) throw new AssistantInputError(`Неизвестные поля записи мира: ${unknown.join(', ')}`);
  const out = clean<WorldPatch>({
    name: optText(f.name, 'name', 200)?.trim() || undefined,
    type: oneOf(f.type, WORLD_TYPES, 'type'),
    aliases: strList(f.aliases, 'aliases'),
    description: optText(f.description, 'description'),
    notes: optText(f.notes, 'notes'),
  });
  if (Object.keys(out).length === 0) throw new AssistantInputError('Нет ни одного поля для изменения');
  return out;
}

// ---------- Контекст ----------

const LANG_NAMES: Record<string, string> = { ru: 'русском', en: 'English' };

/**
 * Системная инструкция: постоянная часть разговора (для кэша промпта меняется только при
 * изменении списков персонажей и мира). Текущий экран автора — в `focusContext`.
 */
export function assistantSystemPrompt(project: Project, uiLang: 'ru' | 'en'): string {
  const chars = [...project.characters.values()]
    .slice(0, 300)
    .map((c) => `- ${c.id}: ${c.name}${c.role ? ` (${c.role})` : ''}`)
    .join('\n');
  const world = [...project.world.values()]
    .slice(0, 300)
    .map((w) => `- ${w.id}: ${w.name} (${w.type})`)
    .join('\n');
  const lang = uiLang === 'en' ? 'English' : 'русском';
  return [
    `Ты — помощник писателя в приложении «Перо». Книга: «${project.meta.title}», язык текста — ${LANG_NAMES[project.meta.settings.language] ?? project.meta.settings.language}.`,
    `Отвечай на ${lang} языке (или на языке, которым пишет автор), коротко и по делу.`,
    'Автор — хозяин книги. Ты ничего не меняешь сам: любое изменение — только через инструменты propose_*. ' +
      'Автор увидит предложение карточкой в чате и нажмёт «Применить» или «Отклонить». ' +
      'Не пиши, что изменение уже сделано; пиши, что предложил его.',
    'Когда просят придумать или дополнить (внешность, характер, биографию, описание места) — сразу предлагай через propose_character или propose_world_entry, ' +
      'опираясь на то, что уже есть в карточке и в тексте книги; не противоречь известным фактам. ' +
      'Когда просят картинку, фото или портрет — вызови propose_image с подробным английским промптом по внешности из карточки ' +
      '(если внешности нет — сначала предложи её через propose_character, в том же ответе). ' +
      'Когда просят картинку к сцене (комнату, место, обстановку, предмет) — вызови propose_scene_image; ' +
      'прочитай сцену (read_scene) и описание места (get_world_entry), если их нет в контексте. ' +
      'Правки текста сцены — через propose_scene_edits, фрагменты find копируй из текста точно. ' +
      'Когда просят заполнить цель, конфликт или исход сцены — прочитай сцену и предложи их через propose_scene_meta (с видом исхода outcomeType). ' +
      'Структура книги: том → глава → сцена → кадр (раскадровка сцены). Пересказ тома, главы или сцены по содержимому — propose_synopsis; ' +
      'новые тома, главы или сцены по описанию — propose_structure; кадры сцены по её тексту — propose_shots; ' +
      'картинка к кадру — propose_scene_image с shotId. Структуру с ID смотри через get_structure.',
    'ID бери только из списков ниже или из ответов инструментов; не выдумывай. Если нужно больше сведений — читай через get_*, read_scene, search.',
    craftPrompt(),
    `Персонажи:\n${chars || '(пока нет)'}`,
    `Мир:\n${world || '(пока нет)'}`,
  ].join('\n\n');
}

function characterCard(c: Character): Record<string, unknown> {
  const { extra: _e, ...rest } = c;
  return clean({ ...rest, relationships: c.relationships.length ? c.relationships : undefined });
}

function worldCard(w: WorldEntry): Record<string, unknown> {
  const { extra: _e, ...rest } = w;
  return rest;
}

/** Что сейчас открыто у автора — добавляется к его сообщению, когда экран сменился. */
export function focusContext(project: Project, focus: AssistantFocus): string {
  switch (focus.kind) {
    case 'character': {
      const c = project.characters.get(focus.id);
      return c ? `Автор открыл карточку персонажа ${c.id}:\n${JSON.stringify(characterCard(c))}` : '';
    }
    case 'world': {
      const w = project.world.get(focus.id);
      return w ? `Автор открыл запись мира ${w.id}:\n${JSON.stringify(worldCard(w))}` : '';
    }
    case 'scene': {
      const s = project.getScene(focus.id);
      if (!s) return '';
      const { text, extra: _e, ...meta } = s;
      const body =
        text.length > MAX_SCENE
          ? `${text.slice(0, MAX_SCENE)}\n…(текст обрезан, целиком — read_scene)`
          : text;
      const sel = focus.selection?.trim()
        ? `\nАвтор выделил фрагмент:\n«${focus.selection.slice(0, 4000)}»`
        : '';
      const place = s.place ? project.world.get(s.place) : undefined;
      const where = place ? `\nМесто действия ${place.id}:\n${JSON.stringify(worldCard(place))}` : '';
      return `Автор работает над сценой ${s.id}:\n${JSON.stringify(clean(meta))}${where}\nТекст:\n${body}${sel}`;
    }
    case 'volume': {
      const v = project.meta.volumes.find((x) => x.id === focus.id);
      if (!v) return '';
      const chapters = v.chapters.map((c) =>
        clean({ id: c.id, title: c.title, synopsis: c.synopsis, scenes: c.scenes.length }),
      );
      return `Автор открыл том ${v.id}:\n${JSON.stringify(clean({ title: v.title, synopsis: v.synopsis, chapters }))}`;
    }
    case 'chapter': {
      const loc = project.findChapter(focus.id);
      if (!loc) return '';
      const scenes = loc.chapter.scenes.map((id) => {
        const s = project.getScene(id);
        return clean({ id, title: s?.title, synopsis: s?.synopsis, words: project.wordCount(id) });
      });
      return `Автор открыл главу ${loc.chapter.id} (том ${loc.volume.id} «${loc.volume.title}»):\n${JSON.stringify(
        clean({ title: loc.chapter.title, synopsis: loc.chapter.synopsis, scenes }),
      )}`;
    }
    default:
      return '';
  }
}

/** Ключ экрана: если он не изменился, контекст заново не отправляется. */
export function focusKey(focus: AssistantFocus): string {
  return focus.kind === 'project' ? 'project' : `${focus.kind}:${focus.id}`;
}

// ---------- Выполнение инструментов ----------

export interface ToolOutcome {
  /** Ответ для модели (JSON или текст ошибки). */
  content: string;
  isError?: boolean;
  /** Для propose_* — предложение, которое нужно показать автору. */
  change?: AssistantChange;
}

const SHOWN = 'Предложение показано автору карточкой; он применит или отклонит его сам.';

/** Выполняет инструмент помощника. Читающие отвечают сразу, propose_* возвращают предложение. */
export function runAssistantTool(project: Project, name: string, input: unknown): ToolOutcome {
  try {
    const a = obj(input ?? {}, 'input');
    switch (name) {
      case 'get_overview': {
        const o = overview(buildContext(project));
        return { content: JSON.stringify({ ...o, warnings: o.warnings.slice(0, 20) }) };
      }
      case 'get_character': {
        const c = project.characters.get(reqText(a.id, 'id', 200));
        if (!c) throw new AssistantInputError(`Персонаж ${String(a.id)} не найден`);
        return { content: JSON.stringify(characterCard(c)) };
      }
      case 'get_world_entry': {
        const w = project.world.get(reqText(a.id, 'id', 200));
        if (!w) throw new AssistantInputError(`Запись мира ${String(a.id)} не найдена`);
        return { content: JSON.stringify(worldCard(w)) };
      }
      case 'read_scene': {
        const s = project.getScene(reqText(a.id, 'id', 200));
        if (!s) throw new AssistantInputError(`Сцена ${String(a.id)} не найдена`);
        const { extra: _e, ...rest } = s;
        return { content: JSON.stringify(clean(rest)) };
      }
      case 'search': {
        const r = search(project, reqText(a.query, 'query', 500), { limit: 20 });
        return { content: JSON.stringify(r) };
      }
      case 'get_craft_guide': {
        const topic = reqText(a.topic, 'topic', 20);
        const text = craftSection(topic);
        if (!text) {
          const ids = craftTopics()
            .map((t) => t.id)
            .join(', ');
          throw new AssistantInputError(`Нет темы ${topic}; есть: ${ids}`);
        }
        return { content: text };
      }
      case 'propose_character': {
        const id = optText(a.id, 'id', 200);
        const patch = parseCharacterPatch(a.fields);
        if (id && !project.characters.has(id)) {
          throw new AssistantInputError(`Персонаж ${id} не найден; для нового не передавайте id`);
        }
        if (!id && !patch.name) throw new AssistantInputError('Для нового персонажа нужно name');
        return {
          content: SHOWN,
          change: clean<AssistantChange>({
            kind: 'character',
            id,
            patch,
            reason: optText(a.reason, 'reason', 2000),
          }),
        };
      }
      case 'propose_world_entry': {
        const id = optText(a.id, 'id', 200);
        const patch = parseWorldPatch(a.fields);
        if (id && !project.world.has(id)) {
          throw new AssistantInputError(`Запись мира ${id} не найдена; для новой не передавайте id`);
        }
        if (!id && (!patch.name || !patch.type))
          throw new AssistantInputError('Для новой записи нужны name и type');
        return {
          content: SHOWN,
          change: clean<AssistantChange>({
            kind: 'world',
            id,
            patch,
            reason: optText(a.reason, 'reason', 2000),
          }),
        };
      }
      case 'propose_image': {
        const characterId = reqText(a.characterId, 'characterId', 200);
        if (!project.characters.has(characterId)) {
          throw new AssistantInputError(`Персонаж ${characterId} не найден`);
        }
        const image = oneOf(a.kind, CHARACTER_IMAGE_KINDS, 'kind') ?? 'portrait';
        return {
          content: SHOWN,
          change: clean<AssistantChange>({
            kind: 'image',
            characterId,
            image,
            prompt: reqText(a.prompt, 'prompt', 4000).trim(),
            reason: optText(a.reason, 'reason', 2000),
          }),
        };
      }
      case 'propose_scene_image': {
        const sceneId = reqText(a.sceneId, 'sceneId', 200);
        const scene = project.getScene(sceneId);
        if (!scene) throw new AssistantInputError(`Сцена ${sceneId} не найдена`);
        const shotId = optText(a.shotId, 'shotId', 200)?.trim() || undefined;
        if (shotId && !scene.shots?.some((s) => s.id === shotId)) {
          throw new AssistantInputError(`Кадр ${shotId} не найден в сцене ${sceneId}`);
        }
        return {
          content: SHOWN,
          change: clean<AssistantChange>({
            kind: 'sceneImage',
            sceneId,
            shotId,
            prompt: reqText(a.prompt, 'prompt', 4000).trim(),
            reason: optText(a.reason, 'reason', 2000),
          }),
        };
      }
      case 'get_structure':
        return { content: JSON.stringify(structureOf(project)) };
      case 'propose_synopsis': {
        const target = oneOf(a.kind, ['volume', 'chapter', 'scene'] as const, 'kind');
        if (!target) throw new AssistantInputError('kind: обязательное поле');
        const id = reqText(a.id, 'id', 200);
        if (!nodeExists(project, target, id)) throw new AssistantInputError(`${target} ${id} не найден`);
        return {
          content: SHOWN,
          change: clean<AssistantChange>({
            kind: 'synopsis',
            target,
            id,
            synopsis: reqText(a.synopsis, 'synopsis', 4000).trim(),
            reason: optText(a.reason, 'reason', 2000),
          }),
        };
      }
      case 'propose_structure': {
        const parentKind = oneOf(a.parentKind, ['project', 'volume', 'chapter'] as const, 'parentKind');
        if (!parentKind) throw new AssistantInputError('parentKind: обязательное поле');
        let parent: StructureParent = { kind: 'project' };
        if (parentKind !== 'project') {
          const id = reqText(a.parentId, 'parentId', 200);
          if (!nodeExists(project, parentKind, id))
            throw new AssistantInputError(`${parentKind} ${id} не найден`);
          parent = { kind: parentKind, id };
        }
        const depth = parentKind === 'project' ? 3 : parentKind === 'volume' ? 2 : 1;
        const count = { n: 0 };
        const items = parseItems(a.items, 'items', depth, count);
        return {
          content: SHOWN,
          change: clean<AssistantChange>({
            kind: 'structure',
            parent,
            items,
            reason: optText(a.reason, 'reason', 2000),
          }),
        };
      }
      case 'propose_shots': {
        const sceneId = reqText(a.sceneId, 'sceneId', 200);
        if (!project.getScene(sceneId)) throw new AssistantInputError(`Сцена ${sceneId} не найдена`);
        if (!Array.isArray(a.shots) || a.shots.length === 0 || a.shots.length > 40) {
          throw new AssistantInputError('shots: нужен список кадров (1–40)');
        }
        const shots = a.shots.map((x, i) => {
          const o = obj(x, `shots[${i}]`);
          const shot = clean({
            title: optText(o.title, `shots[${i}].title`, 200)?.trim() || undefined,
            description: optText(o.description, `shots[${i}].description`, 2000)?.trim() || undefined,
          });
          if (!shot.title && !shot.description) throw new AssistantInputError(`shots[${i}]: пустой кадр`);
          return shot;
        });
        return {
          content: SHOWN,
          change: clean<AssistantChange>({
            kind: 'shots',
            sceneId,
            shots,
            reason: optText(a.reason, 'reason', 2000),
          }),
        };
      }
      case 'propose_scene_meta': {
        const sceneId = reqText(a.sceneId, 'sceneId', 200);
        if (!project.getScene(sceneId)) throw new AssistantInputError(`Сцена ${sceneId} не найдена`);
        return {
          content: SHOWN,
          change: clean<AssistantChange>({
            kind: 'sceneMeta',
            sceneId,
            patch: parseSceneMetaPatch(a.fields),
            reason: optText(a.reason, 'reason', 2000),
          }),
        };
      }
      case 'propose_scene_edits': {
        const sceneId = reqText(a.sceneId, 'sceneId', 200);
        const scene = project.getScene(sceneId);
        if (!scene) throw new AssistantInputError(`Сцена ${sceneId} не найдена`);
        if (!Array.isArray(a.edits) || a.edits.length === 0 || a.edits.length > 50) {
          throw new AssistantInputError('edits: нужен список правок (1–50)');
        }
        const edits = a.edits.map((e, i) => {
          const o = obj(e, `edits[${i}]`);
          return {
            find: reqText(o.find, `edits[${i}].find`),
            replace: optText(o.replace, `edits[${i}].replace`) ?? '',
          };
        });
        resolveEdits(scene.text, edits); // фрагменты должны найтись — иначе модель увидит ошибку
        return {
          content: SHOWN,
          change: clean<AssistantChange>({
            kind: 'scene',
            sceneId,
            edits,
            comment: optText(a.comment, 'comment', 2000),
          }),
        };
      }
      default:
        throw new AssistantInputError(`Нет такого инструмента: ${name}`);
    }
  } catch (e) {
    return { content: e instanceof Error ? e.message : String(e), isError: true };
  }
}

// ---------- Было / стало и применение ----------

export interface FieldChange {
  field: string;
  before?: string;
  after?: string;
}

function show(v: unknown): string | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  return Array.isArray(v) ? v.join(', ') : String(v);
}

/** Поля, которые изменит предложение (без совпадающих). */
export function changeFields(project: Project, change: AssistantChange): FieldChange[] {
  if (change.kind === 'synopsis') {
    const before =
      change.target === 'scene'
        ? project.getScene(change.id)?.synopsis
        : change.target === 'chapter'
          ? project.findChapter(change.id)?.chapter.synopsis
          : project.meta.volumes.find((v) => v.id === change.id)?.synopsis;
    const f = { field: 'synopsis', before: show(before), after: show(change.synopsis) };
    return f.before === f.after ? [] : [f];
  }
  if (change.kind === 'sceneMeta') {
    const scene = project.getScene(change.sceneId) as Record<string, unknown> | undefined;
    return Object.entries(change.patch)
      .map(([field, v]) => ({ field, before: show(scene?.[field]), after: show(v) }))
      .filter((f) => f.before !== f.after);
  }
  if (change.kind !== 'character' && change.kind !== 'world') return [];
  const found = change.id
    ? change.kind === 'character'
      ? project.characters.get(change.id)
      : project.world.get(change.id)
    : undefined;
  const cur = found as Record<string, unknown> | undefined;
  return Object.entries(change.patch)
    .map(([field, v]) => ({ field, before: show(cur?.[field]), after: show(v) }))
    .filter((f) => f.before !== f.after);
}

/** Применить предложение. Для сцены создаётся предложение правок (принимается во вкладке «Предложения»). */
export async function applyAssistantChange(
  project: Project,
  change: AssistantChange,
  opts: { image?: Uint8Array; author?: string } = {},
): Promise<{ id: string }> {
  switch (change.kind) {
    case 'character': {
      if (change.id) await project.reloadPath(`characters/${change.id}.md`);
      const cur = change.id
        ? project.characters.get(change.id)
        : project.newCharacter(change.patch.name ?? '');
      if (!cur) throw new AssistantInputError(`Персонаж ${change.id} не найден`);
      const next: Character = { ...structuredClone(cur), ...change.patch };
      if (!next.name.trim()) throw new AssistantInputError('Пустое имя');
      await project.saveCharacter(next);
      return { id: next.id };
    }
    case 'world': {
      if (change.id) await project.reloadPath(`world/${change.id}.md`);
      const cur = change.id
        ? project.world.get(change.id)
        : project.newWorldEntry(change.patch.name ?? '', change.patch.type ?? 'term');
      if (!cur) throw new AssistantInputError(`Запись мира ${change.id} не найдена`);
      const next: WorldEntry = { ...structuredClone(cur), ...change.patch };
      if (!next.name.trim()) throw new AssistantInputError('Пустое название');
      await project.saveWorldEntry(next);
      return { id: next.id };
    }
    case 'image': {
      if (!opts.image) throw new AssistantInputError('Нет изображения');
      const c = await project.setCharacterImage(change.characterId, change.image, opts.image);
      return { id: c.id };
    }
    case 'sceneImage': {
      if (!opts.image) throw new AssistantInputError('Нет изображения');
      await project.reloadPath(`scenes/${change.sceneId}.md`);
      if (change.shotId) return { id: await project.setShotImage(change.sceneId, change.shotId, opts.image) };
      return { id: await project.addSceneImage(change.sceneId, opts.image) };
    }
    case 'synopsis': {
      if (change.target === 'scene') {
        await project.reloadPath(`scenes/${change.id}.md`);
        const scene = project.getScene(change.id);
        if (!scene) throw new AssistantInputError(`Сцена ${change.id} не найдена`);
        await project.saveScene({ ...scene, synopsis: change.synopsis });
      } else {
        await project.reloadPath(PROJECT_FILE);
        await project.setSynopsis(change.target, change.id, change.synopsis);
      }
      return { id: change.id };
    }
    case 'structure': {
      await project.reloadPath(PROJECT_FILE);
      return { id: await createStructure(project, change.parent, change.items) };
    }
    case 'shots': {
      await project.reloadPath(`scenes/${change.sceneId}.md`);
      const added = await project.addShots(change.sceneId, change.shots);
      return { id: added[0]?.id ?? change.sceneId };
    }
    case 'sceneMeta': {
      await project.reloadPath(`scenes/${change.sceneId}.md`);
      const scene = project.getScene(change.sceneId);
      if (!scene) throw new AssistantInputError(`Сцена ${change.sceneId} не найдена`);
      await project.saveScene({ ...scene, ...change.patch });
      return { id: scene.id };
    }
    case 'scene': {
      await project.reloadPath(`scenes/${change.sceneId}.md`);
      const scene = project.getScene(change.sceneId);
      if (!scene) throw new AssistantInputError(`Сцена ${change.sceneId} не найдена`);
      const edits: EditInput[] = change.edits;
      const p = createEditProposal(
        change.sceneId,
        scene.text,
        edits,
        change.comment,
        opts.author ?? 'assistant',
      );
      await saveProposal(project.fs, p);
      return { id: p.id };
    }
  }
}

/**
 * Создаёт предложенные тома, главы и сцены (в конец родителя). Возвращает ID первого созданного
 * элемента — к нему приложение переходит после «Применить».
 */
async function createStructure(
  project: Project,
  parent: StructureParent,
  items: StructureItem[],
): Promise<string> {
  let first = '';
  const scenes = async (chapterId: string, list: StructureItem[] = []) => {
    for (const it of list) {
      const s = await project.createScene(chapterId, {
        title: it.title,
        status: 'idea',
        synopsis: it.synopsis,
      });
      first ||= s.id;
    }
  };
  const chapters = async (volumeId: string, list: StructureItem[] = []) => {
    for (const it of list) {
      const c = await project.createChapter(volumeId, it.title);
      first ||= c.id;
      if (it.synopsis) await project.setSynopsis('chapter', c.id, it.synopsis);
      await scenes(c.id, it.children);
    }
  };
  if (parent.kind === 'chapter') {
    if (!project.findChapter(parent.id)) throw new AssistantInputError(`Глава ${parent.id} не найдена`);
    await scenes(parent.id, items);
  } else if (parent.kind === 'volume') {
    if (!project.meta.volumes.some((v) => v.id === parent.id)) {
      throw new AssistantInputError(`Том ${parent.id} не найден`);
    }
    await chapters(parent.id, items);
  } else {
    for (const it of items) {
      const v = await project.createVolume(it.title);
      first ||= v.id;
      if (it.synopsis) await project.setSynopsis('volume', v.id, it.synopsis);
      await chapters(v.id, it.children);
    }
  }
  return first;
}
