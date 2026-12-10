import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export interface SupabaseEnvConfig {
  url: string;
  publishableKey: string;
}

export type SupabaseErrorCategory =
  | "missing_env"
  | "invalid_url"
  | "forbidden_key"
  | "auth_failed"
  | "bucket_not_found"
  | "storage_permission_denied"
  | "upload_failed"
  | "db_permission_denied"
  | "db_schema_mismatch"
  | "db_insert_failed"
  | "missing_blob"
  | "annotation_failed"
  | "consent_disabled"
  | "invalid_file"
  | "unsuccessful_scan"
  | "query_failed"
  | "unavailable";

export interface SupabaseErrorDetails {
  code?: string;
  status?: number;
  details?: string;
  hint?: string;
  rawMessage: string;
}

export type SupabaseConfigDiagnostic =
  | {
      ok: true;
      config: SupabaseEnvConfig;
    }
  | {
      ok: false;
      reason: "missing_env" | "invalid_url" | "forbidden_key";
      message: string;
      hint?: string;
    };

export type SupabaseAuthResolution =
  | {
      ok: true;
      client: SupabaseClient;
      config: SupabaseEnvConfig;
      userId: string;
      accessToken: string;
      isAnonymous: boolean;
    }
  | {
      ok: false;
      reason: "missing_env" | "invalid_url" | "forbidden_key" | "auth_failed" | "unavailable";
      message: string;
      errorDetails?: SupabaseErrorDetails;
    };

const STORAGE_CONSENT_KEY = "evo_cloud_storage_consent_v1";

let cachedClient: SupabaseClient | null = null;
let cachedConfigKey = "";
let pendingAuthPromise: Promise<SupabaseAuthResolution> | null = null;
let runtimePublicConfigCache: { url: string; key: string } | null = null;
let pendingRuntimeConfigFetch: Promise<{ url: string; key: string } | null> | null = null;

export function isForbiddenServiceRoleKey(rawKey: string): boolean {
  const trimmed = rawKey.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("sb_secret_")) {
    return true;
  }
  const parts = trimmed.split(".");
  if (parts.length === 3) {
    try {
      const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      const decoded = atob(normalized);
      const payload = JSON.parse(decoded) as { role?: unknown };
      if (payload?.role === "service_role") {
        return true;
      }
    } catch {
      // Non-JWT publishable keys (e.g. sb_publishable_...) or opaque tokens are allowed
    }
  }
  return false;
}

