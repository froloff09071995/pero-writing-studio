import { type FSWatcher, existsSync, promises as fsp, watch } from 'node:fs';
import * as path from 'node:path';
import { type AnalysisContext, Project, buildContext } from '@pero/core';
import { NodeFsAdapter } from '@pero/core/node';

/** Как часто перечитывать проект, если слежение за файлами недоступно (мс). */
const POLL_FALLBACK_MS = 1000;

/**
 * Открытый проект на стороне сервера. Проект держится в памяти и перечитывается,
 * когда файлы в папке меняются (например, автор пишет в приложении).
 */
export class ProjectHost {
  readonly name: string;
  readonly root: string;
  readonly fs: NodeFsAdapter;
  private project: Project | undefined;
  private context: AnalysisContext | undefined;
  private dirty = true;
  private openedAt = 0;
  private watcher: FSWatcher | undefined;
  private watching = false;
  private loading: Promise<Project> | undefined;

  constructor(name: string, root: string) {
    this.name = name;
    this.root = path.resolve(root);
    this.fs = new NodeFsAdapter(this.root);
  }

  private startWatching(): void {
    if (this.watcher) return;
    try {
      this.watcher = watch(this.root, { recursive: true }, (_event, file) => {
        // Служебная папка .pero (снапшоты, журналы) и временные файлы на содержимое не влияют.
        const f = file ? String(file).replace(/\\/g, '/') : '';
        if (f.startsWith('.pero/') || f === '.pero' || f.endsWith('.tmp')) return;
        this.dirty = true;
      });
      this.watcher.on('error', () => {
        this.watching = false;
      });
      this.watcher.unref();
      this.watching = true;
    } catch {
      this.watching = false;
    }
  }

  /** Актуальный проект: перечитывается, если на диске что-то поменялось. */
  async get(): Promise<Project> {
    this.startWatching();
    const stale = this.watching ? this.dirty : Date.now() - this.openedAt > POLL_FALLBACK_MS;
    if (this.project && !stale) return this.project;
    if (this.loading) return this.loading;
    this.loading = (async () => {
      this.dirty = false;
      try {
        const p = await Project.open(this.fs);
        this.project = p;
        this.context = undefined;
        this.openedAt = Date.now();
        return p;
      } catch (e) {
        this.dirty = true;
        throw e;
      } finally {
        this.loading = undefined;
      }
    })();
    return this.loading;
  }

  /** Контекст аналитики для текущей версии проекта (кэшируется до следующего изменения). */
  async ctx(): Promise<AnalysisContext> {
    const p = await this.get();
    if (!this.context || this.context.project !== p) this.context = buildContext(p);
    return this.context;
  }

  /** Проект изменён своими силами (инструменты записи): аналитику нужно пересчитать. */
  invalidate(): void {
    this.context = undefined;
  }

  close(): void {
    this.watcher?.close();
    this.watcher = undefined;
  }
}

export class ProjectRegistry {
  readonly hosts = new Map<string, ProjectHost>();

  get names(): string[] {
    return [...this.hosts.keys()];
  }

  get multi(): boolean {
    return this.hosts.size > 1;
  }

  add(root: string): ProjectHost {
    const base = path.basename(path.resolve(root)) || 'project';
    let name = base;
    for (let i = 2; this.hosts.has(name); i++) name = `${base}-${i}`;
    const host = new ProjectHost(name, root);
    this.hosts.set(name, host);
    return host;
  }

  /** Добавляет все подпапки `dir`, в которых есть project.json. */
  async addDir(dir: string): Promise<void> {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.isDirectory() && existsSync(path.join(dir, e.name, 'project.json')))
        this.add(path.join(dir, e.name));
    }
  }

  /** Проект по имени; при одном проекте имя можно не указывать. */
  resolve(name?: string): ProjectHost {
    if (!name) {
      if (this.hosts.size === 1) return this.hosts.values().next().value!;
      throw new Error(`Укажите параметр project: ${this.names.join(', ')}`);
    }
    const host = this.hosts.get(name);
    if (!host) throw new Error(`Проект «${name}» не найден. Доступны: ${this.names.join(', ')}`);
    return host;
  }

  close(): void {
    for (const h of this.hosts.values()) h.close();
  }
}
