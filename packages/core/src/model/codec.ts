import { deepEqual } from '../util/equal.js';
import { isValidId } from './ids.js';
import {
  CHARACTER_ROLES,
  type Character,
  type Extra,
  type Note,
  type Relationship,
  type Shot,
  SCENE_OUTCOMES,
  SCENE_STATUSES,
  type Scene,
  WORLD_TYPES,
  type WorldEntry,
} from './types.js';

/**
 * Перевод между frontmatter (произвольный объект из YAML) и типизированными сущностями.
 *
 * Принцип «без потерь»: поле, которое модель не знает или не может разобрать (неверный тип),
 * уходит в `extra` и записывается обратно как было. Значения по умолчанию (пустой список,
 * статус draft) не дописываются в файл, если их там не было.
 */

type FieldSpec =
  | { kind: 'text' }
  | { kind: 'number' }
  | { kind: 'list' }
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'relationships' }
  | { kind: 'shots' };

type Spec = Record<string, FieldSpec>;

const text = { kind: 'text' } as const;
const list = { kind: 'list' } as const;

const SCENE_SPEC: Spec = {
  id: text,
  title: text,
  status: { kind: 'enum', values: SCENE_STATUSES },
  pov: text,
  characters: list,
  place: text,
  arcs: list,
  storyDate: text,
  beat: text,
  goal: text,
  conflict: text,
  outcome: text,
  outcomeType: { kind: 'enum', values: SCENE_OUTCOMES },
  synopsis: text,
  plannedWords: { kind: 'number' },
  images: list,
  shots: { kind: 'shots' },
};

const CHARACTER_SPEC: Spec = {
  id: text,
  name: text,
  aliases: list,
  role: { kind: 'enum', values: CHARACTER_ROLES },
  age: { kind: 'number' },
  born: text,
  died: text,
  portrait: text,
  fullBody: text,
  appearance: text,
  speech: text,
  want: text,
  need: text,
  flaw: text,
  lie: text,
  fear: text,
  arcStart: text,
  arcEnd: text,
  sensory: text,
  secrets: text,
  relationships: { kind: 'relationships' },
};

const WORLD_SPEC: Spec = {
  id: text,
  name: text,
  type: { kind: 'enum', values: WORLD_TYPES },
  aliases: list,
  description: text,
  characters: list,
};

const NOTE_SPEC: Spec = { id: text, title: text };

function decodeField(spec: FieldSpec, v: unknown): { ok: true; value: unknown } | { ok: false } {
  switch (spec.kind) {
    case 'text':
      if (typeof v === 'string') return { ok: true, value: v };
      if (typeof v === 'number') return { ok: true, value: String(v) };
      return { ok: false };
    case 'number':
      return typeof v === 'number' && Number.isFinite(v) ? { ok: true, value: v } : { ok: false };
    case 'list':
      if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return { ok: true, value: [...v] };
      return { ok: false };
    case 'enum':
      return typeof v === 'string' && spec.values.includes(v) ? { ok: true, value: v } : { ok: false };
    case 'relationships':
      if (Array.isArray(v) && v.every(isRelationship)) {
        return { ok: true, value: v.map((r) => ({ ...r })) };
      }
      return { ok: false };
    case 'shots':
      if (Array.isArray(v) && v.every(isShot)) return { ok: true, value: v.map((s) => ({ ...s })) };
      return { ok: false };
  }
}

/** Кадр: объект с ID; название, описание и картинка — строки (прочие поля кадра сохраняются как есть). */
function isShot(v: unknown): v is Shot {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const s = v as Record<string, unknown>;
  const optStr = (x: unknown) => x === undefined || typeof x === 'string';
  return isValidId(s.id) && optStr(s.title) && optStr(s.description) && optStr(s.image);
}

function isRelationship(v: unknown): v is Relationship {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.with === 'string' &&
    typeof r.type === 'string' &&
    (r.description === undefined || typeof r.description === 'string')
  );
}

function decode(meta: Record<string, unknown>, spec: Spec): { known: Record<string, unknown>; extra: Extra } {
  const known: Record<string, unknown> = {};
  const extra: Extra = {};
  for (const [key, value] of Object.entries(meta)) {
    const fs = spec[key];
    const r = fs ? decodeField(fs, value) : { ok: false as const };
    if (fs && r.ok) known[key] = r.value;
    else extra[key] = value;
  }
  return { known, extra };
}