function readRawEnv(): { url: string; key: string } {
  const metaEnv =
    typeof import.meta !== "undefined" && import.meta.env
      ? (import.meta.env as Record<string, string | undefined>)
      : {};
  const viteUrl = (metaEnv.VITE_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const viteKey = (
    metaEnv.VITE_SUPABASE_PUBLISHABLE_KEY ??
    metaEnv.VITE_SUPABASE_ANON_KEY ??
    ""
  ).trim();

  const url = viteUrl || (runtimePublicConfigCache?.url ?? "");
  const key = viteKey || (runtimePublicConfigCache?.key ?? "");
  return { url, key };
}

export async function hydrateSupabaseRuntimeConfig(): Promise<void> {
  const current = readRawEnv();
  if (current.url && current.key) return;
  if (typeof window === "undefined" || typeof fetch !== "function") return;

  if (!pendingRuntimeConfigFetch) {
    pendingRuntimeConfigFetch = fetch("/api/public-config")
      .then(async (res) => {
        if (!res.ok) return null;
        const data = (await res.json()) as {
          supabaseUrl?: unknown;
          supabasePublishableKey?: unknown;
        };
        const url =
          typeof data?.supabaseUrl === "string"
            ? data.supabaseUrl.trim().replace(/\/+$/, "")
            : "";
        const key =
          typeof data?.supabasePublishableKey === "string"
            ? data.supabasePublishableKey.trim()
            : "";
        if (!url || !key || isForbiddenServiceRoleKey(key)) return null;
        runtimePublicConfigCache = { url, key };
        return runtimePublicConfigCache;
      })
      .catch(() => null)
      .finally(() => {
        pendingRuntimeConfigFetch = null;
      });
  }

  await pendingRuntimeConfigFetch;
}

export function diagnoseSupabaseConfig(overrideEnv?: {
  url?: string;
  key?: string;
}): SupabaseConfigDiagnostic {
  const fallback = readRawEnv();
  const url = (overrideEnv?.url ?? fallback.url).trim().replace(/\/+$/, "");
  const key = (overrideEnv?.key ?? fallback.key).trim();

  if (!url && !key) {
    return {
      ok: false,
      reason: "missing_env",
      message:
        "Missing environment variables: VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY are not set.",
      hint: "Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to Google AI Studio Secrets.",
    };
  }
  if (!url) {
    return {
      ok: false,
      reason: "missing_env",
      message: "Missing environment variable: VITE_SUPABASE_URL is not set.",
      hint: "Add your Supabase Project API URL (https://<project-ref>.supabase.co) to Secrets.",
    };
  }
  if (!key) {
    return {
      ok: false,
      reason: "missing_env",
      message: "Missing environment variable: VITE_SUPABASE_PUBLISHABLE_KEY is not set.",
      hint: "Add your Supabase Publishable Key (sb_publishable_...) to Secrets.",
    };
  }

  if (isForbiddenServiceRoleKey(key)) {
    return {
      ok: false,
      reason: "forbidden_key",
      message:
        "Supabase secret/service_role keys are forbidden in browser configuration. Use the Publishable Key instead.",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return {
      ok: false,
      reason: "invalid_url",
      message: `Invalid VITE_SUPABASE_URL format ("${url}"). Expected a valid HTTPS Supabase Project API URL.`,
      hint: "Example: https://your-project-ref.supabase.co",
    };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      ok: false,
      reason: "invalid_url",
      message: `Unsupported VITE_SUPABASE_URL protocol ("${parsed.protocol}"). Must be https://.`,
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === "supabase.com" ||
    host === "app.supabase.com" ||
    parsed.pathname.includes("/dashboard/")
  ) {
    return {
      ok: false,
      reason: "invalid_url",
      message:
        "Incorrect Supabase URL: VITE_SUPABASE_URL points to the Supabase Dashboard instead of the Project API URL.",
      hint: "Use https://<project-ref>.supabase.co instead of https://supabase.com/dashboard/project/<project-ref>.",
    };
  }

  return {
    ok: true,
    config: { url, publishableKey: key },
  };
}

export function getSupabaseConfig(): SupabaseEnvConfig | null {
  const diag = diagnoseSupabaseConfig();
  return diag.ok ? diag.config : null;
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig() !== null;
}

export function hasForbiddenSupabaseKeyInEnv(): boolean {
  const { key } = readRawEnv();
  return isForbiddenServiceRoleKey(key);
}

export function formatSupabaseErrorSummary(
  message: string,
  details?: SupabaseErrorDetails | null
): string {
  if (!details) return message;
  const metaParts: string[] = [];
  if (typeof details.status === "number" && details.status > 0) {
    metaParts.push(`HTTP ${details.status}`);
  }
  if (details.code) {
    metaParts.push(`code ${details.code}`);
  }
  const suffixParts: string[] = [];
  if (metaParts.length > 0) {
    suffixParts.push(`(${metaParts.join(", ")})`);
  }
  if (details.hint) {
    suffixParts.push(`Hint: ${details.hint}`);
  } else if (details.details && details.details !== message) {
    suffixParts.push(`Details: ${details.details}`);
  }
  return suffixParts.length > 0 ? `${message} ${suffixParts.join(" — ")}` : message;
}

export function getSupabaseClient(): SupabaseClient | null {
  const config = getSupabaseConfig();
  if (!config) return null;

  const nextKey = `${config.url}::${config.publishableKey}`;
  if (cachedClient && cachedConfigKey === nextKey) {
    return cachedClient;
  }

  cachedClient = createClient(config.url, config.publishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
  cachedConfigKey = nextKey;
  return cachedClient;
}

/**
 * Ensures there is an authenticated Supabase session for browser operations.
 * Preserves any existing user session and falls back to Supabase Anonymous Auth
 * for guest users, deduplicating concurrent sign-in requests so parallel batch
 * uploads share one authenticated user UUID.
 */
export async function ensureSupabaseSession(): Promise<SupabaseAuthResolution> {
  await hydrateSupabaseRuntimeConfig();

  const diag = diagnoseSupabaseConfig();
  if (!diag.ok) {
    return {
      ok: false,
      reason: diag.reason,
      message: diag.hint ? `${diag.message} ${diag.hint}` : diag.message,
      errorDetails: {
        code: diag.reason.toUpperCase(),
        rawMessage: diag.message,
        hint: diag.hint,
      },
    };
  }

  const client = getSupabaseClient();
  if (!client) {
    return {
      ok: false,
      reason: "missing_env",
      message: "Supabase client could not be initialized.",
    };
  }

  if (pendingAuthPromise) {
    return pendingAuthPromise;
  }

  pendingAuthPromise = (async (): Promise<SupabaseAuthResolution> => {
    try {
      const { data: sessionData, error: sessionErr } = await client.auth.getSession();
      if (!sessionErr && sessionData.session?.user && sessionData.session.access_token) {
        const session = sessionData.session;
        return {
          ok: true,
          client,
          config: diag.config,
          userId: session.user.id,
          accessToken: session.access_token,
          isAnonymous: Boolean(session.user.is_anonymous),
        };
      }

      const { data: anonData, error: anonErr } = await client.auth.signInAnonymously();
      if (anonErr || !anonData.session?.user || !anonData.session.access_token) {
        const authErrObj = anonErr as
          | { status?: number; code?: string; message?: string }
          | null;
        const rawMessage =
          authErrObj?.message ||
          "Could not start a Supabase guest session. Ensure Anonymous Sign-Ins are enabled in Supabase Auth.";
        return {
          ok: false,
          reason: "auth_failed",
          message: `Supabase authentication failed: ${rawMessage}`,
          errorDetails: {
            code: authErrObj?.code,
            status: authErrObj?.status,
            rawMessage,
            hint: "Ensure Anonymous Sign-Ins are enabled in Supabase Authentication > Providers.",
          },
        };
      }

      return {
        ok: true,
        client,
        config: diag.config,
        userId: anonData.session.user.id,
        accessToken: anonData.session.access_token,
        isAnonymous: Boolean(anonData.session.user.is_anonymous),
      };
    } catch (err) {
      const rawMessage =
        err instanceof Error
          ? err.message
          : "Supabase authentication is temporarily unavailable.";
      return {
        ok: false,
        reason: "unavailable",
        message: `Supabase authentication error: ${rawMessage}`,
        errorDetails: {
          rawMessage,
        },
      };
    } finally {
      pendingAuthPromise = null;
    }
  })();

  return pendingAuthPromise;
}

export function loadCloudStorageConsent(
  storage: Pick<Storage, "getItem"> | null
): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(STORAGE_CONSENT_KEY) === "true";
  } catch {
    return false;
  }
}

export function saveCloudStorageConsent(
  storage: Pick<Storage, "setItem"> | null,
  enabled: boolean
): void {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_CONSENT_KEY, enabled ? "true" : "false");
  } catch {
    // Ignore storage quota or private mode restrictions
  }
}

