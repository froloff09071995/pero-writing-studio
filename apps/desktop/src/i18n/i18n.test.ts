import { fileURLToPath } from 'node:url';
import { Project, buildContext, continuityReport } from '@pero/core';
import { NodeFsAdapter } from '@pero/core/node';
import { describe, expect, it } from 'vitest';
import { en } from './en';
import { getLang, hasKey, setLang, t, warningText } from './index';
import { ru } from './ru';

const EXAMPLE = fileURLToPath(new URL('../../../../examples/lighthouse', import.meta.url));
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('словари интерфейса', () => {
  it('в английском те же ключи и те же подстановки, что в русском', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(ru).sort());
    for (const k of Object.keys(ru) as (keyof typeof ru)[]) {
      expect(placeholders(en[k]), k).toEqual(placeholders(ru[k]));
      expect(en[k].trim(), k).not.toBe('');
    }
  });

  it('в английском нет кириллицы, кроме названия русского языка в переключателе', () => {
    const cyr = Object.entries(en).filter(([k, v]) => k !== 'top.lang' && /[А-Яа-яЁё]/.test(v));
    expect(cyr).toEqual([]);
  });

  it('подстановка параметров', () => {
    expect(t('top.progress', { words: 5, target: 10 })).toMatch(/5.*10/);
  });

  it('у каждого предупреждения аналитики примера есть перевод с подставленными параметрами', async () => {
    const p = await Project.open(new NodeFsAdapter(EXAMPLE));
    const warnings = continuityReport(buildContext(p));
    expect(warnings.length).toBeGreaterThan(0);
    setLang('ru');
    for (const w of warnings) {
      if (w.kind === 'project_issue') continue;
      expect(w.code && hasKey(`warn.${w.code}`), w.message).toBeTruthy();
      const text = warningText(w);
      expect(text, w.message).not.toMatch(/\{\w+\}/);
      // Русский перевод совпадает с текстом из core — значит, параметры те же.
      expect(text).toBe(w.message);
    }
    setLang('en');
    expect(getLang()).toBe('en');
    for (const w of warnings) {
      if (w.kind === 'project_issue') continue;
      const text = warningText(w);
      expect(text).not.toBe(w.message);
      expect(text).not.toMatch(/\{\w+\}/);
    }
    expect(t('common.cancel')).toBe('Cancel');
    setLang('ru');
    expect(t('common.cancel')).toBe('Отмена');
  });
});
