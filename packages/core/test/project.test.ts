import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Project, ProjectError } from '../src/io/project.js';
import { NodeFsAdapter } from '../src/node.js';
import { exampleCopy, readTree, tempDir } from './helpers.js';

describe('открытие примера', () => {
  it('читает структуру, сцены, персонажей, мир и заметки', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    expect(p.meta.title).toBe('Маяк на Северном мысу');
    expect(p.meta.volumes).toHaveLength(2);
    expect(p.meta.volumes.flatMap((v) => v.chapters)).toHaveLength(4);
    expect(p.sceneOrder()).toEqual(['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']);
    expect(p.characters.size).toBe(4);
    expect(p.world.size).toBeGreaterThanOrEqual(4);
    expect(p.notes.size).toBe(1);
    expect(p.meta.arcs).toHaveLength(3);
    expect(p.issues).toEqual([]);

    const s1 = p.getScene('s1')!;
    expect(s1.status).toBe('revised');
    expect(s1.characters).toEqual(['ch_vera', 'ch_ildar']);
    expect(s1.storyDate).toBe('1998-10-03');
    expect(s1.extra).toEqual({ mood: 'тревога' });
    expect(p.wordCount('s1')).toBeGreaterThan(200);

    const vera = p.characters.get('ch_vera')!;
    expect(vera.role).toBe('protagonist');
    expect(vera.born).toBe('1971');
    expect(vera.relationships[0]).toMatchObject({ with: 'ch_gleb', type: 'сестра' });
  });

  it('запись без изменений не меняет ни одного байта', async () => {
    const { dir, fs } = await exampleCopy();
    const before = await readTree(dir);
    const p = await Project.open(fs);
    for (const s of p.scenes.values()) expect((await p.saveScene(s)).written).toBe(false);
    for (const c of p.characters.values()) expect((await p.saveCharacter(c)).written).toBe(false);
    for (const w of p.world.values()) expect((await p.saveWorldEntry(w)).written).toBe(false);
    for (const n of p.notes.values()) expect((await p.saveNote(n)).written).toBe(false);
    expect((await p.saveMeta()).written).toBe(false);
    expect(await readTree(dir)).toEqual(before);
  });

  it('при правке сохраняет неизвестные поля, комментарии и порядок ключей', async () => {
    const { dir, fs } = await exampleCopy();
    const p = await Project.open(fs);
    const s1 = p.getScene('s1')!;
    await p.saveScene({ ...s1, title: 'Маяк погас', characters: [...s1.characters, 'ch_gleb'] });

    const raw = await fsp.readFile(path.join(dir, 'scenes/s1.md'), 'utf8');
    expect(raw).toContain('title: Маяк погас');
    expect(raw).toContain('characters: [ch_vera, ch_ildar, ch_gleb]');
    expect(raw).toContain('mood: тревога');
    expect(raw).toContain('status: revised        # idea | outline | draft | revised | final');
    expect(raw).toContain('storyDate: 1998-10-03  # дата внутри истории, для хронологии');

    const reopened = await Project.open(new NodeFsAdapter(dir));
    expect(reopened.getScene('s1')).toEqual(p.getScene('s1'));
  });

  it('неизвестные поля project.json сохраняются', async () => {
    const { dir, fs } = await exampleCopy();
    const file = path.join(dir, 'project.json');
    const json = JSON.parse(await fsp.readFile(file, 'utf8'));
    json.customPlugin = { enabled: true, list: [1, 2] };
    json.volumes[0].color = 'red';
    await fsp.writeFile(file, JSON.stringify(json, null, 2));

    const p = await Project.open(fs);
    p.meta.title = 'Другое название';
    await p.saveMeta();
    const saved = JSON.parse(await fsp.readFile(file, 'utf8'));
    expect(saved.customPlugin).toEqual({ enabled: true, list: [1, 2] });
    expect(saved.volumes[0].color).toBe('red');
    expect(saved.title).toBe('Другое название');
  });
});

