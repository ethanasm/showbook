import { appRouter, createContext } from '@showbook/api';
import type { ShowbookCaller } from './tool';

/**
 * A server-side tRPC caller acting as `userId`. Tools call procedures on it
 * directly, so they share the routers' validation, user scoping and
 * per-procedure rate limits with no HTTP hop. `protectedProcedure` still
 * re-checks that the user row exists on every call.
 */
export function callerForUser(userId: string): ShowbookCaller {
  return appRouter.createCaller(createContext({ session: { user: { id: userId } } }));
}
