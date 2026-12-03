import { type FsAdapter, normalizeRelPath } from '@pero/core';
import * as fs from '@tauri-apps/plugin-fs';

/**
 * Файлы проекта через `@tauri-apps/plugin-fs`. Корень — абсолютный путь к папке проекта,
 * пути внутри проекта — относительные, через `/`; выход за пределы проекта (`..`, абсолютные пути)
 * отсекается `normalizeRelPath`.
 */
export class TauriFsAdapter implements FsAdapter {
  readonly root: string;

  constructor(root: string) {
    this.root = root.replace(/[\\/]+$/, '');
  }

  private abs(path: string): string {
    return `${this.root}/${normalizeRelPath(path)}`;
  }

  readText(path: string): Promise<string> {
    return fs.readTextFile(this.abs(path));
  }

  writeText(path: string, data: string): Promise<void> {
    return fs.writeTextFile(this.abs(path), data);
  }

  readBytes(path: string): Promise<Uint8Array> {
    return fs.readFile(this.abs(path));
  }

  writeBytes(path: string, data: Uint8Array): Promise<void> {
    return fs.writeFile(this.abs(path), data);
  }

  rename(from: string, to: string): Promise<void> {
    return fs.rename(this.abs(from), this.abs(to));
  }

  remove(path: string): Promise<void> {
    return fs.remove(this.abs(path));
  }

  exists(path: string): Promise<boolean> {
    return fs.exists(this.abs(path));
  }

  async listFiles(dir: string): Promise<string[]> {
    return (await this.entries(dir)).filter((e) => e.isFile).map((e) => e.name);
  }

  async listDirs(dir: string): Promise<string[]> {
    return (await this.entries(dir)).filter((e) => e.isDirectory).map((e) => e.name);
  }

  async mkdir(dir: string): Promise<void> {
    await fs.mkdir(this.abs(dir), { recursive: true });
  }

  private async entries(dir: string): Promise<fs.DirEntry[]> {
    const path = dir === '' ? this.root : this.abs(dir);
    if (!(await fs.exists(path))) return [];
    return fs.readDir(path);
  }
}
