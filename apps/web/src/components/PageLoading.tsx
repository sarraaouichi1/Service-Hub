// The first screen waits for its figures (queryClient.ts, up to 4 s); after a
// moment it says so, rather than a blank page that looks broken.
export function PageLoading() {
  return <div className="async-state page-loading" role="status">Loading the Service Hub…</div>;
}
