import type { SceneStatus } from '../model/types.js';
import { type Beat, type StructureTemplate, getTemplate } from '../structure/index.js';
import type { AnalysisContext } from './context.js';

/** Допустимое отклонение бита от идеального положения, в процентных пунктах (SPEC 4.7). */
export const BEAT_TOLERANCE = 10;

export interface RibbonSegment {
  sceneId: string;
  title: string;
  chapterId: string;
  status: SceneStatus;
  words: number;
  /** Сцена пуста, вместо слов взят плановый объём. */
  planned: boolean;
  /** Сколько слов сегмент занимает на ленте. */
  weight: number;
  /** Начало и конец на ленте, проценты 0–100. */
  start: number;
  end: number;
  beat?: string;
}

export interface BeatPlacement {
  beat: Beat;
  /** Сцены, отмеченные этим битом (обычно одна). */
  scenes: { sceneId: string; title: string; start: number; end: number; deviation: number }[];
  /** Наименьшее отклонение среди этих сцен; нет сцен — нет и значения. */
  deviation?: number;
  /** Отклонение больше допустимого. */
  off: boolean;
}

export interface Ribbon {
  template?: StructureTemplate;
  /** Слов на ленте с учётом плановых объёмов пустых сцен. */
  total: number;
  segments: RibbonSegment[];
  beats: BeatPlacement[];
  /** Сцены, у которых указан бит, которого нет в шаблоне. */
  unknownBeats: { sceneId: string; title: string; beat: string }[];
}

const round1 = (x: number): number => Math.round(x * 10) / 10;

/**
 * Лента рукописи: сцены по порядку пропорционально числу слов (пустые — по плановому объёму),
 * идеальные места битов шаблона и фактические места сцен, отмеченных битами.
 * Отклонение — расстояние от идеальной точки до сцены (0, если точка внутри сцены).
 */
export function manuscriptRibbon(
  ctx: AnalysisContext,
  templateId = ctx.project.meta.structureTemplate,
): Ribbon {
  const weights = ctx.scenes.map((s) => (s.words > 0 ? s.words : (s.scene.plannedWords ?? 0)));
  let total = weights.reduce((a, b) => a + b, 0);
  // Совсем пустая рукопись: делим ленту поровну, чтобы было видно сцены.
  const even = total === 0;
  if (even) total = ctx.scenes.length;

  let acc = 0;
  const segments: RibbonSegment[] = ctx.scenes.map((s, i) => {
    const w = even ? 1 : weights[i]!;
    const start = total ? (acc / total) * 100 : 0;
    acc += w;
    const seg: RibbonSegment = {
      sceneId: s.id,
      title: s.scene.title,
      chapterId: s.chapterId,
      status: s.scene.status,
      words: s.words,
      planned: s.words === 0 && !!s.scene.plannedWords,
      weight: even ? 0 : w,
      start: round1(start),
      end: round1(total ? (acc / total) * 100 : 0),
    };
    if (s.scene.beat) seg.beat = s.scene.beat;
    return seg;
  });

  const template = getTemplate(templateId);
  const known = new Set(template?.beats.map((b) => b.id));
  const beats: BeatPlacement[] = (template?.beats ?? []).map((beat) => {
    const scenes = segments
      .filter((s) => s.beat === beat.id)
      .map((s) => ({
        sceneId: s.sceneId,
        title: s.title,
        start: s.start,
        end: s.end,
        deviation: round1(beat.at < s.start ? s.start - beat.at : beat.at > s.end ? beat.at - s.end : 0),
      }));
    const p: BeatPlacement = { beat, scenes, off: false };
    if (scenes.length) {
      p.deviation = Math.min(...scenes.map((s) => s.deviation));
      p.off = p.deviation > BEAT_TOLERANCE;
    }
    return p;
  });
  const unknownBeats = template
    ? segments
        .filter((s) => s.beat && !known.has(s.beat))
        .map((s) => ({ sceneId: s.sceneId, title: s.title, beat: s.beat! }))
    : [];

  const r: Ribbon = { total: even ? 0 : total, segments, beats, unknownBeats };
  if (template) r.template = template;
  return r;
}
