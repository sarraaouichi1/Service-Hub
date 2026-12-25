import { QueryClient } from "@tanstack/react-query";
import { can, type AuthUser } from "@service-hub/shared";
import * as api from "./api";
import { keys } from "./queries";

/**
 * An internal desktop tool on a fast network: refetching on every window focus
 * is noise rather than freshness. Data is refreshed when a mutation invalidates
 * it, which is the case that actually matters here.
 *
 * A 401 is not worth retrying — the session is gone and the route guard will
 * send the user to sign in.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => {
        const status = (error as { status?: number }).status;
        if (status === 401 || status === 403 || status === 404) return false;
        return failureCount < 2;
      },
    },
  },
});

/** The bell's query; the sidebar badge uses the same one, so they never disagree. */
export const BELL = { limit: 10 } as const;

/** Long enough for a slow start, short enough that a stuck request never holds the sign-in. */
const READY_WITHIN_MS = 4_000;

let preparedFor: string | null = null;

/**
 * Loads what the first screen shows — the bell, what waits for this person,
 * their cancellations count, their requests — before that screen is drawn, so
 * it opens with real figures instead of empty ones that fill in a moment later.
 *
 * The cache is emptied first whenever the person changes: it is keyed by query,
 * not by account, so the previous account's notifications and counts would
 * otherwise show until each query happened to refetch.
 */
export async function prepareFor(user: AuthUser): Promise<void> {
  if (preparedFor === user.id) return;
  if (preparedFor !== null) queryClient.clear();
  preparedFor = user.id;
  const loads: Promise<unknown>[] = [
    queryClient.prefetchQuery({ queryKey: keys.notificationList(BELL), queryFn: () => api.listNotifications(BELL) }),
    queryClient.prefetchQuery({ queryKey: keys.notificationList({ ...BELL, view: "action" }), queryFn: () => api.listNotifications({ ...BELL, view: "action" }) }),
  ];
  if (can(user.permissions, "installation:read")) {
    loads.push(queryClient.prefetchQuery({ queryKey: keys.cancellationsWaiting, queryFn: api.cancellationsWaiting }));
  }
  if (can(user.permissions, "project:read")) {
    loads.push(queryClient.prefetchQuery({ queryKey: keys.projects, queryFn: api.listProjects }));
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([Promise.allSettled(loads), new Promise((resolve) => { timer = setTimeout(resolve, READY_WITHIN_MS); })]);
  } finally {
    clearTimeout(timer);
  }
}

/** Signing out: nothing of this account stays in memory for the next one. */
/**
 * The server's sign-in settings (demo accounts or not) are the same for
 * everyone, and the sign-in page is already reading them when this runs —
 * sign-out navigates first. Clearing them too cancelled that read and left the
 * page without its demo accounts until a reload.
 */
const keptAcrossAccounts = (queryKey: readonly unknown[]) =>
  JSON.stringify(queryKey) === JSON.stringify(keys.authConfig);

export async function forgetPreparedData(): Promise<void> {
  preparedFor = null;
  const perAccount = { predicate: (query: { queryKey: readonly unknown[] }) => !keptAcrossAccounts(query.queryKey) };
  await queryClient.cancelQueries(perAccount);
  queryClient.removeQueries(perAccount);
}
