import { describe, expect, it } from 'vitest';
import {
  type AssistantChange,
  PROPOSE_TOOLS,
  Project,
  applyAssistantChange,
  assistantSystemPrompt,
  changeFields,
  focusContext,
  runAssistantTool,
} from '../src/index.js';
import { exampleCopy } from './helpers.js';

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0x49, 0x48, 0x44, 0x52,
]);

async function open() {
  const { fs } = await exampleCopy();
  return { fs, p: await Project.open(fs) };
}

describe('помощник: структура, пересказы и кадры', () => {
  it('новые инструменты — предлагающие; инструкция о них говорит', async () => {
    const { p } = await open();
    for (const n of ['propose_synopsis', 'propose_structure', 'propose_shots']) {
      expect(PROPOSE_TOOLS.has(n)).toBe(true);
    }
    const sys = assistantSystemPrompt(p, 'ru');
    expect(sys).toContain('том → глава → сцена → кадр');
    expect(sys).toContain('get_structure');
  });

  it('get_structure — тома, главы и сцены с ID, без текста', async () => {
    const { p } = await open();
    await p.addShots('s1', [{ title: 'a' }, { title: 'b' }]);
    const r = runAssistantTool(p, 'get_structure', {});
    const tree = JSON.parse(r.content) as {
      id: string;
      chapters: { scenes: { id: string; shots?: number }[] }[];
    }[];
    expect(tree[0]!.id).toBe(p.meta.volumes[0]!.id);
    const s1 = tree.flatMap((v) => v.chapters.flatMap((c) => c.scenes)).find((s) => s.id === 's1')!;
    expect(s1.shots).toBe(2);
    expect(r.content).not.toContain('Маяк погас в начале третьего ночи');
  });

  it('пересказ главы, тома и сцены: было/стало и применение', async () => {
    const { fs, p } = await open();
    const ch = p.meta.volumes[0]!.chapters[0]!;
    const r = runAssistantTool(p, 'propose_synopsis', {
      kind: 'chapter',
      id: ch.id,
      synopsis: ' Маяк гаснет. ',
    });
    expect(r.change).toEqual({ kind: 'synopsis', target: 'chapter', id: ch.id, synopsis: 'Маяк гаснет.' });
    expect(changeFields(p, r.change!)).toEqual([
      { field: 'synopsis', before: undefined, after: 'Маяк гаснет.' },
    ]);
    await applyAssistantChange(p, r.change!);
    expect((await Project.open(fs)).findChapter(ch.id)!.chapter.synopsis).toBe('Маяк гаснет.');

    const vol = p.meta.volumes[0]!;
    await applyAssistantChange(p, {
      kind: 'synopsis',
      target: 'volume',
      id: vol.id,
      synopsis: 'Том о поисках',
    });
    await applyAssistantChange(p, {
      kind: 'synopsis',
      target: 'scene',
      id: 's1',
      synopsis: 'Новый синопсис',
    });
    const again = await Project.open(fs);
    expect(again.meta.volumes[0]!.synopsis).toBe('Том о поисках');
    expect(again.getScene('s1')!.synopsis).toBe('Новый синопсис');

    const bad = (input: unknown) => runAssistantTool(p, 'propose_synopsis', input);
    expect(bad({ kind: 'chapter', id: 'нет', synopsis: 'x' }).isError).toBe(true);
    expect(bad({ kind: 'book', id: ch.id, synopsis: 'x' }).isError).toBe(true);
    expect(bad({ kind: 'scene', id: 's1', synopsis: ' ' }).isError).toBe(true);
  });

  it('структура по описанию: тома с главами и сценами создаются в конце', async () => {
    const { fs, p } = await open();
    const volumes = p.meta.volumes.length;
    const r = runAssistantTool(p, 'propose_structure', {
      parentKind: 'project',
      items: [
        {
          title: 'Том 3. Зима',
          synopsis: 'Вера остаётся на маяке одна.',
          children: [
            {
              title: 'Глава 5. Лёд',
              children: [{ title: 'Залив замёрз', synopsis: 'Лодки встали.' }, { title: 'Письмо' }],
            },
          ],
        },
      ],
    });
    expect(r.change?.kind).toBe('structure');
    expect(p.meta.volumes).toHaveLength(volumes); // только предложение
    const { id } = await applyAssistantChange(p, r.change!);
    const again = await Project.open(fs);
    const vol = again.meta.volumes.at(-1)!;
    expect(vol).toMatchObject({ id, title: 'Том 3. Зима', synopsis: 'Вера остаётся на маяке одна.' });
    const ch = vol.chapters[0]!;
    expect(ch.title).toBe('Глава 5. Лёд');
    const scenes = ch.scenes.map((s) => again.getScene(s)!);
    expect(scenes.map((s) => [s.title, s.status, s.synopsis])).toEqual([
      ['Залив замёрз', 'idea', 'Лодки встали.'],
      ['Письмо', 'idea', undefined],
    ]);
  });

  it('сцены в главу и главы в том; лишняя вложенность и пустые списки — ошибка', async () => {
    const { p } = await open();
    const vol = p.meta.volumes[0]!;
    const ch = vol.chapters[0]!;
    const before = ch.scenes.length;
    const r = runAssistantTool(p, 'propose_structure', {
      parentKind: 'chapter',
      parentId: ch.id,
      items: [{ title: 'Утро после' }],
    });
    await applyAssistantChange(p, r.change!);
    expect(p.findChapter(ch.id)!.chapter.scenes).toHaveLength(before + 1);

    const call = (input: unknown) => runAssistantTool(p, 'propose_structure', input);
    expect(
      call({ parentKind: 'chapter', parentId: ch.id, items: [{ title: 'x', children: [{ title: 'y' }] }] })
        .content,
    ).toMatch(/у сцен вложенных элементов нет/);
    expect(call({ parentKind: 'volume', parentId: 'нет', items: [{ title: 'x' }] }).isError).toBe(true);
    expect(call({ parentKind: 'volume', parentId: vol.id, items: [] }).isError).toBe(true);
    expect(call({ parentKind: 'project', items: [{ synopsis: 'без названия' }] }).isError).toBe(true);
    const many = Array.from({ length: 101 }, (_, i) => ({ title: `Сцена ${i}` }));
    expect(call({ parentKind: 'chapter', parentId: ch.id, items: many }).content).toMatch(/Слишком много/);
  });

  it('кадры по тексту сцены добавляются в конец; картинка — к кадру', async () => {
    const { fs, p } = await open();
    await p.addShots('s1', [{ title: 'Был' }]);
    const r = runAssistantTool(p, 'propose_shots', {
      sceneId: 's1',
      shots: [{ title: 'Потолок', description: 'Вспышки на потолке' }, { description: 'Дорога к мысу' }],
    });
    expect(r.change).toMatchObject({ kind: 'shots', sceneId: 's1' });
    await applyAssistantChange(p, r.change!);
    const shots = (await Project.open(fs)).getScene('s1')!.shots!;
    expect(shots.map((s) => s.title ?? s.description)).toEqual(['Был', 'Потолок', 'Дорога к мысу']);

    expect(runAssistantTool(p, 'propose_shots', { sceneId: 's1', shots: [{}] }).content).toMatch(
      /пустой кадр/,
    );
    expect(runAssistantTool(p, 'propose_shots', { sceneId: 's1', shots: [] }).isError).toBe(true);

    const shotId = shots[1]!.id;
    const img = runAssistantTool(p, 'propose_scene_image', { sceneId: 's1', shotId, prompt: 'ceiling' });
    expect(img.change).toMatchObject({ kind: 'sceneImage', shotId });
    expect(
      runAssistantTool(p, 'propose_scene_image', { sceneId: 's1', shotId: 'sh_no', prompt: 'x' }).isError,
    ).toBe(true);
    await applyAssistantChange(p, img.change as AssistantChange, { image: PNG });
    const after = (await Project.open(fs)).getScene('s1')!;
    expect(after.shots![1]!.image).toMatch(/^assets\/shots\//);
    expect(after.images).toBeUndefined(); // в изображения сцены не попало
  });

  it('контекст тома и главы — названия, пересказы и состав', async () => {
    const { p } = await open();
    const vol = p.meta.volumes[0]!;
    const ch = vol.chapters[0]!;
    await p.setSynopsis('chapter', ch.id, 'Пересказ главы');
    const c = focusContext(p, { kind: 'chapter', id: ch.id });
    expect(c).toContain(`главу ${ch.id}`);
    expect(c).toContain('Пересказ главы');
    expect(c).toContain(ch.scenes[0]!);
    expect(focusContext(p, { kind: 'volume', id: vol.id })).toContain(ch.title);
    expect(focusContext(p, { kind: 'chapter', id: 'нет' })).toBe('');
  });
});
