import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type AssistantChange,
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
});
