#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CORE_VERSION } from '@pero/core';
import { ArgsError, parseArgs } from './args.js';

async function main(): Promise<void> {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    if (e instanceof ArgsError) {
      // stdout занят протоколом MCP, поэтому все сообщения — в stderr.
      console.error(`pero-mcp: ${e.message}`);
      process.exit(2);
    }
    throw e;
  }

  const server = new McpServer({ name: 'pero', version: CORE_VERSION });
  // Инструменты, ресурсы и промпты добавляются на этапах 2 и 5.
  void opts;

  await server.connect(new StdioServerTransport());
}

main().catch((e: unknown) => {
  console.error('pero-mcp: фатальная ошибка', e);
  process.exit(1);
});
