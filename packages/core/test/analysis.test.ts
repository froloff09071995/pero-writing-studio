import { describe, expect, it } from 'vitest';
import { buildContext } from '../src/analysis/context.js';
import { ageAt, parseStoryDate } from '../src/analysis/dates.js';
import { plotGrid } from '../src/analysis/grid.js';
import { MentionMatcher } from '../src/analysis/mentions.js';
import { overview } from '../src/analysis/overview.js';
import { search } from '../src/analysis/search.js';
import { timeline } from '../src/analysis/timeline.js';
import { characterUsage } from '../src/analysis/usage.js';
import { continuityReport } from '../src/analysis/warnings.js';
import { Project } from '../src/io/project.js';
import { NodeFsAdapter } from '../src/node.js';
import { EXAMPLE_DIR } from './helpers.js';

// Аналитика только читает — можно работать прямо с примером.
const open = (): Promise<Project> => Project.open(new NodeFsAdapter(EXAMPLE_DIR));

describe('упоминания', () => {
  const m = new MentionMatcher([
    { id: 'vera', name: 'Вера Соколова', aliases: ['Вера'] },
    { id: 'ildar', name: 'Ильдар', aliases: ['Ильдар Мансурович'] },
    { id: 'tp', name: 'Тамара Павловна', aliases: ['Т. П.'] },
    { id: 'lh', name: 'Маяк', aliases: ['маяк'] },
  ]);

  it('находит падежные формы', () => {
    const ids = (t: string): string[] => m.find(t).map((x) => x.id);
    expect(ids('Веры не было, Вере звонили, с Верой говорили')).toEqual(['vera', 'vera', 'vera']);
    expect(ids('Ильдару Мансуровичу и Ильдаром')).toEqual(['ildar', 'ildar']);
    expect(ids('Тамары Павловны нет, Т. П. знает')).toEqual(['tp', 'tp']);
  });

  it('учитывает регистр только для имён с заглавной', () => {
    expect(m.find('его вера в людей')).toEqual([]);
    expect(m.find('Маяк погас. У маяка темно.').map((x) => x.id)).toEqual(['lh', 'lh']);
  });

  it('не находит части других слов и берёт самый длинный вариант', () => {
    expect(m.find('Веранда, суверен, маячок')).toEqual([]);
    const r = m.find('Ильдар Мансурович пришёл');
    expect(r).toEqual([{ id: 'ildar', from: 0, to: 'Ильдар Мансурович'.length }]);
  });
});

describe('использование персонажей на примере', () => {
  it('Ильдар пропадает дольше всех: между сценами 1 и 8', async () => {
    const ctx = buildContext(await open());
    const usage = characterUsage(ctx);
    const ildar = usage.find((u) => u.id === 'ch_ildar')!;
    expect(ildar.scenes).toEqual(['s1', 's8']);
    expect(ildar.longestGap).toEqual({ scenes: 6, afterSceneId: 's1', untilSceneId: 's8' });
    expect(ildar.mentionedOnly).toEqual(expect.arrayContaining(['s3', 's5', 's7']));
    const worst = [...usage].sort((a, b) => b.longestGap.scenes - a.longestGap.scenes)[0]!;
    expect(worst.id).toBe('ch_ildar');

    const vera = usage.find((u) => u.id === 'ch_vera')!;
    expect(vera.povScenes).toHaveLength(6);
    expect(vera.firstSceneId).toBe('s1');
    expect(vera.byChapter.map((c) => `${c.chapterId}:${c.scenes}/${c.total}`)).toEqual([
      'c1:2/2',
      'c2:2/2',
      'c3:1/2',
      'c4:2/2',
    ]);
    const gleb = usage.find((u) => u.id === 'ch_gleb')!;
    expect(gleb.povScenes).toEqual(['s5']);
    expect(gleb.absentAtEnd).toBe(3);
  });
});

describe('сюжетная сетка', () => {
  it('арки и персонажи по сценам', async () => {
    const grid = plotGrid(buildContext(await open()));
    expect(grid.columns.map((c) => c.sceneId)).toEqual(['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']);
    const a3 = grid.arcs.find((a) => a.id === 'a3')!;
    expect(a3.cells).toEqual([true, false, false, false, false, false, false, true]);
    const ildar = grid.characters.find((c) => c.id === 'ch_ildar')!;
    expect(ildar.cells[0]).toBe('tagged');
    expect(ildar.cells[6]).toBe('mentioned');
    expect(ildar.cells[7]).toBe('tagged');
    expect(grid.characters.find((c) => c.id === 'ch_gleb')!.cells[4]).toBe('pov');
  });
});

