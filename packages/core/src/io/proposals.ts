import { isValidId, newId } from '../model/ids.js';
import { writeAtomic } from './atomic.js';
import type { FsAdapter } from './fs.js';

/**
 * Предложения правок и заметки на полях от Claude (SPEC 6.2, 6.4).
 * Хранятся в `.pero/proposals/<id>.json`; приложение показывает их во вкладке «Claude».
 * Позиции запоминаются вместе с исходным фрагментом и контекстом вокруг него, поэтому
 * правку можно найти и применить, даже если автор успел изменить текст в другом месте.
 */

export const PROPOSALS_DIR = '.pero/proposals';
/** Сколько символов контекста сохраняется по обе стороны правки. */
const CONTEXT = 40;

export type EditStatus = 'pending' | 'accepted' | 'rejected';
export type ProposalStatus = 'pending' | 'resolved';

export interface ProposalEdit {
  /** Номер правки внутри предложения: `e1`, `e2`… */
  id: string;
  /** Позиция в тексте сцены на момент предложения. */
  from: number;
  to: number;
  /** Что было в тексте. Пусто — вставка. */
  before: string;
  /** Чем заменить. Пусто — удаление фрагмента. */
  after: string;
  contextBefore: string;
  contextAfter: string;
  status: EditStatus;
}

export interface Proposal {
  id: string;
  kind: 'edit' | 'comment';
  sceneId: string;
  createdAt: string;
  author: string;
  /** Пояснение к правке или текст заметки. */
  comment?: string;
  /** Для правок. */
  edits: ProposalEdit[];
  /** Для заметок: к какому фрагменту она относится. */
  anchor?: { text: string; from: number; to: number; contextBefore: string; contextAfter: string };
  status: ProposalStatus;
  resolvedAt?: string;
}

export class ProposalError extends Error {}

/** Правка, как её передаёт MCP: по найденному тексту или по диапазону. */
export type EditInput =
  { find: string; replace: string; occurrence?: number } | { from: number; to: number; replace: string };

function indexesOf(text: string, needle: string): number[] {
  const out: number[] = [];
  if (!needle) return out;
  for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) out.push(i);
  return out;
}

function preview(s: string): string {
  return s.length > 60 ? `${s.slice(0, 60)}…` : s;
}

/** Позиция фрагмента `find` в тексте; при нескольких вхождениях нужен `occurrence` (с 1). */
export function findRange(text: string, find: string, occurrence?: number, label = 'Фрагмент'): number {
  if (!find) throw new ProposalError(`${label}: пустой текст для поиска`);
  const hits = indexesOf(text, find);
  if (hits.length === 0) throw new ProposalError(`${label}: текст «${preview(find)}» не найден в сцене`);
  if (occurrence !== undefined) {
    const at = hits[occurrence - 1];
    if (at === undefined) {
      throw new ProposalError(
        `${label}: «${preview(find)}» встречается ${hits.length} раз, вхождения №${occurrence} нет`,
      );
    }
    return at;
  }
  if (hits.length > 1) {
    throw new ProposalError(
      `${label}: «${preview(find)}» встречается ${hits.length} раз — расширьте фрагмент или укажите occurrence`,
    );
  }
  return hits[0]!;
}

function withContext(text: string, from: number, to: number) {
  return {
    from,
    to,
    before: text.slice(from, to),
    contextBefore: text.slice(Math.max(0, from - CONTEXT), from),
    contextAfter: text.slice(to, to + CONTEXT),
  };
}

