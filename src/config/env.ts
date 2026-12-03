import "dotenv/config";

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

/** Render sets RENDER=true on every service, so production is detected even without NODE_ENV. */
export function detectProduction(vars: NodeJS.ProcessEnv): boolean {
  return vars.NODE_ENV === "production" || vars.RENDER === "true";
}

const isProduction = detectProduction(process.env);

/**
 * The seed password written in this public repo's README and `.env.example`.
 * It exists so a fresh local checkout can sign in; it must never protect a real
 * account, so the seed script and the password-change route both refuse it.
 */
export const PUBLIC_DEFAULT_PASSWORD = "ChangeMe123!";

export const env = {
  port: Number(process.env.PORT ?? 4000),
  nodeEnv: process.env.NODE_ENV ?? "development",
  isProduction,
  mongodbUri: required("MONGODB_URI", "mongodb://127.0.0.1:27017/kf_dev"),
  // The dev fallback is public (this repo is open source), so production must set its own secret.
  jwtAdminSecret: isProduction
    ? required("JWT_ADMIN_SECRET")
    : required("JWT_ADMIN_SECRET", "dev-only-insecure-secret-change-me"),
  // One day: a token copied off a device is useless by the next morning. "Sign
  // out all devices" and a password change cancel tokens sooner (tokenVersion).
  jwtAdminTtl: process.env.JWT_ADMIN_TTL ?? "1d",
  /**
   * The visitor-side chat API (`/api/chat` and visitor sockets). Off unless
   * `PUBLIC_CHAT_ENABLED=true`: the site's chat widget is hidden, and an API
   * nothing uses is only attack surface. The dashboard's chat screens are
   * unaffected.
   */
  publicChatEnabled: process.env.PUBLIC_CHAT_ENABLED === "true",
  /**
   * How many proxies sit between a client and this process, for Express's
   * `trust proxy` (see routes/admin/diagnostics.routes.ts for how to check it).
   */
  trustProxyHops: Math.min(Math.max(Math.trunc(Number(process.env.TRUST_PROXY_HOPS ?? 1)) || 1, 1), 5),
  corsOrigins: (process.env.CORS_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  /** The dashboard's public URL, so Telegram alerts can link straight to the contact. Optional. */
  dashboardUrl: (process.env.DASHBOARD_URL ?? "").trim().replace(/\/+$/, ""),
  /**
   * A Vercel Deploy Hook for the site. When set, a content, settings or SEO
   * edit triggers a rebuild so the prerendered pages and sitemap catch up
   * (see deploy-hook.service.ts). Optional: without it edits reach the site
   * only through its runtime fetches, and crawlers see them at the next deploy.
   */
  vercelDeployHookUrl: (process.env.VERCEL_DEPLOY_HOOK_URL ?? "").trim(),
  superadminEmail: process.env.SUPERADMIN_EMAIL ?? "admin@kftech.solutions",
  superadminPassword: process.env.SUPERADMIN_PASSWORD ?? PUBLIC_DEFAULT_PASSWORD,
  r2: {
    accountId: process.env.CLOUDFLARE_R2_ACCOUNT_ID,
    accessKeyId: process.env.CLOUDFLARE_R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY,
    bucket: process.env.CLOUDFLARE_R2_BUCKET,
    publicUrl: process.env.CLOUDFLARE_R2_PUBLIC_URL,
  },
};

/**
 * `publicUrl` is part of the gate on purpose. Without it the upload still
 * succeeded but returned a *relative* `/media/...` URL, which 404s from the
 * site's own origin — a silent half-configured state that looks like a broken
 * image rather than a missing setting. Missing it now falls back to local disk,
 * which at least serves a URL that works.
 */
export const r2Enabled = Boolean(
  env.r2.accountId &&
    env.r2.accessKeyId &&
    env.r2.secretAccessKey &&
    env.r2.bucket &&
    env.r2.publicUrl
);
