import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PathError, normalizeRelPath } from '../src/io/fs.js';
import { newId, isValidId } from '../src/model/ids.js';
import { NodeFsAdapter } from '../src/node.js';
import { tempDir } from './helpers.js';

describe('безопасность путей', () => {
  it('нормализует допустимые пути', () => {
    expect(normalizeRelPath('scenes/s1.md')).toBe('scenes/s1.md');
    expect(normalizeRelPath('./scenes//s1.md')).toBe('scenes/s1.md');
  });

  it.each(['../x', 'scenes/../../x', '/etc/passwd', 'C:/Windows', 'a\\b', '', 'a\0b', 'scenes/s1.md:stream'])(
    'отклоняет %j',
    (p) => {
      expect(() => normalizeRelPath(p)).toThrow(PathError);
    },
  );

  it('адаптер не выходит за пределы проекта', async () => {
    const root = await tempDir();
    const fs = new NodeFsAdapter(path.join(root, 'proj'));
    await fsp.mkdir(path.join(root, 'proj'));
    await fsp.writeFile(path.join(root, 'secret.txt'), 'секрет');
    await expect(fs.readText('../secret.txt')).rejects.toThrow(PathError);
    await expect(fs.writeText('../evil.txt', 'x')).rejects.toThrow(PathError);
    await expect(fs.exists('../secret.txt')).rejects.toThrow(PathError);
  });

  it('не идёт по ссылке (junction/symlink), ведущей наружу', async () => {
    const root = await tempDir();
    const proj = path.join(root, 'proj');
    const outside = path.join(root, 'outside');
    await fsp.mkdir(proj);
    await fsp.mkdir(outside);
    await fsp.writeFile(path.join(outside, 'secret.txt'), 'секрет');
    // junction на Windows создаётся без прав администратора; на Linux/macOS это обычный symlink.
    await fsp.symlink(outside, path.join(proj, 'link'), 'junction');
    const fs = new NodeFsAdapter(proj);
    await expect(fs.readText('link/secret.txt')).rejects.toThrow(PathError);
    await expect(fs.writeText('link/new.txt', 'x')).rejects.toThrow(PathError);
    await expect(fs.listFiles('link')).rejects.toThrow(PathError);
  });

  it('пустые и отсутствующие папки', async () => {
    const fs = new NodeFsAdapter(await tempDir());
    expect(await fs.listFiles('scenes')).toEqual([]);
    await fs.mkdir('a/b');
    await fs.writeText('a/b/c.md', 'x');
    expect(await fs.listFiles('a/b')).toEqual(['c.md']);
    expect(await fs.listDirs('a')).toEqual(['b']);
    expect(await fs.exists('a/b/c.md')).toBe(true);
    await fs.remove('a/b/c.md');
    expect(await fs.exists('a/b/c.md')).toBe(false);
  });
});

describe('ID', () => {
  it('короткие, с префиксом, уникальные', () => {
    const ids = new Set(Array.from({ length: 2000 }, () => newId('scene')));
    expect(ids.size).toBe(2000);
    for (const id of ids) {
      expect(id).toMatch(/^s_[0-9a-z]{8}$/);
      expect(isValidId(id)).toBe(true);
    }
    expect(newId('character')).toMatch(/^ch_/);
    expect(newId('world')).toMatch(/^w_/);
    expect(isValidId('../x')).toBe(false);
    expect(isValidId('s 1')).toBe(false);
  });
});
