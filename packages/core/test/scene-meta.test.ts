import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type AssistantChange,
  sceneChecklist,
  PROPOSE_TOOLS,
  Project,
  applyAssistantChange,
  assistantSystemPrompt,
  changeFields,
  parseSceneMetaPatch,
  runAssistantTool,
} from '../src/index.js';
import { exampleCopy } from './helpers.js';

async function open() {
  const { dir, fs } = await exampleCopy();
  return { dir, fs, p: await Project.open(fs) };
}

describe('помощник: цель, конфликт и исход сцены', () => {
  it('propose_scene_meta только предлагает: сцена не меняется', async () => {
    const { p } = await open();
    expect(PROPOSE_TOOLS.has('propose_scene_meta')).toBe(true);
    expect(assistantSystemPrompt(p, 'ru')).toContain('propose_scene_meta');
    const before = structuredClone(p.getScene('s1')!);

    const r = runAssistantTool(p, 'propose_scene_meta', {
      sceneId: 's1',
      fields: { goal: ' Зажечь фонарь до шторма ', outcome: 'Да, но фонарь гаснет снова' },
      reason: 'По тексту сцены',
    });
    expect(r.isError).toBeUndefined();
    expect(r.change).toEqual({
      kind: 'sceneMeta',
      sceneId: 's1',
      patch: { goal: 'Зажечь фонарь до шторма', outcome: 'Да, но фонарь гаснет снова' },
      reason: 'По тексту сцены',
    });
    expect(p.getScene('s1')).toEqual(before);
  });

  it('неверные аргументы — понятная ошибка для модели', async () => {
    const { p } = await open();
    const call = (input: unknown) => runAssistantTool(p, 'propose_scene_meta', input);
    expect(call({ sceneId: 'нет', fields: { goal: 'x' } }).content).toMatch(/не найдена/);
    expect(call({ sceneId: 's1', fields: { title: 'x' } }).content).toMatch(/Неизвестные поля сцены: title/);
    expect(call({ sceneId: 's1', fields: { goal: '  ' } }).content).toMatch(/Нет ни одного поля/);
    expect(call({ sceneId: 's1', fields: { goal: 5 } }).isError).toBe(true);
    expect(call({ sceneId: 's1' }).isError).toBe(true);
    expect(() => parseSceneMetaPatch({ conflict: 'x'.repeat(2001) })).toThrow();
  });

  it('было / стало — только изменённые поля', async () => {
    const { p } = await open();
    const s = p.getScene('s1')!;
    const change: AssistantChange = {
      kind: 'sceneMeta',
      sceneId: 's1',
      patch: { goal: 'Новая цель', ...(s.conflict ? { conflict: s.conflict } : {}) },
    };
    expect(changeFields(p, change)).toEqual([{ field: 'goal', before: s.goal, after: 'Новая цель' }]);
  });

  it('«Применить» записывает поля в сцену; текст и остальное не меняются', async () => {
    const { dir, fs, p } = await open();
    const before = p.getScene('s1')!;
    await applyAssistantChange(p, {
      kind: 'sceneMeta',
      sceneId: 's1',
      patch: {
        goal: 'Зажечь фонарь',
        conflict: 'Шторм и сломанный механизм',
        outcome: 'Нет, и смотритель ранен',
      },
    });
    const again = (await Project.open(fs)).getScene('s1')!;
    expect(again.goal).toBe('Зажечь фонарь');
    expect(again.conflict).toBe('Шторм и сломанный механизм');
    expect(again.outcome).toBe('Нет, и смотритель ранен');
    expect(again.text).toBe(before.text);
    expect(again.title).toBe(before.title);
    expect(again.characters).toEqual(before.characters);
    const raw = await fsp.readFile(path.join(dir, 'scenes/s1.md'), 'utf8');
    expect(raw).toContain('# idea | outline'); // комментарии frontmatter на месте

    await expect(
      applyAssistantChange(p, { kind: 'sceneMeta', sceneId: 'нет', patch: { goal: 'x' } }),
    ).rejects.toThrow();
  });

  it('вид исхода: помощник предлагает outcomeType, неверное значение — ошибка', async () => {
    const { fs, p } = await open();
    const r = runAssistantTool(p, 'propose_scene_meta', {
      sceneId: 's1',
      fields: { outcomeType: 'noAnd', outcome: 'Кабель перерезан, а Ильдар лжёт' },
    });
    expect(r.change).toMatchObject({ patch: { outcomeType: 'noAnd' } });
    expect(changeFields(p, r.change!).map((f) => f.field)).toEqual(['outcomeType', 'outcome']);
    expect(
      runAssistantTool(p, 'propose_scene_meta', { sceneId: 's1', fields: { outcomeType: 'maybe' } }).content,
    ).toMatch(/outcomeType: одно из yes, yesBut, no, noAnd/);
    await applyAssistantChange(p, r.change!);
    expect((await Project.open(fs)).getScene('s1')!.outcomeType).toBe('noAnd');
  });
});

describe('вид исхода сцены в файле', () => {
  it('пишется в frontmatter и читается обратно; без него поля в файле нет', async () => {
    const { dir, fs, p } = await open();
    const s = p.getScene('s2')!;
    expect(s.outcomeType).toBeUndefined();
    await p.saveScene({ ...s, outcomeType: 'yesBut' });
    expect(await fsp.readFile(path.join(dir, 'scenes/s2.md'), 'utf8')).toContain('outcomeType: yesBut');
    expect((await Project.open(fs)).getScene('s2')!.outcomeType).toBe('yesBut');
    await p.saveScene({ ...s, outcomeType: undefined });
    expect(await fsp.readFile(path.join(dir, 'scenes/s2.md'), 'utf8')).not.toContain('outcomeType');
  });

  it('незнакомое значение не теряется: уходит в extra и пишется обратно', async () => {
    const { dir, fs } = await open();
    const file = path.join(dir, 'scenes/s2.md');
    const raw = await fsp.readFile(file, 'utf8');
    await fsp.writeFile(file, raw.replace(/^---\n/, '---\noutcomeType: может быть\n'));
    const p = await Project.open(fs);
    const s = p.getScene('s2')!;
    expect(s.outcomeType).toBeUndefined();
    expect(s.extra.outcomeType).toBe('может быть');
    await p.saveScene({ ...s, title: `${s.title}!` });
    expect(await fsp.readFile(file, 'utf8')).toContain('outcomeType: может быть');
  });

  it('чек-лист: итог есть, если выбран вид исхода', async () => {
    const { p } = await open();
    const s = { ...p.getScene('s2')!, outcome: undefined };
    const done = (x: typeof s) => sceneChecklist(x).find((i) => i.key === 'outcome')!.done;
    expect(done({ ...s, outcomeType: undefined })).toBe(false);
    expect(done({ ...s, outcomeType: 'no' })).toBe(true);
  });
});
