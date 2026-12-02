import { type Proposal, type ProposalEdit, locateAnchor, locateEdit } from '@pero/core';
import { useMemo, useState } from 'react';
import { revealRange } from '../editor/bridge';
import { formatDateTime, t } from '../i18n';
import { appStore, useApp } from '../store/app-store';
import { DiffView } from './DiffView';
import styles from './Inspector.module.css';

const CONTEXT = 40;

/**
 * Контекст правки обрезан по числу символов (до 40 с каждой стороны) — на краях
 * отбрасываем недорезанное слово, чтобы фрагмент читался.
 */
function tail(s: string): string {
  if (s.length < CONTEXT) return s;
  const sp = s.search(/\s/);
  return sp >= 0 ? `…${s.slice(sp + 1)}` : s;
}

function head(s: string): string {
  if (s.length < CONTEXT) return s;
  const sp = s.search(/\s\S*$/);
  return sp > 0 ? `${s.slice(0, sp)}…` : s;
}

function EditItem({
  edit,
  where,
  busy,
  onDecide,
}: {
  edit: ProposalEdit;
  where?: { from: number; to: number };
  busy: boolean;
  onDecide: (accept: boolean) => void;
}) {
  const pre = tail(edit.contextBefore);
  const post = head(edit.contextAfter);
  return (
    <li className={`${styles.edit} ${where ? '' : styles.stale}`}>
      <button
        className={styles.editMain}
        onClick={() => where && revealRange(where.from, where.to)}
        disabled={!where}
        title={where ? t('claude.reveal') : undefined}
      >
        <DiffView before={pre + edit.before + post} after={pre + edit.after + post} />
      </button>
      {!where && <p className={styles.muted}>{t('claude.stale')}</p>}
      <div className={styles.issueActions}>
        <button className="btn btn-primary" disabled={busy || !where} onClick={() => onDecide(true)}>
          {t('claude.accept')}
        </button>
        <button className="btn" disabled={busy} onClick={() => onDecide(false)}>
          {t('claude.reject')}
        </button>
      </div>
    </li>
  );
}

function ProposalCard({ p, text }: { p: Proposal; text: string }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string>();
  const pending = useMemo(() => p.edits.filter((e) => e.status === 'pending'), [p]);
  const places = useMemo(
    () => new Map(pending.map((e) => [e.id, locateEdit(text, e)] as const)),
    [pending, text],
  );

  const run = async (accept: string[], reject: string[]) => {
    setBusy(true);
    try {
      const r = await appStore.getState().decideEdits(p.id, accept, reject);
      if (r.stale.length) setNote(t('claude.staleSkipped', { n: r.stale.length }));
    } finally {
      setBusy(false);
    }
  };

  const located = pending.filter((e) => places.get(e.id));
  return (
    <li className={styles.proposal}>
      <div className={styles.proposalHead}>
        <span className={styles.sev}>
          {t(`claude.author.${p.author === 'claude' ? 'claude' : 'other'}`, { name: p.author })} ·{' '}
          {formatDateTime(p.createdAt)}
        </span>
      </div>
      {p.comment && <p className={styles.proposalComment}>{p.comment}</p>}
      <ul className={styles.edits}>
        {pending.map((e) => (
          <EditItem
            key={e.id}
            edit={e}
            where={places.get(e.id)}
            busy={busy}
            onDecide={(ok) => void run(ok ? [e.id] : [], ok ? [] : [e.id])}
          />
        ))}
      </ul>
      {pending.length > 1 && (
        <div className={styles.rowGap}>
          <button
            className="btn btn-primary"
            disabled={busy || located.length === 0}
            onClick={() =>
              void run(
                located.map((e) => e.id),
                [],
              )
            }
          >
            {t('claude.acceptAll')}
          </button>
          <button
            className="btn"
            disabled={busy}
            onClick={() =>
              void run(
                [],
                pending.map((e) => e.id),
              )
            }
          >
            {t('claude.rejectAll')}
          </button>
        </div>
      )}
      {note && (
        <p className={styles.muted} role="status">
          {note}
        </p>
      )}
    </li>
  );
}

function CommentCard({ p, text }: { p: Proposal; text: string }) {
  const where = useMemo(() => locateAnchor(text, p), [text, p]);
  return (
    <li className={`${styles.proposal} ${styles.commentCard}`}>
      <span className={styles.sev}>
        {t('claude.commentBy', { name: p.author === 'claude' ? 'Claude' : p.author })} ·{' '}
        {formatDateTime(p.createdAt)}
      </span>
      {p.anchor && (
        <button
          className={`${styles.linkBtn} ${styles.fragment}`}
          disabled={!where}
          onClick={() => where && revealRange(where.from, where.to)}
        >
          «{head(p.anchor.text)}»
        </button>
      )}
      {p.anchor && !where && <p className={styles.muted}>{t('claude.anchorLost')}</p>}
      <p className={styles.proposalComment}>{p.comment}</p>
      <div>
        <button className="btn" onClick={() => void appStore.getState().resolveComment(p.id)}>
          {t('claude.done')}
        </button>
      </div>
    </li>
  );
}

/** Вкладка «Claude»: предложения правок («было → стало») и заметки на полях к текущей сцене. */
export function ClaudeTab() {
  const sceneId = useApp((s) => s.sceneId);
  const all = useApp((s) => s.proposals);
  const text = useApp((s) => s.draft?.text ?? '');
  const items = useMemo(() => all.filter((p) => p.sceneId === sceneId), [all, sceneId]);
  const edits = items.filter((p) => p.kind === 'edit');
  const comments = items.filter((p) => p.kind === 'comment');

  const acceptEverything = async () => {
    for (const p of edits) {
      const ids = p.edits.filter((e) => e.status === 'pending').map((e) => e.id);
      await appStore.getState().decideEdits(p.id, ids, []);
    }
  };

  if (items.length === 0) {
    return (
      <div className={styles.pane}>
        <p>{t('claude.empty')}</p>
        <p className={styles.muted}>{t('claude.hint')}</p>
      </div>
    );
  }

  return (
    <div className={styles.pane}>
      <p className={styles.muted}>{t('claude.legend')}</p>
      {edits.length > 1 && (
        <div>
          <button className="btn btn-primary" onClick={() => void acceptEverything()}>
            {t('claude.acceptEverything', { n: edits.length })}
          </button>
        </div>
      )}
      <ul className={styles.proposals}>
        {edits.map((p) => (
          <ProposalCard key={p.id} p={p} text={text} />
        ))}
        {comments.map((p) => (
          <CommentCard key={p.id} p={p} text={text} />
        ))}
      </ul>
    </div>
  );
}
