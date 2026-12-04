import type { EditorView } from '@codemirror/view';
import { EditorView as View } from '@codemirror/view';

/** Связь инспектора с открытым редактором: выделить фрагмент, заменить текст (с отменой через Ctrl+Z). */
let current: EditorView | undefined;

let pending: { from: number; to: number } | undefined;

export function attachEditor(view: EditorView | undefined): void {
  current = view;
  if (view && pending) {
    const { from, to } = pending;
    pending = undefined;
    // Ждём кадр: редактор только что создан, и фокус ещё может уйти с исчезнувшей кнопки.
    requestAnimationFrame(() => revealRange(from, to));
  }
}

/** Выделить фрагмент, когда откроется редактор (например, после перехода из поиска). */
export function revealWhenReady(from: number, to: number): void {
  const mine = { from, to };
  pending = mine;
  setTimeout(() => {
    // Редактор уже был открыт и не пересоздавался — выделяем сразу.
    if (pending === mine && current) attachEditor(current);
  }, 100);
  // Если редактор так и не открылся, просьба не должна сработать позже на другой сцене.
  setTimeout(() => {
    if (pending === mine) pending = undefined;
  }, 2000);
}

export function revealRange(from: number, to: number): void {
  const v = current;
  if (!v) return;
  const len = v.state.doc.length;
  const a = Math.min(Math.max(0, from), len);
  const b = Math.min(Math.max(a, to), len);
  v.dispatch({ selection: { anchor: a, head: b }, effects: View.scrollIntoView(a, { y: 'center' }) });
  v.focus();
}

export function applyEdits(edits: { from: number; to: number; insert: string }[]): boolean {
  const v = current;
  if (!v || edits.length === 0) return false;
  const len = v.state.doc.length;
  const sorted = [...edits].sort((x, y) => x.from - y.from);
  const ok: typeof sorted = [];
  let end = -1;
  for (const e of sorted) {
    if (e.from < end || e.to > len) continue;
    ok.push(e);
    end = e.to;
  }
  v.dispatch({ changes: ok, userEvent: 'input.fix' });
  return true;
}

/** Выделенный в редакторе текст (для помощника). */
export function currentSelection(): string {
  const v = current;
  if (!v) return '';
  const r = v.state.selection.main;
  return r.empty ? '' : v.state.sliceDoc(r.from, r.to);
}
