import type { Localized } from '../structure/index.js';
import type { AnalysisContext } from './context.js';
import { ageAt, parseStoryDate } from './dates.js';
import { manuscriptRibbon } from './ribbon.js';
import { characterUsage } from './usage.js';

export type WarningKind =
  | 'arc_stalled'
  | 'arc_unused'
  | 'character_absent'
  | 'character_unused'
  | 'mentioned_not_tagged'
  | 'scene_no_pov'
  | 'pov_not_tagged'
  | 'unknown_reference'
  | 'invalid_date'
  | 'before_birth'
  | 'after_death'
  | 'beat_deviation'
  | 'unknown_beat'
  | 'project_issue';

export interface Warning {
  kind: WarningKind;
  severity: 'info' | 'warn';
  /** Готовый текст на русском (для MCP и как запасной вариант). */
  message: string;
  /** Код текста для перевода в интерфейсе: `warn.<code>` с подстановкой `params`. */
  code?: string;
  params?: Record<string, string | number | Localized>;
  sceneId?: string;
  characterId?: string;
  arcId?: string;
  /** Число сцен для «застрявших» арок и «пропавших» персонажей. */
  scenes?: number;
}

export interface WarningThresholds {
  /** Арка «не продвигается», если её нет столько сцен подряд. */
  arcStallScenes: number;
  /** Персонаж «пропал», если его нет столько сцен подряд. */
  characterAbsentScenes: number;
}

export const DEFAULT_THRESHOLDS: WarningThresholds = { arcStallScenes: 4, characterAbsentScenes: 4 };

/** Пороги из настроек проекта (`settings.analysis`) с подстановкой значений по умолчанию. */
export function thresholdsOf(ctx: AnalysisContext): WarningThresholds {
  const raw = ctx.project.meta.settings.analysis as Partial<WarningThresholds> | undefined;
  return {
    arcStallScenes: num(raw?.arcStallScenes) ?? DEFAULT_THRESHOLDS.arcStallScenes,
    characterAbsentScenes: num(raw?.characterAbsentScenes) ?? DEFAULT_THRESHOLDS.characterAbsentScenes,
  };
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && v > 0 ? v : undefined);

/**
 * Отчёт о связности (SPEC 6.2, get_continuity_report): пропавшие персонажи, застрявшие арки,
 * сцены без POV, даты и возраст, упомянутые, но не отмеченные персонажи, битые ссылки.
 */
