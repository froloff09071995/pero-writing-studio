import { describe, expect, it } from 'vitest';
import {
  ASSISTANT_TOOLS,
  PROPOSE_TOOLS,
  type AssistantChange,
  Project,
  applyAssistantChange,
  assistantSystemPrompt,
  changeFields,
  focusContext,
  focusKey,
  listProposals,
  parseCharacterPatch,
  runAssistantTool,
} from '../src/index.js';
import { exampleCopy } from './helpers.js';

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0x49, 0x48, 0x44, 0x52,
]);

async function open() {
  const { fs } = await exampleCopy();
  return Project.open(fs);
}

describe('помощник: инструменты', () => {
  it('у каждого инструмента — имя, описание и схема; propose_* — подмножество', () => {
    const names = ASSISTANT_TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const t of ASSISTANT_TOOLS) {
      expect(t.description.length).toBeGreaterThan(10);
      expect(t.input_schema.type).toBe('object');
      for (const r of t.input_schema.required) expect(t.input_schema.properties).toHaveProperty(r);
    }
    for (const p of PROPOSE_TOOLS) expect(names).toContain(p);
  });

  it('читающие инструменты отвечают сразу и ничего не меняют', async () => {
    const p = await open();
    const c = JSON.parse(runAssistantTool(p, 'get_character', { id: 'ch_vera' }).content);
    expect(c.name).toBe('Вера Соколова');
    expect(c.extra).toBeUndefined();
    expect(JSON.parse(runAssistantTool(p, 'read_scene', { id: 's1' }).content).text.length).toBeGreaterThan(
      100,
    );
    expect(JSON.parse(runAssistantTool(p, 'search', { query: 'маяк' }).content).total).toBeGreaterThan(0);
    expect(JSON.parse(runAssistantTool(p, 'get_overview', {}).content).scenes).toBeGreaterThan(0);
    expect(runAssistantTool(p, 'get_world_entry', { id: 'w_lighthouse' }).isError).toBeUndefined();
  });

  it('ошибки ввода возвращаются модели, а не бросаются', async () => {
    const p = await open();
    expect(runAssistantTool(p, 'get_character', { id: 'nope' }).isError).toBe(true);
    expect(runAssistantTool(p, 'nope', {}).isError).toBe(true);
    expect(
      runAssistantTool(p, 'propose_character', { id: 'ch_vera', fields: { eyes: 'серые' } }),
    ).toMatchObject({
      isError: true,
    });
    expect(runAssistantTool(p, 'propose_character', { fields: { appearance: 'x' } }).content).toMatch(/name/);
    expect(runAssistantTool(p, 'propose_character', { id: 'ch_vera', fields: { age: -3 } }).isError).toBe(
      true,
    );
    expect(
      runAssistantTool(p, 'propose_image', { characterId: 'ch_vera', kind: 'selfie', prompt: 'x' }).isError,
    ).toBe(true);
    expect(
      runAssistantTool(p, 'propose_scene_edits', {
        sceneId: 's1',
        edits: [{ find: 'нет такого текста', replace: '' }],
      }).isError,
    ).toBe(true);
    expect(() => parseCharacterPatch({})).toThrow();
  });

  it('propose_* возвращают предложение и не трогают файлы', async () => {
    const p = await open();
    const before = structuredClone(p.characters.get('ch_vera'));
    const r = runAssistantTool(p, 'propose_character', {
      id: 'ch_vera',
      fields: { appearance: 'Высокая, серые глаза', role: 'protagonist' },
      reason: 'Добавил цвет глаз',
    });
    expect(r.isError).toBeUndefined();
    expect(r.change).toEqual({
      kind: 'character',
      id: 'ch_vera',
      patch: { appearance: 'Высокая, серые глаза', role: 'protagonist' },
      reason: 'Добавил цвет глаз',
    });
    expect(p.characters.get('ch_vera')).toEqual(before);
    // Совпадающие поля в «было/стало» не показываются.
    expect(changeFields(p, r.change!)).toEqual([
      {
        field: 'appearance',
        before: 'Высокая, сутулится; коротко стрижена; носит свитер брата',
        after: 'Высокая, серые глаза',
      },
    ]);
    const img = runAssistantTool(p, 'propose_image', {
      characterId: 'ch_vera',
      kind: 'portrait',
      prompt: ' Portrait of a tall woman ',
    });
    expect(img.change).toEqual({
      kind: 'image',
      characterId: 'ch_vera',
      image: 'portrait',
      prompt: 'Portrait of a tall woman',
    });
  });
});

describe('помощник: применение', () => {
  it('новый персонаж и правка существующего', async () => {
    const p = await open();
    const created = await applyAssistantChange(p, {
      kind: 'character',
      patch: { name: 'Смотритель Пётр', appearance: 'Седая борода', role: 'secondary' },
    });
    const again = await Project.open(p.fs);
    expect(again.characters.get(created.id)).toMatchObject({
      name: 'Смотритель Пётр',
      appearance: 'Седая борода',
    });

    await applyAssistantChange(p, { kind: 'character', id: 'ch_vera', patch: { fear: 'Темноты' } });
    const vera = (await Project.open(p.fs)).characters.get('ch_vera')!;
    expect(vera.fear).toBe('Темноты');
    expect(vera.relationships.length).toBe(3); // остальное на месте
  });

  it('запись мира, портрет и правки сцены как предложение', async () => {
    const p = await open();
    const w = await applyAssistantChange(p, {
      kind: 'world',
      patch: { name: 'Старая пристань', type: 'place', description: 'Гнилые сваи' },
    });
    expect(p.world.get(w.id)?.type).toBe('place');

    const img: AssistantChange = { kind: 'image', characterId: 'ch_vera', image: 'portrait', prompt: 'x' };
    await expect(applyAssistantChange(p, img)).rejects.toThrow();
    await applyAssistantChange(p, img, { image: PNG });
    expect(p.characters.get('ch_vera')?.portrait).toMatch(
      /^assets\/characters\/ch_vera-portrait[-\w]*\.png$/,
    );

    const text = p.getScene('s1')!.text;
    const find = text.slice(0, 20);
    const r = await applyAssistantChange(p, {
      kind: 'scene',
      sceneId: 's1',
      edits: [{ find, replace: 'Начало.' }],
    });
    expect(p.getScene('s1')!.text).toBe(text); // текст не тронут
    const list = await listProposals(p.fs);
    expect(list.find((x) => x.id === r.id)).toMatchObject({
      author: 'assistant',
      sceneId: 's1',
      status: 'pending',
    });
  });
});

describe('помощник: контекст', () => {
  it('системная инструкция перечисляет персонажей и мир; контекст — открытую карточку', async () => {
    const p = await open();
    const sys = assistantSystemPrompt(p, 'ru');
    expect(sys).toContain('ch_vera: Вера Соколова');
    expect(sys).toContain('w_lighthouse');
    expect(sys).toContain('propose_image');
    expect(assistantSystemPrompt(p, 'en')).toContain('English');
    expect(focusContext(p, { kind: 'character', id: 'ch_vera' })).toContain('свитер брата');
    expect(focusContext(p, { kind: 'scene', id: 's1', selection: 'фрагмент' })).toContain(
      'Автор выделил фрагмент',
    );
    expect(focusContext(p, { kind: 'project' })).toBe('');
    expect(focusContext(p, { kind: 'character', id: 'nope' })).toBe('');
    expect(focusKey({ kind: 'scene', id: 's1', selection: 'a' })).toBe(focusKey({ kind: 'scene', id: 's1' }));
  });
});
