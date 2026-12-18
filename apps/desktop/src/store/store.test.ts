import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Project,
  createComment,
  createEditProposal,
  localDay,
  parseMarkdownBook,
  saveProposal,
} from '@pero/core';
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

describe('предложения Claude и внешние изменения', () => {
  async function propose(dir: string, sceneId: string, edits: { find: string; replace: string }[]) {
    const fs = new NodeFsAdapter(dir);
    const p = await Project.open(fs);
    const proposal = createEditProposal(sceneId, p.getScene(sceneId)!.text, edits, 'Правка');
    await saveProposal(fs, proposal);
    return proposal;
  }

  it('новое предложение появляется после события файловой системы', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    await wait(20);
    expect(s().proposals).toEqual([]);
    const pr = await propose(dir, 's1', [{ find: 'ей стало страшно', replace: 'у неё вспотели ладони' }]);
    await s().syncFromDisk([`.pero/proposals/${pr.id}.json`]);
    expect(s().proposals.map((x) => x.id)).toEqual([pr.id]);
  });

  it('принять одну правку, отклонить другую: текст, версия, закрытие предложения', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    const pr = await propose(dir, 's1', [
      { find: 'ей стало страшно', replace: 'у неё вспотели ладони' },
      { find: 'она вдруг поняла', replace: 'она поняла' },
    ]);
    await s().loadProposals();
    const epoch = s().textEpoch;
    s().editText(s().draft!.text.replace('Маяк погас', 'Маяк погас совсем'));

    const r1 = await s().decideEdits(pr.id, ['e1'], []);
    expect(r1.stale).toEqual([]);
    expect(s().draft!.text).toContain('у неё вспотели ладони');
    expect(s().draft!.text).toContain('Маяк погас совсем'); // несохранённая правка автора не потерялась
    expect(s().textEpoch).toBe(epoch + 1);
    expect(s().proposals[0]!.edits.map((e) => e.status)).toEqual(['accepted', 'pending']);
    expect(await read(dir, 'scenes/s1.md')).toContain('у неё вспотели ладони');
    // Версия до принятия: текст автора без правки Claude.
    const [latest] = await s().project!.listSnapshots('s1');
    const before = await s().project!.readSnapshotText('s1', latest!.name);
    expect(before).toContain('Маяк погас совсем');
    expect(before).toContain('ей стало страшно');

    await s().decideEdits(pr.id, [], ['e2']);
    expect(s().proposals).toEqual([]);
    expect(await read(dir, 'scenes/s1.md')).toContain('она вдруг поняла');
    expect(JSON.parse(await read(dir, `.pero/proposals/${pr.id}.json`)).status).toBe('resolved');
  });

  it('устаревшая правка не применяется и остаётся на решение', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    const pr = await propose(dir, 's1', [{ find: 'Кабель перерезан.', replace: 'Кабель цел.' }]);
    await s().loadProposals();
    s().editText(s().draft!.text.replace('Кабель перерезан.', 'Провод перерезан.'));
    const r = await s().decideEdits(pr.id, ['e1'], []);
    expect(r.stale).toEqual(['e1']);
    expect(s().proposals[0]!.edits[0]!.status).toBe('pending');
  });

  it('заметки на полях закрываются', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    const fs = new NodeFsAdapter(dir);
    const c = createComment('s1', s().draft!.text, 'Кабель перерезан', 'Кто?');
    await saveProposal(fs, c);
    await s().loadProposals();
    expect(s().proposals).toHaveLength(1);
    await s().resolveComment(c.id);
    expect(s().proposals).toEqual([]);
  });

  it('правка открытой сцены снаружи: без своих правок — подхватывается сразу', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    const file = path.join(dir, 'scenes/s1.md');
    const epoch = s().textEpoch;
    await fsp.writeFile(file, (await fsp.readFile(file, 'utf8')).replace('Маяк погас', 'Свет погас'));
    await s().syncFromDisk(['scenes/s1.md']);
    expect(s().draft!.text).toContain('Свет погас');
    expect(s().textEpoch).toBe(epoch + 1);
    expect(s().conflict).toBeUndefined();
  });

  it('правка снаружи при несохранённых правках — сразу диалог', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    s().editText('Моя версия.');
    const file = path.join(dir, 'scenes/s1.md');
    await fsp.writeFile(file, (await fsp.readFile(file, 'utf8')).replace('Маяк погас', 'Свет погас'));
    await s().syncFromDisk(['scenes/s1.md']);
    expect(s().conflict?.diskText).toContain('Свет погас');
    await wait(60);
    expect(await fsp.readFile(file, 'utf8')).toContain('Свет погас'); // автосохранение не затёрло
  });

  it('новые сцены и структура от MCP появляются в дереве, свои записи не мешают', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    const rev = s().rev;
    s().editText('Своё.');
    await s().flush();
    await s().syncFromDisk(['scenes/s1.md']);
    expect(s().rev).toBe(rev + 1); // только от собственного сохранения
    const other = await Project.open(new NodeFsAdapter(dir));
    const created = await other.createScene('c1', { title: 'От Claude' });
    await s().syncFromDisk([
      `scenes/${created.id}.md`,
      'project.json',
      'scenes/x.md.abc.tmp',
      '.pero/history/s1/x.md',
    ]);
    expect(s().project!.findChapter('c1')!.chapter.scenes).toContain(created.id);
    expect(s().project!.getScene(created.id)!.title).toBe('От Claude');
  });
});

