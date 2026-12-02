import { useStore } from 'zustand';
import { TauriFsAdapter } from '../platform/tauri-fs';
import { type App, createAppStore } from './store';

/** Хранилище приложения: файлы проекта читаются и пишутся через Tauri. */
export const appStore = createAppStore({ fsFor: (root) => new TauriFsAdapter(root) });

export function useApp<T>(selector: (s: App) => T): T {
  return useStore(appStore, selector);
}
