import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type AssistantChange,
  Project,
  applyAssistantChange,
  assistantSystemPrompt,
  focusContext,
  runAssistantTool,
} from '../src/index.js';
import { exampleCopy } from './helpers.js';

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0x49, 0x48, 0x44, 0x52,
]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);

describe('изображения сцены', () => {
  it('добавляются в assets/scenes и в frontmatter, текст и прочие поля не меняются', async () => {
    const { dir, fs } = await exampleCopy();
    const p = await Project.open(fs);
    const before = p.getScene('s1')!;
    const a = await p.addSceneImage('s1', PNG);
    const b = await p.addSceneImage('s1', JPG);
    expect(a).toMatch(/^assets\/scenes\/s1-[-\w]+\.png$/);
    expect(b).toMatch(/\.jpg$/);
    expect(p.getScene('s1')!.images).toEqual([a, b]);

    const raw = await fsp.readFile(path.join(dir, 'scenes/s1.md'), 'utf8');
    expect(raw).toContain('# idea | outline'); // комментарии frontmatter на месте
    expect(raw).toContain(a);

    const again = (await Project.open(fs)).getScene('s1')!;
    expect(again.images).toEqual([a, b]);
    expect(again.text).toBe(before.text);
    expect(again.place).toBe(before.place);
    expect(await p.readAsset(a)).toEqual(PNG);
  });

  it('убранное изображение уходит в корзину; чужое и неизвестное не трогается', async () => {
    const { dir, fs } = await exampleCopy();
    const p = await Project.open(fs);
    const a = await p.addSceneImage('s1', PNG);
    const b = await p.addSceneImage('s1', PNG);
    await p.removeSceneImage('s1', a);
    expect(p.getScene('s1')!.images).toEqual([b]);
    await expect(fsp.stat(path.join(dir, a))).rejects.toThrow();
    const trashed = await fsp.readdir(path.join(dir, '.pero/trash'));
    expect(trashed).toContain(a.slice(a.lastIndexOf('/') + 1));

    await p.removeSceneImage('s1', 'assets/scenes/нет.png'); // не из сцены — ничего
    await p.trashUnusedAsset(b); // ещё используется — остаётся
    expect((await fsp.stat(path.join(dir, b))).isFile()).toBe(true);
    await expect(p.addSceneImage('s1', new Uint8Array([1, 2, 3]))).rejects.toThrow();
    await expect(p.addSceneImage('нет_такой', PNG)).rejects.toThrow();
  });

  it('сцена без изображений сохраняется без поля images', async () => {
    const { dir, fs } = await exampleCopy();
    const p = await Project.open(fs);
    const s = p.getScene('s2')!;
    expect(s.images).toBeUndefined();
    await p.saveScene({ ...s, title: `${s.title}!` });
    expect(await fsp.readFile(path.join(dir, 'scenes/s2.md'), 'utf8')).not.toContain('images');
  });
});

describe('помощник: изображение к сцене', () => {
  it('propose_scene_image — предложение без изменений; «Применить» прикрепляет картинку', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    expect(assistantSystemPrompt(p, 'ru')).toContain('propose_scene_image');

    const bad = runAssistantTool(p, 'propose_scene_image', { sceneId: 'нет', prompt: 'x' });
    expect(bad.isError).toBe(true);
    const r = runAssistantTool(p, 'propose_scene_image', {
      sceneId: 's1',
      prompt: ' lighthouse lamp room at night ',
      reason: 'Фонарная комната',
    });
    expect(r.isError).toBeUndefined();
    expect(r.change).toEqual({
      kind: 'sceneImage',
      sceneId: 's1',
      prompt: 'lighthouse lamp room at night',
      reason: 'Фонарная комната',
    });
    expect(p.getScene('s1')!.images).toBeUndefined();

    const change = r.change as AssistantChange;
    await expect(applyAssistantChange(p, change)).rejects.toThrow(); // без картинки нельзя
    const { id } = await applyAssistantChange(p, change, { image: PNG });
    expect(p.getScene('s1')!.images).toEqual([id]);
  });

  it('контекст сцены включает описание места действия', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const ctx = focusContext(p, { kind: 'scene', id: 's1' });
    expect(ctx).toContain('Место действия w_lighthouse');
  });
});
