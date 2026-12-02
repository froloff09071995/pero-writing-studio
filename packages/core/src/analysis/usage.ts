import type { CharacterRole } from '../model/types.js';
import type { AnalysisContext } from './context.js';

export interface Gap {
  /** Сколько сцен подряд персонажа не было. */
  scenes: number;
  /** Последняя сцена перед перерывом. */
  afterSceneId?: string;
  /** Сцена, в которой персонаж вернулся (нет — если не вернулся до конца). */
  untilSceneId?: string;
}

export interface ChapterPresence {
  chapterId: string;
  title: string;
  /** В скольких сценах главы персонаж присутствует. */
  scenes: number;
  total: number;
}

export interface CharacterUsage {
  id: string;
  name: string;
  role?: CharacterRole;
  /** Сцены, где персонаж отмечен или является POV, в порядке повествования. */
  scenes: string[];
  povScenes: string[];
  /** Сцены, где персонаж только упомянут в тексте, но не отмечен. */
  mentionedOnly: string[];
  /** Всего упоминаний по имени в тексте. */
  mentions: number;
  firstSceneId?: string;
  lastSceneId?: string;
  /** Самый долгий перерыв между двумя появлениями. */
  longestGap: Gap;
  /** Сколько сцен прошло после последнего появления до конца рукописи. */
  absentAtEnd: number;
  byChapter: ChapterPresence[];
}

export function characterUsage(ctx: AnalysisContext, characterId?: string): CharacterUsage[] {
  const chars = [...ctx.project.characters.values()].filter((c) => !characterId || c.id === characterId);
  return chars.map((c) => {
    const scenes: string[] = [];
    const povScenes: string[] = [];
    const mentionedOnly: string[] = [];
    let mentions = 0;
    const orders: number[] = [];
    const chapters = new Map<string, ChapterPresence>();

    for (const s of ctx.scenes) {
      let ch = chapters.get(s.chapterId);
      if (!ch) {
        ch = { chapterId: s.chapterId, title: s.chapterTitle, scenes: 0, total: 0 };
        chapters.set(s.chapterId, ch);
      }
      ch.total++;
      const m = s.characterMentions.get(c.id) ?? 0;
      mentions += m;
      if (s.present.has(c.id)) {
        scenes.push(s.id);
        orders.push(s.order);
        ch.scenes++;
        if (s.scene.pov === c.id) povScenes.push(s.id);
      } else if (m > 0) {
        mentionedOnly.push(s.id);
      }
    }

    let longestGap: Gap = { scenes: 0 };
    for (let i = 1; i < orders.length; i++) {
      const gap = orders[i]! - orders[i - 1]! - 1;
      if (gap > longestGap.scenes) {
        longestGap = { scenes: gap, afterSceneId: scenes[i - 1], untilSceneId: scenes[i] };
      }
    }
    const last = orders.at(-1);
    const usage: CharacterUsage = {
      id: c.id,
      name: c.name,
      scenes,
      povScenes,
      mentionedOnly,
      mentions,
      longestGap,
      absentAtEnd: last === undefined ? ctx.scenes.length : ctx.scenes.length - 1 - last,
      byChapter: [...chapters.values()],
    };
    if (c.role) usage.role = c.role;
    if (scenes[0]) usage.firstSceneId = scenes[0];
    if (scenes.length) usage.lastSceneId = scenes.at(-1)!;
    return usage;
  });
}
