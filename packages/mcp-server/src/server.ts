import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { CORE_VERSION } from '@pero/core';
import type { ServerOptions } from './args.js';
import { ProjectRegistry } from './host.js';
import { registerPrompts } from './prompts.js';
import { registerResources } from './resources.js';
import { registerReadTools } from './tools-read.js';
import { registerWriteTools } from './tools-write.js';

const INSTRUCTIONS =
  'Сервер «Перо» даёт доступ к рукописи писателя: структура (тома → главы → сцены), персонажи, мир, ' +
  'арки, хронология и аналитика. Начинай с get_overview или get_structure. Текст сцен читай через ' +
  'read_scene. Ответы — компактный JSON; пустые поля опущены.\n' +
  'Править текст — через propose_edit: автор увидит правки в приложении и примет или отклонит каждую. ' +
  'Замечания к фрагментам — add_comment. Метаданные, структура, персонажи и мир — update_scene_meta, ' +
  'create_*, move_scene, upsert_*. Удалять через сервер ничего нельзя.';

export async function createServer(
  opts: ServerOptions,
): Promise<{ server: McpServer; registry: ProjectRegistry }> {
  const registry = new ProjectRegistry();
  for (const p of opts.projects) registry.add(p);
  if (opts.projectsDir) await registry.addDir(opts.projectsDir);
  if (registry.hosts.size === 0) throw new Error('Не найдено ни одного проекта (нет project.json)');

  // Проверяем, что проекты открываются, до того как отвечать клиенту.
  for (const h of registry.hosts.values()) await h.get();

  const server = new McpServer({ name: 'pero', version: CORE_VERSION }, { instructions: INSTRUCTIONS });
  registerReadTools(server, registry);
  registerWriteTools(server, registry, opts);
  registerResources(server, registry);
  registerPrompts(server, registry);
  return { server, registry };
}
