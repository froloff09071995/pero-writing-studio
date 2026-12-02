import type { EditorView } from '@codemirror/view';
import { EditorView as View } from '@codemirror/view';

/** Связь инспектора с открытым редактором: выделить фрагмент, заменить текст (с отменой через Ctrl+Z). */
let current: EditorView | undefined;

export function attachEditor(view: EditorView | undefined): void {
  current = view;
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
