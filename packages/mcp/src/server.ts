import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { TRPCError } from '@trpc/server';
import { isRateLimited } from '@showbook/api';
import { child } from '@showbook/observability';
import type { ShowbookTool, ToolContext } from './tool';
import {
  getArtistTool,
  getShowTool,
  getVenueTool,
  listArtistsTool,
  listShowsTool,
  listVenuesTool,
  profileTool,
  searchTool,
} from './tools/library';
import { showStatsTool } from './tools/stats';
import {
  discoverTool,
  findEventsTool,
  predictedSetlistTool,
  songsHeardMostTool,
} from './tools/music';
import {
  addShowTool,
  followArtistTool,
  followVenueTool,
  unfollowArtistTool,
  unfollowVenueTool,
} from './tools/actions';

const log = child({ component: 'mcp' });

export const SERVER_VERSION = '0.1.0';

export const TOOLS: ShowbookTool[] = [
  profileTool,
  searchTool,
  listShowsTool,
  getShowTool,
  getArtistTool,
  getVenueTool,
  listArtistsTool,
  listVenuesTool,
  showStatsTool,
  songsHeardMostTool,
  predictedSetlistTool,
  discoverTool,
  findEventsTool,
  addShowTool,
  followArtistTool,
  unfollowArtistTool,
  followVenueTool,
  unfollowVenueTool,
] as ShowbookTool[];

/**
 * Sent to the client at initialize. Carries the grounding rules from the
 * Brain plan's system prompt (§4b), since the client's model is the one
 * answering.
 */
export const SERVER_INSTRUCTIONS = [
  "Showbook is the user's personal record of live shows: concerts, theatre, comedy and festivals.",
  'Every tool reads or changes only the signed-in user\'s own data.',
  'Ground every count, date, venue, setlist or name in a tool result; never estimate them.',
  'Call profile first when a question depends on today\'s date or the user\'s home regions.',
  'Use show_stats for "how many" and "most" questions, list_shows to find specific shows ' +
    '(its text filter also searches the user\'s notes), and get_show for setlists and full notes.',
  'Shows in state "past" are attended unless "attendance" says Missed, Sold or Cancelled; "ticketed" and "watching" are upcoming.',
  'Before add_show, check list_shows for a duplicate and confirm the details with the user.',
].join('\n');

/** Per-user ceilings, on top of each procedure's own limits. */
export const RATE_LIMITS = {
  all: { max: 60, windowMs: 60_000 },
  write: { max: 10, windowMs: 60_000 },
} as const;

const CLIENT_ERROR_CODES = new Set([
  'BAD_REQUEST',
  'NOT_FOUND',
  'FORBIDDEN',
  'CONFLICT',
  'PRECONDITION_FAILED',
  'TOO_MANY_REQUESTS',
  'UNPROCESSABLE_CONTENT',
  'PAYLOAD_TOO_LARGE',
]);

function errorResult(text: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text }] };
}

/**
 * Runs one tool call: rate limits, the tool itself, error mapping and the
 * structured log line. Expected failures (not found, bad input, follow cap,
 * rate limit) come back as `isError` results the model can read and recover
 * from; anything else is logged at error and returned as a generic message
 * so internals don't leak into the conversation.
 */
export async function runTool(
  tool: ShowbookTool,
  args: unknown,
  ctx: ToolContext,
): Promise<CallToolResult> {
  const base = { tool: tool.name, userId: ctx.userId, write: tool.write };
  if (
    isRateLimited(`mcp:${ctx.userId}`, RATE_LIMITS.all) ||
    (tool.write && isRateLimited(`mcp.write:${ctx.userId}`, RATE_LIMITS.write))
  ) {
    log.warn({ event: 'mcp.tool.rate_limited', ...base }, 'MCP tool call rate limited');
    return errorResult('Rate limit reached. Wait a minute before calling more Showbook tools.');
  }

  const started = Date.now();
  try {
    const result = await tool.run(args as never, ctx);
    log.info(
      { event: 'mcp.tool.call', ...base, durationMs: Date.now() - started },
      'MCP tool call',
    );
    return { content: [{ type: 'text', text: JSON.stringify(result) }] };
  } catch (err) {
    const durationMs = Date.now() - started;
    if (err instanceof TRPCError && CLIENT_ERROR_CODES.has(err.code)) {
      log.warn(
        { event: 'mcp.tool.error', ...base, code: err.code, durationMs },
        'MCP tool call rejected',
      );
      return errorResult(`${err.code}: ${err.message}`);
    }
    log.error({ event: 'mcp.tool.error', ...base, err, durationMs }, 'MCP tool call failed');
    return errorResult('Showbook hit an internal error running this tool. Try again shortly.');
  }
}

export function createShowbookMcpServer(ctx: ToolContext): McpServer {
  const server = new McpServer(
    { name: 'showbook', title: 'Showbook', version: SERVER_VERSION },
    { instructions: SERVER_INSTRUCTIONS },
  );
  for (const tool of TOOLS) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.input,
        annotations: {
          title: tool.title,
          readOnlyHint: !tool.write,
          destructiveHint: tool.write ? Boolean(tool.destructive) : false,
          idempotentHint: tool.write ? Boolean(tool.idempotent) : true,
          // find_events reaches Ticketmaster; everything else is the user's DB.
          openWorldHint: tool.name === 'find_events',
        },
      },
      (args: unknown) => runTool(tool, args, ctx),
    );
  }
  return server;
}
