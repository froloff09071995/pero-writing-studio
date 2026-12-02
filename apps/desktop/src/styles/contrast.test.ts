import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { contrastRatio, readableOn } from './contrast';

const SRC = fileURLToPath(new URL('..', import.meta.url));
const css = readFileSync(join(SRC, 'styles', 'global.css'), 'utf8');

/** Переменные из первого блока, начинающегося с `selector {`. */
function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`Нет блока ${selector}`);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries(
    [...body.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{3,6})\s*;/g)].map((m) => [m[1]!, m[2]!]),
  );
}

const light = tokens(':root');
const dark = tokens(":root[data-theme='dark']");

/** Текст на фоне: обычный текст — 4,5:1 (WCAG AA). */
const TEXT: [string, string][] = [
  ['ink', 'paper'],
  ['ink', 'surface'],
  ['muted', 'paper'],
  ['muted', 'surface'],
  ['accent', 'paper'],
  ['accent', 'surface'],
  ['accent', 'accent-soft'],
  ['ink', 'accent-soft'],
  ['accent-ink', 'accent'],
  ['ink', 'marker-soft'],
  ['ink', 'selection'],
  ['danger', 'paper'],
  ['add', 'add-soft'],
  ['del', 'del-soft'],
  ['add', 'paper'],
  ['del', 'paper'],
];

/** Нетекстовые элементы (рамка фокуса, подчёркивание правил) — 3:1 (WCAG 1.4.11). */
const UI: [string, string][] = [
  ['accent', 'paper'],
  ['accent', 'surface'],
  ['marker-strong', 'paper'],
];

describe('контраст палитры (WCAG AA)', () => {
  for (const [name, t] of [
    ['светлая', light],
    ['тёмная', dark],
  ] as const) {
    it(`${name} тема: текст не ниже 4,5:1, элементы интерфейса — 3:1`, () => {
      const low: string[] = [];
      for (const [fg, bg] of TEXT) {
        const r = contrastRatio(t[fg]!, t[bg]!);
        if (r < 4.5) low.push(`${fg} на ${bg}: ${r.toFixed(2)}`);
      }
      for (const [fg, bg] of UI) {
        const r = contrastRatio(t[fg]!, t[bg]!);
        if (r < 3) low.push(`${fg} на ${bg}: ${r.toFixed(2)}`);
      }
      expect(low).toEqual([]);
    });
  }

  it('тёмная тема из системы совпадает с выбранной вручную', () => {
    const start = css.indexOf('@media (prefers-color-scheme: dark)');
    const block = css.slice(start, css.indexOf('}\n}', start));
    const sys = Object.fromEntries(
      [...block.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{3,6})\s*;/g)].map((m) => [m[1]!, m[2]!]),
    );
    expect(sys).toEqual(dark);
  });

  it('в стилях нет белого текста поверх акцента — он светлый в тёмной теме', () => {
    const bad: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.css') && /color:\s*#fff(fff)?\s*;/i.test(readFileSync(p, 'utf8')))
          bad.push(e.name);
      }
    };
    walk(SRC);
    expect(bad).toEqual([]);
  });

  it('цвет текста на цвете арки выбирается по контрасту', () => {
    expect(readableOn('#2f4bd8')).toBe('#ffffff');
    expect(readableOn('#f5d76e')).toBe('#1a1a1a');
    for (const c of ['#2f4bd8', '#b8452f', '#2e7d4f', '#f5d76e', '#88ccee', '#000000', '#ffffff'])
      expect(contrastRatio(c, readableOn(c))).toBeGreaterThanOrEqual(4.5);
    expect(readableOn('var(--accent)')).toBe('var(--accent-ink)');
  });
});
