import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  CHARACTER_ROLES,
  type Character,
  PROJECT_FILE,
  type Project,
  ProposalError,
  SCENE_OUTCOMES,
  SCENE_STATUSES,
  type Scene,
  SceneConflictError,
  type SnapshotMode,
  WORLD_TYPES,
  type WorldEntry,
  appendMcpLog,
  addTranslationLanguage,
  createComment,
  translationLanguages,
  writeTranslation,
  createEditProposal,
  getTemplate,
  saveProposal,
  scenePath,
} from '@pero/core';
import { z } from 'zod';
import type { ServerOptions } from './args.js';
import { fail, json } from './format.js';
import type { ProjectHost, ProjectRegistry } from './host.js';

const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

/** Пустое значение (null) очищает поле. */
const text = (d: string) => z.string().nullable().optional().describe(d);

const sceneMetaShape = {
  title: z.string().min(1).optional(),
  status: z.enum(SCENE_STATUSES).optional(),
  pov: text('ID персонажа-рассказчика'),
  characters: z.array(z.string()).optional().describe('ID отмеченных персонажей (список целиком)'),
  place: text('ID записи мира'),
  arcs: z.array(z.string()).optional().describe('ID арок (список целиком)'),
  storyDate: text('Дата внутри истории: ГГГГ, ГГГГ-ММ или ГГГГ-ММ-ДД'),
  beat: text('Бит структуры: ID бита из шаблона проекта (см. structure в get_overview)'),
  goal: text('Цель сцены'),
  conflict: text('Конфликт'),
  outcome: text('Итог'),
  outcomeType: z
    .enum(SCENE_OUTCOMES)
    .nullable()
    .optional()
    .describe('Вид итога: yes — да; yesBut — да, но; no — нет; noAnd — нет, и'),
  synopsis: text('Синопсис'),
  plannedWords: z.number().int().min(0).nullable().optional(),
};
const sceneMetaPatch = z.object(sceneMetaShape).strict();
type SceneMetaPatch = z.infer<typeof sceneMetaPatch>;

const characterData = z
  .object({
    id: z.string().optional().describe('ID существующего персонажа; без него создаётся новый'),
    name: z.string().min(1).optional(),
    aliases: z.array(z.string()).optional().describe('Варианты имени для поиска упоминаний'),
    role: z.enum(CHARACTER_ROLES).nullable().optional(),
    age: z.number().int().min(0).nullable().optional(),
    born: text('Год или дата рождения'),
    died: text('Год или дата смерти'),
    appearance: text('Внешность'),
    speech: text('Манера речи'),
    want: text('Чего хочет'),
    need: text('Что ему на самом деле нужно'),
    flaw: text('Изъян'),
    lie: text('Ложь, в которую верит'),
    fear: text('Страх'),
    arcStart: text('Арка: в начале'),
    arcEnd: text('Арка: в конце'),
    sensory: text('Сенсорная подпись'),
    secrets: text('Скрытые истины'),
    relationships: z
      .array(z.object({ with: z.string(), type: z.string(), description: z.string().optional() }))
      .optional(),
    notes: z.string().optional().describe('Свободные заметки (заменяют прежние)'),
  })
  .strict();

const worldData = z
  .object({
    id: z.string().optional().describe('ID существующей записи; без него создаётся новая'),
    name: z.string().min(1).optional(),
    type: z.enum(WORLD_TYPES).optional(),
    aliases: z.array(z.string()).optional(),
    description: text('Описание'),
    characters: z.array(z.string()).optional().describe('ID связанных персонажей'),
    notes: z.string().optional(),
  })
  .strict();

const editInput = z.union([
  z
    .object({
      find: z.string().min(1).describe('Точный фрагмент текста сцены'),
      replace: z.string().describe('Чем заменить (пусто — удалить)'),
      occurrence: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe('Номер вхождения, если фрагмент встречается несколько раз'),
    })
    .strict(),
  z
    .object({
      from: z.number().int().min(0),
      to: z.number().int().min(0),
      replace: z.string(),
    })
    .strict(),
]);

