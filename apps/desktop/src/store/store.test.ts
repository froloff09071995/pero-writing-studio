import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeFsAdapter } from '@pero/core/node';
import { afterEach, describe, expect, it } from 'vitest';
import { createAppStore } from './store';

const EXAMPLE = fileURLToPath(new URL('../../../../examples/lighthouse', import.meta.url));
const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => fsp.rm(d, { recursive: true, force: true })));
});

async function setup(copy = true) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pero-app-'));
  dirs.push(dir);
  if (copy) await fsp.cp(EXAMPLE, dir, { recursive: true });
  const store = createAppStore({ fsFor: (root) => new NodeFsAdapter(root), autosaveMs: 20 });
  return { dir, store, s: () => store.getState() };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const read = (dir: string, rel: string) => fsp.readFile(path.join(dir, rel), 'utf8');

describe('хранилище приложения', () => {
  it('открывает проект и первую сцену', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    expect(s().project?.meta.title).toBe('Маяк на Северном мысу');
    expect(s().sceneId).toBe('s1');
    expect(s().draft?.text).toContain('Вера');
    expect(s().save).toBe('saved');
  });

  it('ошибка открытия не роняет приложение', async () => {
    const { dir, s } = await setup(false);
    expect(await s().openProject(dir)).toBeUndefined();
    expect(s().openError).toMatch(/project\.json/);
  });

  it('автосохранение после паузы ввода', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    s().editText('Первая строка.');
    s().editText('Первая строка. Вторая.');
    expect(s().save).toBe('dirty');
    await wait(80);
    await s().flush();
    expect(s().save).toBe('saved');
    expect(await read(dir, 'scenes/s1.md')).toContain('Первая строка. Вторая.');
    // Метаданные сохраняются тем же путём, неизвестные поля не теряются.
    s().editMeta({ synopsis: 'Новый синопсис', status: 'revised' });
    await s().flush();
    const raw = await read(dir, 'scenes/s1.md');
    expect(raw).toContain('synopsis: Новый синопсис');
    expect(raw).toContain('mood: тревога');
  });

  it('переход к другой сцене сохраняет текущую', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    s().editText('Текст до перехода.');
    await s().selectScene('s2');
    expect(await read(dir, 'scenes/s1.md')).toContain('Текст до перехода.');
    expect(s().draft?.id).toBe('s2');
  });

  it('написать главу: том, глава, сцены, переименование, перенос, удаление', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    const vol = s().project!.meta.volumes[0]!.id;
    const ch = await s().createChapter(vol);
    const a = await s().createScene(ch);
    expect(s().sceneId).toBe(a);
    s().editText('Первая сцена новой главы.');
    const b = await s().createScene(ch);
    s().editText('Вторая сцена.');
    await s().flush();
    await s().rename('chapter', ch, 'Глава 3. Шторм');
    await s().rename('scene', a, 'Шторм начинается');
    await s().moveScene(b, ch, 0);
    const chapter = s().project!.findChapter(ch)!.chapter;
    expect(chapter.title).toBe('Глава 3. Шторм');
    expect(chapter.scenes).toEqual([b, a]);
    expect(s().project!.getScene(a)!.title).toBe('Шторм начинается');
    expect(await read(dir, `scenes/${a}.md`)).toContain('Первая сцена новой главы.');

    await s().remove('scene', b);
    expect(s().sceneId).toBeUndefined();
    expect(s().project!.getScene(b)).toBeUndefined();
    expect(await read(dir, `.pero/trash/scenes/${b}.md`)).toContain('Вторая сцена.');
  });

  it('версии: сохранить, сравнить, откатиться', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    const original = s().draft!.text;
    s().setUi({ tab: 'versions' });
    const first = await s().snapshotNow();
    expect(first).toBeDefined();
    s().editText('Совсем другой текст.');
    await s().flush();
    expect(s().snapshots.length).toBeGreaterThanOrEqual(1);
    expect(await s().readSnapshotText(first!)).toBe(original);
    const epoch = s().textEpoch;
    await s().restoreSnapshot(first!);
    expect(s().draft!.text).toBe(original);
    expect(s().textEpoch).toBe(epoch + 1);
    expect(await read(dir, 'scenes/s1.md')).toContain(original.slice(0, 40));
    // Откат обратим: «другой текст» тоже остался версией.
    const texts = await Promise.all(s().snapshots.map((x) => s().readSnapshotText(x.name)));
    expect(texts).toContain('Совсем другой текст.');
  });

  it('внешнее изменение файла: диалог вместо перезаписи', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    const file = path.join(dir, 'scenes/s1.md');
    const outside = (await fsp.readFile(file, 'utf8')).replace('в начале третьего ночи', 'Снаружи');
    await fsp.writeFile(file, outside);
    s().editText('Моя правка.');
    await s().flush();
    expect(s().conflict?.diskText).toContain('Снаружи');
    expect(await fsp.readFile(file, 'utf8')).toBe(outside);

    await s().resolveConflict('disk');
    expect(s().conflict).toBeUndefined();
    expect(s().draft!.text).toContain('Снаружи');

    await fsp.writeFile(file, outside.replace('Снаружи', 'Опять'));
    s().editText('Моя правка 2.');
    await s().flush();
    expect(s().conflict).toBeDefined();
    await s().resolveConflict('mine');
    expect(await fsp.readFile(file, 'utf8')).toContain('Моя правка 2.');
    expect(s().save).toBe('saved');
  });

  it('новый проект в пустой папке', async () => {
    const { dir, s } = await setup(false);
    await s().createProject(dir, 'Роман');
    expect(s().project?.meta.title).toBe('Роман');
    expect(s().draft?.title).toBeTruthy();
    expect(JSON.parse(await read(dir, 'project.json')).volumes).toHaveLength(1);
  });

  it('результаты проверки применяются только к актуальному тексту', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    const metrics = {
      words: 1,
      sentences: 1,
      paragraphs: 1,
      avgSentenceWords: 1,
      avgWordSyllables: 1,
      dialogueShare: 0,
      readability: 1,
    };
    s().setIssues(
      'устаревший текст',
      [{ from: 0, to: 1, message: 'x', ruleId: 'filler', severity: 'info' }],
      metrics,
    );
    expect(s().issues).toEqual([]);
    s().setIssues(
      s().draft!.text,
      [{ from: 0, to: 1, message: 'x', ruleId: 'filler', severity: 'info' }],
      metrics,
    );
    expect(s().issues).toHaveLength(1);
  });
});
