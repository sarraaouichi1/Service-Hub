import { Suspense, lazy } from "react";

/**
 * TanStack Router devtools — a floating panel showing the matched route tree,
 * params, and search state.
 *
 * Loaded lazily, in development only, and only when asked for with
 * VITE_ROUTER_DEVTOOLS=1: the hub is demoed from a dev server, where a
 * "TanStack Router" badge in the corner was a question nobody needed. In a
 * production build the condition is statically true, so the package never
 * reaches the bundle.
 */
const wanted = !import.meta.env.PROD && import.meta.env.VITE_ROUTER_DEVTOOLS === "1";
const Devtools = !wanted
  ? () => null
  : lazy(() =>
      import("@tanstack/router-devtools").then(m => ({ default: m.TanStackRouterDevtools })),
    );

export function RouterDevtools() {
  if (!wanted) return null;
  return (
    <Suspense fallback={null}>
      <Devtools position="bottom-right" />
    </Suspense>
  );
}