export interface SupabaseUserIdentity {
  userId: string;
  email: string | null;
  isAnonymous: boolean;
}

export async function getCurrentSupabaseIdentity(): Promise<{
  configured: boolean;
  user: SupabaseUserIdentity | null;
  error?: string;
}> {
  await hydrateSupabaseRuntimeConfig();
  const diag = diagnoseSupabaseConfig();
  if (!diag.ok) {
    return { configured: false, user: null, error: diag.message };
  }
  const client = getSupabaseClient();
  if (!client) {
    return { configured: false, user: null, error: "Supabase client unavailable." };
  }
  try {
    const { data, error } = await client.auth.getSession();
    if (error) {
      return { configured: true, user: null, error: error.message };
    }
    const user = data.session?.user;
    if (!user) {
      return { configured: true, user: null };
    }
    return {
      configured: true,
      user: {
        userId: user.id,
        email: user.email ?? null,
        isAnonymous: Boolean(user.is_anonymous),
      },
    };
  } catch (err) {
    return {
      configured: true,
      user: null,
      error: err instanceof Error ? err.message : "Failed to inspect Supabase session.",
    };
  }
}

export async function signInSupabaseWithPassword(
  email: string,
  password: string
): Promise<
  | { ok: true; user: SupabaseUserIdentity }
  | { ok: false; message: string }
