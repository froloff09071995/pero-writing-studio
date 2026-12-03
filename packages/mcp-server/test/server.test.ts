import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import type { ServerOptions } from '../src/args.js';
import { createServer } from '../src/server.js';

const EXAMPLE = fileURLToPath(new URL('../../../examples/lighthouse', import.meta.url));
const cleanup: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

async function copyExample(name = 'lighthouse'): Promise<string> {
  const base = await fsp.mkdtemp(path.join(os.tmpdir(), 'pero-mcp-'));
  cleanup.push(() => fsp.rm(base, { recursive: true, force: true }));
  const dir = path.join(base, name);
  await fsp.cp(EXAMPLE, dir, { recursive: true });
  return dir;
}

async function connect(opts: Partial<ServerOptions>): Promise<Client> {
  const { server, registry } = await createServer({
    projects: [],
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
  return client;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- в тестах ответы разбираем как есть
async function call<T = any>(client: Client, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = (await client.callTool({ name, arguments: args })) as {
    content: { text: string }[];
    isError?: boolean;
  };
  if (r.isError) throw new Error(r.content[0]!.text);
  return JSON.parse(r.content[0]!.text) as T;
}

describe('MCP: check_rules', () => {
  it('проверяет сцену и произвольный текст с настройками проекта', async () => {
    const client = await connect({ projects: [EXAMPLE] });
    const r = await call(client, 'check_rules', { sceneId: 's3' });
    expect(r.metrics.words).toBeGreaterThan(100);
    expect(r.issues.map((i: { ruleId: string }) => i.ruleId)).toContain('long_paragraph');
    for (const i of r.issues) expect(i.fragment.length).toBeGreaterThan(0);
    const t = await call(client, 'check_rules', { text: 'Вдруг было очень холодно.', rules: ['suddenly'] });
    expect(t.issues).toEqual([
      expect.objectContaining({ ruleId: 'suddenly', fragment: 'Вдруг', from: 0, to: 5 }),
    ]);
    await expect(call(client, 'check_rules', {})).rejects.toThrow('sceneId');
    await expect(call(client, 'check_rules', { sceneId: 'nope' })).rejects.toThrow('не найдена');
  });
});

describe('MCP: инструменты чтения', () => {
  it('регистрирует все инструменты чтения с пометкой readOnly', async () => {
    const client = await connect({ projects: [EXAMPLE], readonly: true });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'check_rules',
        'get_character',
        'get_character_usage',
        'get_continuity_report',
        'get_overview',
        'get_plot_grid',
        'get_structure',
        'get_timeline',
        'get_translation',
        'get_translation_status',
        'list_characters',
        'list_world',
        'get_world_entry',
        'read_scene',
        'search',
      ].sort(),
    );
    expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
    expect(tools.some((t) => 'project' in ((t.inputSchema.properties as object) ?? {}))).toBe(false);
  });

  it('какие персонажи пропадают дольше всего — Ильдар (6 сцен между «Свет погас» и «Свет зажёгся»)', async () => {
    const client = await connect({ projects: [EXAMPLE] });
    const r = await call(client, 'get_character_usage');
    expect(r.totalScenes).toBe(8);
    expect(r.characters[0]).toMatchObject({
      id: 'ch_ildar',
      longestGap: { scenes: 6, afterSceneId: 's1', untilSceneId: 's8' },
    });
    const one = await call(client, 'get_character_usage', { id: 'ch_gleb' });
    expect(one.characters).toHaveLength(1);
    expect(one.characters[0].povScenes).toEqual(['s5']);
  });

  it('обзор, структура, сцена частями', async () => {
    const client = await connect({ projects: [EXAMPLE] });
    const o = await call(client, 'get_overview');
    expect(o).toMatchObject({ title: 'Маяк на Северном мысу', wordTarget: 90000, scenes: 8 });
    expect(o.warnings.some((w: { kind: string }) => w.kind === 'arc_stalled')).toBe(true);

    const st = await call(client, 'get_structure');
    expect(st.volumes[0].chapters[0].scenes[0]).toMatchObject({
      id: 's1',
      title: 'Свет погас',
      pov: 'ch_vera',
    });
    expect(st.volumes[0].chapters[0].scenes[0].synopsis).toBeDefined();
    const noSyn = await call(client, 'get_structure', { synopsis: false });
    expect(noSyn.volumes[0].chapters[0].scenes[0].synopsis).toBeUndefined();

    const part = await call(client, 'read_scene', { id: 's1', limit: 100 });
    expect(part).toMatchObject({
      id: 's1',
      status: 'revised',
      offset: 0,
      nextOffset: 100,
      extra: { mood: 'тревога' },
    });
    expect(part.text).toHaveLength(100);
    expect(part.position).toMatchObject({ volumeId: 'v1', chapterId: 'c1', order: 0 });
    const rest = await call(client, 'read_scene', { id: 's1', offset: 100, limit: 100000 });
    expect(rest.nextOffset).toBeUndefined();
    expect(part.text + rest.text).toHaveLength(part.totalLength);

    await expect(call(client, 'read_scene', { id: 'нет' })).rejects.toThrow(/не найдена/);
  });

  it('поиск, персонажи, мир, сетка, хронология, связность', async () => {
    const client = await connect({ projects: [EXAMPLE] });
    const s = await call(client, 'search', { query: 'журнал', kinds: ['scene'], limit: 2 });
    expect(s.hits).toHaveLength(2);
    expect(s.total).toBeGreaterThan(2);

    const chars = await call(client, 'list_characters', { role: 'antagonist' });
    expect(chars).toEqual([expect.objectContaining({ id: 'ch_tamara', scenes: 3 })]);
    const vera = await call(client, 'get_character', { id: 'ch_vera' });
    expect(vera).toMatchObject({
      name: 'Вера Соколова',
      role: 'protagonist',
      usage: { povScenes: expect.any(Array) },
    });

    const world = await call(client, 'list_world', { type: 'term' });
    expect(world).toEqual([expect.objectContaining({ id: 'w_suloy' })]);
    expect(world[0].mentions).toBeGreaterThan(0);
    const lh = await call(client, 'get_world_entry', { id: 'w_lighthouse' });
    expect(lh.scenes.some((x: { id: string; place?: boolean }) => x.id === 's1' && x.place)).toBe(true);

    const grid = await call(client, 'get_plot_grid');
    expect(grid.columns).toHaveLength(8);
    expect(grid.arcs.find((a: { id: string }) => a.id === 'a3').scenes).toEqual(['s1', 's8']);
    const ildar = grid.characters.find((c: { id: string }) => c.id === 'ch_ildar');
    expect(ildar.tagged).toEqual(['s1', 's8']);
    expect(ildar.mentioned).toContain('s7');

    const t = await call(client, 'get_timeline');
    expect(t.dated[0]).toMatchObject({ sceneId: 's5', flashback: true });

    const rep = await call(client, 'get_continuity_report', { kinds: ['scene_no_pov'] });
    expect(rep).toEqual([expect.objectContaining({ kind: 'scene_no_pov', sceneId: 's6' })]);
  });

  it('видит изменения файлов без перезапуска', async () => {
    const dir = await copyExample();
    const client = await connect({ projects: [dir] });
    expect((await call(client, 'read_scene', { id: 's2' })).title).toBe('Почта');
    const file = path.join(dir, 'scenes/s2.md');
    await fsp.writeFile(file, (await fsp.readFile(file, 'utf8')).replace('title: Почта', 'title: На почте'));
    let title = '';
    for (let i = 0; i < 40 && title !== 'На почте'; i++) {
      await new Promise((r) => setTimeout(r, 50));
      title = (await call(client, 'read_scene', { id: 's2' })).title;
    }
    expect(title).toBe('На почте');
  });
});

describe('MCP: ресурсы и промпты', () => {
  it('pero://project и файлы сущностей', async () => {
    const client = await connect({ projects: [EXAMPLE] });
    const { resources } = await client.listResources();
    const uris = resources.map((r) => r.uri);
    expect(uris).toContain('pero://project');
    expect(uris).toContain('pero://scene/s1');
    expect(uris).toContain('pero://character/ch_vera');
    expect(uris).toContain('pero://world/w_suloy');

    const proj = await client.readResource({ uri: 'pero://project' });
    const data = JSON.parse((proj.contents[0] as { text: string }).text);
    expect(data.structure.volumes).toHaveLength(2);

    const scene = await client.readResource({ uri: 'pero://scene/s1' });
    const text = (scene.contents[0] as { text: string }).text;
    expect(text).toBe(await fsp.readFile(path.join(EXAMPLE, 'scenes/s1.md'), 'utf8'));
    await expect(client.readResource({ uri: 'pero://scene/nope' })).rejects.toThrow();
  });

  it('пять промптов', async () => {
    const client = await connect({ projects: [EXAMPLE] });
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name).sort()).toEqual(
      [
        'character_voice_check',
        'continue_scene',
        'continuity_check',
        'review_scene',
        'translate_scene',
      ].sort(),
    );
    const p = await client.getPrompt({ name: 'review_scene', arguments: { sceneId: 's3' } });
    expect((p.messages[0]!.content as { text: string }).text).toContain('s3');
  });
});

describe('MCP: несколько проектов', () => {
  it('добавляет параметр project и префикс в адреса ресурсов', async () => {
    const a = await copyExample('Маяк');
    const b = await copyExample('Второй');
    const client = await connect({ projects: [a, b] });
    const { tools } = await client.listTools();
    const schema = tools.find((t) => t.name === 'get_overview')!.inputSchema as {
      properties: Record<string, { enum?: string[] }>;
      required?: string[];
    };
    expect(schema.properties.project!.enum).toEqual(['Маяк', 'Второй']);
    expect(schema.required).toContain('project');

    expect((await call(client, 'get_overview', { project: 'Второй' })).title).toBe('Маяк на Северном мысу');
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri)).toContain('pero://Второй/scene/s1');
  });

  it('--projects-dir находит папки с project.json', async () => {
    const a = await copyExample('Один');
    const base = path.dirname(a);
    await fsp.mkdir(path.join(base, 'не-проект'));
    const client = await connect({ projectsDir: base });
    const { tools } = await client.listTools();
    const schema = tools[0]!.inputSchema as { properties: Record<string, { enum?: string[] }> };
    expect(schema.properties.project).toBeUndefined(); // проект один
    expect((await call(client, 'get_overview')).scenes).toBe(8);
  });
});
