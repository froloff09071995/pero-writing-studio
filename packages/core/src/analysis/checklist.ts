import type { Scene } from '../model/types.js';
import { MentionMatcher, type MentionTarget } from './mentions.js';

export const CHECKLIST_KEYS = ['pov', 'goal', 'conflict', 'outcome', 'characters', 'arcs'] as const;
export type ChecklistKey = (typeof CHECKLIST_KEYS)[number];

export interface ChecklistItem {
  key: ChecklistKey;
  done: boolean;
}

const filled = (s: string | undefined): boolean => !!s && s.trim().length > 0;

/** Чек-лист сцены (SPEC 4.1): POV, цель, конфликт, итог, хотя бы один персонаж, привязка к арке. */
export function sceneChecklist(scene: Scene): ChecklistItem[] {
  const done: Record<ChecklistKey, boolean> = {
    pov: filled(scene.pov),
    goal: filled(scene.goal),
    conflict: filled(scene.conflict),
    outcome: filled(scene.outcome) || !!scene.outcomeType,
    characters: scene.characters.length > 0 || filled(scene.pov),
    arcs: scene.arcs.length > 0,
  };
  return CHECKLIST_KEYS.map((key) => ({ key, done: done[key] }));
}

/**
 * Персонажи, которые упомянуты в тексте сцены, но не отмечены в ней (и не POV),
 * по убыванию числа упоминаний. Для подсказки в инспекторе.
 */
export function untaggedMentions(
  scene: Pick<Scene, 'text' | 'characters' | 'pov'>,
  characters: MentionTarget[],
  matcher = new MentionMatcher(characters),
): { id: string; count: number }[] {
  const present = new Set(scene.characters);
  if (scene.pov) present.add(scene.pov);
  return [...matcher.count(scene.text)]
    .filter(([id]) => !present.has(id))
    .map(([id, count]) => ({ id, count }))
    .sort((x, y) => y.count - x.count);
}
