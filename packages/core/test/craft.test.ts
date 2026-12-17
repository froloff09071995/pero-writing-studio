import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ASSISTANT_TOOLS,
  Project,
  assistantSystemPrompt,
  craftMemo,
  craftPrompt,
  craftSection,
  craftTopics,
  runAssistantTool,
} from '../src/index.js';
import { CRAFT_GUIDE_MD } from '../src/assistant/craft-guide.gen.js';
import { exampleCopy } from './helpers.js';

describe('помощник: руководство по ремеслу', () => {
  it('встроенный текст совпадает с docs/research/writing-craft.md (иначе: node scripts/craft-guide.mjs)', () => {
    const md = readFileSync(
      fileURLToPath(new URL('../../../docs/research/writing-craft.md', import.meta.url)),
      'utf8',
    ).replace(/\r\n/g, '\n');
    expect(CRAFT_GUIDE_MD).toBe(md);
  });

  it('темы — разделы 1–6 и их подразделы по порядку; идей для разработки нет', () => {
    const ids = craftTopics().map((t) => t.id);
    expect(ids.filter((id) => !id.includes('.'))).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(ids).toContain('3.1');
    expect(ids).toContain('4.1');
    expect(ids.indexOf('2.9')).toBeLessThan(ids.indexOf('2.10'));
    expect(ids.some((id) => id.startsWith('7') || id.startsWith('8'))).toBe(false);
  });

  it('тема отдаёт текст без списков источников; неизвестная — undefined', () => {
    const scene = craftSection('3.1')!;
    expect(scene).toMatch(/Суэйн/);
    expect(scene).not.toMatch(/^Источники/m);
    expect(craftSection('2')!.length).toBeGreaterThan(craftSection('2.10')!.length);
    expect(craftSection(' 2.10. ')).toBe(craftSection('2.10'));
    expect(craftSection('8')).toBeUndefined();
    expect(craftSection('8.1')).toBeUndefined();
    expect(craftSection('99')).toBeUndefined();
  });

  it('памятка и инструкция короткие: десять пунктов и список тем', () => {
    const memo = craftMemo();
    expect(memo.split('\n').filter((l) => /^\d+\. /.test(l))).toHaveLength(10);
    expect(memo).not.toMatch(/^##/m);
    const prompt = craftPrompt();
    expect(prompt).toContain('get_craft_guide');
    expect(prompt).toContain('3.1 ');
    expect(prompt.length).toBeLessThan(6000);
  });

  it('инструмент get_craft_guide есть у помощника и попадает в системную инструкцию', async () => {
    const { fs } = await exampleCopy();
    const p = await Project.open(fs);
    expect(ASSISTANT_TOOLS.map((t) => t.name)).toContain('get_craft_guide');
    expect(assistantSystemPrompt(p, 'ru')).toContain('Памятка');

    const ok = runAssistantTool(p, 'get_craft_guide', { topic: '4.1' });
    expect(ok.isError).toBeUndefined();
    expect(ok.change).toBeUndefined();
    expect(ok.content).toMatch(/Уэйланд/);

    const bad = runAssistantTool(p, 'get_craft_guide', { topic: '42' });
    expect(bad.isError).toBe(true);
    expect(bad.content).toContain('1.1');
  });
});
