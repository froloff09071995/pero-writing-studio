import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach } from 'vitest';
import { NodeFsAdapter } from '../src/node.js';

export const EXAMPLE_DIR = fileURLToPath(new URL('../../../examples/lighthouse', import.meta.url));

const created: string[] = [];

afterEach(async () => {
  await Promise.all(created.splice(0).map((d) => fsp.rm(d, { recursive: true, force: true })));
});

export async function tempDir(): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pero-test-'));
  created.push(dir);
  return dir;
}

/** Копия примера проекта во временной папке. */
export async function exampleCopy(): Promise<{ dir: string; fs: NodeFsAdapter }> {
  const dir = await tempDir();
  await fsp.cp(EXAMPLE_DIR, dir, { recursive: true });
  return { dir, fs: new NodeFsAdapter(dir) };
}

/** Все файлы папки (рекурсивно) с содержимым — для сравнения «до» и «после». */
export async function readTree(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  async function walk(rel: string): Promise<void> {
    for (const e of await fsp.readdir(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(r);
      else out[r] = await fsp.readFile(path.join(dir, r), 'utf8');
    }
  }
  await walk('');
  return out;
}
