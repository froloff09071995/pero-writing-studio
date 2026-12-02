import { describe, expect, it } from 'vitest';
import { buildContext } from '../src/analysis/context.js';
import { BEAT_TOLERANCE, manuscriptRibbon } from '../src/analysis/ribbon.js';
import { continuityReport } from '../src/analysis/warnings.js';
import { Project } from '../src/io/project.js';
import { STATS_FILE, localDay, readStats, recordWords, wordsByDay } from '../src/io/stats.js';
import { STRUCTURE_TEMPLATES, getTemplate } from '../src/structure/index.js';
import { exampleCopy } from './helpers.js';

async function open() {
  const { fs } = await exampleCopy();
  return { fs, project: await Project.open(fs) };
}

describe('шаблоны структуры', () => {
  it('четыре шаблона по ТЗ, биты по возрастанию, ID уникальны', () => {
    expect(STRUCTURE_TEMPLATES.map((t) => t.id)).toEqual([
      'three_act',
      'save_the_cat',
      'hero_journey',
      'seven_point',
    ]);
    expect(getTemplate('save_the_cat')!.beats).toHaveLength(15);
    expect(getTemplate('hero_journey')!.beats).toHaveLength(12);
    expect(getTemplate('seven_point')!.beats).toHaveLength(7);
    for (const t of STRUCTURE_TEMPLATES) {
      const at = t.beats.map((b) => b.at);
      expect(at).toEqual([...at].sort((a, b) => a - b));
      expect(at.every((x) => x >= 0 && x <= 100)).toBe(true);
      expect(new Set(t.beats.map((b) => b.id)).size).toBe(t.beats.length);
      expect(t.beats.every((b) => b.name.ru && b.name.en && b.hint.ru)).toBe(true);
    }
    expect(getTemplate('nope')).toBeUndefined();
  });
});

describe('лента рукописи', () => {
  it('сегменты по словам, пустые — по плановому объёму', async () => {
    const { project } = await open();
    const ctx = buildContext(project);
    const r = manuscriptRibbon(ctx);
    expect(r.segments.map((s) => s.sceneId)).toEqual(project.sceneOrder());
    expect(r.segments[0]!.start).toBe(0);
    expect(r.segments.at(-1)!.end).toBe(100);
    for (let i = 1; i < r.segments.length; i++) expect(r.segments[i]!.start).toBe(r.segments[i - 1]!.end);
    // s6 — пустая сцена-план с plannedWords: 1500 — занимает место по плану.
    const s6 = r.segments.find((s) => s.sceneId === 's6')!;
    if (ctx.byId.get('s6')!.words === 0) {
      expect(s6.planned).toBe(true);
      expect(s6.weight).toBe(1500);
    }
    const sum = r.segments.reduce((n, s) => n + s.weight, 0);
    expect(r.total).toBe(sum);
  });

  it('биты шаблона: отклонение 0 внутри сцены и больше допуска вдали', async () => {
    const { project } = await open();
    const s1 = project.getScene('s1')!;
    const s8 = project.getScene('s8')!;
    await project.saveScene({ ...s1, beat: 'setup' });
    await project.saveScene({ ...s8, beat: 'inciting_incident' });
    const r = manuscriptRibbon(buildContext(project), 'three_act');
    const setup = r.beats.find((b) => b.beat.id === 'setup')!;
    expect(setup.deviation).toBe(0); // 3 % лежит внутри первой сцены
    expect(setup.off).toBe(false);
    const inc = r.beats.find((b) => b.beat.id === 'inciting_incident')!;
    expect(inc.deviation!).toBeGreaterThan(BEAT_TOLERANCE);
    expect(inc.off).toBe(true);
    const none = r.beats.find((b) => b.beat.id === 'resolution')!;
    expect(none.scenes).toEqual([]);
    expect(none.deviation).toBeUndefined();
  });

  it('другой шаблон: биты сцен, которых нет в нём, — отдельно', async () => {
    const { project } = await open();
    const r = manuscriptRibbon(buildContext(project), 'seven_point');
    expect(r.template!.id).toBe('seven_point');
    // В примере биты из трёх актов: inciting_incident, first_plot_point, midpoint, climax.
    expect(r.unknownBeats.map((u) => u.beat).sort()).toEqual([
      'climax',
      'first_plot_point',
      'inciting_incident',
    ]);
    expect(r.beats.find((b) => b.beat.id === 'midpoint')!.scenes.map((s) => s.sceneId)).toEqual(['s6']);
    expect(manuscriptRibbon(buildContext(project), 'nope').beats).toEqual([]);
  });

  it('пустая рукопись делится поровну', async () => {
    const { project } = await open();
    for (const id of project.sceneOrder()) {
      const s = project.getScene(id)!;
      await project.saveScene({ ...s, text: '', plannedWords: undefined });
    }
    const r = manuscriptRibbon(buildContext(project));
    expect(r.total).toBe(0);
    expect(r.segments[1]!.start).toBeCloseTo(100 / r.segments.length, 0);
  });

  it('предупреждения о битах попадают в общий отчёт', async () => {
    const { project } = await open();
    const report = continuityReport(buildContext(project));
    const beats = report.filter((w) => w.kind === 'beat_deviation');
    const off = manuscriptRibbon(buildContext(project)).beats.filter((b) => b.off);
    expect(beats).toHaveLength(off.length);
    expect(beats.every((w) => w.sceneId && /отклонение \d+ %/.test(w.message))).toBe(true);
    await project.updateMeta({ structureTemplate: null });
    expect(continuityReport(buildContext(project)).some((w) => w.kind.endsWith('beat'))).toBe(false);
  });
});

