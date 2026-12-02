import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Project } from '../src/io/project.js';
import { createSnapshot, snapshotDate, snapshotName } from '../src/io/snapshots.js';
import { exampleCopy } from './helpers.js';

const T0 = new Date('2026-12-02T10:00:00.000Z');
const at = (min: number): Date => new Date(T0.getTime() + min * 60_000);

describe('снапшоты', () => {
  it('имя файла без двоеточий и обратимо в дату', () => {
    const name = snapshotName(T0);
    expect(name).toBe('2026-12-02T10-00-00.000Z.md');
    expect(snapshotDate(name)?.toISOString()).toBe(T0.toISOString());
    expect(snapshotDate('мусор.md')).toBeUndefined();
  });

  it('перед изменением текста сохраняется прежняя версия файла', async () => {
    const { dir, fs } = await exampleCopy();
    const original = await fsp.readFile(path.join(dir, 'scenes/s1.md'), 'utf8');
    const p = await Project.open(fs);
    const s1 = p.getScene('s1')!;

    const r = await p.saveScene({ ...s1, text: 'Новый текст' }, { now: T0 });
    expect(r).toEqual({ written: true, snapshot: '2026-12-02T10-00-00.000Z.md' });
    const list = await p.listSnapshots('s1');
    expect(list).toEqual([{ sceneId: 's1', name: r.snapshot, createdAt: T0.toISOString() }]);
    expect(await p.readSnapshot('s1', r.snapshot!)).toBe(original);
  });

  it('правка только метаданных не создаёт снапшот', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const s1 = p.getScene('s1')!;
    const r = await p.saveScene({ ...s1, status: 'final' }, { now: T0 });
    expect(r).toEqual({ written: true });
    expect(await p.listSnapshots('s1')).toEqual([]);
  });

  it('в режиме auto — не чаще раза в 5 минут', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const s1 = p.getScene('s1')!;
    await p.saveScene({ ...s1, text: 'v1' }, { now: at(0) });
    await p.saveScene({ ...s1, text: 'v2' }, { now: at(1) });
    await p.saveScene({ ...s1, text: 'v3' }, { now: at(4) });
    expect(await p.listSnapshots('s1')).toHaveLength(1);
    const r = await p.saveScene({ ...s1, text: 'v4' }, { now: at(6) });
    expect(r.snapshot).toBeDefined();
    expect(await p.readSnapshotText('s1', r.snapshot!)).toBe('v3');
    expect(await p.listSnapshots('s1')).toHaveLength(2);
  });

  it('в режиме always (MCP) — при каждом изменении текста', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const s1 = p.getScene('s1')!;
    for (let i = 1; i <= 3; i++) {
      await p.saveScene({ ...s1, text: `v${i}` }, { snapshot: 'always', now: T0 });
    }
    const list = await p.listSnapshots('s1');
    expect(list).toHaveLength(3);
    // Одинаковое время — суффиксы, новые сверху.
    expect(list.map((s) => s.name)).toEqual([
      '2026-12-02T10-00-00.000Z-2.md',
      '2026-12-02T10-00-00.000Z-1.md',
      '2026-12-02T10-00-00.000Z.md',
    ]);
    expect(await p.readSnapshotText('s1', list[0]!.name)).toBe('v2');
  });

  it('режим never и одинаковое содержимое не плодят снапшоты', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const s1 = p.getScene('s1')!;
    await p.saveScene({ ...s1, text: 'v1' }, { snapshot: 'never', now: at(0) });
    expect(await p.listSnapshots('s1')).toEqual([]);
    await p.saveScene({ ...s1, text: 'v2' }, { snapshot: 'always', now: at(1) });
    // Повторная запись того же текста — файл не меняется, снапшота нет.
    await p.saveScene({ ...s1, text: 'v2' }, { snapshot: 'always', now: at(2) });
    expect(await p.listSnapshots('s1')).toHaveLength(1);
  });

  it('createSnapshot пропускает содержимое, совпадающее с последним снапшотом', async () => {
    const { fs } = await exampleCopy();
    expect(await createSnapshot(fs, 's1', 'A', { now: at(0) })).toBeDefined();
    expect(await createSnapshot(fs, 's1', 'A', { now: at(10) })).toBeUndefined();
    expect(await createSnapshot(fs, 's1', 'B', { now: at(11) })).toBeDefined();
  });

  it('восстановление возвращает текст, сохраняет метаданные и само обратимо', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const s1 = p.getScene('s1')!;
    const originalText = s1.text;
    const r1 = await p.saveScene({ ...s1, text: 'Испорченный текст' }, { now: at(0) });
    await p.saveScene({ ...p.getScene('s1')!, status: 'final' }, { now: at(1) });

    await p.restoreSnapshot('s1', r1.snapshot!, at(2));
    const restored = p.getScene('s1')!;
    expect(restored.text).toBe(originalText);
    expect(restored.status).toBe('final');

    const list = await p.listSnapshots('s1');
    expect(list).toHaveLength(2);
    expect(await p.readSnapshotText('s1', list[0]!.name)).toBe('Испорченный текст');
  });
});