describe('виды, арки, персонажи и мир', () => {
  it('переход к другому виду дописывает черновик, openScene возвращает в рукопись', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    s().editText('Несохранённое.');
    await s().setView('grid');
    expect(s().ui.view).toBe('grid');
    expect(s().save).toBe('saved');
    expect(s().project!.getScene('s1')!.text).toBe('Несохранённое.');
    await s().openScene('s3');
    expect(s().ui.view).toBe('manuscript');
    expect(s().sceneId).toBe('s3');
  });

  it('клик по ячейке сетки меняет арки сцены — открытой и любой другой', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    const had = s().project!.getScene('s2')!.arcs.includes('a3');
    await s().toggleSceneArc('s2', 'a3');
    expect(s().project!.getScene('s2')!.arcs.includes('a3')).toBe(!had);
    expect(await read(dir, 'scenes/s2.md')).toContain('arcs:');
    // Открытая сцена меняется через черновик и сразу сохраняется.
    const cur = s().draft!.arcs.includes('a2');
    await s().toggleSceneArc('s1', 'a2');
    expect(s().draft!.arcs.includes('a2')).toBe(!cur);
    expect(s().project!.getScene('s1')!.arcs.includes('a2')).toBe(!cur);
    expect(s().save).toBe('saved');
    const again = await Project.open(new NodeFsAdapter(dir));
    expect(again.getScene('s1')!.arcs.includes('a2')).toBe(!cur);
  });

  it('новая арка с цветом, переименование', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    const id = await s().createArc('');
    const arc = s().project!.meta.arcs.find((a) => a.id === id)!;
    expect(arc.name).toBe('Арка 4');
    expect(arc.color).toMatch(/^#/);
    await s().updateArc(id, { name: 'Линия Тамары' });
    expect(JSON.parse(await read(dir, 'project.json')).arcs.at(-1).name).toBe('Линия Тамары');
  });

  it('персонаж и запись мира: создание и сохранение', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    const cid = await s().createCharacter('Пётр');
    expect(s().ui.characterId).toBe(cid);
    const c = s().project!.characters.get(cid)!;
    await s().saveCharacter({
      ...c,
      role: 'secondary',
      aliases: ['Пётр', 'Петра'],
      relationships: [{ with: 'ch_vera', type: 'сосед' }],
    });
    const raw = await read(dir, `characters/${cid}.md`);
    expect(raw).toContain('role: secondary');
    expect(raw).toContain('with: ch_vera');

    const wid = await s().createWorldEntry('Лодка «Чайка»', 'item');
    expect(s().ui.worldId).toBe(wid);
    const w = s().project!.world.get(wid)!;
    await s().saveWorldEntry({ ...w, description: 'Старая лодка Глеба', characters: ['ch_gleb'] });
    const again = await Project.open(new NodeFsAdapter(dir));
    expect(again.world.get(wid)).toMatchObject({
      type: 'item',
      description: 'Старая лодка Глеба',
      characters: ['ch_gleb'],
    });
  });

  it('портрет персонажа и карта мест с метками', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const rev = s().rev;
    const portrait = await s().setCharacterImage('ch_vera', 'portrait', png);
    expect(portrait).toMatch(/^assets\/characters\/ch_vera-portrait-/);
    expect(s().rev).toBeGreaterThan(rev);
    expect(await read(dir, 'characters/ch_vera.md')).toContain(`portrait: ${portrait}`);
    await s().clearCharacterImage('ch_vera', 'portrait');
    expect(s().project!.characters.get('ch_vera')!.portrait).toBeUndefined();

    const mapId = await s().createMap('  ', png);
    expect(s().ui.worldId).toBe(`map:${mapId}`);
    expect(s().project!.getMap(mapId)!.name).toBe('Карта 1');
    const place = [...s().project!.world.values()][0]!;
    await s().setMapPin(mapId, place.id, 0.4, 0.6);
    await s().updateMap(mapId, { name: 'Северный мыс' });
    const saved = JSON.parse(await read(dir, 'project.json')).maps[0];
    expect(saved).toMatchObject({
      id: mapId,
      name: 'Северный мыс',
      pins: [{ worldId: place.id, x: 0.4, y: 0.6 }],
    });
    await s().deleteMap(mapId);
    expect(s().project!.maps).toEqual([]);
    expect(s().ui.worldId).toBeUndefined();
  });

  it('новый проект открывается в рукописи, выбор персонажа сбрасывается', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    s().setUi({ characterId: 'ch_vera' });
    await s().setView('characters');
    await s().openProject(dir);
    expect(s().ui.view).toBe('manuscript');
    expect(s().ui.characterId).toBeUndefined();
  });
});

