import { type McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { overview } from '@pero/core';
import { structureOf } from './format.js';
import type { ProjectHost, ProjectRegistry } from './host.js';

type Kind = 'scene' | 'character' | 'world';
const DIR: Record<Kind, string> = { scene: 'scenes', character: 'characters', world: 'world' };
const LABEL: Record<Kind, string> = { scene: 'Сцена', character: 'Персонаж', world: 'Мир' };

/**
 * Ресурсы (SPEC 6.3): pero://project, pero://scene/{id}, pero://character/{id}, pero://world/{id}.
 * При нескольких проектах в адрес добавляется имя проекта: pero://{project}/scene/{id}.
 */
export function registerResources(server: McpServer, registry: ProjectRegistry): void {
  const multi = registry.multi;
  const prefix = (host: ProjectHost): string => (multi ? `pero://${host.name}/` : 'pero://');
  const hostOf = (vars: Record<string, string | string[]>): ProjectHost => {
    const v = vars.project;
    return registry.resolve(multi ? (Array.isArray(v) ? v[0] : v) : undefined);
  };
  const one = (v: string | string[] | undefined): string => (Array.isArray(v) ? (v[0] ?? '') : (v ?? ''));

  server.registerResource(
    'project',
    new ResourceTemplate(multi ? 'pero://{project}/project' : 'pero://project', {
      list: async () => ({
        resources: [...registry.hosts.values()].map((h) => ({
          uri: `${prefix(h)}project`,
          name: `Проект ${h.name}`,
          mimeType: 'application/json',
        })),
      }),
    }),
    { description: 'Сводка и структура проекта', mimeType: 'application/json' },
    async (uri, vars) => {
      const host = hostOf(vars);
      const ctx = await host.ctx();
      const data = { overview: overview(ctx), structure: structureOf(ctx.project) };
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(data) }] };
    },
  );

  for (const kind of ['scene', 'character', 'world'] as const) {
    server.registerResource(
      kind,
      new ResourceTemplate(multi ? `pero://{project}/${kind}/{id}` : `pero://${kind}/{id}`, {
        list: async () => {
          const resources = [];
          for (const h of registry.hosts.values()) {
            const p = await h.get();
            const items =
              kind === 'scene'
                ? [...p.sceneOrder(), ...p.unplacedScenes()].map(
                    (id) => [id, p.scenes.get(id)!.title] as const,
                  )
                : kind === 'character'
                  ? [...p.characters.values()].map((c) => [c.id, c.name] as const)
                  : [...p.world.values()].map((w) => [w.id, w.name] as const);
            for (const [id, title] of items) {
              resources.push({
                uri: `${prefix(h)}${kind}/${id}`,
                name: `${LABEL[kind]}: ${title || id}`,
                mimeType: 'text/markdown',
              });
            }
          }
          return { resources };
        },
      }),
      { description: `${LABEL[kind]} — файл Markdown с YAML frontmatter`, mimeType: 'text/markdown' },
      async (uri, vars) => {
        const host = hostOf(vars);
        const id = one(vars.id);
        const p = await host.get();
        const path = `${DIR[kind]}/${id}.md`;
        const text = p.lastKnownRaw(path);
        if (text === undefined) throw new Error(`${LABEL[kind]} ${id} не найден(а)`);
        return { contents: [{ uri: uri.href, mimeType: 'text/markdown', text }] };
      },
    );
  }
}
