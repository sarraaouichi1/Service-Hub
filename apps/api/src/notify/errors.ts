/**
 * What went wrong, in words an administrator can act on. Node's fetch reports
 * every network failure as "fetch failed" and keeps the real reason (a DNS
 * failure, a refused connection, a certificate it doesn't trust) in `cause`.
 */
export function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error).slice(0, 500);
  const cause = (error as { cause?: { code?: string; message?: string } }).cause;
  const code = cause?.code ?? (error as { code?: string }).code ?? "";
  const detail = cause?.message && cause.message !== error.message ? `${error.message}: ${cause.message}` : error.message;
  const hint =
    /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/.test(code)
      ? " — the company network re-signs HTTPS traffic and Node.js doesn't trust its certificate. Start the API with NODE_USE_SYSTEM_CA=1 (the launcher does)."
      : /ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|UND_ERR_CONNECT_TIMEOUT|ENETUNREACH/.test(code)
        ? " — the server can't reach the internet directly. On a company network set HTTPS_PROXY to the proxy and NODE_USE_ENV_PROXY=1 (the launcher picks up the Windows proxy)."
        : "";
  return `${detail}${code && !detail.includes(code) ? ` (${code})` : ""}${hint}`.slice(0, 500);
}
