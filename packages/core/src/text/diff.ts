/**
 * Сравнение текстов «было → стало» для истории версий и предложений правок.
 * Сначала построчно (алгоритм Майерса), затем внутри изменённых блоков — по словам.
 */

export type DiffKind = 'eq' | 'add' | 'del';

export interface DiffPart {
  type: DiffKind;
  text: string;
}

/** Если правок больше этого числа, блок считается заменённым целиком (защита от квадратичного времени). */
const MAX_EDITS = 1000;

/**
 * Кратчайший сценарий правок между последовательностями (Myers, O((N+M)·D)).
 * Возвращает `undefined`, если правок больше `maxEdits`.
 */
export function diffSeq<T>(a: readonly T[], b: readonly T[], maxEdits = MAX_EDITS): DiffKind[] | undefined {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, maxEdits);
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = false;
  for (let d = 0; d <= max && !found; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!)) x = v[offset + k + 1]!;
      else x = v[offset + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
  }
  if (!found) return undefined;
  // Обратный проход по сохранённым состояниям.
  const ops: DiffKind[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; d--) {
    const vd = trace[d]!;
    const k = x - y;
    let prevK: number;
    if (d === 0) prevK = 0;
    else if (k === -d || (k !== d && vd[offset + k - 1]! < vd[offset + k + 1]!)) prevK = k + 1;
    else prevK = k - 1;
    const prevX = d === 0 ? 0 : vd[offset + prevK]!;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push('eq');
      x--;
      y--;
    }
    if (d > 0) {
      ops.push(x === prevX ? 'add' : 'del');
      x = prevX;
      y = prevY;
    }
  }
  return ops.reverse();
}

function apply<T>(a: readonly T[], b: readonly T[], ops: DiffKind[], join: (xs: T[]) => string): DiffPart[] {
  const out: DiffPart[] = [];
  let i = 0;
  let j = 0;
  const push = (type: DiffKind, item: T): void => {
    const last = out[out.length - 1];
    const text = join([item]);
    if (last && last.type === type) last.text += text;
    else out.push({ type, text });
  };
  for (const op of ops) {
    if (op === 'eq') {
      push('eq', a[i++]!);
      j++;
    } else if (op === 'del') push('del', a[i++]!);
    else push('add', b[j++]!);
  }
  return out;
}

const TOKEN_RE = /\s+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu;

function tokens(s: string): string[] {
  return s.match(TOKEN_RE) ?? [];
}

function lines(s: string): string[] {
  return s.length === 0 ? [] : s.split(/(?<=\n)/);
}

function mergeParts(parts: DiffPart[]): DiffPart[] {
  const out: DiffPart[] = [];
  for (const p of parts) {
    if (!p.text) continue;
    const last = out[out.length - 1];
    if (last && last.type === p.type) last.text += p.text;
    else out.push({ ...p });
  }
  return out;
}

/** Слова внутри заменённого блока; если правок слишком много — блок целиком. */
function wordDiff(del: string, add: string): DiffPart[] {
  const a = tokens(del);
  const b = tokens(add);
  const ops = diffSeq(a, b);
  if (!ops)
    return [
      { type: 'del', text: del },
      { type: 'add', text: add },
    ];
  const parts = apply(a, b, ops, (xs) => xs.join(''));
  // Если общего почти нет (абзац переписан), пословная разница читается хуже, чем «было / стало» целиком.
  const letters = (x: string): number => x.replace(/\s+/g, '').length;
  const common = parts.filter((p) => p.type === 'eq').reduce((n, p) => n + letters(p.text), 0);
  if (common * 2 < Math.min(letters(del), letters(add))) {
    return [
      { type: 'del', text: del },
      { type: 'add', text: add },
    ];
  }
  return groupChanges(parts);
}

/**
 * Правки подряд, разделённые только пробелами, склеиваем в один блок «было → стало»:
 * «ей стало страшно» → «у неё вспотели ладони» читается целиком, а не через слово.
 */
function groupChanges(parts: DiffPart[]): DiffPart[] {
  const out: DiffPart[] = [];
  let del = '';
  let add = '';
  const flush = (): void => {
    if (del) out.push({ type: 'del', text: del });
    if (add) out.push({ type: 'add', text: add });
    del = add = '';
  };
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    const next = parts[i + 1];
    if (p.type === 'del') del += p.text;
    else if (p.type === 'add') add += p.text;
    else if ((del || add) && /^\s+$/.test(p.text) && next && next.type !== 'eq') {
      del += p.text;
      add += p.text;
    } else {
      flush();
      out.push(p);
    }
  }
  flush();
  return out;
}

/**
 * Разница двух текстов. Части идут по порядку; склеив `eq`+`del`, получим `before`,
 * склеив `eq`+`add` — `after`.
 */
export function diffText(before: string, after: string): DiffPart[] {
  if (before === after) return before ? [{ type: 'eq', text: before }] : [];
  const a = lines(before);
  const b = lines(after);
  const ops = diffSeq(a, b);
  if (!ops) return mergeParts(wordDiff(before, after));
  const byLine = apply(a, b, ops, (xs) => xs.join(''));
  // Соседние «удалено + добавлено» уточняем по словам.
  const out: DiffPart[] = [];
  for (let i = 0; i < byLine.length; i++) {
    const p = byLine[i]!;
    const next = byLine[i + 1];
    if (p.type === 'del' && next?.type === 'add') {
      out.push(...wordDiff(p.text, next.text));
      i++;
    } else out.push(p);
  }
  return mergeParts(out);
}

/** Сколько слов добавлено и удалено — для краткой подписи к версии. */
export function diffStats(parts: DiffPart[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  const count = (s: string): number => (s.match(/[\p{L}\p{N}]+/gu) ?? []).length;
  for (const p of parts) {
    if (p.type === 'add') added += count(p.text);
    else if (p.type === 'del') removed += count(p.text);
  }
  return { added, removed };
}
