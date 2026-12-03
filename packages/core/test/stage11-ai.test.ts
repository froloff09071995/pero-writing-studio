import { describe, expect, it } from 'vitest';
import {
  ClaudeConfigError,
  MCP_CLIENTS,
  type McpCommandClient,
  type McpJsonClient,
  genericMcpSnippet,
  getMcpClient,
  mcpAddCommand,
  mcpConfigPath,
  mcpServerEntry,
  mergeClaudeDesktopConfig,
  mergeMcpConfig,
} from '../src/index.js';

const entry = mcpServerEntry('C:\\Program Files\\Pero\\pero-mcp.exe', 'D:\\Книги\\Маяк', 'propose');
const json = (id: string) => getMcpClient(id) as McpJsonClient;
const cmd = (id: string) => getMcpClient(id) as McpCommandClient;

describe('другие программы с ИИ', () => {
  it('список: уникальные id, у JSON-программ путь к конфигу, у командных — префикс', () => {
    const ids = MCP_CLIENTS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(['claude-desktop', 'lm-studio', 'cursor', 'vscode', 'codex']));
    for (const c of MCP_CLIENTS) {
      if (c.kind === 'json') expect(c.path.at(-1)).toMatch(/\.json$/);
      else expect(c.prefix.length).toBeGreaterThan(1);
    }
    expect(json('lm-studio').local).toBe(true);
    expect(getMcpClient('nope')).toBeUndefined();
  });

  it('пути к конфигам', () => {
    expect(mcpConfigPath(json('lm-studio'), 'C:\\Users\\a\\', '\\')).toBe(
      'C:\\Users\\a\\.lmstudio\\mcp.json',
    );
    expect(mcpConfigPath(json('claude-desktop'), '/home/a/.config')).toBe(
      '/home/a/.config/Claude/claude_desktop_config.json',
    );
    expect(mcpConfigPath(json('vscode'), '/cfg')).toBe('/cfg/Code/User/mcp.json');
  });

  it('JSON-конфиг: ключ mcpServers, остальное не трогается; результат как у Claude Desktop', () => {
    const before = JSON.stringify({ theme: 'dark', mcpServers: { other: { command: 'x' } } });
    const merged = mergeMcpConfig(before, entry, json('cursor'));
    const cfg = JSON.parse(merged.text);
    expect(cfg.theme).toBe('dark');
    expect(cfg.mcpServers.other).toEqual({ command: 'x' });
    expect(cfg.mcpServers.pero).toEqual({ command: entry.command, args: entry.args });
    expect(merged.text).toBe(mergeClaudeDesktopConfig(before, entry).text);
    expect(mergeMcpConfig(merged.text, entry, json('cursor')).changed).toBe(false);
  });

  it('VS Code: ключ servers и type: stdio', () => {
    const cfg = JSON.parse(mergeMcpConfig(undefined, entry, json('vscode')).text);
    expect(cfg.servers.pero).toEqual({ type: 'stdio', command: entry.command, args: entry.args });
    expect(cfg.mcpServers).toBeUndefined();
  });

  it('повреждённый конфиг не перезаписывается, ошибка называет программу', () => {
    expect(() => mergeMcpConfig('{oops', entry, json('lm-studio'))).toThrow(ClaudeConfigError);
    expect(() => mergeMcpConfig('{oops', entry, json('lm-studio'))).toThrow(/LM Studio/);
    expect(() => mergeMcpConfig('[]', entry, json('cursor'))).toThrow(/объектом/);
    expect(() => mergeMcpConfig('{"servers": 5}', entry, json('vscode'))).toThrow(/servers/);
  });

  it('команды для Claude Code и Codex, запись для любой другой программы', () => {
    expect(mcpAddCommand(cmd('codex'), entry)).toBe(
      'codex mcp add pero -- "C:\\\\Program Files\\\\Pero\\\\pero-mcp.exe" --project "D:\\\\Книги\\\\Маяк"'.replace(
        /\\\\/g,
        '\\',
      ),
    );
    expect(mcpAddCommand(cmd('claude-code'), entry)).toMatch(/^claude mcp add pero -- /);
    const snippet = JSON.parse(genericMcpSnippet(entry));
    expect(snippet).toEqual({ mcpServers: { pero: { command: entry.command, args: entry.args } } });
  });
});
