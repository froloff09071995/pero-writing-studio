import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Project } from '../src/index.js';
import { exampleCopy } from './helpers.js';

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0x49, 0x48, 0x44, 0x52,
]);

async function open() {
  const { dir, fs } = await exampleCopy();
  return { dir, fs, p: await Project.open(fs) };
}

describe('пересказ тома и главы', () => {
  it('пишется в project.json и читается обратно; пустой убирает поле', async () => {
    const { dir, fs, p } = await open();
    const vol = p.meta.volumes[0]!;
    const ch = vol.chapters[0]!;
    await p.setSynopsis('volume', vol.id, '  Вера ищет брата.  ');
    await p.setSynopsis('chapter', ch.id, 'Маяк гаснет.');
    const again = await Project.open(fs);
    expect(again.meta.volumes[0]!.synopsis).toBe('Вера ищет брата.');
    expect(again.findChapter(ch.id)!.chapter.synopsis).toBe('Маяк гаснет.');
    await p.setSynopsis('chapter', ch.id, ' ');
    const raw = JSON.parse(await fsp.readFile(path.join(dir, 'project.json'), 'utf8'));
    expect(raw.volumes[0].chapters[0]).not.toHaveProperty('synopsis');
    await expect(p.setSynopsis('volume', 'нет', 'x')).rejects.toThrow();
    await expect(p.setSynopsis('chapter', 'нет', 'x')).rejects.toThrow();
  });
});

describe('кадры сцены', () => {
  it('добавляются, меняются, переставляются и убираются; файл сцены — без потерь', async () => {
    const { dir, fs, p } = await open();
    const before = p.getScene('s1')!;
    const [a, b] = await p.addShots('s1', [
      { title: 'Потолок', description: 'Вспышки маяка на потолке спальни' },
      { title: 'Дорога', description: 'Вера идёт к мысу с фонарём' },
    ]);
    expect(a!.id).toMatch(/^sh_[a-z0-9]{6}$/);
    expect(a!.id).not.toBe(b!.id);
    const [c] = await p.addShots('s1', [{ title: 'Дверь' }], 1);
    expect(p.getScene('s1')!.shots!.map((s) => s.title)).toEqual(['Потолок', 'Дверь', 'Дорога']);

    await p.updateShot('s1', c!.id, { description: 'Ильдар с лампой', title: null });
    await p.moveShot('s1', a!.id, 2);
    const again = (await Project.open(fs)).getScene('s1')!;
    expect(again.shots!.map((s) => s.id)).toEqual([c!.id, b!.id, a!.id]);
    expect(again.shots![0]).toEqual({ id: c!.id, description: 'Ильдар с лампой' });
    expect(again.text).toBe(before.text);
    const raw = await fsp.readFile(path.join(dir, 'scenes/s1.md'), 'utf8');
    expect(raw).toContain('# idea | outline'); // комментарии frontmatter на месте
    expect(raw).toContain('shots:');

    await p.removeShot('s1', b!.id);
    await p.removeShot('s1', a!.id);
    await p.removeShot('s1', c!.id);
    expect(p.getScene('s1')!.shots).toBeUndefined();
    expect(await fsp.readFile(path.join(dir, 'scenes/s1.md'), 'utf8')).not.toContain('shots');
    await expect(p.removeShot('s1', 'sh_none')).rejects.toThrow();
    await expect(p.addShots('нет', [{}])).rejects.toThrow();
  });

  it('картинка кадра: в assets/shots, замена и удаление уносят файл в корзину', async () => {
    const { dir, p } = await open();
    const [shot] = await p.addShots('s2', [{ title: 'Почтальон' }]);
    const first = await p.setShotImage('s2', shot!.id, PNG);
    expect(first).toMatch(new RegExp(`^assets/shots/s2-${shot!.id}-[-\\w]+\\.png$`));
    const second = await p.setShotImage('s2', shot!.id, PNG);
    await expect(fsp.stat(path.join(dir, first))).rejects.toThrow();
    expect(p.getScene('s2')!.shots![0]!.image).toBe(second);
    await p.clearShotImage('s2', shot!.id);
    await expect(fsp.stat(path.join(dir, second))).rejects.toThrow();
    const trashed = await fsp.readdir(path.join(dir, '.pero/trash'));
    expect(trashed.length).toBeGreaterThanOrEqual(2);
    await expect(p.setShotImage('s2', shot!.id, new Uint8Array([1, 2, 3]))).rejects.toThrow();
  });

  it('неверный кадр в файле не теряется: поле уходит в extra и пишется обратно', async () => {
    const { dir, fs } = await open();
    const file = path.join(dir, 'scenes/s2.md');
    const raw = await fsp.readFile(file, 'utf8');
    await fsp.writeFile(file, raw.replace(/^---\n/, '---\nshots:\n  - title: без id\n'));
    const p = await Project.open(fs);
    const s = p.getScene('s2')!;
    expect(s.shots).toBeUndefined();
    expect(s.extra.shots).toEqual([{ title: 'без id' }]);
    await p.saveScene({ ...s, title: `${s.title}!` });
    expect(await fsp.readFile(file, 'utf8')).toContain('title: без id');
  });

  it('незнакомые поля кадра сохраняются', async () => {
    const { dir, fs } = await open();
    const file = path.join(dir, 'scenes/s2.md');
    const raw = await fsp.readFile(file, 'utf8');
    await fsp.writeFile(
      file,
      raw.replace(/^---\n/, '---\nshots:\n  - id: sh_one\n    camera: крупный план\n'),
    );
    const p = await Project.open(fs);
    expect(p.getScene('s2')!.shots).toEqual([{ id: 'sh_one', camera: 'крупный план' }]);
    await p.updateShot('s2', 'sh_one', { title: 'Лицо' });
    expect(await fsp.readFile(file, 'utf8')).toContain('camera: крупный план');
  });
});
