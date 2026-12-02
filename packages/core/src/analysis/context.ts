import type { Project } from '../io/project.js';
import type { Scene } from '../model/types.js';
import { MentionMatcher } from './mentions.js';

/** Сцена в порядке повествования вместе с тем, что о ней чаще всего нужно аналитике. */
export interface SceneInfo {
  scene: Scene;
  id: string;
  /** Номер в порядке повествования, с 0. */
  order: number;
  volumeId: string;
  volumeTitle: string;
  chapterId: string;
  chapterTitle: string;
  words: number;
  /** Отмеченные персонажи (поле characters) плюс POV. */
  present: Set<string>;
  /** Упоминания персонажей в тексте: ID → число. */
  characterMentions: Map<string, number>;
  /** Упоминания записей мира в тексте: ID → число. */
  worldMentions: Map<string, number>;
}

export interface AnalysisContext {
  project: Project;
  /** Только размещённые в структуре сцены, в порядке повествования. */
  scenes: SceneInfo[];
  byId: Map<string, SceneInfo>;
  characterMatcher: MentionMatcher;
  worldMatcher: MentionMatcher;
}

/** Собирает всё необходимое для аналитики за один проход по проекту. */
export function buildContext(project: Project): AnalysisContext {
  const characterMatcher = new MentionMatcher([...project.characters.values()]);
  const worldMatcher = new MentionMatcher([...project.world.values()]);
  const scenes: SceneInfo[] = [];
  const seen = new Set<string>();
  for (const vol of project.meta.volumes) {
    for (const ch of vol.chapters) {
      for (const id of ch.scenes) {
        const scene = project.scenes.get(id);
        if (!scene || seen.has(id)) continue;
        seen.add(id);
        const present = new Set(scene.characters);
        if (scene.pov) present.add(scene.pov);
        const text = `${scene.text}`;
        scenes.push({
          scene,
          id,
          order: scenes.length,
          volumeId: vol.id,
          volumeTitle: vol.title,
          chapterId: ch.id,
          chapterTitle: ch.title,
          words: project.wordCount(id),
          present,
          characterMentions: characterMatcher.count(text),
          worldMentions: worldMatcher.count(text),
        });
      }
    }
  }
  return { project, scenes, byId: new Map(scenes.map((s) => [s.id, s])), characterMatcher, worldMatcher };
}
