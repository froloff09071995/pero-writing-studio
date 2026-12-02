import type { SceneStatus } from '../model/types.js';
import type { AnalysisContext, SceneInfo } from './context.js';

export interface BoardFilter {
  status?: SceneStatus;
  pov?: string;
  arc?: string;
  /** Персонаж отмечен в сцене или является POV. */
  character?: string;
}

export interface BoardCard {
  id: string;
  title: string;
  synopsis?: string;
  pov?: string;
  status: SceneStatus;
  words: number;
  arcs: string[];
  order: number;
}

export interface BoardColumn {
  chapterId: string;
  title: string;
  volumeId: string;
  volumeTitle: string;
  /** Сцены главы, прошедшие фильтр. */
  cards: BoardCard[];
  /** Всего сцен в главе (без фильтра). */
  total: number;
}

export function matchesFilter(s: SceneInfo, f: BoardFilter): boolean {
  const sc = s.scene;
  if (f.status && sc.status !== f.status) return false;
  if (f.pov && sc.pov !== f.pov) return false;
  if (f.arc && !sc.arcs.includes(f.arc)) return false;
  if (f.character && !s.present.has(f.character)) return false;
  return true;
}

/** Доска (SPEC 4.2): карточки сцен по главам; пустые главы тоже показываются. */
export function board(ctx: AnalysisContext, filter: BoardFilter = {}): BoardColumn[] {
  const cols: BoardColumn[] = [];
  for (const v of ctx.project.meta.volumes) {
    for (const ch of v.chapters) {
      const infos = ch.scenes
        .map((id) => ctx.byId.get(id))
        .filter((x): x is SceneInfo => !!x && x.chapterId === ch.id);
      cols.push({
        chapterId: ch.id,
        title: ch.title,
        volumeId: v.id,
        volumeTitle: v.title,
        total: infos.length,
        cards: infos
          .filter((s) => matchesFilter(s, filter))
          .map((s) => {
            const c: BoardCard = {
              id: s.id,
              title: s.scene.title,
              status: s.scene.status,
              words: s.words,
              arcs: s.scene.arcs,
              order: s.order,
            };
            if (s.scene.synopsis) c.synopsis = s.scene.synopsis;
            if (s.scene.pov) c.pov = s.scene.pov;
            return c;
          }),
      });
    }
  }
  return cols;
}
