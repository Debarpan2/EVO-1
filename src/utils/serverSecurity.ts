/**
 * Pure server-side security helpers:
 * - Bounded sliding-window per-IP rate limiter with automatic stale-entry pruning
 *   (prevents unbounded Map memory growth under rotating client IPs).
 * - Strict external HTTP(S) URL validator for grounded third-party links.
 */

export interface SlidingWindowRateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  maxTrackedClients?: number;
}

export class SlidingWindowRateLimiter {
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly maxTrackedClients: number;
  private readonly buckets = new Map<string, number[]>();
  private lastPrunedAt = 0;

  constructor(options: SlidingWindowRateLimiterOptions) {
    this.windowMs = Math.max(1_000, options.windowMs);
    this.maxRequests = Math.max(1, options.maxRequests);
    this.maxTrackedClients = Math.max(64, options.maxTrackedClients ?? 4096);
  }

  public check(clientKey: string, now = Date.now()): boolean {
    if (
      this.buckets.size >= this.maxTrackedClients ||
      now - this.lastPrunedAt >= this.windowMs
    ) {
      this.prune(now);
    }

    const existing = this.buckets.get(clientKey);
    const active = existing
      ? existing.filter((ts) => now - ts < this.windowMs)
      : [];

    if (active.length >= this.maxRequests) {
      this.buckets.set(clientKey, active);
      return false;
    }

    active.push(now);
    // Refresh insertion order so active clients are retained if eviction occurs
    this.buckets.delete(clientKey);
    this.buckets.set(clientKey, active);

    // Hard cap safety net if burst exceeds maxTrackedClients within a single window
    if (this.buckets.size > this.maxTrackedClients) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey !== undefined) {
        this.buckets.delete(oldestKey);
      }
    }

    return true;
  }

  public prune(now = Date.now()): number {
    this.lastPrunedAt = now;
    let removed = 0;
    for (const [key, timestamps] of this.buckets.entries()) {
      const fresh = timestamps.filter((ts) => now - ts < this.windowMs);
      if (fresh.length === 0) {
        this.buckets.delete(key);
        removed += 1;
      } else if (fresh.length !== timestamps.length) {
        this.buckets.set(key, fresh);
      }
    }
    return removed;
  }

  public get trackedClientCount(): number {
    return this.buckets.size;
  }
}

/**
 * Validates that a grounded external URL uses only http: or https: schemes,
 * rejecting javascript:, data:, file:, or malformed URLs.
 */
export function isSafeHttpUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export interface SupabaseAdminVerificationResult {
  ok: boolean;
  status: number;
  error?: string;
}

/**
 * Verifies an incoming `Authorization: Bearer <supabase_jwt>` header on the server
 * by invoking Supabase's existing `public.is_evo_admin()` RPC under the caller's token.
 * Never bypasses auth when Supabase is unconfigured and never requires a service_role key.
 */
export async function verifySupabaseAdminToken(options: {
  authorizationHeader: string | undefined;
  supabaseUrl: string;
  supabasePublishableKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<SupabaseAdminVerificationResult> {
  const {
    authorizationHeader,
    supabaseUrl,
    supabasePublishableKey,
    fetchImpl = fetch,
    timeoutMs = 5_000,
  } = options;

  const cleanUrl = supabaseUrl.trim().replace(/\/+$/, "");
  const cleanKey = supabasePublishableKey.trim();

  if (!cleanUrl || !cleanKey || !isSafeHttpUrl(cleanUrl)) {
    return {
      ok: false,
      status: 503,
      error: "Administrator verification requires Supabase configuration on the server.",
    };
  }

  const rawAuth = typeof authorizationHeader === "string" ? authorizationHeader.trim() : "";
  const match = /^Bearer\s+([A-Za-z0-9._~+/=-]{16,8192})$/i.exec(rawAuth);
  if (!match) {
    return {
      ok: false,
      status: 401,
      error: "Missing or malformed Authorization Bearer token.",
    };
  }

  const token = match[1];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(500, timeoutMs));

  try {
    const response = await fetchImpl(`${cleanUrl}/rest/v1/rpc/is_evo_admin`, {
      method: "POST",
      headers: {
        apikey: cleanKey,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: "{}",
      signal: controller.signal,
    });

    if (response.status === 401) {
      return {
        ok: false,
        status: 401,
        error: "Authentication token is invalid or expired.",
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        status: 403,
        error: "Administrator verification failed.",
      };
    }

    const data: unknown = await response.json();
    if (data === true) {
      return { ok: true, status: 200 };
    }

    return {
      ok: false,
      status: 403,
      error: "Administrator privileges required.",
    };
  } catch {
    return {
      ok: false,
      status: 503,
      error: "Unable to verify administrator privileges right now.",
    };
  } finally {
    clearTimeout(timer);
  }
}

const STRICT_BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;

const SUPPORTED_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
  "image/heif",
  "image/avif",
  "image/bmp",
]);

