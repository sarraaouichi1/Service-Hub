import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().positive().default(3001),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  /** Signs session tokens. Rotating it logs everyone out, which is the point. */
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
  SESSION_TTL_HOURS: z.coerce.number().positive().default(12),
  /**
   * Extra browser origins allowed to send credentials, comma-separated. Only
   * needed when the app is served from a different origin than the API — when
   * they share one (nginx or the Vite proxy), the same-origin check covers it.
   */
  WEB_ORIGIN: z.string().default("http://localhost:5173"),
  /** Sign-in attempts allowed per window, per address and per client IP. */
  LOGIN_RATE_LIMIT: z.coerce.number().int().positive().default(10),
  LOGIN_RATE_WINDOW_MINUTES: z.coerce.number().positive().default(15),
  /** Which identity provider backs sign-in. See src/auth/providers. */
  AUTH_PROVIDER: z.enum(["local", "oidc"]).default("local"),
  OIDC_ISSUER: z.string().optional(),
  OIDC_CLIENT_ID: z.string().optional(),
  OIDC_CLIENT_SECRET: z.string().optional(),
  OIDC_REDIRECT_URI: z.string().optional(),

  /**
   * Offer the one-click demo accounts on the sign-in page. Defaults to on
   * outside production (the local demo) and off in production; a demo
   * deployment running in production mode turns it on explicitly. The seed
   * refuses to create those accounts in production unless this is on.
   */
  DEMO_ACCOUNTS: z.enum(["true", "false"]).optional(),
  /**
   * The Patch Management module. Its content is still example data, so it is
   * on outside production (the demo) and off in production unless switched on.
   * Off, nobody holds its permissions: its screens and endpoints are gone.
   */
  PATCH_MODULE: z.enum(["true", "false"]).optional(),
  /** Shown by /api/health so a deployment can be checked; the CI sets it to the commit. */
  APP_VERSION: z.string().default("dev"),

  /** Where links in emails and Teams messages point. */
  APP_URL: z.string().default("http://localhost:5173"),
  /**
   * Outgoing email. Without SMTP_HOST nothing is sent: every email is recorded
   * in the message log instead (Administration → Notifications), so the
   * workflow can be shown before a mail server is connected.
   */
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  /** true: TLS from the first byte (port 465). false: STARTTLS when offered (587, 25). */
  SMTP_SECURE: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().default("entervo Service Hub <noreply@scheidt-bachmann.de>"),
  /**
   * A Teams channel's incoming webhook (Workflows). Takes precedence over the
   * one an administrator can paste into the hub.
   */
  TEAMS_WEBHOOK_URL: z.string().optional(),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  const detail = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
  throw new Error(`Invalid environment:\n${detail}`);
}

export const env = parsed.data;
export const isProduction = env.NODE_ENV === "production";
export const demoAccountsEnabled = env.DEMO_ACCOUNTS ? env.DEMO_ACCOUNTS === "true" : !isProduction;
export const patchModuleEnabled = env.PATCH_MODULE ? env.PATCH_MODULE === "true" : !isProduction;

/** WEB_ORIGIN as a list; it accepts several, comma-separated. */
export const allowedOrigins = env.WEB_ORIGIN.split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
