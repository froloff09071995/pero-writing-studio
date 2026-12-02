import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { sceneChecklist, untaggedMentions } from '../src/analysis/checklist.js';
import { Project, SceneConflictError, TRASH_DIR } from '../src/io/project.js';
import { diffSeq, diffStats, diffText, type DiffPart } from '../src/text/diff.js';
import { exampleCopy } from './helpers.js';

const before = (ps: DiffPart[]): string =>
  ps
    .filter((p) => p.type !== 'add')
    .map((p) => p.text)
    .join('');
const after = (ps: DiffPart[]): string =>
  ps
    .filter((p) => p.type !== 'del')
    .map((p) => p.text)
    .join('');

describe('diff', () => {
  it('кратчайший сценарий правок', () => {
    const ops = diffSeq([...'ABCABBA'], [...'CBABAC'])!;
    expect(ops.filter((o) => o !== 'eq')).toHaveLength(5);
    expect(diffSeq([], [])).toEqual([]);
    expect(diffSeq(['a'], [])).toEqual(['del']);
    expect(diffSeq([], ['a'])).toEqual(['add']);
  });

  it('склейка частей восстанавливает оба текста', () => {
    const pairs: [string, string][] = [
      ['', ''],
      ['', 'Новый текст.'],
      ['Старый текст.', ''],
      ['Маяк погас.\n\nВера поднялась наверх.\n', 'Маяк погас.\n\nВера медленно поднялась наверх.\nКонец.\n'],
      ['Один два три.', 'Один три два.'],
      ['а\nб\nв', 'в\nб\nа'],
    ];
    for (const [a, b] of pairs) {
      const d = diffText(a, b);
      expect(before(d)).toBe(a);
      expect(after(d)).toBe(b);
    }
  });

  it('внутри абзаца отмечает изменённые слова, а не весь абзац', () => {
    const d = diffText('Вера поднялась наверх.', 'Вера медленно поднялась наверх.');
    expect(d).toEqual([
      { type: 'eq', text: 'Вера ' },
      { type: 'add', text: 'медленно ' },
      { type: 'eq', text: 'поднялась наверх.' },
    ]);
    expect(diffStats(d)).toEqual({ added: 1, removed: 0 });
  });

  it('переписанный абзац показывается блоком «было / стало»', () => {
    const d = diffText(
      'Вдруг начался шторм, и стало страшно.',
      'Шторм стих к утру. От ставней остались щепки.',
    );
    expect(d.map((p) => p.type)).toEqual(['del', 'add']);
  });

  it('пустая новая сцена не создаёт пустую версию', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const ch = p.meta.volumes[0]!.chapters[0]!.id;
    const s = await p.createScene(ch, { title: 'Новая' });
    await p.saveScene({ ...s, text: 'Первый текст.' }, { snapshot: 'always' });
    expect(await p.listSnapshots(s.id)).toEqual([]);
    await p.saveScene({ ...s, text: 'Второй текст.' }, { snapshot: 'always' });
    expect(await p.listSnapshots(s.id)).toHaveLength(1);
  });

  it('большие несвязанные тексты сравниваются быстро', () => {
    const a = Array.from({ length: 3000 }, (_, i) => `строка ${i}\n`).join('');
    const b = Array.from({ length: 3000 }, (_, i) => `другая ${i * 7}\n`).join('');
    const t = performance.now();
    const d = diffText(a, b);
    expect(performance.now() - t).toBeLessThan(1000);
    expect(before(d)).toBe(a);
    expect(after(d)).toBe(b);
  });
});

describe('чек-лист и подсказки', () => {
  it('чек-лист сцены', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const s1 = p.getScene('s1')!;
    expect(sceneChecklist(s1).every((i) => i.done)).toBe(true);
    const s6 = p.getScene('s6')!;
    expect(sceneChecklist(s6).find((i) => i.key === 'pov')!.done).toBe(false);
  });

  it('упомянутые, но не отмеченные персонажи', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const ids = untaggedMentions(p.getScene('s7')!, [...p.characters.values()]).map((m) => m.id);
    expect(ids).toContain('ch_ildar');
  });
});

