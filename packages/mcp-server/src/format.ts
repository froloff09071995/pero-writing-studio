import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { Character, Project, Scene, WorldEntry } from '@pero/core';

/** Ответ инструмента в компактном JSON (без отступов, без пустых полей). */
export function json(data: unknown): CallToolResult {
  // Пустой результат целиком (например, отчёт без замечаний) — всё равно валидный JSON.
  const text = JSON.stringify(data, dropEmpty) ?? (Array.isArray(data) ? '[]' : '{}');
  return { content: [{ type: 'text', text }] };
}

export function fail(message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] };
}

/** Убирает undefined, пустые строки, пустые массивы и пустые объекты — экономит токены. */
function dropEmpty(_key: string, value: unknown): unknown {
  if (value === undefined || value === '') return undefined;
  if (Array.isArray(value)) return value.length === 0 ? undefined : value;
  if (value && typeof value === 'object' && !(value instanceof Map) && Object.keys(value).length === 0) {
    return undefined;
  }
  return value;
}

/** Метаданные сцены без текста. */
export function sceneMeta(s: Scene): Record<string, unknown> {
  const { text: _text, extra, ...meta } = s;
  return Object.keys(extra).length ? { ...meta, extra } : meta;
}

export function characterProfile(c: Character): Record<string, unknown> {
  const { extra, ...rest } = c;
  return Object.keys(extra).length ? { ...rest, extra } : rest;
}

export function worldProfile(w: WorldEntry): Record<string, unknown> {
  const { extra, ...rest } = w;
  return Object.keys(extra).length ? { ...rest, extra } : rest;
}

/** Длинный текст частями: `offset`/`limit` в символах. */
export function slice(
  text: string,
  offset = 0,
  limit = 20000,
): { text: string; offset: number; totalLength: number; nextOffset?: number } {
  const start = Math.max(0, Math.min(offset, text.length));
  const end = Math.min(text.length, start + Math.max(1, limit));
  const out: { text: string; offset: number; totalLength: number; nextOffset?: number } = {
    text: text.slice(start, end),
    offset: start,
    totalLength: text.length,
  };
  if (end < text.length) out.nextOffset = end;
  return out;
}

export function structureOf(p: Project, withSynopsis = true): unknown {
  const scene = (id: string): unknown => {
    const s = p.scenes.get(id);
    if (!s) return { id, missing: true };
    return {
      id,
      title: s.title,
      status: s.status,
      words: p.wordCount(id),
      pov: s.pov,
      synopsis: withSynopsis ? s.synopsis : undefined,
      shots: s.shots?.length || undefined,
    };
  };
  return {
    title: p.meta.title,
    volumes: p.meta.volumes.map((v) => ({
      id: v.id,
      title: v.title,
      synopsis: withSynopsis ? v.synopsis : undefined,
      chapters: v.chapters.map((c) => ({
        id: c.id,
        title: c.title,
        synopsis: withSynopsis ? c.synopsis : undefined,
        scenes: c.scenes.map(scene),
      })),
    })),
    unplaced: p.unplacedScenes().map(scene),
  };
}
