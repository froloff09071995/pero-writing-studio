import { useEffect, useState } from 'react';
import styles from './App.module.css';
import { Binder } from './components/Binder';
import { ConflictDialog } from './components/ConflictDialog';
import { Inspector } from './components/Inspector';
import { Topbar } from './components/Topbar';
import { Welcome } from './components/Welcome';
import { Editor } from './editor/Editor';
import editorStyles from './editor/Editor.module.css';
import { TranslationPane } from './editor/TranslationPane';
import { Toast } from './components/Toast';
import { t, useLang } from './i18n';
import {
  getPref,
  onWindowClose,
  rememberRecent,
  setPref,
  setWindowTitle,
  watchProject,
} from './platform/native';
import { appStore, useApp } from './store/app-store';
import { VIEWS, type View } from './store/store';
import { BoardView } from './views/BoardView';
import { CharactersView } from './views/CharactersView';
import { GridView } from './views/GridView';
import { ConnectView } from './views/ConnectView';
import { SyncView } from './views/SyncView';
import { OverviewView } from './views/OverviewView';
import { SearchView } from './views/SearchView';
import { TimelineView } from './views/TimelineView';
import { WorldView } from './views/WorldView';

type Theme = 'system' | 'light' | 'dark';

function applyTheme(theme: Theme): void {
  if (theme === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', theme);
}

export function App() {
  const project = useApp((s) => s.project);
  const ui = useApp((s) => s.ui);
  const hasScene = useApp((s) => !!s.sceneId);
  const root = useApp((s) => s.root);
  // Смена языка перерисовывает всё приложение (строки берутся через t() при отрисовке).
  const lang = useLang();
  const [theme, setTheme] = useState<Theme>(() => (getPref('theme') as Theme | null) ?? 'system');

  useEffect(() => applyTheme(theme), [theme]);

  // Перед закрытием окна дописываем несохранённое.
  useEffect(() => onWindowClose(() => appStore.getState().flush()), []);

  // Слежение за папкой проекта: правки Claude (MCP) и других программ появляются без перезапуска.
  useEffect(() => {
    if (!root) return;
    let stop: (() => void) | undefined;
    let alive = true;
    watchProject(root, (paths) => void appStore.getState().syncFromDisk(paths))
      .then((un) => {
        if (alive) stop = un;
        else un();
      })
      .catch((e: unknown) => console.warn('watch', e));
    return () => {
      alive = false;
      stop?.();
    };
  }, [root]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = appStore.getState();
      if (e.key === 'F11') {
        e.preventDefault();
        if (s.project) s.setUi({ focus: !s.ui.focus });
      } else if (e.key === 'Escape' && s.ui.focus && !document.querySelector('[role="dialog"]')) {
        s.setUi({ focus: false });
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void s.flush();
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.code === 'KeyF') {
        // Ctrl+Shift+F — поиск по проекту.
        e.preventDefault();
        if (s.project) void s.setView('search');
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && /^[1-7]$/.test(e.key)) {
        // Ctrl+1…7 — виды.
        const v = VIEWS[Number(e.key) - 1];
        if (!v || !s.project) return;
        e.preventDefault();
        void s.setView(v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const toggleTheme = () => {
    const next: Theme = theme === 'system' ? 'dark' : theme === 'dark' ? 'light' : 'system';
    setPref('theme', next);
    setTheme(next);
  };

  const opened = (path: string) => {
    const p = appStore.getState().project;
    if (!p) return;
    rememberRecent(path, p.meta.title);
    void setWindowTitle(`${p.meta.title} — ${t('app.name')}`);
  };

  const close = async () => {
    await appStore.getState().closeProject();
    void setWindowTitle(t('app.name'));
  };

  if (!project) return <Welcome key={lang} onOpened={opened} />;

  const showTree = ui.tree && !ui.focus;
  const manuscript = ui.view === 'manuscript';
  const showInspector = manuscript && ui.inspector && !ui.focus && hasScene;
  const columns = `${showTree ? '270px ' : ''}minmax(0, 1fr)${showInspector ? ' 340px' : ''}`;

  return (
    <div key={lang} className={`${styles.shell} ${ui.focus ? styles.focus : ''}`}>
      {!ui.focus && <Topbar onToggleTheme={toggleTheme} onClose={() => void close()} />}
      <div className={styles.body} style={{ gridTemplateColumns: columns }}>
        {showTree && (
          <div className={styles.left}>
            <Binder />
          </div>
        )}
        <main className={styles.center}>
          {!manuscript ? (
            <CurrentView view={ui.view} />
          ) : hasScene && ui.translation && !ui.focus ? (
            <div className={editorStyles.split}>
              <Editor />
              <TranslationPane lang={ui.translation} />
            </div>
          ) : hasScene ? (
            <Editor />
          ) : (
            <div className={styles.empty}>
              <p>{t('editor.empty')}</p>
            </div>
          )}
        </main>
        {showInspector && (
          <div className={styles.right}>
            <Inspector />
          </div>
        )}
      </div>
      {ui.focus && (
        <button
          className={`btn ${styles.exitFocus}`}
          onClick={() => appStore.getState().setUi({ focus: false })}
        >
          {t('top.focus')} · Esc
        </button>
      )}
      <ConflictDialog />
      <Toast />
    </div>
  );
}

function CurrentView({ view }: { view: View }) {
  switch (view) {
    case 'board':
      return <BoardView />;
    case 'grid':
      return <GridView />;
    case 'characters':
      return <CharactersView />;
    case 'world':
      return <WorldView />;
    case 'timeline':
      return <TimelineView />;
    case 'overview':
      return <OverviewView />;
    case 'search':
      return <SearchView />;
    case 'connect':
      return <ConnectView />;
    case 'sync':
      return <SyncView />;
    default:
      return null;
  }
}