describe('обзор: статистика и настройки', () => {
  it('сохранение текста пишет прирост слов за сегодня', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    const before = s().project!.wordCount('s1');
    s().editText(`${s().draft!.text} Ещё три слова.`);
    await s().flush();
    await wait(50);
    const today = localDay(new Date());
    expect(s().stats?.days[today]?.written).toBe(s().project!.wordCount('s1') - before);
    expect(s().stats?.days[today]?.total).toBe(s().project!.totalWords());
    expect(JSON.parse(await read(dir, '.pero/stats.json')).days[today].written).toBe(3);
  });

  it('цель и шаблон меняются из обзора', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    await s().updateMeta({ wordTarget: 50000, structureTemplate: 'seven_point' });
    expect(s().project!.meta).toMatchObject({ wordTarget: 50000, structureTemplate: 'seven_point' });
    expect(JSON.parse(await read(dir, 'project.json'))).toMatchObject({
      wordTarget: 50000,
      structureTemplate: 'seven_point',
    });
    await s().setView('overview');
    expect(s().ui.view).toBe('overview');
  });
});

describe('импорт и поиск', () => {
  it('импорт добавляет главы и сцены в конец, правки текущей сцены сохраняются', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    const before = s().project!.sceneOrder();
    const rev = s().rev;
    s().editText('Правка перед импортом.');
    await s().flush();
    const res = await s().importBook(parseMarkdownBook('## Г1\n\nПервая.\n\n* * *\n\nВторая.\n'), {
      volumeTitle: 'Импорт',
    });
    expect(res?.sceneIds).toHaveLength(2);
    expect(s().rev).toBeGreaterThan(rev);
    expect(s().project!.sceneOrder().slice(0, before.length)).toEqual(before);
    expect(s().project!.meta.volumes.at(-1)!.title).toBe('Импорт');
    expect(await read(dir, 'scenes/s1.md')).toContain('Правка перед импортом.');
    await s().setView('search');
    expect(s().ui.view).toBe('search');
    await s().openScene(res!.sceneIds[1]!);
    expect(s().ui.view).toBe('manuscript');
    expect(s().draft?.text).toBe('Вторая.\n');
  });
});

describe('синхронизация', () => {
  it('копия-конфликт находится при открытии и через слежение; «взять копию» обновляет открытую сцену', async () => {
    const { dir, s } = await setup();
    const raw = await read(dir, 'scenes/s1.md');
    const theirs = raw.replace(/\n*$/, '\n\nАбзац с ноутбука.\n');
    await fsp.writeFile(path.join(dir, 'scenes/s1 (conflicted copy 2026-01-02).md'), theirs);
    await s().openProject(dir);
    await wait(30);
    expect(s().syncConflicts.map((c) => c.original)).toEqual(['scenes/s1.md']);

    await fsp.writeFile(path.join(dir, 'scenes/s2-LAPTOP.md'), 'x');
    await s().syncFromDisk(['scenes/s2-LAPTOP.md']);
    expect(s().syncConflicts).toHaveLength(2);
    expect(s().toast).toMatch(/2/);

    await s().resolveSyncConflict(s().syncConflicts[0]!, 'copy');
    expect(s().draft?.text).toContain('Абзац с ноутбука.');
    expect(await read(dir, 'scenes/s1.md')).toBe(theirs);
    expect(s().syncConflicts.map((c) => c.path)).toEqual(['scenes/s2-LAPTOP.md']);
    await s().resolveSyncConflict(s().syncConflicts[0]!, 'original');
    expect(s().syncConflicts).toEqual([]);
  });
});

describe('том, глава и кадры', () => {
  it('карточка тома: пересказ сохраняется; кадры — добавить, переставить, картинка, удалить', async () => {
    const { dir, s } = await setup();
    await s().openProject(dir);
    const vol = s().project!.meta.volumes[0]!.id;
    await s().openNode('volume', vol);
    expect(s().ui).toMatchObject({ view: 'manuscript', node: { kind: 'volume', id: vol } });
    expect(s().sceneId).toBeUndefined();
    await s().setSynopsis('volume', vol, 'О поисках брата');
    expect(JSON.parse(await read(dir, 'project.json')).volumes[0].synopsis).toBe('О поисках брата');

    await s().selectScene('s2');
    expect(s().ui.node).toBeUndefined();
    s().editText('Свежий текст.');
    const a = await s().addShot('s2');
    const b = await s().addShot('s2');
    expect(s().draft!.shots!.map((x) => x.id)).toEqual([a, b]);
    expect(s().draft!.text).toBe('Свежий текст.');
    await s().moveShot('s2', b!, 0);
    expect(s().draft!.shots!.map((x) => x.id)).toEqual([b, a]);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    await s().setShotImage('s2', a!, png);
    const image = s().draft!.shots![1]!.image!;
    expect(image).toMatch(/^assets\/shots\//);
    await s().removeShot('s2', a!);
    await expect(fsp.stat(path.join(dir, image))).rejects.toThrow();
    await s().removeShot('s2', b!);
    expect(s().draft!.shots).toBeUndefined();
    expect(await read(dir, 'scenes/s2.md')).toContain('Свежий текст.');
  });
});