/** Превращает входные правки в правки с позициями и контекстом. Бросает понятную ошибку. */
export function resolveEdits(text: string, inputs: EditInput[]): ProposalEdit[] {
  if (inputs.length === 0) throw new ProposalError('Нет ни одной правки');
  const edits: ProposalEdit[] = inputs.map((e, i) => {
    let from: number;
    let to: number;
    if ('find' in e) {
      from = findRange(text, e.find, e.occurrence, `Правка ${i + 1}`);
      to = from + e.find.length;
    } else {
      from = e.from;
      to = e.to;
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > text.length) {
        throw new ProposalError(
          `Правка ${i + 1}: диапазон ${e.from}–${e.to} вне текста (длина ${text.length})`,
        );
      }
    }
    return { id: `e${i + 1}`, ...withContext(text, from, to), after: e.replace, status: 'pending' };
  });
  const sorted = [...edits].sort((a, b) => a.from - b.from || a.to - b.to);
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1]!;
    const b = sorted[i]!;
    if (b.from < a.to || (b.from === a.from && a.from === a.to && b.from === b.to)) {
      throw new ProposalError(`Правки ${a.id} и ${b.id} пересекаются`);
    }
  }
  for (const e of edits) {
    if (e.before === e.after) throw new ProposalError(`Правка ${e.id} ничего не меняет`);
  }
  return edits;
}

