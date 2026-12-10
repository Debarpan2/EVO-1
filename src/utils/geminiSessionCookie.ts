import crypto from "crypto";

export const GEMINI_SESSION_COOKIE_NAME = "evo_gemini_session";
export const DEFAULT_GEMINI_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
export const EVO_CLIENT_REQUEST_HEADER = "x-requested-with";
export const EVO_CLIENT_REQUEST_VALUE = "EVO-Client";

export interface GeminiSessionCookiePayload {
  v: 1;
  sid: string;
  slot: number | null;
  fp: string | null;
  projectId: string | null;
  iat: number;
  exp: number;
}

let processFallbackSecret: string | null = null;

/**
 * Resolves the HMAC signing secret for Gemini session cookies.
 * Uses EVO_GEMINI_SESSION_SECRET when configured, or a cryptographically random
 * per-process 256-bit fallback secret (never hardcoded).
 */
export function getGeminiSessionSigningSecret(
  env: Record<string, string | undefined> = process.env
): string {
  const configured = env.EVO_GEMINI_SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  if (!processFallbackSecret) {
    processFallbackSecret = crypto.randomBytes(32).toString("hex");
  }
  return processFallbackSecret;
}

export function createGeminiSessionId(): string {
  return crypto.randomBytes(16).toString("hex");
}

function toBase64Url(input: Buffer | string): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(input: string): Buffer | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const pad = input.length % 4 === 0 ? "" : "=".repeat(4 - (input.length % 4));
  const b64 = input.replace(/-/g, "+").replace(/_/g, "/") + pad;
  try {
    return Buffer.from(b64, "base64");
  } catch {
    return null;
  }
}

function computeHmacSignature(encodedPayload: string, secret: string): Buffer {
  return crypto.createHmac("sha256", secret).update(encodedPayload).digest();
}

/**
 * Signs a non-sensitive Gemini session selection payload using HMAC-SHA256.
 * Never accepts or encodes raw API keys.
 */
export function signGeminiSessionCookie(
  payload: GeminiSessionCookiePayload,
  secret: string
): string {
  const encodedPayload = toBase64Url(JSON.stringify(payload));
  const sig = toBase64Url(computeHmacSignature(encodedPayload, secret));
  return `${encodedPayload}.${sig}`;
}

/**
 * Verifies an HMAC-SHA256 signed Gemini session cookie using timing-safe comparison.
 * Returns null if missing, malformed, tampered, or expired.
 */
export function verifyGeminiSessionCookie(
  token: string | undefined | null,
  secret: string,
  nowMs: number = Date.now()
): GeminiSessionCookiePayload | null {
  if (typeof token !== "string" || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encodedPayload, encodedSig] = parts;
  if (!encodedPayload || !encodedSig) return null;

  const providedSig = fromBase64Url(encodedSig);
  if (!providedSig) return null;

  const expectedSig = computeHmacSignature(encodedPayload, secret);
  if (providedSig.length !== expectedSig.length) return null;
  if (!crypto.timingSafeEqual(providedSig, expectedSig)) return null;

  const decodedBuf = fromBase64Url(encodedPayload);
  if (!decodedBuf) return null;

  try {
    const parsed = JSON.parse(decodedBuf.toString("utf8")) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    if (parsed.v !== 1) return null;
    if (typeof parsed.sid !== "string" || !/^[a-f0-9]{16,64}$/i.test(parsed.sid)) return null;
    if (
      parsed.slot !== null &&
      (typeof parsed.slot !== "number" ||
        !Number.isInteger(parsed.slot) ||
        parsed.slot < 1 ||
        parsed.slot > 5)
    ) {
      return null;
    }
    if (
      parsed.fp !== null &&
      (typeof parsed.fp !== "string" || !/^fp:[a-f0-9]{8,32}$/i.test(parsed.fp))
    ) {
      return null;
    }
    if (
      parsed.projectId !== null &&
      (typeof parsed.projectId !== "string" ||
        parsed.projectId.length === 0 ||
        parsed.projectId.length > 128)
    ) {
      return null;
    }
    if (
      typeof parsed.iat !== "number" ||
      typeof parsed.exp !== "number" ||
      !Number.isFinite(parsed.iat) ||
      !Number.isFinite(parsed.exp)
    ) {
      return null;
    }
    if (parsed.exp <= nowMs) return null;

    return {
      v: 1,
      sid: parsed.sid,
      slot: parsed.slot as number | null,
      fp: parsed.fp as string | null,
      projectId: parsed.projectId as string | null,
      iat: parsed.iat,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader || typeof cookieHeader !== "string") return result;
  const pairs = cookieHeader.split(";");
  for (const rawPair of pairs) {
    const idx = rawPair.indexOf("=");
    if (idx <= 0) continue;
    const key = rawPair.slice(0, idx).trim();
    const val = rawPair.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

export function isSecureRequest(req: {
  secure?: boolean;
  protocol?: string;
  headers?: Record<string, string | string[] | undefined>;
}): boolean {
  if (req.secure) return true;
  if (req.protocol === "https") return true;
  const forwardedProto = req.headers?.["x-forwarded-proto"];
  const protoStr = Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto;
  if (typeof protoStr === "string") {
    const first = protoStr.split(",")[0]?.trim().toLowerCase();
    if (first === "https") return true;
  }
  return false;
}

/**
 * Builds a Set-Cookie header for the signed HTTP-only Gemini session cookie.
 * Uses Secure + SameSite=None + Partitioned over HTTPS/iframes, and HttpOnly + SameSite=Lax
 * on local plain-HTTP development servers so localhost reloads preserve the session.
 */
export function buildSetGeminiSessionCookieHeader(
  token: string,
  options: { secure: boolean; maxAgeSec?: number }
): string {
  const maxAge = Math.max(60, Math.floor(options.maxAgeSec ?? DEFAULT_GEMINI_SESSION_TTL_MS / 1000));
  const parts = [
    `${GEMINI_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    `Max-Age=${maxAge}`,
    "HttpOnly",
  ];
  if (options.secure) {
    parts.push("Secure", "SameSite=None", "Partitioned");
  } else {
    parts.push("SameSite=Lax");
  }
  return parts.join("; ");
}

/**
 * Lightweight CSRF verification for cookie-authenticated POST routes.
 * Accepts same-origin requests or requests explicitly bearing the custom X-Requested-With header.
 */
export function isAllowedSessionOriginRequest(req: {
  headers?: Record<string, string | string[] | undefined>;
}): boolean {
  const headers = req.headers ?? {};
  const customHdr = headers[EVO_CLIENT_REQUEST_HEADER];
  const customVal = Array.isArray(customHdr) ? customHdr[0] : customHdr;
  if (typeof customVal === "string" && customVal.trim() === EVO_CLIENT_REQUEST_VALUE) {
    return true;
  }

  const originHdr = headers.origin;
  const origin = Array.isArray(originHdr) ? originHdr[0] : originHdr;
  if (!origin) {
    // Non-browser / direct server test or same-origin navigation without Origin header
    return true;
  }

  const hostHdr = headers["x-forwarded-host"] ?? headers.host;
  const rawHost = Array.isArray(hostHdr) ? hostHdr[0] : hostHdr;
  const host = typeof rawHost === "string" ? rawHost.split(",")[0]?.trim().toLowerCase() : "";
  if (!host) return false;

  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host.toLowerCase() === host;
  } catch {
    return false;
  }
}
