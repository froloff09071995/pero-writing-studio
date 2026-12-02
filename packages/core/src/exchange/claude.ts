/** Подключение MCP-сервера «Перо» к Claude Desktop и Claude Code (SPEC 6.5). */

export const MCP_SERVER_NAME = 'pero';

/** Режим сервера: только чтение, предложения правок (по умолчанию) или прямые правки. */
export type McpMode = 'readonly' | 'propose' | 'direct';

export interface McpServerEntry {
  command: string;
  args: string[];
}

export function mcpServerEntry(command: string, projectPath: string, mode: McpMode): McpServerEntry {
  const args = ['--project', projectPath];
  if (mode === 'readonly') args.push('--readonly');
  if (mode === 'direct') args.push('--direct-edits');
  return { command, args };
}

export class ClaudeConfigError extends Error {}

export interface ConfigMerge {
  /** Новый текст конфига. */
  text: string;
  /** Был ли уже сервер с этим именем (и он заменяется). */
  replaced: boolean;
  /** Изменится ли файл. */
  changed: boolean;
}

/**
 * Дописывает сервер в `claude_desktop_config.json`, не трогая остальные настройки.
 * Повреждённый конфиг не перезаписывается — ошибка `ClaudeConfigError`.
 */
export function mergeClaudeDesktopConfig(
  existing: string | undefined,
  entry: McpServerEntry,
  name = MCP_SERVER_NAME,
): ConfigMerge {
  let config: Record<string, unknown> = {};
  if (existing !== undefined && existing.trim()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(existing.replace(/^\uFEFF/, ''));
    } catch (e) {
      throw new ClaudeConfigError(`Конфиг Claude Desktop повреждён: ${(e as Error).message}`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      throw new ClaudeConfigError('Конфиг Claude Desktop должен быть JSON-объектом');
    config = parsed as Record<string, unknown>;
  }
  const servers = config.mcpServers;
  if (servers !== undefined && (typeof servers !== 'object' || servers === null || Array.isArray(servers)))
    throw new ClaudeConfigError('Поле mcpServers в конфиге Claude Desktop должно быть объектом');
  const prev = (servers as Record<string, unknown> | undefined) ?? {};
  const replaced = name in prev;
  const next = { ...config, mcpServers: { ...prev, [name]: { command: entry.command, args: entry.args } } };
  const text = `${JSON.stringify(next, null, 2)}\n`;
  return { text, replaced, changed: text !== existing };
}

/** Путь к конфигу Claude Desktop внутри системной папки настроек (`configDir` в Tauri). */
export function claudeDesktopConfigPath(configDir: string, sep = '/'): string {
  return [configDir.replace(/[\\/]+$/, ''), 'Claude', 'claude_desktop_config.json'].join(sep);
}

function quote(arg: string): string {
  return /^[\w./:@=+-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '\\"')}"`;
}

/** Команда для Claude Code: `claude mcp add pero -- <путь к pero-mcp> --project "<путь>"`. */
export function claudeCodeCommand(entry: McpServerEntry, name = MCP_SERVER_NAME): string {
  return ['claude', 'mcp', 'add', name, '--', ...[entry.command, ...entry.args].map(quote)].join(' ');
}

/** Имя файла резервной копии конфига: `claude_desktop_config.json.<время>.bak`. */
export function backupName(configPath: string, now = new Date()): string {
  return `${configPath}.${now.toISOString().replace(/[:.]/g, '-')}.bak`;
}
