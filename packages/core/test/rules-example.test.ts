import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Project } from '../src/io/project.js';
import { NodeFsAdapter } from '../src/node.js';
import { RU_RULES, checkText, resolveRuleSettings } from '../src/rules/index.js';
import { sceneMetrics } from '../src/rules/metrics.js';
import { EXAMPLE_DIR } from './helpers.js';

const CLEAN = readFileSync(new URL('./fixtures/clean.md', import.meta.url), 'utf8');

describe('приёмка этапа 3', () => {
  it('на примере проекта каждое правило срабатывает хотя бы раз', async () => {
    const p = await Project.open(new NodeFsAdapter(EXAMPLE_DIR));
    const settings = resolveRuleSettings(p.meta.settings.rules);
    const fired = new Map<string, number>();
    for (const id of p.sceneOrder()) {
      for (const i of checkText(p.getScene(id)!.text, settings))
        fired.set(i.ruleId, (fired.get(i.ruleId) ?? 0) + 1);
    }
    const missing = RU_RULES.map((r) => r.id).filter((id) => !fired.has(id));
    expect(missing).toEqual([]);
  });

  it('на эталонном чистом тексте нет ни одного замечания', () => {
    const issues = checkText(CLEAN);
    expect(issues.map((i) => `${i.ruleId}: ${CLEAN.slice(i.from, i.to)}`)).toEqual([]);
  });

  it('метрики эталонного текста правдоподобны', () => {
    const m = sceneMetrics(CLEAN);
    expect(m.words).toBeGreaterThan(120);
    expect(m.dialogueShare).toBeGreaterThan(0);
    expect(m.dialogueShare).toBeLessThan(0.3);
    expect(m.readability).toBeGreaterThan(40);
  });

  it('проверка сцены на 10 тысяч слов укладывается в 200 мс', () => {
    const big = Array.from({ length: 70 }, () => CLEAN).join('\n\n');
    const t = performance.now();
    checkText(big);
    sceneMetrics(big);
    expect(performance.now() - t).toBeLessThan(200);
  });
});