function encode(
  known: Record<string, unknown>,
  extra: Extra,
  spec: Spec,
  defaults: Record<string, unknown>,
  prevMeta: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(spec)) {
    let v = known[key];
    const hadKey = prevMeta !== undefined && key in prevMeta;
    if (v === undefined || (v === '' && !hadKey)) continue;
    // В файле было значение неверного типа (оно лежит в extra), а модель подставила
    // значение по умолчанию — пишем исходное. Чтобы заменить такое поле, удалите его из extra.
    if (key in extra && (deepEqual(v, defaults[key]) || (Array.isArray(v) && v.length === 0))) continue;
    if (!hadKey && key in defaults && deepEqual(v, defaults[key])) continue;
    if (Array.isArray(v) && v.length === 0 && !hadKey) continue;
    // Число, записанное в файле как число (`born: 1971`), остаётся числом.
    const prev = prevMeta?.[key];
    if (spec[key]!.kind === 'text' && typeof prev === 'number' && String(prev) === v) v = prev;
    out[key] = v;
  }
  for (const [key, v] of Object.entries(extra)) {
    if (!(key in out) && v !== undefined) out[key] = v;
  }
  return out;
}

const s = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const n = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);
const l = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : []);

// ---------- Сцена ----------

const SCENE_DEFAULTS = { status: 'draft' };

export function sceneFromMd(meta: Record<string, unknown>, body: string, fallbackId: string): Scene {
  const { known: k, extra } = decode(meta, SCENE_SPEC);
  return {
    id: s(k.id) ?? fallbackId,
    title: s(k.title) ?? '',
    status: (s(k.status) as Scene['status'] | undefined) ?? 'draft',
    pov: s(k.pov),
    characters: l(k.characters),
    place: s(k.place),
    arcs: l(k.arcs),
    storyDate: s(k.storyDate),
    beat: s(k.beat),
    goal: s(k.goal),
    conflict: s(k.conflict),
    outcome: s(k.outcome),
    outcomeType: s(k.outcomeType) as Scene['outcomeType'],
    synopsis: s(k.synopsis),
    plannedWords: n(k.plannedWords),
    images: Array.isArray(k.images) ? l(k.images) : undefined,
    shots: Array.isArray(k.shots) ? (k.shots as Shot[]) : undefined,
    extra,
    text: body,
  };
}

export function sceneToMeta(scene: Scene, prevMeta?: Record<string, unknown>): Record<string, unknown> {
  const { extra, text: _text, ...known } = scene;
  return encode(known, extra, SCENE_SPEC, SCENE_DEFAULTS, prevMeta);
}

// ---------- Персонаж ----------

export function characterFromMd(meta: Record<string, unknown>, body: string, fallbackId: string): Character {
  const { known: k, extra } = decode(meta, CHARACTER_SPEC);
  return {
    id: s(k.id) ?? fallbackId,
    name: s(k.name) ?? '',
    aliases: l(k.aliases),
    role: s(k.role) as Character['role'],
    age: n(k.age),
    born: s(k.born),
    died: s(k.died),
    portrait: s(k.portrait),
    fullBody: s(k.fullBody),
    appearance: s(k.appearance),
    speech: s(k.speech),
    want: s(k.want),
    need: s(k.need),
    flaw: s(k.flaw),
    lie: s(k.lie),
    fear: s(k.fear),
    arcStart: s(k.arcStart),
    arcEnd: s(k.arcEnd),
    sensory: s(k.sensory),
    secrets: s(k.secrets),
    relationships: (k.relationships as Relationship[] | undefined) ?? [],
    extra,
    notes: body,
  };
}

export function characterToMeta(c: Character, prevMeta?: Record<string, unknown>): Record<string, unknown> {
  const { extra, notes: _notes, ...known } = c;
  return encode(known, extra, CHARACTER_SPEC, {}, prevMeta);
}

// ---------- Запись мира ----------

const WORLD_DEFAULTS = { type: 'term' };

export function worldFromMd(meta: Record<string, unknown>, body: string, fallbackId: string): WorldEntry {
  const { known: k, extra } = decode(meta, WORLD_SPEC);
  return {
    id: s(k.id) ?? fallbackId,
    name: s(k.name) ?? '',
    type: (s(k.type) as WorldEntry['type'] | undefined) ?? 'term',
    aliases: l(k.aliases),
    description: s(k.description),
    characters: l(k.characters),
    extra,
    notes: body,
  };
}

export function worldToMeta(w: WorldEntry, prevMeta?: Record<string, unknown>): Record<string, unknown> {
  const { extra, notes: _notes, ...known } = w;
  return encode(known, extra, WORLD_SPEC, WORLD_DEFAULTS, prevMeta);
}

// ---------- Заметка ----------

export function noteFromMd(meta: Record<string, unknown>, body: string, fallbackId: string): Note {
  const { known: k, extra } = decode(meta, NOTE_SPEC);
  return { id: s(k.id) ?? fallbackId, title: s(k.title) ?? '', extra, text: body };
}

export function noteToMeta(note: Note, prevMeta?: Record<string, unknown>): Record<string, unknown> {
  const { extra, text: _text, ...known } = note;
  return encode(known, extra, NOTE_SPEC, {}, prevMeta);
}