/** Поля со значением null удаляются, undefined — не трогаются. */
function applyPatch<T extends object>(target: T, patch: Record<string, unknown>): T {
  const out = { ...target } as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'id' || v === undefined) continue;
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out as T;
}

/** Ссылки на несуществующие сущности — не ошибка, но о них стоит сказать. */
function sceneWarnings(p: Project, s: Scene): string[] {
  const w: string[] = [];
  for (const id of [s.pov, ...s.characters].filter(Boolean) as string[]) {
    if (!p.characters.has(id)) w.push(`Персонаж ${id} не найден`);
  }
  if (s.place && !p.world.has(s.place)) w.push(`Запись мира ${s.place} не найдена`);
  for (const a of s.arcs) if (!p.meta.arcs.some((x) => x.id === a)) w.push(`Арка ${a} не найдена`);
  const tpl = getTemplate(p.meta.structureTemplate);
  if (s.beat && tpl && !tpl.beats.some((b) => b.id === s.beat)) {
    w.push(`Бита ${s.beat} нет в шаблоне ${tpl.id}; допустимые: ${tpl.beats.map((b) => b.id).join(', ')}`);
  }
  return [...new Set(w)];
}

/** Сохраняет сцену; если файл только что изменили снаружи — перечитывает и повторяет правку. */
async function updateScene(
  p: Project,
  id: string,
  mutate: (s: Scene) => Scene,
  snapshot: SnapshotMode,
): Promise<Scene> {
  await p.reloadPath(scenePath(id));
  for (let attempt = 0; ; attempt++) {
    const current = p.getScene(id);
    if (!current) throw new Error(`Сцена ${id} не найдена`);
    const next = mutate(structuredClone(current));
    try {
      await p.saveScene(next, { snapshot, checkConflict: true });
      return next;
    } catch (e) {
      if (!(e instanceof SceneConflictError) || attempt > 0) throw e;
      await p.reloadPath(scenePath(id));
    }
  }
}

/**
 * Имя автора предложений по имени MCP-клиента: все варианты Claude — `claude` (как раньше),
 * остальные программы — своё имя, чтобы в приложении было видно, от кого правка.
 */
export function clientAuthor(name: string | undefined): string {
  const n = (name ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f]/g, '')
    .trim()
    .slice(0, 40);
  if (!n || /claude/i.test(n)) return 'claude';
  return n;
}

/**
 * Инструменты записи (SPEC 6.2). Не регистрируются при `--readonly`.
 * Ничего не удаляют; каждый вызов пишется в `.pero/mcp-log.jsonl`.
 */
