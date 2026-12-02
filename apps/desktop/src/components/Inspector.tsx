import { pendingCounts } from '@pero/core';
import type { KeyboardEvent } from 'react';
import { t } from '../i18n';
import { appStore, useApp } from '../store/app-store';
import type { InspectorTab } from '../store/store';
import styles from './Inspector.module.css';
import { ClaudeTab } from './ClaudeTab';
import { RulesTab } from './RulesTab';
import { SceneTab } from './SceneTab';
import { VersionsTab } from './VersionsTab';

const TABS: InspectorTab[] = ['scene', 'rules', 'versions', 'claude'];

/** Инспектор сцены справа: вкладки «Сцена», «Правила», «Версии», «Claude». */
export function Inspector() {
  const tab = useApp((s) => s.ui.tab);
  const hasScene = useApp((s) => !!s.draft);
  const issues = useApp((s) => s.issues.length);
  // Считаем так же, как дерево: каждая правка и каждая заметка.
  const claude = useApp((s) => (s.sceneId ? (pendingCounts(s.proposals).get(s.sceneId) ?? 0) : 0));
  const select = (x: InspectorTab) => appStore.getState().setUi({ tab: x });

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const i = TABS.indexOf(tab);
    const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]!;
    select(next);
    document.getElementById(`tab-${next}`)?.focus();
  };

  if (!hasScene) return null;

  return (
    <aside className={styles.inspector} aria-label={t('inspector.label')}>
      <div className={styles.tabs} role="tablist" onKeyDown={onKey}>
        {TABS.map((x) => (
          <button
            key={x}
            id={`tab-${x}`}
            role="tab"
            aria-selected={tab === x}
            aria-controls={`panel-${x}`}
            tabIndex={tab === x ? 0 : -1}
            className={styles.tab}
            onClick={() => select(x)}
          >
            {t(`tab.${x}`)}
            {x === 'rules' && issues > 0 && <span className={styles.badge}>{issues}</span>}
            {x === 'claude' && claude > 0 && (
              <span className={`${styles.badge} ${styles.badgeAccent}`}>{claude}</span>
            )}
          </button>
        ))}
      </div>
      <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`} className={styles.panel}>
        {tab === 'scene' && <SceneTab />}
        {tab === 'rules' && <RulesTab />}
        {tab === 'versions' && <VersionsTab />}
        {tab === 'claude' && <ClaudeTab />}
      </div>
    </aside>
  );
}