describe('порядок сцен', () => {
  it('хранится только в project.json и меняется перемещением', async () => {
    const { dir, fs } = await exampleCopy();
    const p = await Project.open(fs);
    await p.moveScene('s8', 'c1', 0);
    expect(p.sceneOrder()).toEqual(['s8', 's1', 's2', 's3', 's4', 's5', 's6', 's7']);
    expect(p.scenePosition('s8')).toEqual({ volumeId: 'v1', chapterId: 'c1', index: 0, order: 0 });
    expect(p.scenePosition('s7')?.order).toBe(7);

    // Файл сцены не тронут.
    const before = await fsp.readFile(path.join(dir, 'scenes/s8.md'), 'utf8');
    const reopened = await Project.open(new NodeFsAdapter(dir));
    expect(reopened.sceneOrder()[0]).toBe('s8');
    expect(await fsp.readFile(path.join(dir, 'scenes/s8.md'), 'utf8')).toBe(before);
  });

  it('новая сцена встаёт на нужную позицию и получает короткий ID', async () => {
    const { dir, fs } = await exampleCopy();
    const p = await Project.open(fs);
    const scene = await p.createScene('c2', { title: 'Новая сцена', text: 'Начало.' }, 1);
    expect(scene.id).toMatch(/^s_[0-9a-z]{8}$/);
    expect(p.findChapter('c2')!.chapter.scenes).toEqual(['s3', scene.id, 's4']);
    const raw = await fsp.readFile(path.join(dir, `scenes/${scene.id}.md`), 'utf8');
    expect(raw).toBe(`---\nid: ${scene.id}\ntitle: Новая сцена\nstatus: idea\n---\nНачало.`);
  });

  it('создаёт тома и главы; перенос в конец без позиции', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    const vol = await p.createVolume('Том 3');
    const ch = await p.createChapter(vol.id, 'Глава 5');
    await p.moveScene('s1', ch.id);
    expect(p.sceneOrder().at(-1)).toBe('s1');
    await expect(p.moveScene('s1', 'nope')).rejects.toThrow(ProjectError);
    await expect(p.moveScene('nope', ch.id)).rejects.toThrow(ProjectError);
  });

  it('находит сцены вне структуры, отсутствующие файлы и повторы', async () => {
    const { dir, fs } = await exampleCopy();
    await fsp.writeFile(path.join(dir, 'scenes/s_lost.md'), '---\ntitle: Потерянная\n---\n');
    await fsp.rm(path.join(dir, 'scenes/s3.md'));
    const json = JSON.parse(await fsp.readFile(path.join(dir, 'project.json'), 'utf8'));
    json.volumes[1].chapters[0].scenes.push('s1');
    await fsp.writeFile(path.join(dir, 'project.json'), JSON.stringify(json));

    const p = await Project.open(fs);
    const kinds = p.issues.map((i) => `${i.kind}:${i.id}`).sort();
    expect(kinds).toEqual(['duplicate_in_structure:s1', 'missing_scene_file:s3', 'unplaced_scene:s_lost']);
    expect(p.unplacedScenes()).toEqual(['s_lost']);
    // Порядок пропускает отсутствующие и повторные сцены.
    expect(p.sceneOrder()).toEqual(['s1', 's2', 's4', 's5', 's6', 's7', 's8']);
  });

  it('ID берётся из имени файла; битый YAML не мешает открыть проект', async () => {
    const { dir, fs } = await exampleCopy();
    await fsp.writeFile(path.join(dir, 'scenes/s2.md'), '---\nid: другое\ntitle: x\n---\n');
    await fsp.writeFile(path.join(dir, 'scenes/s4.md'), '---\ntitle: [\n---\n');
    const p = await Project.open(fs);
    expect(p.getScene('s2')!.id).toBe('s2');
    expect(p.issues.map((i) => i.kind).sort()).toEqual(['id_mismatch', 'parse_error']);
    expect(p.sceneOrder()).not.toContain('s4');
  });
});

describe('создание проекта', () => {
  it('создаёт пустой проект и не перезаписывает существующий', async () => {
    const dir = await tempDir();
    const fs = new NodeFsAdapter(dir);
    const p = await Project.create(fs, 'Новый роман');
    expect(p.meta).toMatchObject({ version: 1, title: 'Новый роман', volumes: [], arcs: [] });
    const reopened = await Project.open(fs);
    expect(reopened.meta.title).toBe('Новый роман');
    await expect(Project.create(fs, 'x')).rejects.toThrow(ProjectError);
  });

  it('папка без project.json — понятная ошибка', async () => {
    const fs = new NodeFsAdapter(await tempDir());
    await expect(Project.open(fs)).rejects.toThrow(/project\.json/);
  });
});

describe('атомарная запись', () => {
  it('не оставляет временных файлов', async () => {
    const { dir, fs } = await exampleCopy();
    const p = await Project.open(fs);
    const s = p.getScene('s1')!;
    await Promise.all([1, 2, 3, 4, 5].map((i) => p.saveScene({ ...s, text: `Версия ${i}` })));
    const files = await fsp.readdir(path.join(dir, 'scenes'));
    expect(files.filter((f) => f.endsWith('.tmp'))).toEqual([]);
    // Записи в один файл идут по очереди: побеждает последняя.
    expect(await fsp.readFile(path.join(dir, 'scenes/s1.md'), 'utf8')).toMatch(/Версия 5$/);
  });
});
