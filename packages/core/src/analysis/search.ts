import type { Project } from '../io/project.js';
import type { SceneStatus } from '../model/types.js';

export type SearchKind = 'scene' | 'character' | 'world' | 'note';

export interface SearchFilters {
  kinds?: SearchKind[];
  /** Фильтры по сценам. */
  status?: SceneStatus[];
  pov?: string;
  character?: string;
  arc?: string;
  chapterId?: string;
  /** Максимум найденных фрагментов (по умолчанию 50). */
  limit?: number;
}

export interface SearchHit {
  kind: SearchKind;
  id: string;
  title: string;
  /** Поле, где найдено: text, title, synopsis, notes… */
  field: string;
  /** Позиция в поле. */
  from: number;
  snippet: string;
}

export interface SearchResult {
  /** Всего совпадений (может быть больше, чем возвращено). */
  total: number;
  hits: SearchHit[];
}

/** Без учёта регистра и разницы «е/ё». Длина строки не меняется, поэтому позиции совпадают. */
function fold(s: string): string {
  return s.toLowerCase().replace(/ё/g, 'е');
}

const SNIPPET = 60;

function snippet(text: string, from: number, len: number): string {
  const start = Math.max(0, from - SNIPPET);
  const end = Math.min(text.length, from + len + SNIPPET);
  const body = text.slice(start, end).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${body}${end < text.length ? '…' : ''}`;
}

/** Полнотекстовый поиск по проекту в порядке повествования. */
export function search(project: Project, query: string, filters: SearchFilters = {}): SearchResult {
  const q = fold(query.trim());
  const limit = filters.limit ?? 50;
  const hits: SearchHit[] = [];
  let total = 0;
  if (!q) return { total, hits };

  const kinds = new Set<SearchKind>(filters.kinds ?? ['scene', 'character', 'world', 'note']);
  const sceneFilter = filters.status || filters.pov || filters.character || filters.arc || filters.chapterId;

  const scan = (
    kind: SearchKind,
    id: string,
    title: string,
    fields: [string, string | undefined][],
  ): void => {
    for (const [field, value] of fields) {
      if (!value) continue;
      const hay = fold(value);
      for (let i = hay.indexOf(q); i >= 0; i = hay.indexOf(q, i + q.length)) {
        total++;
        if (hits.length < limit)
          hits.push({ kind, id, title, field, from: i, snippet: snippet(value, i, q.length) });
      }
    }
  };

  if (kinds.has('scene')) {
    const chapterOf = new Map<string, string>();
    for (const v of project.meta.volumes)
      for (const c of v.chapters) for (const s of c.scenes) chapterOf.set(s, c.id);
    const order = [...project.sceneOrder(), ...project.unplacedScenes()];
    for (const id of order) {
      const s = project.scenes.get(id)!;
      if (sceneFilter) {
        if (filters.status && !filters.status.includes(s.status)) continue;
        if (filters.pov && s.pov !== filters.pov) continue;
        if (filters.character && !s.characters.includes(filters.character) && s.pov !== filters.character)
          continue;
        if (filters.arc && !s.arcs.includes(filters.arc)) continue;
        if (filters.chapterId && chapterOf.get(id) !== filters.chapterId) continue;
      }
      scan('scene', id, s.title, [
        ['title', s.title],
        ['synopsis', s.synopsis],
        ['goal', s.goal],
        ['conflict', s.conflict],
        ['outcome', s.outcome],
        ['text', s.text],
      ]);
    }
  }
  if (sceneFilter) return { total, hits };

  if (kinds.has('character')) {
    for (const c of project.characters.values()) {
      scan('character', c.id, c.name, [
        ['name', c.name],
        ['aliases', c.aliases.join(', ')],
        ['appearance', c.appearance],
        ['speech', c.speech],
        ['secrets', c.secrets],
        ['notes', c.notes],
      ]);
    }
  }
  if (kinds.has('world')) {
    for (const w of project.world.values()) {
      scan('world', w.id, w.name, [
        ['name', w.name],
        ['aliases', w.aliases.join(', ')],
        ['description', w.description],
        ['notes', w.notes],
      ]);
    }
  }
  if (kinds.has('note')) {
    for (const n of project.notes.values())
      scan('note', n.id, n.title, [
        ['title', n.title],
        ['text', n.text],
      ]);
  }
  return { total, hits };
}
