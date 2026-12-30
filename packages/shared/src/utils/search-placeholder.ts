/**
 * React Query `placeholderData` for "See all" in search: keeps the groups that
 * are already open on screen while the next one loads, but never shows the
 * results of another search text.
 */
export function keepSameSearch<T>(query: string) {
  return (
    previous: T | undefined,
    previousQuery: { queryKey: readonly unknown[] } | undefined,
  ): T | undefined => {
    const key = previousQuery?.queryKey[1] as { input?: { query?: string } } | undefined;
    return key?.input?.query === query ? previous : undefined;
  };
}
