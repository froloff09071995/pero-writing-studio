import type { RuleIssue } from '@pero/core';
import { type Extension, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view';

/** Новый набор замечаний для подсветки (позиции — в текущем документе). */
export const setRuleMarks = StateEffect.define<RuleIssue[]>();

function build(issues: RuleIssue[], docLength: number): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  const sorted = [...issues].sort((x, y) => x.from - y.from || x.to - y.to);
  for (const i of sorted) {
    if (i.from < 0 || i.to > docLength || i.to <= i.from) continue;
    b.add(
      i.from,
      i.to,
      Decoration.mark({
        class: `cm-rule cm-rule-${i.severity}`,
        attributes: { title: i.message, 'data-rule': i.ruleId },
      }),
    );
  }
  return b.finish();
}

/** Подсветка замечаний правил. При правках подсветка сдвигается вместе с текстом до следующей проверки. */
export const ruleMarks: Extension = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let v = value.map(tr.changes);
    for (const e of tr.effects) if (e.is(setRuleMarks)) v = build(e.value, tr.state.doc.length);
    return v;
  },
  provide: (f) => EditorView.decorations.from(f),
});
