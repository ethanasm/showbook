import type { z } from 'zod';
import type { appRouter } from '@showbook/api';

/** Server-side tRPC caller bound to one signed-in user. */
export type ShowbookCaller = ReturnType<typeof appRouter.createCaller>;

export interface ToolContext {
  caller: ShowbookCaller;
  userId: string;
  /** Injected clock so date-relative tools are testable. */
  now: () => Date;
}

/**
 * One MCP tool. `input` is a zod object: the MCP SDK turns it into the JSON
 * schema the client model sees and validates arguments before `run` is
 * called. `write` tools get the stricter rate-limit bucket and
 * `readOnlyHint: false`, so clients ask the user before calling them.
 */
export interface ShowbookTool<S extends z.ZodObject = z.ZodObject> {
  name: string;
  title: string;
  description: string;
  input: S;
  write: boolean;
  /** Write tools only: true when the call deletes or undoes something. */
  destructive?: boolean;
  /** Write tools only: true when repeating the call changes nothing. */
  idempotent?: boolean;
  run(args: z.infer<S>, ctx: ToolContext): Promise<unknown>;
}

export function defineTool<S extends z.ZodObject>(tool: ShowbookTool<S>): ShowbookTool<S> {
  return tool;
}
