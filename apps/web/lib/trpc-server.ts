import { cache } from "react";
import { QueryClient, dehydrate, type DehydratedState } from "@tanstack/react-query";
import { appRouter, canUseApp, createContext } from "@showbook/api";
import { db } from "@showbook/db";
import { TIME_ZONE_COOKIE, todayInTimeZone } from "@showbook/shared";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { visitorCountry } from "@/lib/client-ip";

export const getQueryClient = cache(
  () =>
    new QueryClient({
      defaultOptions: {
        queries: {
          staleTime: 30 * 1000,
        },
      },
    }),
);

/** The visitor's time zone, once a page load has set the cookie for it. */
const getRequestTimeZone = cache(async (): Promise<string | null> => {
  const raw = (await cookies()).get(TIME_ZONE_COOKIE)?.value;
  return raw ?? null;
});

/** The visitor's calendar day, for server-rendered pages. */
export async function getRequestToday(): Promise<string> {
  return todayInTimeZone(await getRequestTimeZone());
}

/**
 * The caller for the app's pages. An account that has to subscribe goes to the
 * subscribe page instead: moving between pages in the browser doesn't run the
 * layout's check again.
 */
export const getServerCaller = cache(async () => {
  const [session, timeZone, sent] = await Promise.all([auth(), getRequestTimeZone(), headers()]);
  if (session?.user?.id && !(await canUseApp(db, session.user.id))) redirect("/subscribe");
  return appRouter.createCaller(
    createContext({
      session: session?.user?.id ? { user: { id: session.user.id } } : null,
      timeZone,
      country: visitorCountry(sent),
    }),
  );
});

// Mirror @trpc/react-query v11's getQueryKey shape so server-prefetched data
// hydrates into the client's useQuery cache. Path is the dotted procedure
// path, e.g. "shows.list".
function buildQueryKey(path: string, input: unknown): readonly unknown[] {
  const splitPath = path.split(".");
  const meta: { input?: unknown; type: "query" } = { type: "query" };
  if (typeof input !== "undefined") meta.input = input;
  return [splitPath, meta] as const;
}

export async function prefetch(
  path: string,
  input: unknown,
  fetcher: () => Promise<unknown>,
): Promise<void> {
  const qc = getQueryClient();
  await qc.prefetchQuery({
    queryKey: buildQueryKey(path, input) as unknown[],
    queryFn: fetcher,
  });
}

export function dehydrateState(): DehydratedState {
  return dehydrate(getQueryClient());
}
