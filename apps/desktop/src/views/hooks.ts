import { type AnalysisContext, buildContext } from '@pero/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../store/app-store';

/** Контекст аналитики, пересобирается при любом изменении проекта (rev). */
export function useAnalysis(): AnalysisContext {
  const project = useApp((s) => s.project)!;
  const rev = useApp((s) => s.rev);
  return useMemo(() => {
    void rev;
    return buildContext(project);
  }, [project, rev]);
}

/**
 * Черновик формы с автосохранением через `delay` мс после последней правки.
 * Пока есть несохранённые правки, внешние изменения записи их не затирают.
 * Компонент с формой ключуют по ID записи: при смене записи несохранённое дописывается.
 */
export function useDraft<T extends object>(
  stored: T | undefined,
  save: (x: T) => Promise<void>,
  delay = 700,
): [T | undefined, (patch: Partial<T>) => void] {
  const [draft, setDraft] = useState(stored);
  const pending = useRef<T>();
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  }, [save]);

  useEffect(() => {
    if (!pending.current) setDraft(stored);
  }, [stored]);

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    const x = pending.current;
    if (!x) return;
    await saveRef.current(x);
    if (pending.current === x) pending.current = undefined;
  }, []);

  const update = useCallback(
    (patch: Partial<T>) => {
      setDraft((d) => {
        if (!d) return d;
        const next = { ...d, ...patch };
        pending.current = next;
        return next;
      });
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), delay);
    },
    [delay, flush],
  );

  useEffect(() => () => void flush(), [flush]);
  return [draft, update];
}

/** Список через запятую ↔ массив. */
export const splitList = (s: string): string[] =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
