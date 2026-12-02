import type { Project } from '../io/project.js';
import type { CharacterRole } from '../model/types.js';

export interface RelationNode {
  id: string;
  name: string;
  role?: CharacterRole;
}

/** Связь двух персонажей. Описания с обеих сторон собраны в одну линию. */
export interface RelationEdge {
  /** Персонажи по алфавиту ID, чтобы A→B и B→A дали одно ребро. */
  a: string;
  b: string;
  links: { from: string; to: string; type: string; description?: string }[];
}

export interface RelationGraph {
  nodes: RelationNode[];
  edges: RelationEdge[];
  /** Отношения со ссылкой на несуществующего персонажа. */
  broken: { from: string; to: string; type: string }[];
}

/** Граф отношений персонажей (SPEC 4.4). */
export function relationshipGraph(project: Project, characterId?: string): RelationGraph {
  const chars = [...project.characters.values()];
  const edges = new Map<string, RelationEdge>();
  const broken: RelationGraph['broken'] = [];
  for (const c of chars) {
    for (const r of c.relationships) {
      if (!project.characters.has(r.with) || r.with === c.id) {
        broken.push({ from: c.id, to: r.with, type: r.type });
        continue;
      }
      const [a, b] = c.id < r.with ? [c.id, r.with] : [r.with, c.id];
      const key = `${a}\u0000${b}`;
      let e = edges.get(key);
      if (!e) {
        e = { a, b, links: [] };
        edges.set(key, e);
      }
      const link: RelationEdge['links'][number] = { from: c.id, to: r.with, type: r.type };
      if (r.description) link.description = r.description;
      e.links.push(link);
    }
  }
  let list = [...edges.values()];
  let nodes: RelationNode[] = chars.map((c) =>
    c.role ? { id: c.id, name: c.name, role: c.role } : { id: c.id, name: c.name },
  );
  if (characterId) {
    list = list.filter((e) => e.a === characterId || e.b === characterId);
    const keep = new Set([characterId, ...list.flatMap((e) => [e.a, e.b])]);
    nodes = nodes.filter((n) => keep.has(n.id));
  }
  return { nodes, edges: list, broken: characterId ? broken.filter((x) => x.from === characterId) : broken };
}