describe('хронология', () => {
  it('сортирует по дате и находит флешбэк', async () => {
    const t = timeline(buildContext(await open()));
    expect(t.dated[0]!.sceneId).toBe('s5');
    expect(t.dated[0]!.flashback).toBe(true);
    expect(t.dated.filter((e) => e.flashback).map((e) => e.sceneId)).toEqual(['s5']);
    expect(t.undated).toEqual([]);
    const s1 = t.dated.find((e) => e.sceneId === 's1')!;
    expect(s1.ages).toEqual(
      expect.arrayContaining([
        { characterId: 'ch_vera', name: 'Вера Соколова', age: 27 },
        { characterId: 'ch_ildar', name: 'Ильдар Мансурович Галиев', age: 60 },
      ]),
    );
  });

  it('разбор дат и возраст', () => {
    expect(parseStoryDate('1998')?.key).toBe('1998-00-00 00:00');
    expect(parseStoryDate('1998-10-03 23:40')?.key).toBe('1998-10-03 23:40');
    expect(parseStoryDate('3 октября')).toBeUndefined();
    expect(parseStoryDate('1998-13-01')).toBeUndefined();
    expect(ageAt(parseStoryDate('1971-11-05')!, parseStoryDate('1998-10-03')!)).toBe(26);
    expect(ageAt(parseStoryDate('1971-11-05')!, parseStoryDate('1998-11-05')!)).toBe(27);
    expect(ageAt(parseStoryDate('1971')!, parseStoryDate('1998-10-03')!)).toBe(27);
  });
});

describe('отчёт о связности', () => {
  it('находит заложенные в пример проблемы', async () => {
    const w = continuityReport(buildContext(await open()));
    const has = (kind: string, pred: (x: (typeof w)[number]) => boolean = () => true): boolean =>
      w.some((x) => x.kind === kind && pred(x));
    expect(has('arc_stalled', (x) => x.arcId === 'a3' && x.scenes === 6)).toBe(true);
    expect(has('character_absent', (x) => x.characterId === 'ch_ildar' && x.scenes === 6)).toBe(true);
    expect(has('scene_no_pov', (x) => x.sceneId === 's6')).toBe(true);
    expect(has('mentioned_not_tagged', (x) => x.sceneId === 's7' && x.characterId === 'ch_ildar')).toBe(true);
    expect(has('unknown_reference')).toBe(false);
    expect(has('project_issue')).toBe(false);
  });

  it('пороги берутся из настроек проекта', async () => {
    const p = await open();
    p.meta.settings.analysis = { arcStallScenes: 10, characterAbsentScenes: 10 };
    const w = continuityReport(buildContext(p));
    expect(w.some((x) => x.kind === 'arc_stalled' || x.kind === 'character_absent')).toBe(false);
  });

  it('даты, возраст и битые ссылки', async () => {
    const p = await open();
    p.scenes.get('s1')!.storyDate = '3 октября';
    p.scenes.get('s2')!.storyDate = '1950-01-01';
    p.scenes.get('s3')!.characters.push('ch_nobody');
    p.characters.get('ch_gleb')!.died = '1998-08-22';
    const w = continuityReport(buildContext(p));
    const kinds = (k: string): string[] =>
      w.filter((x) => x.kind === k).map((x) => `${x.sceneId}/${x.characterId ?? ''}`);
    expect(kinds('invalid_date')).toEqual(['s1/']);
    expect(kinds('before_birth')).toEqual(['s2/ch_vera', 's2/ch_tamara']);
    expect(kinds('unknown_reference')).toEqual(['s3/']);
    expect(kinds('after_death')).toEqual([]); // Глеб присутствует только в s5 (21.08)
    p.scenes.get('s8')!.characters.push('ch_gleb');
    expect(continuityReport(buildContext(p)).filter((x) => x.kind === 'after_death')).toHaveLength(1);
  });
});

describe('поиск', () => {
  it('без учёта регистра и ё, с фрагментами', async () => {
    const p = await open();
    const r = search(p, 'солярк');
    expect(r.total).toBeGreaterThanOrEqual(3);
    expect(r.hits[0]).toMatchObject({ kind: 'scene', id: 's1', field: 'text' });
    expect(r.hits[0]!.snippet.toLowerCase()).toContain('солярк');
    expect(search(p, 'ПОСЕЛКУ').hits.some((h) => h.id === 's1')).toBe(true);
  });

  it('фильтры и лимит', async () => {
    const p = await open();
    expect(search(p, 'Вера', { pov: 'ch_gleb' }).hits.every((h) => h.id === 's5')).toBe(true);
    const world = search(p, 'журнал', { kinds: ['world'] }).hits;
    expect(world.length).toBeGreaterThan(0);
    expect(world.every((h) => h.kind === 'world' && h.id === 'w_journal')).toBe(true);
    const limited = search(p, 'а', { limit: 3 });
    expect(limited.hits).toHaveLength(3);
    expect(limited.total).toBeGreaterThan(3);
    expect(search(p, '   ').total).toBe(0);
  });
});

describe('обзор', () => {
  it('слова, цель, статусы, предупреждения', async () => {
    const p = await open();
    const o = overview(buildContext(p));
    expect(o.title).toBe('Маяк на Северном мысу');
    expect(o.scenes).toBe(8);
    expect(o.words).toBe(p.totalWords());
    expect(o.progress).toBe(Math.round((o.words / 90000) * 100));
    expect(o.byStatus.draft.scenes).toBe(5);
    expect(o.byStatus.idea.scenes).toBe(1);
    expect(o.warnings.length).toBeGreaterThan(0);
  });
});
