import { ClaudeConfigError, MCP_SERVER_NAME, type McpServerEntry } from './claude.js';

/**
 * Программы с ИИ, которые умеют подключать MCP-серверы. «Перо» не обращается к ИИ само:
 * оно только дописывает свой сервер в конфиг программы (или даёт команду), а сетевые
 * запросы к модели делает уже сама программа. Так работают и облачные модели, и локальные
 * (LM Studio), которые не требуют интернета и доступны в любой стране.
 */
export type McpClientId =
  'claude-desktop' | 'lm-studio' | 'cursor' | 'windsurf' | 'vscode' | 'gemini-cli' | 'claude-code' | 'codex';

/** Базовая папка конфига: системная папка настроек (`%APPDATA%`, `~/.config`, `~/Library/Application Support`) или домашняя. */
export type McpConfigBase = 'config' | 'home';

export interface McpJsonClient {
  id: McpClientId;
  name: string;
  kind: 'json';
  base: McpConfigBase;
  /** Путь к конфигу относительно базовой папки. */
  path: string[];
  /** Ключ со списком серверов: `mcpServers` у большинства, `servers` у VS Code. */
  key: 'mcpServers' | 'servers';
  /** Дополнительные поля записи сервера (VS Code требует `type: "stdio"`). */
  extra?: Record<string, string>;
  /** Работает без интернета на локальных моделях. */
  local?: boolean;
}

export interface McpCommandClient {
  id: McpClientId;
  name: string;
  kind: 'command';
  /** Начало команды до `--`: например, `claude mcp add`. */
  prefix: string[];
}

export type McpClient = McpJsonClient | McpCommandClient;

export const MCP_CLIENTS: readonly McpClient[] = [
  {
    id: 'claude-desktop',
    name: 'Claude Desktop',
    kind: 'json',
    base: 'config',
    path: ['Claude', 'claude_desktop_config.json'],
    key: 'mcpServers',
  },
  {
    id: 'lm-studio',
    name: 'LM Studio',
    kind: 'json',
    base: 'home',
    path: ['.lmstudio', 'mcp.json'],
    key: 'mcpServers',
    local: true,
  },
  {
    id: 'cursor',
    name: 'Cursor',
    kind: 'json',
    base: 'home',
    path: ['.cursor', 'mcp.json'],
    key: 'mcpServers',
  },
  {
    id: 'windsurf',
    name: 'Windsurf',
    kind: 'json',
    base: 'home',
    path: ['.codeium', 'windsurf', 'mcp_config.json'],
    key: 'mcpServers',
  },
  {
    id: 'vscode',
    name: 'VS Code (Copilot)',
    kind: 'json',
    base: 'config',
    path: ['Code', 'User', 'mcp.json'],
    key: 'servers',
    extra: { type: 'stdio' },
  },
  {
    id: 'gemini-cli',
    name: 'Gemini CLI',
    kind: 'json',
    base: 'home',
    path: ['.gemini', 'settings.json'],
    key: 'mcpServers',
  },
  { id: 'claude-code', name: 'Claude Code', kind: 'command', prefix: ['claude', 'mcp', 'add'] },
  { id: 'codex', name: 'OpenAI Codex CLI', kind: 'command', prefix: ['codex', 'mcp', 'add'] },
];

export function getMcpClient(id: string): McpClient | undefined {
  return MCP_CLIENTS.find((c) => c.id === id);
}

/** Полный путь к конфигу программы по базовой папке. */
export function mcpConfigPath(client: McpJsonClient, baseDir: string, sep = '/'): string {
  return [baseDir.replace(/[\\/]+$/, ''), ...client.path].join(sep);
}

export interface McpConfigMerge {
  text: string;
  replaced: boolean;
  changed: boolean;
}

/**
 * Дописывает сервер в JSON-конфиг программы, сохраняя все остальные настройки.
 * Повреждённый конфиг не перезаписывается — ошибка `ClaudeConfigError` (общая для всех программ).
 */
export function mergeMcpConfig(
  existing: string | undefined,
  entry: McpServerEntry,
  client: Pick<McpJsonClient, 'key' | 'extra' | 'name'>,
  name = MCP_SERVER_NAME,
): McpConfigMerge {
  let config: Record<string, unknown> = {};
  if (existing !== undefined && existing.trim()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(existing.replace(/^\uFEFF/, ''));
    } catch (e) {
      throw new ClaudeConfigError(`Конфиг ${client.name} повреждён: ${(e as Error).message}`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      throw new ClaudeConfigError(`Конфиг ${client.name} должен быть JSON-объектом`);
    config = parsed as Record<string, unknown>;
  }
  const servers = config[client.key];
  if (servers !== undefined && (typeof servers !== 'object' || servers === null || Array.isArray(servers)))
    throw new ClaudeConfigError(`Поле ${client.key} в конфиге ${client.name} должно быть объектом`);
  const prev = (servers as Record<string, unknown> | undefined) ?? {};
  const replaced = name in prev;
  const record = { ...(client.extra ?? {}), command: entry.command, args: entry.args };
  const next = { ...config, [client.key]: { ...prev, [name]: record } };
  const text = `${JSON.stringify(next, null, 2)}\n`;
  return { text, replaced, changed: text !== existing };
}

function quote(arg: string): string {
  return /^[\w./:@=+-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '\\"')}"`;
}

/** Команда подключения для программ с командной строкой (Claude Code, Codex CLI). */
export function mcpAddCommand(
  client: McpCommandClient,
  entry: McpServerEntry,
  name = MCP_SERVER_NAME,
): string {
  return [...client.prefix, name, '--', ...[entry.command, ...entry.args].map(quote)].join(' ');
}

/** Запись сервера в общепринятом формате `mcpServers` — для любой другой программы с поддержкой MCP. */
export function genericMcpSnippet(entry: McpServerEntry, name = MCP_SERVER_NAME): string {
  return `${JSON.stringify({ mcpServers: { [name]: { command: entry.command, args: entry.args } } }, null, 2)}\n`;
}
