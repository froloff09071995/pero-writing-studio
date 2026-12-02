import { SCENE_STATUSES, type SceneStatus } from '../model/types.js';
import type { AnalysisContext } from './context.js';
import { type Warning, continuityReport } from './warnings.js';

export interface Overview {
  title: string;
  wordTarget?: number;
  words: number;
  /** Доля цели в процентах, округлённая до целого. */
  progress?: number;
  scenes: number;
  unplacedScenes: number;
  volumes: number;
  chapters: number;
  characters: number;
  worldEntries: number;
  arcs: number;
  byStatus: Record<SceneStatus, { scenes: number; words: number }>;
  warnings: Warning[];
}

export function overview(ctx: AnalysisContext): Overview {
  const { project } = ctx;
  const byStatus = Object.fromEntries(
    SCENE_STATUSES.map((s) => [s, { scenes: 0, words: 0 }]),
  ) as Overview['byStatus'];
  let words = 0;
  for (const s of ctx.scenes) {
    byStatus[s.scene.status].scenes++;
    byStatus[s.scene.status].words += s.words;
    words += s.words;
  }
  const o: Overview = {
    title: project.meta.title,
    words,
    scenes: ctx.scenes.length,
    unplacedScenes: project.unplacedScenes().length,
    volumes: project.meta.volumes.length,
    chapters: project.meta.volumes.reduce((n, v) => n + v.chapters.length, 0),
    characters: project.characters.size,
    worldEntries: project.world.size,
    arcs: project.meta.arcs.length,
    byStatus,
    warnings: continuityReport(ctx),
  };
  if (project.meta.wordTarget) {
    o.wordTarget = project.meta.wordTarget;
    o.progress = Math.round((words / project.meta.wordTarget) * 100);
  }
  return o;
}
