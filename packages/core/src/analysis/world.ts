import type { Project } from '../io/project.js';
import type { WorldType } from '../model/types.js';
import type { AnalysisContext } from './context.js';

export interface WorldUsage {
  id: string;
  name: string;
  type: WorldType;
  /** Упоминаний по имени во всём тексте. */
  mentions: number;
  /** Сцены, где запись — место действия или упомянута, в порядке повествования. */
  scenes: { id: string; title: string; place: boolean; mentions: number }[];
}

/** Где встречается запись мира (SPEC 4.5): счётчик упоминаний и список сцен. */
export function worldUsage(ctx: AnalysisContext, entryId?: string): WorldUsage[] {
  return [...ctx.project.world.values()]
    .filter((w) => !entryId || w.id === entryId)
    .map((w) => {
      let mentions = 0;
      const scenes: WorldUsage['scenes'] = [];
      for (const s of ctx.scenes) {
        const m = s.worldMentions.get(w.id) ?? 0;
        const place = s.scene.place === w.id;
        mentions += m;
        if (m > 0 || place) scenes.push({ id: s.id, title: s.scene.title, place, mentions: m });
      }
      return { id: w.id, name: w.name, type: w.type, mentions, scenes };
    });
}

export interface GlossaryItem {
  id: string;
  name: string;
  aliases: string[];
  description?: string;
}

/** Глоссарий — термины мира по алфавиту. */
export function glossary(project: Project): GlossaryItem[] {
  return [...project.world.values()]
    .filter((w) => w.type === 'term')
    .map((w) => {
      const g: GlossaryItem = { id: w.id, name: w.name, aliases: w.aliases };
      if (w.description) g.description = w.description;
      return g;
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}
