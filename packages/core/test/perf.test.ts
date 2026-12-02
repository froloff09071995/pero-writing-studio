import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Project } from '../src/io/project.js';
import { NodeFsAdapter } from '../src/node.js';
import { tempDir } from './helpers.js';

describe('производительность', () => {
  it('проект на 500 сцен и 300 тысяч слов открывается быстрее 2 с', async () => {
    const dir = await tempDir();
    await fsp.mkdir(path.join(dir, 'scenes'));
    const paragraph = 'Ветер с моря бил в лицо, мокрый песок скрипел под сапогами, маяк молчал. ';
    const text = paragraph.repeat(50); // ≈ 600 слов
    const ids = Array.from({ length: 500 }, (_, i) => `s${i}`);
    await Promise.all(
      ids.map((id) =>
        fsp.writeFile(
          path.join(dir, 'scenes', `${id}.md`),
          `---\nid: ${id}\ntitle: Сцена ${id}\nstatus: draft\ncharacters: [ch_a, ch_b]\n---\n${text}`,
        ),
      ),
    );
    const chapters = Array.from({ length: 50 }, (_, c) => ({
      id: `c${c}`,
      title: `Глава ${c}`,
      scenes: ids.slice(c * 10, c * 10 + 10),
    }));
    await fsp.writeFile(
      path.join(dir, 'project.json'),
      JSON.stringify({
        version: 1,
        title: 'Большой',
        volumes: [{ id: 'v1', title: 'Т', chapters }],
        arcs: [],
      }),
    );

    const t = performance.now();
    const p = await Project.open(new NodeFsAdapter(dir));
    const ms = performance.now() - t;
    expect(p.scenes.size).toBe(500);
    expect(p.totalWords()).toBeGreaterThanOrEqual(300_000);
    expect(ms).toBeLessThan(2000);
  });
});