/** Длина совпадения хвоста `a` с хвостом `b` (для контекста слева). */
function tailMatch(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

function headMatch(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/**
 * Где сейчас в тексте находится фрагмент правки (или якорь заметки).
 * Ищем все вхождения исходного фрагмента и выбираем то, у которого лучше совпадает контекст
 * и которое ближе к исходной позиции. `undefined` — фрагмент исчез (правка устарела).
 */
export function locate(
  text: string,
  target: { from: number; to: number; before: string; contextBefore: string; contextAfter: string },
): { from: number; to: number } | undefined {
  const { before, contextBefore, contextAfter } = target;
  // Быстрый путь: текст не менялся.
  if (
    text.slice(target.from, target.to) === before &&
    text.slice(Math.max(0, target.from - contextBefore.length), target.from) === contextBefore &&
    text.slice(target.to, target.to + contextAfter.length) === contextAfter
  ) {
    return { from: target.from, to: target.to };
  }
  let candidates: number[];
  if (before) candidates = indexesOf(text, before);
  else {
    // Вставка: ищем стык контекстов.
    const joint = contextBefore + contextAfter;
    if (!joint) return text.length === 0 ? { from: 0, to: 0 } : undefined;
    candidates = indexesOf(text, joint).map((i) => i + contextBefore.length);
  }
  let best: { from: number; score: number } | undefined;
  for (const at of candidates) {
    const left = tailMatch(text.slice(Math.max(0, at - contextBefore.length), at), contextBefore);
    const right = headMatch(
      text.slice(at + before.length, at + before.length + contextAfter.length),
      contextAfter,
    );
    const ctx = left + right;
    // Без контекста совпадение коротких фрагментов ненадёжно.
    if (before.length < 12 && ctx < Math.min(8, contextBefore.length + contextAfter.length)) continue;
    const score = ctx * 1000 - Math.abs(at - target.from);
    if (!best || score > best.score) best = { from: at, score };
  }
  return best ? { from: best.from, to: best.from + before.length } : undefined;
}

export function locateEdit(text: string, e: ProposalEdit): { from: number; to: number } | undefined {
  return locate(text, e);
}

export function locateAnchor(text: string, p: Proposal): { from: number; to: number } | undefined {
  if (!p.anchor) return undefined;
  const a = p.anchor;
  return locate(text, {
    from: a.from,
    to: a.to,
    before: a.text,
    contextBefore: a.contextBefore,
    contextAfter: a.contextAfter,
  });
}

export interface ApplyResult {
  text: string;
  applied: string[];
  /** Правки, которые не удалось найти в текущем тексте. */
  stale: string[];
}

/** Применяет выбранные правки к тексту. Пересекающиеся и ненайденные пропускает. */
export function applyProposalEdits(text: string, edits: ProposalEdit[]): ApplyResult {
  const located: { e: ProposalEdit; from: number; to: number }[] = [];
  const stale: string[] = [];
  for (const e of edits) {
    const at = locateEdit(text, e);
    if (at) located.push({ e, ...at });
    else stale.push(e.id);
  }
  located.sort((a, b) => a.from - b.from);
  const chosen: typeof located = [];
  let end = -1;
  for (const l of located) {
    if (l.from < end) {
      stale.push(l.e.id);
      continue;
    }
    chosen.push(l);
    end = Math.max(end, l.to);
  }
  let out = text;
  for (const l of [...chosen].reverse()) out = out.slice(0, l.from) + l.e.after + out.slice(l.to);
  return { text: out, applied: chosen.map((l) => l.e.id), stale };
}

// ---------- Хранение ----------

export function proposalPath(id: string): string {
  return `${PROPOSALS_DIR}/${id}.json`;
}

export function newProposalId(): string {
  return newId('proposal');
}

export function createEditProposal(
  sceneId: string,
  text: string,
  inputs: EditInput[],
  comment: string | undefined,
  author = 'claude',
  now = new Date(),
): Proposal {
  return {
    id: newProposalId(),
    kind: 'edit',
    sceneId,
    createdAt: now.toISOString(),
    author,
    comment: comment?.trim() || undefined,
    edits: resolveEdits(text, inputs),
    status: 'pending',
  };
}

export function createComment(
  sceneId: string,
  text: string,
  anchorText: string,
  comment: string,
  occurrence?: number,
  author = 'claude',
  now = new Date(),
): Proposal {
  if (!comment.trim()) throw new ProposalError('Пустая заметка');
  const from = findRange(text, anchorText, occurrence, 'Якорь заметки');
  const c = withContext(text, from, from + anchorText.length);
  return {
    id: newProposalId(),
    kind: 'comment',
    sceneId,
    createdAt: now.toISOString(),
    author,
    comment: comment.trim(),
    edits: [],
    anchor: {
      text: c.before,
      from: c.from,
      to: c.to,
      contextBefore: c.contextBefore,
      contextAfter: c.contextAfter,
    },
    status: 'pending',
  };
}

export async function saveProposal(fs: FsAdapter, p: Proposal): Promise<void> {
  if (!isValidId(p.id)) throw new ProposalError(`Недопустимый ID предложения: ${p.id}`);
  await writeAtomic(fs, proposalPath(p.id), `${JSON.stringify(p, null, 2)}\n`);
}

function isProposal(x: unknown): x is Proposal {
  const p = x as Proposal;
  return (
    !!p &&
    typeof p.id === 'string' &&
    typeof p.sceneId === 'string' &&
    (p.kind === 'edit' || p.kind === 'comment') &&
    Array.isArray(p.edits)
  );
}

export async function readProposal(fs: FsAdapter, id: string): Promise<Proposal | undefined> {
  if (!isValidId(id)) return undefined;
  const path = proposalPath(id);
  if (!(await fs.exists(path))) return undefined;
  try {
    const p = JSON.parse(await fs.readText(path)) as unknown;
    return isProposal(p) ? p : undefined;
  } catch {
    return undefined;
  }
}

/** Все предложения проекта, новые сверху. Повреждённые файлы пропускаются. */
export async function listProposals(fs: FsAdapter): Promise<Proposal[]> {
  const names = (await fs.listFiles(PROPOSALS_DIR)).filter((n) => n.endsWith('.json'));
  const all = await Promise.all(names.map((n) => readProposal(fs, n.slice(0, -5))));
  return all.filter((p): p is Proposal => !!p).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Число непросмотренных пунктов (правок и заметок) по сценам — для счётчика в дереве. */
export function pendingCounts(proposals: Proposal[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of proposals) {
    if (p.status !== 'pending') continue;
    const n = p.kind === 'comment' ? 1 : p.edits.filter((e) => e.status === 'pending').length;
    if (n) m.set(p.sceneId, (m.get(p.sceneId) ?? 0) + n);
  }
  return m;
}

/**
 * Решение по правкам: отмечает принятые и отклонённые. Когда решено всё, предложение закрывается.
 * Возвращает обновлённую копию.
 */
export function decide(p: Proposal, accepted: string[], rejected: string[], now = new Date()): Proposal {
  const next: Proposal = structuredClone(p);
  for (const e of next.edits) {
    if (e.status !== 'pending') continue;
    if (accepted.includes(e.id)) e.status = 'accepted';
    else if (rejected.includes(e.id)) e.status = 'rejected';
  }
  if (next.kind === 'comment' || next.edits.every((e) => e.status !== 'pending')) {
    next.status = 'resolved';
    next.resolvedAt = now.toISOString();
  }
  return next;
}
