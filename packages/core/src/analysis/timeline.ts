import type { AnalysisContext } from './context.js';
import { ageAt, parseStoryDate } from './dates.js';

export interface TimelineEntry {
  sceneId: string;
  title: string;
  storyDate: string;
  /** Номер в порядке повествования, с 0. */
  order: number;
  chapterTitle: string;
  /** Сцена рассказана позже, чем происходит: раньше по дате, чем уже показанные сцены. */
  flashback: boolean;
  /** Возраст присутствующих персонажей на дату сцены (если у них указан год рождения). */
  ages: { characterId: string; name: string; age: number }[];
}

export interface Timeline {
  /** Сцены по дате внутри истории; при равной дате — по порядку повествования. */
  dated: TimelineEntry[];
  /** Сцены без даты или с датой, которую не удалось разобрать. */
  undated: { sceneId: string; title: string; order: number; storyDate?: string }[];
}

export function timeline(ctx: AnalysisContext): Timeline {
  const dated: (TimelineEntry & { key: string })[] = [];
  const undated: Timeline['undated'] = [];
  let maxKey = '';

  for (const s of ctx.scenes) {
    const d = parseStoryDate(s.scene.storyDate);
    if (!d) {
      const u: Timeline['undated'][number] = { sceneId: s.id, title: s.scene.title, order: s.order };
      if (s.scene.storyDate) u.storyDate = s.scene.storyDate;
      undated.push(u);
      continue;
    }
    const ages: TimelineEntry['ages'] = [];
    for (const cid of s.present) {
      const c = ctx.project.characters.get(cid);
      const born = parseStoryDate(c?.born);
      if (c && born) ages.push({ characterId: cid, name: c.name, age: ageAt(born, d) });
    }
    dated.push({
      sceneId: s.id,
      title: s.scene.title,
      storyDate: s.scene.storyDate!,
      order: s.order,
      chapterTitle: s.chapterTitle,
      flashback: maxKey !== '' && d.key < maxKey,
      ages,
      key: d.key,
    });
    if (d.key > maxKey) maxKey = d.key;
  }

  dated.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.order - b.order));
  return { dated: dated.map(({ key: _key, ...e }) => e), undated };
}