export function continuityReport(ctx: AnalysisContext, thresholds = thresholdsOf(ctx)): Warning[] {
  const out: Warning[] = [];
  const { project } = ctx;
  const charName = (id: string): string => project.characters.get(id)?.name ?? id;
  const sceneTitle = (id: string): string => project.scenes.get(id)?.title || id;

  for (const issue of project.issues) {
    const w: Warning = { kind: 'project_issue', severity: 'warn', message: issue.message };
    if (issue.id && project.scenes.has(issue.id)) w.sceneId = issue.id;
    out.push(w);
  }

  // ----- Арки -----
  for (const arc of project.meta.arcs) {
    const orders = ctx.scenes.filter((s) => s.scene.arcs.includes(arc.id)).map((s) => s.order);
    if (orders.length === 0) {
      out.push({
        kind: 'arc_unused',
        severity: 'info',
        arcId: arc.id,
        code: 'arc_unused',
        params: { arc: arc.name },
        message: `Арка «${arc.name}» не привязана ни к одной сцене`,
      });
      continue;
    }
    let worst = { len: 0, after: -1 };
    for (let i = 1; i < orders.length; i++) {
      const len = orders[i]! - orders[i - 1]! - 1;
      if (len > worst.len) worst = { len, after: orders[i - 1]! };
    }
    const tail = ctx.scenes.length - 1 - orders.at(-1)!;
    if (tail > worst.len) worst = { len: tail, after: orders.at(-1)! };
    if (worst.len >= thresholds.arcStallScenes) {
      const after = ctx.scenes[worst.after]!;
      out.push({
        kind: 'arc_stalled',
        severity: 'warn',
        arcId: arc.id,
        sceneId: after.id,
        scenes: worst.len,
        code: 'arc_stalled',
        params: { arc: arc.name, n: worst.len, scene: after.scene.title },
        message: `Арка «${arc.name}» не продвигается ${worst.len} сцен подряд после сцены «${after.scene.title}»`,
      });
    }
  }

  // ----- Персонажи -----
  for (const u of characterUsage(ctx)) {
    if (u.scenes.length === 0) {
      out.push({
        kind: 'character_unused',
        severity: 'info',
        characterId: u.id,
        code: 'character_unused',
        params: { name: u.name },
        message: `Персонаж ${u.name} не отмечен ни в одной сцене`,
      });
      continue;
    }
    if (u.role === 'episodic') continue;
    const gap = Math.max(u.longestGap.scenes, u.absentAtEnd);
    if (gap >= thresholds.characterAbsentScenes) {
      const returned = u.longestGap.scenes >= u.absentAtEnd && u.longestGap.untilSceneId;
      out.push({
        kind: 'character_absent',
        severity: 'warn',
        characterId: u.id,
        scenes: gap,
        ...(returned ? { sceneId: u.longestGap.untilSceneId! } : {}),
        code: returned ? 'character_absent_returned' : 'character_absent',
        params: {
          name: u.name,
          n: gap,
          scene: sceneTitle(returned ? u.longestGap.untilSceneId! : u.lastSceneId!),
        },
        message: returned
          ? `Персонаж ${u.name} не появлялся ${gap} сцен подряд (до сцены «${sceneTitle(u.longestGap.untilSceneId!)}»)`
          : `Персонаж ${u.name} не появляется уже ${gap} сцен, с «${sceneTitle(u.lastSceneId!)}»`,
      });
    }
  }

  // ----- Сцены -----
  for (const s of ctx.scenes) {
    const sc = s.scene;
    if (!sc.pov) {
      out.push({
        kind: 'scene_no_pov',
        severity: 'warn',
        sceneId: s.id,
        code: 'scene_no_pov',
        params: { scene: sc.title },
        message: `У сцены «${sc.title}» не указан POV`,
      });
    } else if (!sc.characters.includes(sc.pov)) {
      out.push({
        kind: 'pov_not_tagged',
        severity: 'info',
        sceneId: s.id,
        characterId: sc.pov,
        code: 'pov_not_tagged',
        params: { name: charName(sc.pov), scene: sc.title },
        message: `POV-персонаж ${charName(sc.pov)} не отмечен среди персонажей сцены «${sc.title}»`,
      });
    }

    for (const [cid, count] of s.characterMentions) {
      if (!s.present.has(cid)) {
        out.push({
          kind: 'mentioned_not_tagged',
          severity: 'info',
          sceneId: s.id,
          characterId: cid,
          code: 'mentioned_not_tagged',
          params: { name: charName(cid), scene: sc.title, n: count },
          message: `${charName(cid)} упомянут в сцене «${sc.title}» (${count} раз), но не отмечен`,
        });
      }
    }

    for (const cid of s.present) {
      if (!project.characters.has(cid)) out.push(badRef(s.id, sc.title, 'character', cid));
    }
    for (const aid of sc.arcs) {
      if (!project.meta.arcs.some((a) => a.id === aid)) out.push(badRef(s.id, sc.title, 'arc', aid));
    }
    if (sc.place && !project.world.has(sc.place)) out.push(badRef(s.id, sc.title, 'place', sc.place));

    const date = parseStoryDate(sc.storyDate);
    if (sc.storyDate && !date) {
      out.push({
        kind: 'invalid_date',
        severity: 'warn',
        sceneId: s.id,
        code: 'invalid_date',
        params: { date: sc.storyDate!, scene: sc.title },
        message: `Дата «${sc.storyDate}» в сцене «${sc.title}» не разобрана; используйте ГГГГ-ММ-ДД`,
      });
    }
    if (date) {
      for (const cid of s.present) {
        const c = project.characters.get(cid);
        if (!c) continue;
        const born = parseStoryDate(c.born);
        if (born && ageAt(born, date) < 0) {
          out.push({
            kind: 'before_birth',
            severity: 'warn',
            sceneId: s.id,
            characterId: cid,
            code: 'before_birth',
            params: { name: c.name, scene: sc.title, date: sc.storyDate!, born: c.born ?? '' },
            message: `${c.name} присутствует в сцене «${sc.title}» (${sc.storyDate}) раньше своего рождения (${c.born})`,
          });
        }
        const died = parseStoryDate(c.died);
        if (died && date.key > died.key && !(died.month === undefined && date.year === died.year)) {
          out.push({
            kind: 'after_death',
            severity: 'warn',
            sceneId: s.id,
            characterId: cid,
            code: 'after_death',
            params: { name: c.name, scene: sc.title, date: sc.storyDate!, died: c.died ?? '' },
            message: `${c.name} присутствует в сцене «${sc.title}» (${sc.storyDate}) после смерти (${c.died})`,
          });
        }
      }
    }
  }
  // ----- Структура (шаблон из project.json) -----
  const ribbon = manuscriptRibbon(ctx);
  for (const b of ribbon.beats) {
    if (!b.off) continue;
    const sc = b.scenes.reduce((x, y) => (y.deviation < x.deviation ? y : x));
    out.push({
      kind: 'beat_deviation',
      severity: 'warn',
      sceneId: sc.sceneId,
      code: 'beat_deviation',
      params: {
        beat: b.beat.name,
        from: Math.round(sc.start),
        to: Math.round(sc.end),
        scene: sc.title,
        at: b.beat.at,
        n: Math.round(sc.deviation),
      },
      message:
        `Бит «${b.beat.name.ru}» стоит на ${Math.round(sc.start)}–${Math.round(sc.end)} % рукописи ` +
        `(сцена «${sc.title}»), а в шаблоне — около ${b.beat.at} %: отклонение ${Math.round(sc.deviation)} %`,
    });
  }
  for (const u of ribbon.unknownBeats) {
    out.push({
      kind: 'unknown_beat',
      severity: 'info',
      sceneId: u.sceneId,
      code: 'unknown_beat',
      params: { beat: u.beat, scene: u.title, template: ribbon.template!.name },
      message: `Бит «${u.beat}» в сцене «${u.title}» не из шаблона «${ribbon.template!.name.ru}»`,
    });
  }
  return out;
}

const REF_RU = { character: 'персонаж', arc: 'арка', place: 'место' } as const;

function badRef(sceneId: string, title: string, what: keyof typeof REF_RU, id: string): Warning {
  return {
    kind: 'unknown_reference',
    severity: 'warn',
    sceneId,
    code: `unknown_${what}`,
    params: { scene: title, id },
    message: `В сцене «${title}» указан несуществующий ${REF_RU[what]}: ${id}`,
  };
}
