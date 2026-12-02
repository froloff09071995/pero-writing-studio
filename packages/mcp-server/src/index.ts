#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ArgsError, parseArgs } from './args.js';
import { createServer } from './server.js';

// stdout занят протоколом MCP, поэтому все сообщения — только в stderr.
async function main(): Promise<void> {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    if (e instanceof ArgsError) {
      console.error(`pero-mcp: ${e.message}`);
      process.exit(2);
    }
    throw e;
  }

  const { server, registry } = await createServer(opts);
  await server.connect(new StdioServerTransport());
  console.error(`pero-mcp: проекты: ${registry.names.join(', ')}${opts.readonly ? ' (только чтение)' : ''}`);

  const shutdown = (): void => {
    registry.close();
    void server.close().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e: unknown) => {
  console.error(`pero-mcp: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
