import { promises as fsp } from 'node:fs';
import * as nodePath from 'node:path';
import { type FsAdapter, PathError, normalizeRelPath } from './fs.js';

/**
 * FsAdapter поверх node:fs для MCP-сервера и тестов.
 * Каждый путь проверяется: он должен оставаться внутри папки проекта,
 * в том числе после разрешения символических ссылок и junction-точек.
 */
export class NodeFsAdapter implements FsAdapter {
  readonly root: string;
  private realRoot: string | undefined;

  constructor(root: string) {
    this.root = nodePath.resolve(root);
  }

  private async getRealRoot(): Promise<string> {
    if (!this.realRoot) this.realRoot = await fsp.realpath(this.root);
    return this.realRoot;
  }

  /** Абсолютный путь для относительного; бросает PathError, если путь уводит за пределы проекта. */
  async resolve(rel: string): Promise<string> {
    const clean = normalizeRelPath(rel);
    const abs = nodePath.resolve(this.root, ...clean.split('/'));
    if (!isInside(this.root, abs)) throw new PathError(`Путь вне проекта: ${rel}`);

    // Ищем ближайшего существующего предка и проверяем его реальный путь.
    const realRoot = await this.getRealRoot();
    let probe = abs;
    for (;;) {
      try {
        const real = await fsp.realpath(probe);
        if (!isInside(realRoot, real)) throw new PathError(`Ссылка ведёт за пределы проекта: ${rel}`);
        break;
      } catch (e) {
        if (e instanceof PathError) throw e;
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
        const parent = nodePath.dirname(probe);
        if (parent === probe) break;
        probe = parent;
      }
    }
    return abs;
  }

  async readText(path: string): Promise<string> {
    return fsp.readFile(await this.resolve(path), 'utf8');
  }

  async writeText(path: string, data: string): Promise<void> {
    await fsp.writeFile(await this.resolve(path), data, 'utf8');
  }

  async readBytes(path: string): Promise<Uint8Array> {
    return new Uint8Array(await fsp.readFile(await this.resolve(path)));
  }

  async writeBytes(path: string, data: Uint8Array): Promise<void> {
    await fsp.writeFile(await this.resolve(path), data);
  }

  async appendText(path: string, data: string): Promise<void> {
    await fsp.appendFile(await this.resolve(path), data, 'utf8');
  }

  async rename(from: string, to: string): Promise<void> {
    await fsp.rename(await this.resolve(from), await this.resolve(to));
  }

  async remove(path: string): Promise<void> {
    await fsp.rm(await this.resolve(path), { force: true });
  }

  async exists(path: string): Promise<boolean> {
    try {
      await fsp.access(await this.resolve(path));
      return true;
    } catch (e) {
      if (e instanceof PathError) throw e;
      return false;
    }
  }

  async listFiles(dir: string): Promise<string[]> {
    return this.list(dir, (d) => d.isFile());
  }

  async listDirs(dir: string): Promise<string[]> {
    return this.list(dir, (d) => d.isDirectory());
  }

  private async list(dir: string, pick: (d: import('node:fs').Dirent) => boolean): Promise<string[]> {
    try {
      const entries = await fsp.readdir(dir === '' ? this.root : await this.resolve(dir), {
        withFileTypes: true,
      });
      return entries.filter(pick).map((d) => d.name);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
  }

  async mkdir(dir: string): Promise<void> {
    await fsp.mkdir(await this.resolve(dir), { recursive: true });
  }
}

function isInside(root: string, target: string): boolean {
  const rel = nodePath.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !nodePath.isAbsolute(rel));
}
