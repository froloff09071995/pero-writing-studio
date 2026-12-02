import { describe, expect, it } from 'vitest';
import { board } from '../src/analysis/board.js';
import { buildContext } from '../src/analysis/context.js';
import { plotGrid } from '../src/analysis/grid.js';
import { overview } from '../src/analysis/overview.js';
import { manuscriptRibbon } from '../src/analysis/ribbon.js';
import { search } from '../src/analysis/search.js';
import { timeline } from '../src/analysis/timeline.js';
import { characterUsage } from '../src/analysis/usage.js';
import { continuityReport } from '../src/analysis/warnings.js';
import { Project } from '../src/io/project.js';
import { NodeFsAdapter } from '../src/node.js';
import { checkText, resolveRuleSettings } from '../src/rules/index.js';
import { makeBigProject } from './big-project.js';
import { tempDir } from './helpers.js';

/** Время вызова в мс. */
async function time<T>(f: () => T | Promise<T>): Promise<[T, number]> {
  const t = performance.now();
  const r = await f();
  return [r, performance.now() - t];
}

describe('производительность (SPEC 7: 300 тысяч слов, 500 сцен)', () => {
  it('проект открывается быстрее 2 с, аналитика и проверка сцены — без задержек', async () => {
    const dir = await tempDir();
    await makeBigProject(dir);

    const [p, openMs] = await time(() => Project.open(new NodeFsAdapter(dir)));
    expect(p.scenes.size).toBe(500);
    expect(p.totalWords()).toBeGreaterThanOrEqual(300_000);

    const [ctx, ctxMs] = await time(() => buildContext(p));
    const [, viewsMs] = await time(() => {
      overview(ctx);
      plotGrid(ctx);
      board(ctx);
      timeline(ctx);
      characterUsage(ctx);
      continuityReport(ctx);
      manuscriptRibbon(ctx);
    });
    const [hits, searchMs] = await time(() => search(p, 'маяк'));
    expect(hits.total).toBeGreaterThan(0);

    // Проверка правил идёт в Web Worker по одной сцене после паузы 500 мс.
    const rules = resolveRuleSettings(p.meta.settings.rules);
    const text = p.scenes.get('s1')!.text;
    const [, ruleMs] = await time(() => checkText(text, rules));

    const report = { openMs, ctxMs, viewsMs, searchMs, ruleMs };
    console.log('perf', Object.fromEntries(Object.entries(report).map(([k, v]) => [k, Math.round(v)])));

    // SPEC: открытие меньше 2 с. Остальное — запас на медленную машину CI.
    expect(openMs + ctxMs).toBeLessThan(2000);
    expect(viewsMs).toBeLessThan(1500);
    expect(searchMs).toBeLessThan(1000);
    expect(ruleMs).toBeLessThan(250);
  }, 30_000);
});