export function registerWriteTools(server: McpServer, registry: ProjectRegistry, opts: ServerOptions): void {
  if (opts.readonly) return;
  const projectParam = registry.multi
    ? { project: z.enum(registry.names as [string, ...string[]]).describe('Имя проекта') }
    : {};

  /** Автор предложений — программа с ИИ, приславшая вызов (из `clientInfo` при подключении). */
  const author = (): string => clientAuthor(server.server.getClientVersion()?.name);

  function tool<S extends z.ZodRawShape>(
    name: string,
    description: string,
    shape: S,
    run: (h: ProjectHost, p: Project, args: z.objectOutputType<S, z.ZodTypeAny>) => Promise<unknown>,
    annotations: Record<string, boolean> = WRITE,
  ): void {
    const inputSchema = { ...projectParam, ...shape };
    server.registerTool(name, { description, inputSchema, annotations }, (async (
      args: Record<string, unknown>,
    ): Promise<CallToolResult> => {
      let host: ProjectHost;
      try {
        host = registry.resolve(args.project as string | undefined);
      } catch (e) {
        return fail((e as Error).message);
      }
      try {
        const p = await host.get();
        const result = await run(host, p, args as z.objectOutputType<S, z.ZodTypeAny>);
        host.invalidate();
        await appendMcpLog(host.fs, { tool: name, args, ok: true, result: summary(result) }).catch(
          () => undefined,
        );
        return json(result);
      } catch (e) {
        const message = e instanceof ProposalError || e instanceof Error ? e.message : String(e);
        await appendMcpLog(host.fs, { tool: name, args, ok: false, error: message }).catch(() => undefined);
        return fail(message);
      }
    }) as never);
  }

  tool(
    'propose_edit',
    'Основной способ править текст: предлагает правки сцены, автор принимает или отклоняет каждую во вкладке ' +
      '«Claude» приложения. Правка — {find, replace[, occurrence]} (find — точный фрагмент текста, лучше ' +
      'целое предложение) или {from, to, replace} в символах текста из read_scene. Правки не должны пересекаться.',
    {
      sceneId: z.string(),
      edits: z.array(editInput).min(1).max(50),
      comment: z.string().optional().describe('Зачем эти правки — коротко, для автора'),
    },
    async (_h, p, a) => {
      await p.reloadPath(scenePath(a.sceneId));
      const s = p.getScene(a.sceneId);
      if (!s) throw new Error(`Сцена ${a.sceneId} не найдена`);
      const proposal = createEditProposal(a.sceneId, s.text, a.edits, a.comment, author());
      await saveProposal(p.fs, proposal);
      return {
        proposalId: proposal.id,
        edits: proposal.edits.map((e) => ({ id: e.id, from: e.from, before: e.before, after: e.after })),
        note: 'Предложение ждёт решения автора в приложении; текст сцены не изменён.',
      };
    },
  );

  tool(
    'set_translation',
    'Записывает перевод сцены на другой язык (параллельный перевод). Оригинал не меняется; ' +
      'прежняя версия перевода сохраняется в истории. Язык добавляется в список переводов проекта. ' +
      'Переводи сцену целиком, сохраняя абзацы, разметку Markdown и оформление диалогов, принятое в языке перевода.',
    {
      sceneId: z.string(),
      lang: z.string().describe('Код языка перевода, например en'),
      text: z.string().min(1).describe('Полный текст перевода сцены'),
      title: z.string().optional().describe('Название сцены в переводе'),
    },
    async (_h, p, a) => {
      await p.reloadPath(scenePath(a.sceneId));
      const lang = a.lang.trim().toLowerCase();
      if (!translationLanguages(p).includes(lang)) await addTranslationLanguage(p, lang);
      const t = await writeTranslation(p, {
        sceneId: a.sceneId,
        lang,
        text: a.text,
        ...(a.title ? { title: a.title } : {}),
      });
      return { sceneId: t.sceneId, lang: t.lang, title: t.title, chars: t.text.length };
    },
  );

  tool(
    'add_comment',
    'Заметка на полях к фрагменту сцены (вопрос, замечание, идея). Текст сцены не меняется.',
    {
      sceneId: z.string(),
      anchorText: z.string().min(1).describe('Точный фрагмент текста, к которому относится заметка'),
      comment: z.string().min(1),
      occurrence: z.number().int().min(1).optional(),
    },
    async (_h, p, a) => {
      await p.reloadPath(scenePath(a.sceneId));
      const s = p.getScene(a.sceneId);
      if (!s) throw new Error(`Сцена ${a.sceneId} не найдена`);
      const c = createComment(a.sceneId, s.text, a.anchorText, a.comment, a.occurrence, author());
      await saveProposal(p.fs, c);
      return { commentId: c.id, anchor: c.anchor?.text };
    },
  );

  tool(
    'update_scene_meta',
    'Меняет метаданные сцены (не текст). Передавайте только меняемые поля; null очищает поле. ' +
      'Списки characters и arcs заменяются целиком.',
    { id: z.string(), patch: sceneMetaPatch },
    async (_h, p, a) => {
      const patch: SceneMetaPatch = a.patch;
      const next = await updateScene(p, a.id, (s) => applyPatch(s, patch), 'never');
      return { id: a.id, updated: Object.keys(patch), warnings: sceneWarnings(p, next) };
    },
  );

  tool(
    'create_scene',
    'Создаёт сцену в главе (по умолчанию в конце, position — индекс внутри главы, с 0).',
    {
      chapterId: z.string(),
      title: z.string().min(1),
      position: z.number().int().min(0).optional(),
      text: z.string().optional().describe('Начальный текст'),
      meta: sceneMetaPatch.optional().describe('Остальные метаданные'),
    },
    async (_h, p, a) => {
      await p.reloadPath(PROJECT_FILE);
      const init = applyPatch(
        { title: a.title, status: 'idea', text: a.text ?? '' } as Partial<Scene>,
        a.meta ?? {},
      );
      const s = await p.createScene(a.chapterId, { ...init, title: a.title }, a.position);
      return { id: s.id, position: p.scenePosition(s.id), warnings: sceneWarnings(p, s) };
    },
  );

  tool(
    'create_chapter',
    'Создаёт главу в томе (по умолчанию в конце).',
    { volumeId: z.string(), title: z.string().min(1), position: z.number().int().min(0).optional() },
    async (_h, p, a) => {
      await p.reloadPath(PROJECT_FILE);
      const c = await p.createChapter(a.volumeId, a.title, a.position);
      return { id: c.id };
    },
  );

  tool(
    'create_volume',
    'Создаёт том (по умолчанию в конце).',
    { title: z.string().min(1), position: z.number().int().min(0).optional() },
    async (_h, p, a) => {
      await p.reloadPath(PROJECT_FILE);
      const v = await p.createVolume(a.title, a.position);
      return { id: v.id };
    },
  );

  tool(
    'set_synopsis',
    'Короткий пересказ тома или главы (у сцены — поле synopsis в update_scene_meta). null или пустая строка убирает его.',
    {
      kind: z.enum(['volume', 'chapter']),
      id: z.string(),
      synopsis: z.string().nullable(),
    },
    async (_h, p, a) => {
      await p.reloadPath(PROJECT_FILE);
      await p.setSynopsis(a.kind, a.id, a.synopsis);
      return { id: a.id, synopsis: a.synopsis?.trim() || null };
    },
  );

  tool(
    'add_shots',
    'Добавляет кадры в сцену (раскадровка — четвёртая ступень: том → глава → сцена → кадр). ' +
      'Кадр — название и описание «что в кадре». По умолчанию в конец; position — индекс среди кадров, с 0.',
    {
      sceneId: z.string(),
      shots: z
        .array(z.object({ title: z.string().optional(), description: z.string().optional() }).strict())
        .min(1)
        .max(40),
      position: z.number().int().min(0).optional(),
    },
    async (_h, p, a) => {
      await p.reloadPath(scenePath(a.sceneId));
      const added = await p.addShots(
        a.sceneId,
        a.shots.map((s) => Object.fromEntries(Object.entries(s).filter(([, v]) => v?.trim()))),
        a.position,
      );
      return { sceneId: a.sceneId, added: added.map((s) => s.id) };
    },
  );

  tool(
    'update_shot',
    'Меняет название или описание кадра сцены; null очищает поле.',
    {
      sceneId: z.string(),
      shotId: z.string(),
      title: z.string().nullable().optional(),
      description: z.string().nullable().optional(),
    },
    async (_h, p, a) => {
      await p.reloadPath(scenePath(a.sceneId));
      await p.updateShot(a.sceneId, a.shotId, { title: a.title, description: a.description });
      return { sceneId: a.sceneId, shotId: a.shotId };
    },
  );

  tool(
    'move_shot',
    'Переставляет кадр внутри сцены на позицию position (индекс среди кадров, с 0).',
    { sceneId: z.string(), shotId: z.string(), position: z.number().int().min(0) },
    async (_h, p, a) => {
      await p.reloadPath(scenePath(a.sceneId));
      await p.moveShot(a.sceneId, a.shotId, a.position);
      return { sceneId: a.sceneId, shots: p.getScene(a.sceneId)?.shots?.map((s) => s.id) };
    },
  );

  tool(
    'move_scene',
    'Переносит сцену в главу chapterId на позицию position (индекс внутри главы, по умолчанию — в конец).',
    { sceneId: z.string(), chapterId: z.string(), position: z.number().int().min(0).optional() },
    async (_h, p, a) => {
      await p.reloadPath(PROJECT_FILE);
      await p.moveScene(a.sceneId, a.chapterId, a.position);
      return { sceneId: a.sceneId, position: p.scenePosition(a.sceneId) };
    },
  );

  tool(
    'upsert_character',
    'Создаёт персонажа (без id; нужно name) или обновляет существующего (с id): переданные поля заменяются, ' +
      'null очищает поле.',
    { data: characterData },
    async (_h, p, a) => {
      const { id, ...patch } = a.data;
      let c: Character;
      if (id) {
        await p.reloadPath(`characters/${id}.md`);
        const cur = p.characters.get(id);
        if (!cur) throw new Error(`Персонаж ${id} не найден; чтобы создать нового, не передавайте id`);
        c = applyPatch(cur, patch);
      } else {
        if (!patch.name) throw new Error('Для нового персонажа нужно name');
        c = applyPatch(p.newCharacter(patch.name), patch);
      }
      await p.saveCharacter(c);
      return { id: c.id, created: !id };
    },
  );

  tool(
    'upsert_world_entry',
    'Создаёт запись мира (без id; нужны name и type) или обновляет существующую (с id).',
    { data: worldData },
    async (_h, p, a) => {
      const { id, ...patch } = a.data;
      let w: WorldEntry;
      if (id) {
        await p.reloadPath(`world/${id}.md`);
        const cur = p.world.get(id);
        if (!cur) throw new Error(`Запись мира ${id} не найдена; чтобы создать новую, не передавайте id`);
        w = applyPatch(cur, patch);
      } else {
        if (!patch.name || !patch.type) throw new Error('Для новой записи нужны name и type');
        w = applyPatch(p.newWorldEntry(patch.name, patch.type), patch);
      }
      await p.saveWorldEntry(w);
      return { id: w.id, created: !id };
    },
  );

  if (opts.directEdits) {
    tool(
      'write_scene_text',
      'Прямая запись текста сцены, минуя предложения (включено флагом --direct-edits). Перед записью всегда ' +
        'сохраняется версия. mode: replace — заменить текст, append — дописать в конец.',
      { id: z.string(), text: z.string(), mode: z.enum(['replace', 'append']) },
      async (_h, p, a) => {
        const next = await updateScene(
          p,
          a.id,
          (s) => ({ ...s, text: a.mode === 'append' ? appendText(s.text, a.text) : a.text }),
          'always',
        );
        return { id: a.id, words: p.wordCount(a.id), length: next.text.length };
      },
      { ...WRITE, destructiveHint: true },
    );
  }
}

/** Дописывает с новой строки-абзаца, если текст не пуст. */
function appendText(prev: string, add: string): string {
  if (!prev.trim()) return add;
  const sep = prev.endsWith('\n\n') ? '' : prev.endsWith('\n') ? '\n' : '\n\n';
  return prev + sep + add;
}

/** Короткая запись результата для журнала. */
function summary(result: unknown): unknown {
  if (!result || typeof result !== 'object') return result;
  const r = result as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of ['id', 'proposalId', 'commentId', 'created', 'updated']) if (k in r) out[k] = r[k];
  if (Array.isArray(r.edits)) out.edits = r.edits.length;
  return out;
}
