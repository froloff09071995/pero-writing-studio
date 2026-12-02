import { describe, expect, it } from 'vitest';
import { board } from '../src/analysis/board.js';
import { buildContext } from '../src/analysis/context.js';
import { plotGrid } from '../src/analysis/grid.js';
import { relationshipGraph } from '../src/analysis/relations.js';
import { continuityReport } from '../src/analysis/warnings.js';
import { glossary, worldUsage } from '../src/analysis/world.js';
import { Project } from '../src/io/project.js';
import { exampleCopy } from './helpers.js';

async function open() {
  const { fs } = await exampleCopy();
  return { fs, project: await Project.open(fs) };
}

describe('мир', () => {
  it('упоминания и сцены записи', async () => {
    const { project } = await open();
    const ctx = buildContext(project);
    const [lh] = worldUsage(ctx, 'w_lighthouse');
    expect(lh!.mentions).toBeGreaterThan(0);
    expect(lh!.scenes.length).toBeGreaterThan(0);
    // Порядок сцен — порядок повествования.
    const orders = lh!.scenes.map((s) => ctx.byId.get(s.id)!.order);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
    // Место действия учитывается, даже если в тексте нет упоминания.
    const placeScene = ctx.scenes.find((s) => s.scene.place)!;
    const u = worldUsage(ctx, placeScene.scene.place)[0]!;
    expect(u.scenes.find((s) => s.id === placeScene.id)?.place).toBe(true);
    expect(worldUsage(ctx).length).toBe(project.world.size);
  });

  it('глоссарий — только термины, по алфавиту', async () => {
    const { project } = await open();
    const terms = glossary(project);
    expect(terms.length).toBe([...project.world.values()].filter((w) => w.type === 'term').length);
    expect(terms.length).toBeGreaterThan(0);
    const names = terms.map((t) => t.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'ru')));
  });
});

describe('граф отношений', () => {
  it('встречные отношения сливаются в одно ребро', async () => {
    const { project } = await open();
    const g = relationshipGraph(project);
    expect(g.nodes).toHaveLength(project.characters.size);
    const keys = g.edges.map((e) => `${e.a}-${e.b}`);
    expect(new Set(keys).size).toBe(keys.length);
    const vg = g.edges.find((e) => e.a === 'ch_gleb' && e.b === 'ch_vera')!;
    expect(vg.links.some((l) => l.from === 'ch_vera' && l.type === 'сестра')).toBe(true);
    expect(g.broken).toEqual([]);
  });

  it('битая ссылка и граф одного персонажа', async () => {
    const { project } = await open();
    const vera = project.characters.get('ch_vera')!;
    await project.saveCharacter({
      ...vera,
      relationships: [...vera.relationships, { with: 'ch_none', type: 'друг' }],
    });
    const g = relationshipGraph(project, 'ch_vera');
    expect(g.broken).toEqual([{ from: 'ch_vera', to: 'ch_none', type: 'друг' }]);
    expect(g.edges.every((e) => e.a === 'ch_vera' || e.b === 'ch_vera')).toBe(true);
    expect(g.nodes.map((n) => n.id)).toContain('ch_vera');
  });
});

describe('доска', () => {
  it('все сцены по главам и фильтры', async () => {
    const { project } = await open();
    const ctx = buildContext(project);
    const cols = board(ctx);
    expect(cols.map((c) => c.chapterId)).toEqual(
      project.meta.volumes.flatMap((v) => v.chapters.map((c) => c.id)),
    );
    expect(cols.flatMap((c) => c.cards.map((x) => x.id))).toEqual(project.sceneOrder());

    const drafts = board(ctx, { status: 'draft' }).flatMap((c) => c.cards);
    expect(drafts.length).toBeGreaterThan(0);
    expect(drafts.every((c) => c.status === 'draft')).toBe(true);
    const vera = board(ctx, { pov: 'ch_vera', arc: 'a1' }).flatMap((c) => c.cards);
    expect(vera.every((c) => c.pov === 'ch_vera' && c.arcs.includes('a1'))).toBe(true);
    const withIldar = board(ctx, { character: 'ch_ildar' }).flatMap((c) => c.cards.map((x) => x.id));
    expect(withIldar).toEqual(ctx.scenes.filter((s) => s.present.has('ch_ildar')).map((s) => s.id));
    // Пустая глава после фильтра остаётся колонкой, total — без фильтра.
    expect(board(ctx, { status: 'final' }).every((c) => c.total >= c.cards.length)).toBe(true);
  });
});

describe('арки', () => {
  it('создание, правка, порядок и сетка', async () => {
    const { fs, project } = await open();
    const arc = await project.createArc('Новая линия');
    expect(arc.color).toMatch(/^#/);
    await project.updateArc(arc.id, { name: 'Линия Тамары', color: '#123456' });
    await project.moveArc(arc.id, 0);
    const again = await Project.open(fs);
    expect(again.meta.arcs[0]).toEqual({ id: arc.id, name: 'Линия Тамары', color: '#123456' });

    const s = again.getScene('s2')!;
    await again.saveScene({ ...s, arcs: [...s.arcs, arc.id] });
    const g = plotGrid(buildContext(again));
    const row = g.arcs.find((a) => a.id === arc.id)!;
    expect(g.columns.filter((_, i) => row.cells[i]).map((c) => c.sceneId)).toEqual(['s2']);
    await expect(again.updateArc('nope', { name: 'x' })).rejects.toThrow(/не найдена/);
  });

  it('предупреждения сетки: застрявшая арка и пропавший персонаж', async () => {
    const { project } = await open();
    const ctx = buildContext(project);
    const kinds = new Set(
      continuityReport(ctx, { arcStallScenes: 2, characterAbsentScenes: 2 }).map((w) => w.kind),
    );
    expect(kinds.has('arc_stalled')).toBe(true);
    expect(kinds.has('character_absent')).toBe(true);
    expect(kinds.has('mentioned_not_tagged')).toBe(true);
  });
});
