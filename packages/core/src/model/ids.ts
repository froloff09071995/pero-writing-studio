const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

export type IdKind =
  'scene' | 'character' | 'world' | 'note' | 'volume' | 'chapter' | 'arc' | 'proposal' | 'map' | 'shot';

const PREFIX: Record<IdKind, string> = {
  scene: 's',
  character: 'ch',
  world: 'w',
  note: 'n',
  volume: 'v',
  chapter: 'c',
  arc: 'a',
  proposal: 'p',
  map: 'm',
  shot: 'sh',
};

/**
 * Короткий случайный ID в духе nanoid: `s_k3x9q2`. Алфавит без верхнего регистра,
 * чтобы имена файлов не конфликтовали на нечувствительных к регистру ФС (Windows, macOS).
 * 36^8 ≈ 2,8·10^12 вариантов — для одного проекта коллизии практически исключены.
 */
export function newId(kind: IdKind, length = 8): string {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += ALPHABET[b % ALPHABET.length];
  return `${PREFIX[kind]}_${s}`;
}

/** Допустимый ID: латиница, цифры, `_` и `-`. Годится как имя файла на любой ОС. */
export const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function isValidId(id: unknown): id is string {
  return typeof id === 'string' && ID_RE.test(id);
}
