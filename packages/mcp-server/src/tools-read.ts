import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  CHARACTER_ROLES,
  SCENE_STATUSES,
  WORLD_TYPES,
  characterUsage,
  worldUsage,
  manuscriptRibbon,
  readStats,
  wordsByDay,
  STRUCTURE_TEMPLATES,
  checkText,
  getRule,
  rulesFor,
  resolveRuleSettings,
  sceneMetrics,
  continuityReport,
  overview,
  plotGrid,
  search,
  timeline,
  readTranslation,
  translationLanguages,
  translationState,
  translationStatus,
} from '@pero/core';
import { z } from 'zod';
import { characterProfile, fail, json, sceneMeta, slice, structureOf, worldProfile } from './format.js';
import type { ProjectHost, ProjectRegistry } from './host.js';

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;

/**
 * Регистрирует инструменты чтения (SPEC 6.2). При нескольких проектах у каждого инструмента
 * появляется обязательный параметр `project`.
 */
export function registerReadTools(server: McpServer, registry: ProjectRegistry): void {
  const projectParam = registry.multi
    ? { project: z.enum(registry.names as [string, ...string[]]).describe('Имя проекта') }
    : {};

  /** Обёртка: находит проект, ловит ошибки и превращает их в понятный ответ. */
  function tool<S extends z.ZodRawShape>(
    name: string,
    description: string,
    shape: S,
    run: (host: ProjectHost, args: z.objectOutputType<S, z.ZodTypeAny>) => Promise<CallToolResult>,
  ): void {
    const inputSchema = { ...projectParam, ...shape };
    server.registerTool(name, { description, inputSchema, annotations: READ_ONLY }, (async (
      args: Record<string, unknown>,
    ) => {
      try {
        const host = registry.resolve(args.project as string | undefined);
        return await run(host, args as z.objectOutputType<S, z.ZodTypeAny>);
      } catch (e) {
        return fail((e as Error).message);
      }
    }) as never);
  }

  tool(
    'get_overview',
    'Сводка проекта: название, цель и число слов, сцены по статусам, счётчики, все предупреждения. ' +
      'structure — шаблон структуры проекта: для каждого бита идеальное место (at, % рукописи), сцены с этим битом, ' +
      'их место на ленте (start–end, %) и отклонение; off — отклонение больше 10 %. ' +
      'templates — все шаблоны с ID битов. wordsByDay — прирост слов за последние 14 дней.',
    {},
    async (h) => {
      const ctx = await h.ctx();
      const r = manuscriptRibbon(ctx);
      const stats = await readStats(ctx.project.fs);
      return json({
        ...overview(ctx),
        structure: r.template && {
          template: r.template.id,
          name: r.template.name.ru,
          beats: r.beats.map((b) => ({
            id: b.beat.id,
            name: b.beat.name.ru,
            at: b.beat.at,
            scenes: b.scenes.map((s) => ({ id: s.sceneId, start: s.start, end: s.end })),
            deviation: b.deviation,
            off: b.off || undefined,
          })),
          unknownBeats: r.unknownBeats,
        },
        templates: STRUCTURE_TEMPLATES.map((t) => ({
          id: t.id,
          name: t.name.ru,
          beats: t.beats.map((b) => b.id),
        })),
        wordsByDay: wordsByDay(stats, 14).filter((d) => d.written !== 0),
      });
    },
  );

  tool(
    'get_structure',
    'Дерево томов, глав и сцен в порядке повествования: id, название, статус, слова, POV, синопсис (у томов и глав — пересказ), ' +
      'shots — число кадров сцены (сами кадры — в read_scene). ' +
      'unplaced — сцены вне структуры.',
    { synopsis: z.boolean().optional().describe('Включать синопсисы (по умолчанию да)') },
    async (h, a) => json(structureOf(await h.get(), a.synopsis ?? true)),
  );

  tool(
    'read_scene',
    'Метаданные и текст сцены (Markdown). Длинный текст отдаётся частями: offset/limit в символах, ' +
      'nextOffset — откуда читать дальше.',
    {
      id: z.string().describe('ID сцены'),
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(100000).optional().describe('По умолчанию 20000 символов'),
    },
    async (h, a) => {
      const p = await h.get();
      const s = p.getScene(a.id);
      if (!s) return fail(`Сцена ${a.id} не найдена`);
      const pos = p.scenePosition(a.id);
      return json({
        ...sceneMeta(s),
        words: p.wordCount(a.id),
        position: pos ?? 'unplaced',
        ...slice(s.text, a.offset, a.limit),
      });
    },
  );

  tool(
    'search',
    'Полнотекстовый поиск по сценам, персонажам, миру и заметкам (без учёта регистра и е/ё). ' +
      'Фильтры status/pov/character/arc/chapterId ограничивают поиск сценами.',
    {
      query: z.string().min(1),
      kinds: z.array(z.enum(['scene', 'character', 'world', 'note'])).optional(),
      status: z.array(z.enum(SCENE_STATUSES)).optional(),
      pov: z.string().optional().describe('ID персонажа-рассказчика'),
      character: z.string().optional().describe('ID персонажа, отмеченного в сцене'),
      arc: z.string().optional().describe('ID арки'),
      chapterId: z.string().optional(),
      limit: z.number().int().min(1).max(500).optional().describe('По умолчанию 50'),
    },
    async (h, a) => {
      const { query, project: _p, ...filters } = a as typeof a & { project?: string };
      return json(search(await h.get(), query, filters));
    },
  );

  tool(
    'list_characters',
    'Персонажи: id, имя, роль, варианты имени, число сцен и POV-сцен.',
    { role: z.enum(CHARACTER_ROLES).optional() },
    async (h, a) => {
      const ctx = await h.ctx();
      const usage = new Map(characterUsage(ctx).map((u) => [u.id, u]));
      const list = [...ctx.project.characters.values()]
        .filter((c) => !a.role || c.role === a.role)
        .map((c) => ({
          id: c.id,
          name: c.name,
          role: c.role,
          aliases: c.aliases,
          scenes: usage.get(c.id)?.scenes.length ?? 0,
          povScenes: usage.get(c.id)?.povScenes.length ?? 0,
        }));
      return json(list);
    },
  );

  tool(
    'get_character',
    'Полный профиль персонажа (мотивы, изъян, речь, отношения, заметки) и статистика появления в истории.',
    { id: z.string() },
    async (h, a) => {
      const ctx = await h.ctx();
      const c = ctx.project.characters.get(a.id);
      if (!c) return fail(`Персонаж ${a.id} не найден`);
      return json({ ...characterProfile(c), usage: characterUsage(ctx, a.id)[0] });
    },
  );

  tool(
    'get_character_usage',
    'Присутствие персонажей по сценам: где отмечены, где POV, где только упомянуты, первое и последнее ' +
      'появление, самый долгий перерыв (longestGap) и сколько сцен отсутствуют к концу (absentAtEnd). ' +
      'Без id — по всем персонажам, отсортировано по длине перерыва.',
    { id: z.string().optional().describe('ID персонажа; без него — все') },
    async (h, a) => {
      const ctx = await h.ctx();
      if (a.id && !ctx.project.characters.has(a.id)) return fail(`Персонаж ${a.id} не найден`);
      const list = characterUsage(ctx, a.id).sort(
        (x, y) => Math.max(y.longestGap.scenes, y.absentAtEnd) - Math.max(x.longestGap.scenes, x.absentAtEnd),
      );
      return json({ totalScenes: ctx.scenes.length, characters: list });
    },
  );

  tool(
    'list_world',
    'Записи мира (места, предметы, организации, термины, события): id, название, тип, описание, ' +
      'число упоминаний и сцен.',
    { type: z.enum(WORLD_TYPES).optional() },
    async (h, a) => {
      const ctx = await h.ctx();
      const list = worldUsage(ctx)
        .filter((u) => !a.type || u.type === a.type)
        .map((u) => ({
          id: u.id,
          name: u.name,
          type: u.type,
          description: ctx.project.world.get(u.id)!.description,
          mentions: u.mentions,
          scenes: u.scenes.length,
        }));
      return json(list);
    },
  );

  tool(
    'get_world_entry',
    'Запись мира целиком и где она встречается: сцены-места действия и упоминания в тексте.',
    { id: z.string() },
    async (h, a) => {
      const ctx = await h.ctx();
      const w = ctx.project.world.get(a.id);
      if (!w) return fail(`Запись мира ${a.id} не найдена`);
      const scenes = worldUsage(ctx, w.id)[0]!.scenes.map((s) => ({ ...s, place: s.place || undefined }));
      return json({ ...worldProfile(w), scenes });
    },
  );

  tool(
    'get_plot_grid',
    'Сюжетная сетка. columns — сцены по порядку с главами. arcs — для каждой арки список сцен, где она есть. ' +
      'characters — для каждого персонажа сцены, где он POV, отмечен (tagged) и только упомянут (mentioned).',
    {},
    async (h) => {
      const g = plotGrid(await h.ctx());
      const ids = g.columns.map((c) => c.sceneId);
      const pick = <T>(cells: T[], pred: (c: T) => boolean): string[] =>
        ids.filter((_, i) => pred(cells[i]!));
      return json({
        columns: g.columns.map((c) => ({ id: c.sceneId, title: c.title, chapter: c.chapterId })),
        chapters: Object.fromEntries(g.columns.map((c) => [c.chapterId, c.chapterTitle])),
        arcs: g.arcs.map((a) => ({ id: a.id, name: a.name, scenes: pick(a.cells, Boolean) })),
        characters: g.characters.map((c) => ({
          id: c.id,
          name: c.name,
          pov: pick(c.cells, (x) => x === 'pov'),
          tagged: pick(c.cells, (x) => x === 'tagged'),
          mentioned: pick(c.cells, (x) => x === 'mentioned'),
        })),
      });
    },
  );

  tool(
    'get_translation',
    'Перевод сцены на другой язык (параллельный перевод): название, текст и состояние — ' +
      'missing (нет), stale (оригинал правили после перевода), done. Оригинал читай через read_scene.',
    { sceneId: z.string(), lang: z.string().describe('Код языка перевода, например en') },
    async (h, a) => {
      const p = await h.get();
      const s = p.getScene(a.sceneId);
      if (!s) return fail(`Сцена ${a.sceneId} не найдена`);
      const t = await readTranslation(p.fs, a.lang, a.sceneId);
      return json({
        sceneId: a.sceneId,
        lang: a.lang,
        state: translationState(s.text, t),
        title: t?.title,
        text: t?.text,
        updated: t?.updated,
      });
    },
  );

  tool(
    'get_translation_status',
    'Состояние перевода всех сцен на язык (в порядке рукописи) и список языков перевода проекта.',
    { lang: z.string().describe('Код языка перевода, например en') },
    async (h, a) => {
      const p = await h.get();
      const st = await translationStatus(p, a.lang);
      return json({
        languages: translationLanguages(p),
        bookLanguage: p.meta.settings.language || 'ru',
        lang: st.lang,
        done: st.done,
        stale: st.stale,
        missing: st.missing,
        scenes: st.items.filter((i) => i.state !== 'done'),
      });
    },
  );

  tool(
    'get_timeline',
    'Хронология: сцены по дате внутри истории с номером в порядке повествования (order), пометкой ' +
      'флешбэка и возрастом персонажей на дату сцены; undated — сцены без даты.',
    {},
    async (h) => json(timeline(await h.ctx())),
  );

  tool(
    'get_continuity_report',
    'Противоречия и пробелы: пропавшие персонажи, застрявшие арки, сцены без POV, ошибки дат и возраста, ' +
      'упомянутые, но не отмеченные персонажи, ссылки на несуществующие сущности, проблемы файлов проекта.',
    {
      kinds: z
        .array(z.string())
        .optional()
        .describe(
          'Только эти виды: arc_stalled, arc_unused, character_absent, character_unused, mentioned_not_tagged, ' +
            'scene_no_pov, pov_not_tagged, unknown_reference, invalid_date, before_birth, after_death, project_issue',
        ),
    },
    async (h, a) => {
      const all = continuityReport(await h.ctx());
      return json(a.kinds ? all.filter((w) => a.kinds!.includes(w.kind)) : all);
    },
  );

  tool(
    'check_rules',
    'Проверка текста правилами письма (канцелярит, фильтр-глаголы, повторы, длинные предложения, ' +
      'типографика и др.) с настройками проекта, плюс метрики: слова, предложения, средняя длина, ' +
      'доля диалога, индекс читаемости. Передайте sceneId или text.',
    {
      sceneId: z.string().optional().describe('ID сцены'),
      text: z.string().optional().describe('Произвольный текст вместо сцены'),
      rules: z.array(z.string()).optional().describe('Только эти правила (id)'),
    },
    async (h, a) => {
      if (!a.sceneId === (a.text === undefined)) return fail('Укажите ровно одно из: sceneId или text');
      const p = await h.get();
      let text = a.text ?? '';
      if (a.sceneId) {
        const s = p.getScene(a.sceneId);
        if (!s) return fail(`Сцена ${a.sceneId} не найдена`);
        text = s.text;
      }
      const settings = resolveRuleSettings(p.meta.settings.rules);
      const language = p.meta.settings.language;
      const issues = checkText(text, settings, rulesFor(language)).filter(
        (i) => !a.rules || a.rules.includes(i.ruleId),
      );
      return json({
        sceneId: a.sceneId,
        metrics: sceneMetrics(text, language),
        count: issues.length,
        issues: issues.map((i) => ({
          ruleId: i.ruleId,
          title: getRule(i.ruleId, language)?.title,
          severity: i.severity,
          from: i.from,
          to: i.to,
          fragment: text.slice(i.from, i.to),
          message: i.message,
          suggestion: i.suggestion,
        })),
      });
    },
  );
}
