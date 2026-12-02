import type { AnalysisContext } from './context.js';

/** Ячейка сетки персонажей: POV, отмечен в сцене, только упомянут, нет. */
export type CharacterCell = 'pov' | 'tagged' | 'mentioned' | null;

export interface GridColumn {
  sceneId: string;
  title: string;
  order: number;
  chapterId: string;
  chapterTitle: string;
  volumeId: string;
}

export interface PlotGrid {
  columns: GridColumn[];
  arcs: { id: string; name: string; color?: string; cells: boolean[] }[];
  characters: { id: string; name: string; cells: CharacterCell[] }[];
}

/** Сюжетная сетка: арки × сцены и персонажи × сцены (SPEC 4.3). */
export function plotGrid(ctx: AnalysisContext): PlotGrid {
  const columns = ctx.scenes.map((s) => ({
    sceneId: s.id,
    title: s.scene.title,
    order: s.order,
    chapterId: s.chapterId,
    chapterTitle: s.chapterTitle,
    volumeId: s.volumeId,
  }));
  const arcs = ctx.project.meta.arcs.map((a) => {
    const row: PlotGrid['arcs'][number] = {
      id: a.id,
      name: a.name,
      cells: ctx.scenes.map((s) => s.scene.arcs.includes(a.id)),
    };
    if (a.color) row.color = a.color;
    return row;
  });
  const characters = [...ctx.project.characters.values()].map((c) => ({
    id: c.id,
    name: c.name,
    cells: ctx.scenes.map((s): CharacterCell => {
      if (s.scene.pov === c.id) return 'pov';
      if (s.present.has(c.id)) return 'tagged';
      if ((s.characterMentions.get(c.id) ?? 0) > 0) return 'mentioned';
      return null;
    }),
  }));
  return { columns, arcs, characters };
}