describe('настройки проекта', () => {
  it('цель, шаблон, название; null убирает поле', async () => {
    const { fs, project } = await open();
    await project.updateMeta({ wordTarget: 120000, structureTemplate: 'save_the_cat', title: 'Маяк' });
    let again = await Project.open(fs);
    expect(again.meta).toMatchObject({
      wordTarget: 120000,
      structureTemplate: 'save_the_cat',
      title: 'Маяк',
    });
    await again.updateMeta({ wordTarget: null });
    again = await Project.open(fs);
    expect(again.meta.wordTarget).toBeUndefined();
    await expect(again.updateMeta({ wordTarget: -5 })).rejects.toThrow(/больше нуля/);
    await expect(again.updateMeta({ title: '  ' })).rejects.toThrow(/пустым/);
  });
});

describe('статистика по дням', () => {
  it('прирост копится за день, итог — на последнее сохранение', async () => {
    const { fs } = await open();
    const d1 = new Date(2026, 11, 1, 10);
    const d1late = new Date(2026, 11, 1, 23, 50);
    const d2 = new Date(2026, 11, 2, 0, 10);
    await recordWords(fs, 120, 1565, d1);
    await recordWords(fs, -20, 1545, d1late);
    await recordWords(fs, 300, 1845, d2);
    const stats = await readStats(fs);
    expect(stats.days['2026-12-01']).toEqual({ written: 100, total: 1545 });
    expect(stats.days['2026-12-02']).toEqual({ written: 300, total: 1845 });
    const series = wordsByDay(stats, 3, d2);
    expect(series).toEqual([
      { day: '2026-11-30', written: 0 },
      { day: '2026-12-01', written: 100 },
      { day: '2026-12-02', written: 300 },
    ]);
  });

  it('параллельные записи не теряются; нулевой прирост не создаёт файл', async () => {
    const { fs } = await open();
    const now = new Date(2026, 5, 1, 12);
    await recordWords(fs, 0, 10, now);
    expect(await fs.exists(STATS_FILE)).toBe(false);
    await Promise.all([1, 2, 3, 4, 5].map((n) => recordWords(fs, n, 100 + n, now)));
    expect((await readStats(fs)).days[localDay(now)]!.written).toBe(15);
  });

  it('повреждённый файл не ломает чтение', async () => {
    const { fs } = await open();
    await fs.mkdir('.pero');
    await fs.writeText(STATS_FILE, '{ битый');
    expect(await readStats(fs)).toEqual({ version: 1, days: {} });
    await fs.writeText(
      STATS_FILE,
      JSON.stringify({ version: 1, days: { плохо: 1, '2026-01-02': { written: 5, total: 9 } } }),
    );
    expect((await readStats(fs)).days).toEqual({ '2026-01-02': { written: 5, total: 9 } });
  });
});
