import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Project, applyProposalEdits, buildContext, listProposals, plotGrid, readMcpLog } from '@pero/core';
import { NodeFsAdapter } from '@pero/core/node';
import { afterEach, describe, expect, it } from 'vitest';
import type { ServerOptions } from '../src/args.js';
import { createServer } from '../src/server.js';
import { clientAuthor } from '../src/tools-write.js';

const EXAMPLE = fileURLToPath(new URL('../../../examples/lighthouse', import.meta.url));
const cleanup: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

async function setup(opts: Partial<ServerOptions> = {}) {
  const base = await fsp.mkdtemp(path.join(os.tmpdir(), 'pero-mcpw-'));
  cleanup.push(() => fsp.rm(base, { recursive: true, force: true }));
  const dir = path.join(base, 'lighthouse');
  await fsp.cp(EXAMPLE, dir, { recursive: true });
  const { server, registry } = await createServer({
    projects: [dir],
    readonly: false,
    directEdits: false,
    ...opts,
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  cleanup.push(async () => {
    await client.close();
    registry.close();
  });
  const fs = new NodeFsAdapter(dir);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- ответы разбираем как есть
  const call = async <T = any>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
    const r = (await client.callTool({ name, arguments: args })) as {
      content: { text: string }[];
      isError?: boolean;
    };
    if (r.isError) throw new Error(r.content[0]!.text);
    return JSON.parse(r.content[0]!.text) as T;
  };
  return { dir, fs, client, call };
}

const WRITE_TOOLS = [
  'add_comment',
  'add_shots',
  'create_chapter',
  'create_scene',
  'create_volume',
  'move_scene',
  'move_shot',
  'propose_edit',
  'set_synopsis',
  'set_translation',
  'update_scene_meta',
  'update_shot',
  'upsert_character',
  'upsert_world_entry',
];

describe('MCP: запись', () => {
  it('набор инструментов зависит от флагов', async () => {
    const names = async (o: Partial<ServerOptions>) =>
      (await (await setup(o)).client.listTools()).tools.map((t) => t.name);
    const normal = await names({});
    expect(WRITE_TOOLS.every((t) => normal.includes(t))).toBe(true);
    expect(normal).not.toContain('write_scene_text');
    expect(await names({ directEdits: true })).toContain('write_scene_text');
    const ro = await names({ readonly: true });
    expect(ro.some((t) => WRITE_TOOLS.includes(t) || t === 'write_scene_text')).toBe(false);
    // Ни одного инструмента удаления.
    expect(normal.some((t) => /delete|remove/.test(t))).toBe(false);
  });

  it('propose_edit создаёт предложение, текст не меняется', async () => {
    const { fs, call } = await setup();
    const before = await fs.readText('scenes/s1.md');
    const r = await call('propose_edit', {
      sceneId: 's1',
      comment: 'Убираю «вдруг»',
      edits: [
        { find: 'она вдруг поняла', replace: 'она поняла' },
        { find: 'ей стало страшно', replace: 'у неё вспотели ладони' },
      ],
    });
    expect(r.proposalId).toMatch(/^p_/);
    expect(r.edits).toHaveLength(2);
    expect(await fs.readText('scenes/s1.md')).toBe(before);
    const [p] = await listProposals(fs);
    expect(p).toMatchObject({ sceneId: 's1', kind: 'edit', comment: 'Убираю «вдруг»', status: 'pending' });
    // Автор — программа, подключившаяся к серверу (clientInfo.name).
    expect(p!.author).toBe('test');
    const project = await Project.open(fs);
    const applied = applyProposalEdits(project.getScene('s1')!.text, p!.edits);
    expect(applied.text).toContain('она поняла, что темнота');
    expect(applied.text).toContain('у неё вспотели ладони');
  });

  it('понятные ошибки propose_edit', async () => {
    const { call } = await setup();
    await expect(
      call('propose_edit', { sceneId: 's1', edits: [{ find: 'нет такого', replace: 'x' }] }),
    ).rejects.toThrow(/не найден/);
    await expect(
      call('propose_edit', { sceneId: 's1', edits: [{ find: 'Вера', replace: 'Она' }] }),
    ).rejects.toThrow(/occurrence/);
    await expect(
      call('propose_edit', { sceneId: 'nope', edits: [{ find: 'a', replace: 'b' }] }),
    ).rejects.toThrow(/не найдена/);
  });

  it('add_comment — заметка на полях', async () => {
    const { fs, call } = await setup();
    const r = await call('add_comment', { sceneId: 's1', anchorText: 'Кабель перерезан', comment: 'Кто?' });
    expect(r.anchor).toBe('Кабель перерезан');
    const [c] = await listProposals(fs);
    expect(c).toMatchObject({ kind: 'comment', comment: 'Кто?', id: r.commentId });
  });

  it('update_scene_meta: правка, очистка, предупреждения, неизвестные поля отклоняются', async () => {
    const { fs, call } = await setup();
    const r = await call('update_scene_meta', {
      id: 's6',
      patch: { pov: 'ch_vera', synopsis: null, characters: ['ch_vera', 'ch_ghost'], status: 'revised' },
    });
    expect(r.warnings).toEqual(['Персонаж ch_ghost не найден']);
    const s = (await Project.open(fs)).getScene('s6')!;
    expect(s).toMatchObject({ pov: 'ch_vera', status: 'revised', characters: ['ch_vera', 'ch_ghost'] });
    expect(s.synopsis).toBeUndefined();
    await expect(call('update_scene_meta', { id: 's6', patch: { text: 'x' } })).rejects.toThrow();
    // Неизвестные поля frontmatter в файле не теряются.
    await call('update_scene_meta', { id: 's1', patch: { beat: 'hook' } });
    expect(await fs.readText('scenes/s1.md')).toContain('mood: тревога');
  });

  it('update_scene_meta: вид итога — да / да, но / нет / нет, и; null очищает', async () => {
    const { fs, call } = await setup();
    await call('update_scene_meta', {
      id: 's6',
      patch: { outcomeType: 'yesBut', outcome: 'Нашла, но поздно' },
    });
    expect((await Project.open(fs)).getScene('s6')!.outcomeType).toBe('yesBut');
    await expect(call('update_scene_meta', { id: 's6', patch: { outcomeType: 'maybe' } })).rejects.toThrow();
    await call('update_scene_meta', { id: 's6', patch: { outcomeType: null } });
    expect((await Project.open(fs)).getScene('s6')!.outcomeType).toBeUndefined();
  });

  it('пересказ тома и главы, кадры сцены: добавить, изменить, переставить; удаления нет', async () => {
    const { fs, call } = await setup();
    const p0 = await Project.open(fs);
    const vol = p0.meta.volumes[0]!;
    const ch = vol.chapters[0]!;
    await call('set_synopsis', { kind: 'volume', id: vol.id, synopsis: 'Поиски брата' });
    await call('set_synopsis', { kind: 'chapter', id: ch.id, synopsis: 'Маяк гаснет' });
    const tree = await call('get_structure');
    expect(tree.volumes[0]).toMatchObject({ synopsis: 'Поиски брата' });
    expect(tree.volumes[0].chapters[0]).toMatchObject({ synopsis: 'Маяк гаснет' });
    await expect(call('set_synopsis', { kind: 'chapter', id: 'нет', synopsis: 'x' })).rejects.toThrow();

    const r = await call('add_shots', {
      sceneId: 's1',
      shots: [{ title: 'Потолок', description: 'Вспышки' }, { title: 'Дорога' }],
    });
    expect(r.added).toHaveLength(2);
    await call('update_shot', { sceneId: 's1', shotId: r.added[1], description: 'Вера идёт к мысу' });
    const moved = await call('move_shot', { sceneId: 's1', shotId: r.added[1], position: 0 });
    expect(moved.shots).toEqual([r.added[1], r.added[0]]);
    const scene = await call('read_scene', { id: 's1' });
    expect(scene.shots[0]).toEqual({ id: r.added[1], title: 'Дорога', description: 'Вера идёт к мысу' });
    expect((await call('get_structure')).volumes[0].chapters[0].scenes[0].shots).toBe(2);
    await expect(call('add_shots', { sceneId: 's1', shots: [{ image: 'x.png' }] })).rejects.toThrow();
  });

  it('структура: том, глава, сцена, перенос', async () => {
    const { fs, call } = await setup();
    const v = await call('create_volume', { title: 'Том 3' });
    const c = await call('create_chapter', { volumeId: v.id, title: 'Глава 5' });
    const s = await call('create_scene', {
      chapterId: c.id,
      title: 'Эпилог',
      text: 'Весной маяк покрасили.',
      meta: { pov: 'ch_vera', status: 'draft' },
    });
    await call('move_scene', { sceneId: 's8', chapterId: c.id, position: 0 });
    const p = await Project.open(fs);
    expect(p.findChapter(c.id)!.chapter.scenes).toEqual(['s8', s.id]);
    expect(p.getScene(s.id)).toMatchObject({
      title: 'Эпилог',
      pov: 'ch_vera',
      status: 'draft',
      text: 'Весной маяк покрасили.',
    });
    expect(p.issues).toEqual([]);
  });

  it('персонажи и мир: создание и обновление', async () => {
    const { fs, call } = await setup();
    const n = await call('upsert_character', {
      data: { name: 'Пётр', role: 'secondary', speech: 'Коротко' },
    });
    expect(n.created).toBe(true);
    await call('upsert_character', { data: { id: 'ch_vera', fear: 'Темнота', appearance: null } });
    const w = await call('upsert_world_entry', { data: { name: 'Лодка «Чайка»', type: 'item' } });
    const p = await Project.open(fs);
    expect(p.characters.get(n.id)).toMatchObject({ name: 'Пётр', role: 'secondary', speech: 'Коротко' });
    expect(p.characters.get('ch_vera')!.fear).toBe('Темнота');
    expect(p.characters.get('ch_vera')!.appearance).toBeUndefined();
    expect(p.world.get(w.id)).toMatchObject({ name: 'Лодка «Чайка»', type: 'item' });
    await expect(call('upsert_character', { data: { id: 'ch_none', name: 'X' } })).rejects.toThrow(
      /не найден/,
    );
    await expect(call('upsert_world_entry', { data: { name: 'Без типа' } })).rejects.toThrow(/type/);
  });

  it('write_scene_text только с --direct-edits, всегда со снапшотом', async () => {
    const { fs, call } = await setup({ directEdits: true });
    await call('write_scene_text', { id: 's2', text: 'Новый абзац.', mode: 'append' });
    let p = await Project.open(fs);
    expect(p.getScene('s2')!.text.endsWith('\n\nНовый абзац.')).toBe(true);
    expect(await p.listSnapshots('s2')).toHaveLength(1);
    await call('write_scene_text', { id: 's2', text: 'Только это.', mode: 'replace' });
    p = await Project.open(fs);
    expect(p.getScene('s2')!.text).toBe('Только это.');
    expect(await p.listSnapshots('s2')).toHaveLength(2);
  });

  it('пишет журнал каждого вызова записи, включая ошибки', async () => {
    const { fs, call } = await setup();
    await call('add_comment', { sceneId: 's1', anchorText: 'Кабель перерезан', comment: 'Кто?' });
    await call('create_volume', { title: 'Том 3' }).catch(() => undefined);
    await call('propose_edit', { sceneId: 's1', edits: [{ find: 'нет', replace: 'x' }] }).catch(
      () => undefined,
    );
    await call('get_overview');
    const log = await readMcpLog(fs);
    expect(log.map((l) => [l.tool, l.ok])).toEqual([
      ['add_comment', true],
      ['create_volume', true],
      ['propose_edit', false],
    ]);
  });

  it('чтение видит результат записи сразу', async () => {
    const { call } = await setup();
    await call('update_scene_meta', { id: 's6', patch: { pov: 'ch_vera' } });
    const report = await call('get_continuity_report', { kinds: ['scene_no_pov'] });
    expect(report).toEqual([]);
  });

  it('путь вне проекта не принимается', async () => {
    const { call } = await setup();
    await expect(call('update_scene_meta', { id: '../outside', patch: { title: 'x' } })).rejects.toThrow();
    await expect(call('upsert_character', { data: { id: '..', name: 'x' } })).rejects.toThrow();
  });
});

describe('MCP: сетка совпадает с той, что рисует приложение', () => {
  it('get_plot_grid = plotGrid(buildContext(project)) и после правок', async () => {
    const { fs, call } = await setup();
    await call('update_scene_meta', {
      id: 's3',
      patch: { arcs: ['a1', 'a3'], characters: ['ch_vera', 'ch_tamara'] },
    });
    const fromMcp = await call('get_plot_grid');
    const g = plotGrid(buildContext(await Project.open(fs)));
    const ids = g.columns.map((c) => c.sceneId);
    const pick = <T>(cells: T[], pred: (c: T) => boolean) => ids.filter((_, i) => pred(cells[i]!));
    expect(fromMcp.columns.map((c: { id: string }) => c.id)).toEqual(ids);
    expect(fromMcp.arcs).toEqual(
      g.arcs.map((a) => ({ id: a.id, name: a.name, scenes: pick(a.cells, Boolean) })),
    );
    for (const row of g.characters) {
      const m = fromMcp.characters.find((c: { id: string }) => c.id === row.id);
      for (const kind of ['pov', 'tagged', 'mentioned'] as const) {
        expect(m[kind] ?? []).toEqual(pick(row.cells, (x) => x === kind));
      }
    }
    expect(fromMcp.arcs.find((a: { id: string }) => a.id === 'a3').scenes).toContain('s3');
  });
});

describe('MCP: структура', () => {
  it('get_overview отдаёт шаблон, места битов и список шаблонов; неизвестный бит — предупреждение', async () => {
    const { call } = await setup();
    const o = await call('get_overview');
    expect(o.structure.template).toBe('three_act');
    const mid = o.structure.beats.find((b: { id: string }) => b.id === 'midpoint');
    expect(mid).toMatchObject({ at: 50, scenes: [{ id: 's6' }] });
    expect(o.templates.map((t: { id: string }) => t.id)).toEqual([
      'three_act',
      'save_the_cat',
      'hero_journey',
      'seven_point',
    ]);
    const r = await call('update_scene_meta', { id: 's2', patch: { beat: 'catalyst' } });
    expect(r.warnings[0]).toMatch(/нет в шаблоне three_act/);
    const ok = await call('update_scene_meta', { id: 's2', patch: { beat: 'setup' } });
    expect(ok.warnings ?? []).toEqual([]);
  });
});

describe('автор предложений', () => {
  it('по имени MCP-клиента: Claude — claude, другие — своё имя', () => {
    expect(clientAuthor('claude-ai')).toBe('claude');
    expect(clientAuthor('Claude Code')).toBe('claude');
    expect(clientAuthor(undefined)).toBe('claude');
    expect(clientAuthor('  ')).toBe('claude');
    expect(clientAuthor('LM Studio')).toBe('LM Studio');
    expect(clientAuthor('x'.repeat(100))).toHaveLength(40);
  });
});

describe('MCP: перевод', () => {
  it('set_translation пишет перевод и добавляет язык; get_translation и статус его видят', async () => {
    const { fs, call } = await setup();
    const before = await fs.readText('scenes/s1.md');
    const r = await call('set_translation', {
      sceneId: 's1',
      lang: 'EN',
      title: 'Night',
      text: 'The light went out.',
    });
    expect(r).toMatchObject({ sceneId: 's1', lang: 'en', title: 'Night' });
    expect(await fs.readText('scenes/s1.md')).toBe(before);
    const t = await call('get_translation', { sceneId: 's1', lang: 'en' });
    expect(t).toMatchObject({ state: 'done', title: 'Night', text: 'The light went out.' });
    const st = await call('get_translation_status', { lang: 'en' });
    expect(st.languages).toEqual(['en']);
    expect(st.done).toBe(1);
    expect(st.scenes.map((s: { sceneId: string }) => s.sceneId)).not.toContain('s1');
    await expect(call('set_translation', { sceneId: 'nope', lang: 'en', text: 'x' })).rejects.toThrow(
      /не найдена/,
    );
    await expect(call('set_translation', { sceneId: 's1', lang: 'ru', text: 'x' })).rejects.toThrow(
      /язык самой книги/,
    );
    const log = await readMcpLog(fs);
    expect(log.filter((e) => e.tool === 'set_translation').map((e) => e.ok)).toEqual([true, false, false]);
  });
});