const ISO_BMFF_IMAGE_BRANDS = new Set([
  "heic",
  "heix",
  "hevc",
  "hevx",
  "heim",
  "heis",
  "mif1",
  "msf1",
  "avif",
  "avis",
]);

export type DetectedImageFormat =
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "image/gif"
  | "image/bmp"
  | "image/heic"
  | "image/avif";

/**
 * Inspects decoded leading header bytes to verify the payload starts with a
 * genuine raster image magic signature (rejecting SVG, HTML, text, JSON, ZIP,
 * PDF, or executable payloads masquerading as image/*).
 */
export function detectImageFormatFromBytes(bytes: Uint8Array): DetectedImageFormat | null {
  if (bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // WEBP: "RIFF" .... "WEBP"
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  // GIF: "GIF87a" or "GIF89a"
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }

  // BMP: "BM"
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return "image/bmp";
  }

  // ISO-BMFF (HEIC / HEIF / AVIF): bytes[4..7] === "ftyp"
  if (
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
    if (ISO_BMFF_IMAGE_BRANDS.has(brand)) {
      return brand.startsWith("avi") ? "image/avif" : "image/heic";
    }
  }

  return null;
}

export type Base64ImageValidationResult =
  | { ok: true; detectedMimeType: DetectedImageFormat; normalizedBase64: string }
  | { ok: false; code: "INVALID_IMAGE" | "UNSUPPORTED_FORMAT" | "PAYLOAD_TOO_LARGE"; error: string };

/**
 * Validates that a client-supplied base64 image string is well-formed Base64,
 * within size bounds, uses an allowed MIME type, and begins with valid raster
 * image magic bytes.
 */
export function validateBase64ImagePayload(
  rawBase64: string,
  declaredMimeType: string,
  maxBase64Chars: number
): Base64ImageValidationResult {
  const cleaned = rawBase64.replace(/\s+/g, "");
  if (!cleaned || cleaned.length < 32) {
    return {
      ok: false,
      code: "INVALID_IMAGE",
      error: "Image payload is empty or too short to be a valid image.",
    };
  }
  if (cleaned.length > maxBase64Chars) {
    return {
      ok: false,
      code: "PAYLOAD_TOO_LARGE",
      error: "Image payload exceeded the maximum allowed size.",
    };
  }
  const normMime = declaredMimeType.toLowerCase().split(";")[0].trim();
  const canonicalDeclared = normMime === "image/jpg" ? "image/jpeg" : normMime;
  if (!SUPPORTED_IMAGE_MIMES.has(canonicalDeclared)) {
    return {
      ok: false,
      code: "UNSUPPORTED_FORMAT",
      error: "Unsupported image format. Please use JPG, PNG, or WEBP.",
    };
  }
  if (cleaned.length % 4 === 1 || !STRICT_BASE64_REGEX.test(cleaned)) {
    return {
      ok: false,
      code: "INVALID_IMAGE",
      error: "Image payload is not valid Base64 data.",
    };
  }

  // Decode only the first 64 base64 chars (~48 bytes) to inspect magic signature cheaply
  const headChars = cleaned.slice(0, Math.min(64, cleaned.length - (cleaned.length % 4)));
  const headerBytes = Buffer.from(headChars, "base64");
  const detectedMimeType = detectImageFormatFromBytes(headerBytes);
  if (!detectedMimeType) {
    return {
      ok: false,
      code: "INVALID_IMAGE",
      error: "Uploaded file header does not match a supported raster image format.",
    };
  }

  return {
    ok: true,
    detectedMimeType,
    normalizedBase64: cleaned,
  };
}

const SAFE_ORT_ASSET_REGEX = /^ort-wasm[a-z0-9._-]*\.(wasm|mjs)$/i;

/**
 * Strictly whitelists onnxruntime-web WASM/MJS asset filenames for same-origin
 * serving from /ort/:filename, preventing any path traversal or arbitrary file reads.
 */
export function isSafeOrtAssetFilename(filename: string): boolean {
  if (!filename || filename.length > 96) return false;
  if (filename.includes("..") || filename.includes("/") || filename.includes("\\") || filename.includes("\0")) {
    return false;
  }
  return SAFE_ORT_ASSET_REGEX.test(filename);
}