> {
  await hydrateSupabaseRuntimeConfig();
  const diag = diagnoseSupabaseConfig();
  if (!diag.ok) {
    return { ok: false, message: diag.message };
  }
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, message: "Supabase client is not configured." };
  }
  const cleanEmail = email.trim();
  if (!cleanEmail || !password) {
    return { ok: false, message: "Enter both your email address and password." };
  }
  try {
    const { data, error } = await client.auth.signInWithPassword({
      email: cleanEmail,
      password,
    });
    if (error || !data.user) {
      return {
        ok: false,
        message: error?.message || "Sign-in failed. Verify your email and password.",
      };
    }
    return {
      ok: true,
      user: {
        userId: data.user.id,
        email: data.user.email ?? cleanEmail,
        isAnonymous: Boolean(data.user.is_anonymous),
      },
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Unexpected sign-in error.",
    };
  }
}

export async function signUpSupabaseWithPassword(
  email: string,
  password: string
): Promise<
  | { ok: true; user: SupabaseUserIdentity | null; needsEmailConfirmation: boolean }
  | { ok: false; message: string }
> {
  await hydrateSupabaseRuntimeConfig();
  const diag = diagnoseSupabaseConfig();
  if (!diag.ok) {
    return { ok: false, message: diag.message };
  }
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, message: "Supabase client is not configured." };
  }
  const cleanEmail = email.trim();
  if (!cleanEmail || password.length < 6) {
    return { ok: false, message: "Use a valid email and a password of at least 6 characters." };
  }
  try {
    const { data, error } = await client.auth.signUp({
      email: cleanEmail,
      password,
    });
    if (error) {
      return { ok: false, message: error.message };
    }
    const user = data.user
      ? {
          userId: data.user.id,
          email: data.user.email ?? cleanEmail,
          isAnonymous: Boolean(data.user.is_anonymous),
        }
      : null;
    return {
      ok: true,
      user,
      needsEmailConfirmation: !data.session,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Unexpected sign-up error.",
    };
  }
}

export async function signOutSupabaseSession(): Promise<{ ok: boolean; message?: string }> {
  await hydrateSupabaseRuntimeConfig();
  const client = getSupabaseClient();
  if (!client) return { ok: true };
  try {
    const { error } = await client.auth.signOut();
    if (error) return { ok: false, message: error.message };
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Sign-out failed.",
    };
  }
}

export function subscribeSupabaseAuthState(
  callback: (user: SupabaseUserIdentity | null) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};
  const { data } = client.auth.onAuthStateChange((_event, session) => {
    const u = session?.user;
    callback(
      u
        ? {
            userId: u.id,
            email: u.email ?? null,
            isAnonymous: Boolean(u.is_anonymous),
          }
        : null
    );
  });
  return () => {
    data.subscription.unsubscribe();
  };
}

