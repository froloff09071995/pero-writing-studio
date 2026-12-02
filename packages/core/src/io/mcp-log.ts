import type { FsAdapter } from './fs.js';

/** Журнал всех вызовов записи через MCP (SPEC 6.6). Одна строка JSON на вызов. */
export const MCP_LOG = '.pero/mcp-log.jsonl';

export interface McpLogEntry {
  time: string;
  tool: string;
  /** Аргументы вызова; длинные строки укорачиваются. */
  args: unknown;
  ok: boolean;
  /** Кратко о результате: ID созданного, число правок… */
  result?: unknown;
  error?: string;
}

const MAX_STRING = 500;

function shorten(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}… (${value.length} симв.)` : value;
  }
  if (Array.isArray(value)) return value.map(shorten);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shorten(v)]));
  }
  return value;
}

export async function appendMcpLog(
  fs: FsAdapter,
  entry: Omit<McpLogEntry, 'time'>,
  now = new Date(),
): Promise<void> {
  const line = `${JSON.stringify({ time: now.toISOString(), ...entry, args: shorten(entry.args) })}\n`;
  await fs.mkdir('.pero');
  if (fs.appendText) {
    await fs.appendText(MCP_LOG, line);
    return;
  }
  const prev = (await fs.exists(MCP_LOG)) ? await fs.readText(MCP_LOG) : '';
  await fs.writeText(MCP_LOG, prev + line);
}

export async function readMcpLog(fs: FsAdapter): Promise<McpLogEntry[]> {
  if (!(await fs.exists(MCP_LOG))) return [];
  return (await fs.readText(MCP_LOG))
    .split('\n')
    .filter(Boolean)
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as McpLogEntry];
      } catch {
        return [];
      }
    });
}