describe('структура: перенос, переименование, удаление', () => {
  it('переименование и перенос глав и томов', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const [v1, v2] = p.meta.volumes;
    const c1 = v1!.chapters[0]!;
    await p.renameChapter(c1.id, 'Новое имя');
    await p.renameVolume(v2!.id, 'Второй');
    await p.moveChapter(c1.id, v2!.id, 0);
    await p.moveVolume(v2!.id, 0);
    const again = await Project.open(fs);
    expect(again.meta.volumes[0]!.title).toBe('Второй');
    expect(again.meta.volumes[0]!.chapters[0]!.title).toBe('Новое имя');
    expect(again.sceneOrder().slice(0, 2)).toEqual(['s1', 's2']);
  });

  it('удалённая сцена уходит в корзину, история остаётся', async () => {
    const { fs, dir } = await exampleCopy();
    const p = await Project.open(fs);
    await p.saveScene({ ...p.getScene('s2')!, text: 'новый текст' }, { snapshot: 'always' });
    await p.deleteScene('s2');
    expect(p.getScene('s2')).toBeUndefined();
    expect(p.sceneOrder()).not.toContain('s2');
    expect(await fs.exists('scenes/s2.md')).toBe(false);
    expect(await fs.readText(`${TRASH_DIR}/scenes/s2.md`)).toContain('новый текст');
    expect((await p.listSnapshots('s2')).length).toBe(1);
    const again = await Project.open(fs);
    expect(again.sceneOrder()).not.toContain('s2');
    expect(again.issues).toEqual([]);
    expect(await fsp.readdir(path.join(dir, 'scenes'))).not.toContain('s2.md');
  });

  it('удаление главы и тома удаляет их сцены', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const v1 = p.meta.volumes[0]!;
    const c = v1.chapters[0]!;
    const sceneIds = [...c.scenes];
    await p.deleteChapter(c.id);
    for (const id of sceneIds) expect(p.getScene(id)).toBeUndefined();
    const rest = v1.chapters.flatMap((ch) => ch.scenes);
    await p.deleteVolume(v1.id);
    for (const id of rest) expect(await fs.exists(`scenes/${id}.md`)).toBe(false);
    expect(p.meta.volumes.map((v) => v.id)).not.toContain(v1.id);
    expect((await Project.open(fs)).issues).toEqual([]);
  });
});

describe('внешние изменения и ручные версии', () => {
  it('сохранение с checkConflict не затирает правку с диска', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const s = p.getScene('s1')!;
    const outside = (await fs.readText('scenes/s1.md')).replace('Вера', 'ВЕРА');
    await fs.writeText('scenes/s1.md', outside);
    const err = await p.saveScene({ ...s, text: 'моя версия' }, { checkConflict: true }).catch((e) => e);
    expect(err).toBeInstanceOf(SceneConflictError);
    expect((err as SceneConflictError).diskRaw).toBe(outside);
    expect(await fs.readText('scenes/s1.md')).toBe(outside);
    // «Оставить мою версию» — запись без проверки.
    await p.saveScene({ ...s, text: 'моя версия' });
    expect(await fs.readText('scenes/s1.md')).toContain('моя версия');
    // После своей записи повторное сохранение конфликта не даёт.
    await p.saveScene({ ...s, text: 'ещё раз' }, { checkConflict: true });
  });

  it('snapshotNow сохраняет текущую версию, без дублей', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const name = await p.snapshotNow('s1', new Date('2026-01-01T10:00:00Z'));
    expect(name).toBeDefined();
    expect(await p.snapshotNow('s1', new Date('2026-01-01T10:00:01Z'))).toBeUndefined();
    expect(await p.readSnapshotText('s1', name!)).toBe(p.getScene('s1')!.text);
  });
});

describe('diffText: замены подряд', () => {
  it('слова, заменённые подряд, идут одним блоком', () => {
    const before = 'но сейчас ей стало страшно, и она начала считать шаги';
    const after = 'но сейчас у неё вспотели ладони, и она начала считать шаги';
    const d = diffText(before, after);
    expect(d.filter((p) => p.type === 'del').map((p) => p.text)).toEqual(['ей стало страшно']);
    expect(d.filter((p) => p.type === 'add').map((p) => p.text)).toEqual(['у неё вспотели ладони']);
    expect(
      d
        .filter((p) => p.type !== 'add')
        .map((p) => p.text)
        .join(''),
    ).toBe(before);
    expect(
      d
        .filter((p) => p.type !== 'del')
        .map((p) => p.text)
        .join(''),
    ).toBe(after);
  });
});
