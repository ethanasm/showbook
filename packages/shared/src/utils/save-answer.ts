/**
 * True when a save got no answer from the app itself: the line dropped, or
 * something in front of the server replied for it. The server may have saved
 * it all the same. A refusal from the server always carries `data`.
 */
export function isSaveUnanswered(err: unknown): boolean {
  return err != null && (err as { data?: unknown }).data == null;
}
