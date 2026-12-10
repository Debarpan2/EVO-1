import crypto from "crypto";
import { GoogleGenAI, type GenerateContentResponse } from "@google/genai";
import {
  INTERACTIVE_MODEL,
  REASONING_MODEL,
  extractErrorStatus,
  extractRetryDelayMs,
  getDefaultTimeoutForModel,
  isDailyQuotaError,
  isTimeoutError,
} from "./geminiFallback.ts";

export const MAX_GEMINI_KEY_SLOTS = 5;

export const GEMINI_KEY_ENV_NAMES = [
  "GEMINI_API_KEY",
  "GEMINI_API_KEY_2",
  "GEMINI_API_KEY_3",
  "GEMINI_API_KEY_4",
  "GEMINI_API_KEY_5",
] as const;

export const GEMINI_PROJECT_ENV_NAMES = [
  "GEMINI_API_KEY_PROJECT_1",
  "GEMINI_API_KEY_PROJECT_2",
  "GEMINI_API_KEY_PROJECT_3",
  "GEMINI_API_KEY_PROJECT_4",
  "GEMINI_API_KEY_PROJECT_5",
] as const;

export const DEFAULT_PROJECT_ID = "project:default";

export type GeminiFeature = "scanner" | "evoguide";

export type GeminiRequestType =
  | "vision_scan"
  | "classify"
  | "analyze_objects"
  | "evoguide_chat"
  | "recycling_centers"
  | "advanced_reasoning";

export type KeySlotHealth =
  | "healthy"
  | "unavailable"
  | "project_misconfigured";

export type GeminiErrorCategory =
  | "credential_invalid"
  | "credential_restricted"
  | "project_config_error"
  | "model_access_error"
  | "quota_rpd"
  | "quota_tpm"
  | "quota_rpm"
  | "invalid_request"
  | "upstream_unavailable"
  | "timeout"
  | "invalid_json"
  | "network_error"
  | "unknown";

export interface ClassifiedGeminiError {
  category: GeminiErrorCategory;
  httpStatus: number;
  code: string;
  sanitizedReason: string;
  retryDelayMs: number | null;
  projectId: string | null;
  quotaMetric: string | null;
  quotaId: string | null;
  shouldFailoverCredential: boolean;
  shouldMarkProjectMisconfigured: boolean;
  shouldPauseDailyQuota: boolean;
  shouldCooldownRateLimit: boolean;
  isRetryableTransient: boolean;
}

export interface GeminiClientLike {
  models: {
    generateContent: (
      params: Parameters<GoogleGenAI["models"]["generateContent"]>[0]
    ) => Promise<GenerateContentResponse>;
  };
}

export interface UsageCounter {
  totalRequests: number;
  succeeded: number;
  failed: number;
  rateLimited429: number;
  transient503: number;
  timeouts: number;
  inFlight: number;
  promptTokens: number;
  candidatesTokens: number;
  totalTokens: number;
  lastRequestAt: string | null;
}

export interface ProjectModelQuotaStatus {
  projectId: string;
  slot?: number;
  model: string;
  status: "ok" | "rate_limited" | "daily_quota_exhausted";
  quotaScope: "rpm" | "tpm" | "rpd" | null;
  cooldownUntil: string | null;
  remainingCooldownMs: number;
  lastQuotaMetric: string | null;
  lastErrorReason: string | null;
}

export type KeyProjectScope = "explicit" | "discovered" | "unverified";

export interface SanitizedKeySlotStatus {
  slot: number;
  envVar: string;
  fingerprint: string;
  projectId: string;
  projectScope: KeyProjectScope;
  health: KeySlotHealth;
  isActive: boolean;
  rpdExhaustedModels: string[];
  quotaResetAt: string | null;
  failureCategory: GeminiErrorCategory | null;
  lastFailureReason: string | null;
  unavailableSince: string | null;
  lastProbeAt: string | null;
  lastProbeOk: boolean | null;
  lastProbeModel: string | null;
  totalRequests: number;
  consecutiveFailures: number;
}

export type GeminiPreflightStatus =
  | "ready"
  | "no_usable_key"
  | "temporarily_unavailable";

export interface SessionSelectionHint {
  sid: string;
  slot: number | null;
  fp: string | null;
  projectId: string | null;
}

export interface SanitizedSessionSelection {
  sessionId: string;
  hasSelection: boolean;
  slot: number | null;
  fingerprint: string | null;
  projectId: string | null;
  health: KeySlotHealth | null;
  probeFresh: boolean;
  lastProbeAt: string | null;
  status: GeminiPreflightStatus | "unchecked";
  message: string;
}

export interface GeminiPreflightResult {
  ok: boolean;
  status: GeminiPreflightStatus;
  message: string;
  switched: boolean;
  fromCache: boolean;
  slot: number | null;
  fingerprint: string | null;
  projectId: string | null;
  modelChecked: string | null;
  checkedAt: string;
  retryAfterMs: number | null;
  probeCount: number;
  quotaExhaustedProjects: string[];
}

export interface BatchLockSnapshot {
  batchId: string;
  sessionId: string;
  slot: number;
  fingerprint: string;
  projectId: string;
  createdAt: number;
  quotaExhaustedRecorded: boolean;
}

export type PublicGeminiKeySlotStatus = "ready" | "quota_paused" | "unavailable";

export interface PublicGeminiKeySlot {
  slot: number;
  status: PublicGeminiKeySlotStatus;
  isActive: boolean;
  quotaResetAt: string | null;
}

export interface ManualKeySelectionResult {
  ok: boolean;
  status: GeminiPreflightStatus;
  code?: "INVALID_SLOT" | "SLOT_NOT_FOUND" | "SLOT_UNAVAILABLE" | "SLOT_QUOTA_PAUSED";
  message: string;
  slot: number | null;
  fingerprint: string | null;
  projectId: string | null;
  checkedAt: string;
  availableSlots: PublicGeminiKeySlot[];
}

export interface IndependentModelAvailability {
  model: string;
  available: boolean;
  status: "available" | "quota_exhausted" | "cooldown" | "not_configured" | "unavailable";
  cooldownUntil: string | null;
  remainingCooldownMs: number;
  healthySlotsCount: number;
  totalSlotsCount: number;
}

export interface IndependentModelsHealth {
  flashLite: IndependentModelAvailability;
  hydrogen: IndependentModelAvailability;
}

export interface SanitizedGeminiManagerStatus {
  configuredKeyCount: number;
  availableKeyCount: number;
  maxSlots: number;
  activeSlot: number | null;
  activeFingerprint: string | null;
  activeProjectId: string | null;
  modelAvailability: IndependentModelsHealth;
  duplicateSlotsSkipped: Array<{ slot: number; envVar: string; duplicateOfSlot: number }>;
  invalidSlotsSkipped: Array<{ slot: number; envVar: string; reason: string }>;
  unavailableCredentials: Array<{
    slot: number;
    envVar: string;
    fingerprint: string;
    projectId: string;
    health: KeySlotHealth;
    reason: string | null;
    since: string | null;
  }>;
  lastFailure: {
    at: string;
    category: GeminiErrorCategory;
    httpStatus: number;
    feature: GeminiFeature;
    requestType: GeminiRequestType;
    model: string;
    slot: number | null;
    projectId: string;
    reason: string;
  } | null;
  slots: SanitizedKeySlotStatus[];
  quotaStatus: ProjectModelQuotaStatus[];
  projectConfigStatus: Array<{
    projectId: string;
    status: "ok" | "misconfigured";
    cooldownUntil: string | null;
    reason: string | null;
  }>;
  capacityProtection: {
    scannerInFlight: number;
    evoguideInFlight: number;
    maxConcurrentScanner: number;
    maxConcurrentEvoGuide: number;
    evoguideDegradedUnderScannerLoad: boolean;
  };
  usage: {
    byProject: Record<string, UsageCounter>;
    byModel: Record<string, UsageCounter>;
    byProjectModel: Record<string, UsageCounter>;
    byFeature: Record<GeminiFeature, UsageCounter>;
    byRequestType: Record<string, UsageCounter>;
  };
}

interface InternalKeySlot {
  slot: number;
  envVar: string;
  rawKey: string;
  fingerprint: string;
  projectId: string;
  explicitProjectId: boolean;
  projectScope: KeyProjectScope;
  health: KeySlotHealth;
  failureCategory: GeminiErrorCategory | null;
  lastFailureReason: string | null;
  unavailableSince: number | null;
  lastProbeAt: number | null;
  lastProbeOk: boolean | null;
  lastProbeModel: string | null;
  lastProbeReason: string | null;
  totalRequests: number;
  consecutiveFailures: number;
}

interface SessionLockRecord {
  sessionId: string;
  slot: number | null;
  fingerprint: string | null;
  projectId: string | null;
  lockedAt: number;
  lastAccessedAt: number;
  lastPreflightAt: number | null;
  lastPreflightStatus: GeminiPreflightStatus | null;
  pendingNextSlot: number | null;
}

interface ProjectModelQuotaEntry {
  status: "rate_limited" | "daily_quota_exhausted";
  scope: "rpm" | "tpm" | "rpd";
  untilMs: number;
  lastQuotaMetric: string | null;
  lastErrorReason: string | null;
}

interface ProjectConfigErrorEntry {
  untilMs: number;
  reason: string;
}

export interface GeminiKeyManagerOptions {
  env?: Record<string, string | undefined>;
  clientFactory?: (
    apiKey: string,
    slot: { slot: number; fingerprint: string; projectId: string }
  ) => GeminiClientLike;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  maxConcurrentScanner?: number;
  maxConcurrentEvoGuide?: number;
  evoguideRpmBudget?: number;
  evoguideRpmBudgetUnderScannerLoad?: number;
  dailyQuotaCooldownCapMs?: number;
  projectConfigCooldownMs?: number;
  healthCacheTtlMs?: number;
  probeTimeoutMs?: number;
  maxTrackedSessions?: number;
  maxTrackedBatches?: number;
  batchLockTtlMs?: number;
  onEvent?: (event: {
    level: "info" | "warn" | "error";
    message: string;
    feature?: GeminiFeature;
    requestType?: GeminiRequestType;
    model?: string;
    slot?: number | null;
    category?: GeminiErrorCategory;
  }) => void;
}

export interface ExecuteWithFallbackOptions<T> {
  feature: GeminiFeature;
  requestType: GeminiRequestType;
  preferredModels?: string[];
  getTimeoutMs?: (model: string) => number;
  parentSignal?: AbortSignal;
  sessionId?: string;
  cookieHint?: SessionSelectionHint | null;
  batchId?: string;
  /** Optional cap on per-model transient retry attempts (e.g. 1 for strict single-attempt Scanner calls). */
  maxTransientAttempts?: number;
  runner: (ctx: {
    ai: GeminiClientLike;
    model: string;
    supportsThinkingLow: boolean;
    abortSignal: AbortSignal;
    slot: number;
    projectId: string;
  }) => Promise<T>;
  hasContent: (result: T) => boolean;
  extractUsage?: (result: T) => {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  } | null;
}

export interface ExecuteWithFallbackOutcome<T> {
  result: T;
  model: string;
  attempts: number;
  slot: number;
  fingerprint: string;
  projectId: string;
  failovers: number;
  slotSwitched: boolean;
}

const PLACEHOLDER_KEY_PATTERNS = [
  /^your[_-]?.*key/i,
  /^my[_-]?.*key/i,
  /^replace[_-]?me/i,
  /^changeme$/i,
  /^placeholder$/i,
  /^todo$/i,
  /^none$/i,
  /^null$/i,
  /^undefined$/i,
  /^test$/i,
  /^example$/i,
  /^x{8,}$/i,
  /^\*{6,}$/,
  /^\.{3,}$/,
];

const MAX_DAILY_QUOTA_COOLDOWN_CAP_MS = 24 * 60 * 60_000;
const MIN_DAILY_QUOTA_COOLDOWN_MS = 60_000;
const DEFAULT_RPM_COOLDOWN_MS = 15_000;
const MAX_RPM_COOLDOWN_MS = 120_000;
const DEFAULT_PROJECT_CONFIG_COOLDOWN_MS = 5 * 60_000;
const DEFAULT_HEALTH_CACHE_TTL_MS = 5 * 60_000;
const DEFAULT_PROBE_TIMEOUT_MS = 6_000;
const DEFAULT_MAX_TRACKED_SESSIONS = 2048;
const DEFAULT_MAX_TRACKED_BATCHES = 512;
const DEFAULT_BATCH_LOCK_TTL_MS = 15 * 60_000;

/**
 * Computes milliseconds remaining until the next 00:00 America/Los_Angeles (Pacific Time),
 * which is when Google Gemini API daily (RPD) quotas reset.
 */
export function computeMsUntilNextPacificMidnight(nowMs: number): number {
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    const parts = formatter.formatToParts(new Date(nowMs));
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const hour = get("hour");
    const minute = get("minute");
    const second = get("second");
    const elapsedTodayMs = ((hour * 60 + minute) * 60 + second) * 1000;
    const remainingMs = 24 * 60 * 60_000 - elapsedTodayMs;
    // Clamp safely between 1 minute and 24 hours (handles DST transitions gracefully)
    return Math.min(MAX_DAILY_QUOTA_COOLDOWN_CAP_MS, Math.max(MIN_DAILY_QUOTA_COOLDOWN_MS, remainingMs));
  } catch {
    return MAX_DAILY_QUOTA_COOLDOWN_CAP_MS;
  }
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)));

function createEmptyUsageCounter(): UsageCounter {
  return {
    totalRequests: 0,
    succeeded: 0,
    failed: 0,
    rateLimited429: 0,
    transient503: 0,
    timeouts: 0,
    inFlight: 0,
    promptTokens: 0,
    candidatesTokens: 0,
    totalTokens: 0,
    lastRequestAt: null,
  };
}

function cloneUsageCounter(counter: UsageCounter): UsageCounter {
  return { ...counter };
}

/**
 * Generates a non-reversible diagnostic fingerprint for an API key.
 * Never reveals any characters of the original secret.
 */
export function computeKeyFingerprint(rawKey: string): string {
  const hash = crypto
    .createHash("sha256")
    .update(`evo-gemini-key-fp-v1:${rawKey}`)
    .digest("hex")
    .slice(0, 12);
  return `fp:${hash}`;
}

/**
 * Validates and normalizes an environment API key string without logging its value.
 */
export function validateConfiguredApiKey(
  rawValue: string | undefined
): { valid: true; normalized: string } | { valid: false; empty: boolean; reason: string } {
  if (typeof rawValue !== "string") {
    return { valid: false, empty: true, reason: "empty" };
  }
  let trimmed = rawValue.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (!trimmed) {
    return { valid: false, empty: true, reason: "empty" };
  }
  if (PLACEHOLDER_KEY_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return { valid: false, empty: false, reason: "placeholder_value" };
  }
  if (trimmed.length < 16 || trimmed.length > 256) {
    return { valid: false, empty: false, reason: "invalid_length" };
  }
  // Reject whitespace, control characters, or non-ASCII bytes
  if (!/^[\x21-\x7E]+$/.test(trimmed)) {
    return { valid: false, empty: false, reason: "invalid_characters" };
  }
  return { valid: true, normalized: trimmed };
}

/**
 * Scrubs any known secret values or Google API key patterns from diagnostic strings.
 */
export function sanitizeDiagnosticText(
  rawText: string,
  knownSecrets: Iterable<string> = []
): string {
  let clean = rawText || "";
  for (const secret of knownSecrets) {
    if (secret && secret.length >= 8 && clean.includes(secret)) {
      clean = clean.split(secret).join("[REDACTED_KEY]");
    }
  }
  clean = clean.replace(/AIza[0-9A-Za-z_-]{16,}/g, "[REDACTED_KEY]");
  clean = clean.replace(/([?&]key=)[^&\s"']+/gi, "$1[REDACTED_KEY]");
  clean = clean.replace(/(x-goog-api-key\s*[:=]\s*)[^\s"',}]+/gi, "$1[REDACTED_KEY]");
  return clean.slice(0, 280);
}

interface ParsedGoogleErrorPayload {
  code?: number;
  status?: string;
  message?: string;
  reasons: string[];
  projectId: string | null;
  quotaMetric: string | null;
  quotaId: string | null;
  retryDelayMs: number | null;
}

function parseDurationToMs(duration: string): number | null {
  const match = /^(\d+(?:\.\d+)?)s$/i.exec(duration.trim());
  if (!match) return null;
  const secs = Number(match[1]);
  if (!Number.isFinite(secs) || secs <= 0) return null;
  return Math.round(secs * 1000);
}

function parseRetryAfterHeader(rawHeader: unknown, nowMs: number): number | null {
  if (typeof rawHeader !== "string" && typeof rawHeader !== "number") return null;
  const str = String(rawHeader).trim();
  if (!str) return null;
  if (/^\d+(?:\.\d+)?$/.test(str)) {
    const secs = Number(str);
    return Number.isFinite(secs) && secs > 0 ? Math.round(secs * 1000) : null;
  }
  const dateMs = Date.parse(str);
  if (Number.isFinite(dateMs) && dateMs > nowMs) {
    return dateMs - nowMs;
  }
  return null;
}

function extractHeaderValue(err: unknown, headerName: string): string | null {
  if (typeof err !== "object" || err === null) return null;
  const rec = err as Record<string, unknown>;
  const candidates = [
    rec.headers,
    (rec.response as Record<string, unknown> | undefined)?.headers,
  ];
  const lowerTarget = headerName.toLowerCase();
  for (const hdrs of candidates) {
    if (!hdrs || typeof hdrs !== "object") continue;
    if ("get" in hdrs && typeof (hdrs as { get?: unknown }).get === "function") {
      const val = (hdrs as { get: (k: string) => string | null }).get(headerName);
      if (val) return val;
    } else {
      for (const [k, v] of Object.entries(hdrs as Record<string, unknown>)) {
        if (k.toLowerCase() === lowerTarget && v != null) {
          return String(v);
        }
      }
    }
  }
  return null;
}

function parseStructuredGoogleError(err: unknown, nowMs: number): ParsedGoogleErrorPayload {
  const result: ParsedGoogleErrorPayload = {
    reasons: [],
    projectId: null,
    quotaMetric: null,
    quotaId: null,
    retryDelayMs: null,
  };

  const retryAfterHeader = extractHeaderValue(err, "retry-after");
  if (retryAfterHeader) {
    result.retryDelayMs = parseRetryAfterHeader(retryAfterHeader, nowMs);
  }

  const objectsToInspect: Record<string, unknown>[] = [];
  if (typeof err === "object" && err !== null) {
    const rec = err as Record<string, unknown>;
    objectsToInspect.push(rec);
    if (rec.error && typeof rec.error === "object") {
      objectsToInspect.push(rec.error as Record<string, unknown>);
    }
    if (rec.response && typeof rec.response === "object") {
      const resp = rec.response as Record<string, unknown>;
      objectsToInspect.push(resp);
      if (resp.error && typeof resp.error === "object") {
        objectsToInspect.push(resp.error as Record<string, unknown>);
      }
    }
    if (typeof rec.message === "string") {
      const firstBrace = rec.message.indexOf("{");
      const lastBrace = rec.message.lastIndexOf("}");
      if (firstBrace >= 0 && lastBrace > firstBrace) {
        try {
          const parsed = JSON.parse(rec.message.slice(firstBrace, lastBrace + 1)) as Record<
            string,
            unknown
          >;
          if (parsed && typeof parsed === "object") {
            objectsToInspect.push(parsed);
            if (parsed.error && typeof parsed.error === "object") {
              objectsToInspect.push(parsed.error as Record<string, unknown>);
            }
          }
        } catch {
          // Ignore non-JSON brace substrings
        }
      }
    }
  }

  for (const obj of objectsToInspect) {
    if (typeof obj.code === "number" && !result.code) {
      result.code = obj.code;
    }
    if (typeof obj.status === "string" && !result.status) {
      result.status = obj.status;
    }
    if (typeof obj.message === "string" && !result.message) {
      result.message = obj.message;
    }
    if (typeof obj.reason === "string") {
      result.reasons.push(obj.reason);
    }
    if (Array.isArray(obj.details)) {
      for (const detail of obj.details) {
        if (!detail || typeof detail !== "object") continue;
        const d = detail as Record<string, unknown>;
        if (typeof d.reason === "string") {
          result.reasons.push(d.reason);
        }
        if (d.metadata && typeof d.metadata === "object") {
          const meta = d.metadata as Record<string, unknown>;
          const consumer =
            typeof meta.consumer === "string"
              ? meta.consumer
              : typeof meta.project === "string"
                ? meta.project
                : typeof meta.projectId === "string"
                  ? meta.projectId
                  : null;
          if (consumer && !result.projectId) {
            const cleaned = consumer.replace(/^projects\//i, "").trim();
            if (cleaned) result.projectId = `project:${cleaned}`;
          }
        }
        if (typeof d.retryDelay === "string" && result.retryDelayMs === null) {
          result.retryDelayMs = parseDurationToMs(d.retryDelay);
        }
        if (Array.isArray(d.violations)) {
          for (const v of d.violations) {
            if (!v || typeof v !== "object") continue;
            const vr = v as Record<string, unknown>;
            if (typeof vr.quotaMetric === "string" && !result.quotaMetric) {
              result.quotaMetric = vr.quotaMetric;
            }
            if (typeof vr.quotaId === "string" && !result.quotaId) {
              result.quotaId = vr.quotaId;
            }
            if (typeof vr.subject === "string" && !result.projectId) {
              const projMatch = /projects\/([a-z0-9._-]+)/i.exec(vr.subject);
              if (projMatch) result.projectId = `project:${projMatch[1]}`;
            }
          }
        }
      }
    }
  }

  const rawMsg =
    typeof err === "object" && err !== null && "message" in err
      ? String((err as { message?: unknown }).message ?? "")
      : String(err ?? "");

  if (result.retryDelayMs === null) {
    result.retryDelayMs = extractRetryDelayMs(err);
  }
  if (!result.projectId) {
    const projectMatch = /projects\/([a-z0-9._-]{3,64})/i.exec(rawMsg);
    if (projectMatch) {
      result.projectId = `project:${projectMatch[1]}`;
    }
  }

  return result;
}

const CREDENTIAL_INVALID_REASONS = new Set([
  "API_KEY_INVALID",
  "API_KEY_EXPIRED",
  "API_KEY_REVOKED",
  "API_KEY_NOT_FOUND",
]);

const CREDENTIAL_RESTRICTED_REASONS = new Set([
  "API_KEY_SERVICE_BLOCKED",
  "API_KEY_HTTP_REFERRER_BLOCKED",
  "API_KEY_IP_ADDRESS_BLOCKED",
  "API_KEY_IOS_APP_RESTRICTED",
  "API_KEY_ANDROID_APP_RESTRICTED",
]);

const PROJECT_CONFIG_REASONS = new Set([
  "SERVICE_DISABLED",
  "API_NOT_ENABLED",
  "BILLING_DISABLED",
  "CONSUMER_SUSPENDED",
  "CONSUMER_INVALID",
  "PROJECT_DENIED",
  "ACCESS_TOKEN_SCOPE_INSUFFICIENT",
]);

/**
 * Classifies any Gemini upstream/network/SDK error into an exact operational category,
 * preserving the actual underlying error reason and distinguishing:
 * - Individual invalid/revoked/restricted credentials (mark unavailable & fail over)
 * - Project-level permission/configuration errors (403; never misclassify as RPD; skip same-project keys)
 * - Model access / not found errors (404; report clearly; never misclassify as RPD or disable key)
 * - 429 RPD daily quotas (pause key until reset & immediately fail over to next distinct eligible key)
 * - 429 RPM/TPM transient rate limits (bounded backoff on same key; never permanently disable key)
 * - 400 malformed requests (NEVER rotate keys or retry)
 * - 503 / network transient errors (bounded retry with backoff + jitter on same key; NEVER rotate keys)
 * - 504 timeouts (never rotate keys)
 */
export function classifyGeminiError(
  err: unknown,
  knownSecrets: Iterable<string> = [],
  nowMs: number = Date.now()
): ClassifiedGeminiError {
  const structured = parseStructuredGoogleError(err, nowMs);
  const rec = (typeof err === "object" && err !== null ? err : {}) as {
    code?: unknown;
    status?: unknown;
    message?: unknown;
  };
  const explicitCode = typeof rec.code === "string" ? rec.code : "";
  const rawMessage =
    typeof rec.message === "string"
      ? rec.message
      : err instanceof Error
        ? err.message
        : String(err ?? "");
  const combinedText = `${rawMessage} ${structured.message ?? ""} ${structured.reasons.join(" ")} ${structured.quotaId ?? ""} ${structured.quotaMetric ?? ""}`;
  const lower = combinedText.toLowerCase();

  let status = structured.code ?? extractErrorStatus(err);
  if (status === 0 && typeof rec.status === "number") {
    status = rec.status;
  }
  if ((lower.includes("unauthenticated") || lower.includes("401")) && status === 0) {
    status = 401;
  }

  // 1. Invalid JSON output from model (not a 400 request validation or key/network failure)
  if (
    explicitCode === "INVALID_JSON" ||
    (status !== 400 &&
      (lower.includes("malformed json") ||
        lower.includes("omitted objects array") ||
        lower.includes("non-json") ||
        lower.includes("returned invalid json")))
  ) {
    return {
      category: "invalid_json",
      httpStatus: 502,
      code: "INVALID_JSON",
      sanitizedReason: "Invalid AI response.",
      retryDelayMs: null,
      projectId: structured.projectId,
      quotaMetric: null,
      quotaId: null,
      shouldFailoverCredential: false,
      shouldMarkProjectMisconfigured: false,
      shouldPauseDailyQuota: false,
      shouldCooldownRateLimit: false,
      isRetryableTransient: false,
    };
  }

  // 2. Timeout / client abort (504)
  if (
    explicitCode === "TIMEOUT" ||
    status === 504 ||
    isTimeoutError(err) ||
    lower.includes("deadline exceeded") ||
    lower.includes("aborted")
  ) {
    return {
      category: "timeout",
      httpStatus: 504,
      code: "TIMEOUT",
      sanitizedReason: "Gemini request timed out.",
      retryDelayMs: null,
      projectId: structured.projectId,
      quotaMetric: null,
      quotaId: null,
      shouldFailoverCredential: false,
      shouldMarkProjectMisconfigured: false,
      shouldPauseDailyQuota: false,
      shouldCooldownRateLimit: false,
      isRetryableTransient: false,
    };
  }

  // 3. Explicit project-level configuration / permission problem (checked BEFORE generic 403)
  const hasProjectConfigReason =
    structured.reasons.some((r) => PROJECT_CONFIG_REASONS.has(r.toUpperCase())) ||
    /service_disabled|api has not been used in project|not been enabled|billing_disabled|billing account|consumer_suspended|project.+disabled|permission denied for project/i.test(
      combinedText
    );
  if (hasProjectConfigReason && (status === 403 || status === 401 || status === 400 || status === 0)) {
    return {
      category: "project_config_error",
      httpStatus: 403,
      code: "PROJECT_CONFIG_ERROR",
      sanitizedReason: sanitizeDiagnosticText(
        structured.message || "Google Cloud project API or billing configuration error.",
        knownSecrets
      ),
      retryDelayMs: null,
      projectId: structured.projectId,
      quotaMetric: null,
      quotaId: null,
      shouldFailoverCredential: false,
      shouldMarkProjectMisconfigured: true,
      shouldPauseDailyQuota: false,
      shouldCooldownRateLimit: false,
      isRetryableTransient: false,
    };
  }

  // 4. Individual credential invalid / revoked / expired (may arrive as HTTP 400, 401, or 403)
  const hasCredentialInvalidReason =
    structured.reasons.some((r) => CREDENTIAL_INVALID_REASONS.has(r.toUpperCase())) ||
    /api_key_invalid|api key not valid|api key expired|api key revoked|invalid api key|expired api key|revoked api key/i.test(
      combinedText
    );
  if (hasCredentialInvalidReason) {
    return {
      category: "credential_invalid",
      httpStatus: status === 401 ? 401 : 403,
      code: "AUTH_ERROR",
      sanitizedReason: "API credential invalid, expired, or revoked.",
      retryDelayMs: null,
      projectId: structured.projectId,
      quotaMetric: null,
      quotaId: null,
      shouldFailoverCredential: true,
      shouldMarkProjectMisconfigured: false,
      shouldPauseDailyQuota: false,
      shouldCooldownRateLimit: false,
      isRetryableTransient: false,
    };
  }

  // 5. Individual credential restriction (referrer/IP/service restriction on a specific key)
  const hasCredentialRestrictedReason =
    structured.reasons.some((r) => CREDENTIAL_RESTRICTED_REASONS.has(r.toUpperCase())) ||
    /api_key_service_blocked|api_key_http_referrer_blocked|api_key_ip_address_blocked|requests from referer|requests from ip|api key.*restricted|key is restricted/i.test(
      combinedText
    );
  if (hasCredentialRestrictedReason) {
    return {
      category: "credential_restricted",
      httpStatus: 403,
      code: "AUTH_ERROR",
      sanitizedReason: "API credential individually restricted for this service or origin.",
      retryDelayMs: null,
      projectId: structured.projectId,
      quotaMetric: null,
      quotaId: null,
      shouldFailoverCredential: true,
      shouldMarkProjectMisconfigured: false,
      shouldPauseDailyQuota: false,
      shouldCooldownRateLimit: false,
      isRetryableTransient: false,
    };
  }

  // 6. Generic 401 Unauthenticated (credential-level) vs Generic 403 Permission Denied (project policy)
  if (status === 401 || lower.includes("unauthenticated") || lower.includes("unauthorized")) {
    return {
      category: "credential_invalid",
      httpStatus: 401,
      code: "AUTH_ERROR",
      sanitizedReason: "API credential authentication failed (HTTP 401).",
      retryDelayMs: null,
      projectId: structured.projectId,
      quotaMetric: null,
      quotaId: null,
      shouldFailoverCredential: true,
      shouldMarkProjectMisconfigured: false,
      shouldPauseDailyQuota: false,
      shouldCooldownRateLimit: false,
      isRetryableTransient: false,
    };
  }

  if (status === 403 || lower.includes("permission_denied")) {
    return {
      category: "project_config_error",
      httpStatus: 403,
      code: "PROJECT_CONFIG_ERROR",
      sanitizedReason: sanitizeDiagnosticText(
        structured.message || "Permission denied by Gemini API project policy (HTTP 403).",
        knownSecrets
      ),
      retryDelayMs: null,
      projectId: structured.projectId,
      quotaMetric: null,
      quotaId: null,
      shouldFailoverCredential: false,
      shouldMarkProjectMisconfigured: true,
      shouldPauseDailyQuota: false,
      shouldCooldownRateLimit: false,
      isRetryableTransient: false,
    };
  }

  // 7. HTTP 429 Quota / Rate Limit (distinguish RPD daily exhaustion vs temporary RPM/TPM)
  if (
    explicitCode === "QUOTA_EXHAUSTED" ||
    explicitCode === "RATE_LIMIT" ||
    status === 429 ||
    lower.includes("resource_exhausted")
  ) {
    const quotaText = `${structured.quotaId ?? ""} ${structured.quotaMetric ?? ""} ${combinedText}`;
    const isTpm =
      /TokensPerMinute|InputTokensPerMinute|OutputTokensPerMinute|tokens per minute|\bTPM\b/i.test(
        quotaText
      );
    const isRpm =
      /RequestsPerMinute|GenerateRequestsPerMinute|requests per minute|\bRPM\b/i.test(quotaText);
    const hasExplicitDailyPattern =
      /PerDay|RequestsPerDay|GenerateRequestsPerDay|TokensPerDay|requests per day|daily quota|daily limit|\bRPD\b|limit:\s*0\b/i.test(
        quotaText
      );
    const hasBillingOrFreeTierQuotaExhaustion =
      /exceeded your current quota/i.test(quotaText) &&
      /plan and billing|billing details|free_tier|free tier/i.test(quotaText);
    const hasLongRetryDelay =
      structured.retryDelayMs !== null && structured.retryDelayMs >= 5 * 60_000;

    const isRpd =
      explicitCode === "QUOTA_EXHAUSTED" ||
      hasExplicitDailyPattern ||
      (!isTpm &&
        !isRpm &&
        (hasBillingOrFreeTierQuotaExhaustion || hasLongRetryDelay || isDailyQuotaError(err)));

    if (isRpd) {
      return {
        category: "quota_rpd",
        httpStatus: 429,
        code: "QUOTA_EXHAUSTED",
        sanitizedReason: "Daily Gemini API quota exhausted (RPD).",
        retryDelayMs: structured.retryDelayMs,
        projectId: structured.projectId,
        quotaMetric: structured.quotaMetric,
        quotaId: structured.quotaId,
        shouldFailoverCredential: false,
        shouldMarkProjectMisconfigured: false,
        shouldPauseDailyQuota: true,
        shouldCooldownRateLimit: false,
        isRetryableTransient: false,
      };
    }

    if (isTpm) {
      return {
        category: "quota_tpm",
        httpStatus: 429,
        code: "RATE_LIMIT",
        sanitizedReason: "Temporary Gemini token-per-minute rate limit reached (TPM).",
        retryDelayMs: structured.retryDelayMs,
        projectId: structured.projectId,
        quotaMetric: structured.quotaMetric,
        quotaId: structured.quotaId,
        shouldFailoverCredential: false,
        shouldMarkProjectMisconfigured: false,
        shouldPauseDailyQuota: false,
        shouldCooldownRateLimit: true,
        isRetryableTransient: true,
      };
    }

    return {
      category: "quota_rpm",
      httpStatus: 429,
      code: "RATE_LIMIT",
      sanitizedReason: "Temporary Gemini request-per-minute rate limit reached (RPM).",
      retryDelayMs: structured.retryDelayMs,
      projectId: structured.projectId,
      quotaMetric: structured.quotaMetric,
      quotaId: structured.quotaId,
      shouldFailoverCredential: false,
      shouldMarkProjectMisconfigured: false,
      shouldPauseDailyQuota: false,
      shouldCooldownRateLimit: true,
      isRetryableTransient: true,
    };
  }

  // 7b. HTTP 404 Model Access / Not Found (report clearly; NEVER treat as RPD quota exhaustion)
  if (
    explicitCode === "MODEL_ACCESS_ERROR" ||
    status === 404 ||
    lower.includes("not_found") ||
    /model.+not found|not supported for generatecontent|does not have access to model/i.test(
      combinedText
    )
  ) {
    return {
      category: "model_access_error",
      httpStatus: 404,
      code: "MODEL_ACCESS_ERROR",
      sanitizedReason: sanitizeDiagnosticText(
        structured.message || "Requested Gemini model is not accessible or not found (HTTP 404).",
        knownSecrets
      ),
      retryDelayMs: null,
      projectId: structured.projectId,
      quotaMetric: null,
      quotaId: null,
      shouldFailoverCredential: false,
      shouldMarkProjectMisconfigured: false,
      shouldPauseDailyQuota: false,
      shouldCooldownRateLimit: false,
      isRetryableTransient: false,
    };
  }

  // 8. HTTP 400 Malformed Request (NEVER rotate keys or retry)
  if (
    explicitCode === "INVALID_REQUEST" ||
    status === 400 ||
    lower.includes("invalid_argument") ||
    lower.includes("bad request")
  ) {
    return {
      category: "invalid_request",
      httpStatus: 400,
      code: "INVALID_REQUEST",
      sanitizedReason: sanitizeDiagnosticText(
        structured.message || "Invalid request parameters sent to Gemini API.",
        knownSecrets
      ),
      retryDelayMs: null,
      projectId: structured.projectId,
      quotaMetric: null,
      quotaId: null,
      shouldFailoverCredential: false,
      shouldMarkProjectMisconfigured: false,
      shouldPauseDailyQuota: false,
      shouldCooldownRateLimit: false,
      isRetryableTransient: false,
    };
  }

  // 9. HTTP 503 / 502 / 500 Transient Upstream Failure (bounded retry; do NOT rotate keys)
  if (
    status === 503 ||
    status === 502 ||
    status === 500 ||
    lower.includes("unavailable") ||
    lower.includes("overloaded") ||
    lower.includes("high demand") ||
    lower.includes("internal")
  ) {
    return {
      category: "upstream_unavailable",
      httpStatus: 503,
      code: "UPSTREAM_UNAVAILABLE",
      sanitizedReason: "Gemini AI service temporarily unavailable (HTTP 503).",
      retryDelayMs: structured.retryDelayMs,
      projectId: structured.projectId,
      quotaMetric: null,
      quotaId: null,
      shouldFailoverCredential: false,
      shouldMarkProjectMisconfigured: false,
      shouldPauseDailyQuota: false,
      shouldCooldownRateLimit: false,
      isRetryableTransient: true,
    };
  }

  // 10. Network errors (bounded retry; do NOT rotate keys)
  if (
    explicitCode === "NETWORK_ERROR" ||
    lower.includes("fetch failed") ||
    lower.includes("failed to fetch") ||
    lower.includes("econnrefused") ||
    lower.includes("econnreset") ||
    lower.includes("enotfound") ||
    lower.includes("etimedout") ||
    lower.includes("eai_again") ||
    lower.includes("epipe") ||
    lower.includes("socket hang up") ||
    lower.includes("network")
  ) {
    return {
      category: "network_error",
      httpStatus: 503,
      code: "NETWORK_ERROR",
      sanitizedReason: "Connection error communicating with Gemini API.",
      retryDelayMs: null,
      projectId: structured.projectId,
      quotaMetric: null,
      quotaId: null,
      shouldFailoverCredential: false,
      shouldMarkProjectMisconfigured: false,
      shouldPauseDailyQuota: false,
      shouldCooldownRateLimit: false,
      isRetryableTransient: true,
    };
  }

  // 11. Fallback unknown error
  return {
    category: "unknown",
    httpStatus: status >= 400 && status <= 599 ? status : 500,
    code: "ANALYSIS_ERROR",
    sanitizedReason: sanitizeDiagnosticText(
      structured.message || rawMessage || "Unexpected Gemini API error.",
      knownSecrets
    ),
    retryDelayMs: structured.retryDelayMs,
    projectId: structured.projectId,
    quotaMetric: structured.quotaMetric,
    quotaId: structured.quotaId,
    shouldFailoverCredential: false,
    shouldMarkProjectMisconfigured: false,
    shouldPauseDailyQuota: false,
    shouldCooldownRateLimit: false,
    isRetryableTransient: false,
  };
}

function runAttemptWithLinkedSignal<T>(
  runner: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parentSignal?: AbortSignal,
  label = "Gemini request"
): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => {
    controller.abort();
  };

  if (parentSignal) {
    if (parentSignal.aborted) {
      const abortErr = new Error("Request cancelled by client.") as Error & {
        code?: string;
        status?: number;
      };
      abortErr.name = "AbortError";
      abortErr.code = "TIMEOUT";
      abortErr.status = 504;
      return Promise.reject(abortErr);
    }
    parentSignal.addEventListener("abort", onParentAbort, { once: true });
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      timedOut = true;
      controller.abort();
      const timeoutErr = new Error(`${label} timed out after ${timeoutMs}ms`) as Error & {
        code?: string;
        status?: number;
      };
      timeoutErr.code = "TIMEOUT";
      timeoutErr.status = 504;
      reject(timeoutErr);
    }, Math.max(1, timeoutMs));

    const cleanup = () => {
      clearTimeout(timer);
      parentSignal?.removeEventListener("abort", onParentAbort);
    };

    Promise.resolve()
      .then(() => runner(controller.signal))
      .then(
        (val) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(val);
        },
        (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          if (timedOut) {
            const timeoutErr = new Error(`${label} timed out after ${timeoutMs}ms`) as Error & {
              code?: string;
              status?: number;
            };
            timeoutErr.code = "TIMEOUT";
            timeoutErr.status = 504;
            reject(timeoutErr);
            return;
          }
          reject(err);
        }
      );
  });
}

function createTaggedError(
  message: string,
  status: number,
  code: string
): Error & { status: number; code: string } {
  const err = new Error(message) as Error & { status: number; code: string };
  err.status = status;
  err.code = code;
  return err;
}

/**
 * Centralized 5-slot Gemini API Key Manager & Project-Aware Quota Engine.
 * Shared by both `/api/vision-scan` (Scanner) and EvoGuide (`/api/chat`, `/api/recycling-centers`, etc.).
 */
export class GeminiKeyManager {
  private readonly envSource: Record<string, string | undefined>;
  private readonly clientFactory: (
    apiKey: string,
    slot: { slot: number; fingerprint: string; projectId: string }
  ) => GeminiClientLike;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly maxConcurrentScanner: number;
  private readonly maxConcurrentEvoGuide: number;
  private readonly evoguideRpmBudget: number;
  private readonly evoguideRpmBudgetUnderScannerLoad: number;
  private readonly dailyQuotaCooldownCapMs: number;
  private readonly explicitDailyQuotaCooldownCapMs: number | null;
  private readonly projectConfigCooldownMs: number;
  private readonly healthCacheTtlMs: number;
  private readonly probeTimeoutMs: number;
  private readonly maxTrackedSessions: number;
  private readonly maxTrackedBatches: number;
  private readonly batchLockTtlMs: number;
  private readonly onEvent?: GeminiKeyManagerOptions["onEvent"];

  private configSignature = "";
  private slots: InternalKeySlot[] = [];
  private activeSlotNumber: number | null = null;
  private duplicateSlotsSkipped: Array<{ slot: number; envVar: string; duplicateOfSlot: number }> = [];
  private invalidSlotsSkipped: Array<{ slot: number; envVar: string; reason: string }> = [];

  private readonly clientCache = new Map<string, GeminiClientLike>();
  private readonly quotaMap = new Map<string, ProjectModelQuotaEntry>();
  private readonly slotQuotaMap = new Map<string, ProjectModelQuotaEntry>();
  private readonly projectConfigErrors = new Map<string, ProjectConfigErrorEntry>();
  private readonly sessionLocks = new Map<string, SessionLockRecord>();
  private readonly batchLocks = new Map<string, BatchLockSnapshot>();
  private readonly inFlightPreflights = new Map<string, Promise<GeminiPreflightResult>>();

  private readonly usageByProject = new Map<string, UsageCounter>();
  private readonly usageByModel = new Map<string, UsageCounter>();
  private readonly usageByProjectModel = new Map<string, UsageCounter>();
  private readonly usageByFeature: Record<GeminiFeature, UsageCounter> = {
    scanner: createEmptyUsageCounter(),
    evoguide: createEmptyUsageCounter(),
  };
  private readonly usageByRequestType = new Map<string, UsageCounter>();
  private readonly evoguideRecentTimestamps: number[] = [];

  private lastFailure: SanitizedGeminiManagerStatus["lastFailure"] = null;

  constructor(options: GeminiKeyManagerOptions = {}) {
    this.envSource = options.env ?? process.env;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? defaultSleep;
    this.random = options.random ?? Math.random;
    this.maxConcurrentScanner = Math.max(1, options.maxConcurrentScanner ?? 6);
    this.maxConcurrentEvoGuide = Math.max(1, options.maxConcurrentEvoGuide ?? 2);
    this.evoguideRpmBudget = Math.max(1, options.evoguideRpmBudget ?? 20);
    this.evoguideRpmBudgetUnderScannerLoad = Math.max(
      1,
      options.evoguideRpmBudgetUnderScannerLoad ?? 6
    );
    this.explicitDailyQuotaCooldownCapMs =
      options.dailyQuotaCooldownCapMs !== undefined
        ? Math.min(MAX_DAILY_QUOTA_COOLDOWN_CAP_MS, Math.max(1_000, options.dailyQuotaCooldownCapMs))
        : null;
    this.dailyQuotaCooldownCapMs =
      this.explicitDailyQuotaCooldownCapMs ?? MAX_DAILY_QUOTA_COOLDOWN_CAP_MS;
    this.projectConfigCooldownMs = Math.max(
      1_000,
      options.projectConfigCooldownMs ?? DEFAULT_PROJECT_CONFIG_COOLDOWN_MS
    );
    this.healthCacheTtlMs = Math.max(
      1_000,
      options.healthCacheTtlMs ?? DEFAULT_HEALTH_CACHE_TTL_MS
    );
    this.probeTimeoutMs = Math.max(
      500,
      options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS
    );
    this.maxTrackedSessions = Math.max(
      16,
      options.maxTrackedSessions ?? DEFAULT_MAX_TRACKED_SESSIONS
    );
    this.maxTrackedBatches = Math.max(
      16,
      options.maxTrackedBatches ?? DEFAULT_MAX_TRACKED_BATCHES
    );
    this.batchLockTtlMs = Math.max(
      10_000,
      options.batchLockTtlMs ?? DEFAULT_BATCH_LOCK_TTL_MS
    );
    this.onEvent = options.onEvent;
    this.clientFactory =
      options.clientFactory ??
      ((apiKey) =>
        new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              "User-Agent": "aistudio-build",
            },
          },
        }));

    this.syncFromEnv();
  }

  private computeEnvSignature(): string {
    const parts: string[] = [];
    for (let i = 0; i < MAX_GEMINI_KEY_SLOTS; i++) {
      const envName = GEMINI_KEY_ENV_NAMES[i];
      const val =
        i === 0
          ? this.envSource.GEMINI_API_KEY ?? this.envSource.GEMINI_API_KEY_1 ?? ""
          : this.envSource[envName] ?? "";
      const projEnvName = GEMINI_PROJECT_ENV_NAMES[i];
      const projVal = this.envSource[projEnvName] ?? this.envSource.GEMINI_PROJECT_ID ?? "";
      const hashedVal = val
        ? crypto.createHash("sha256").update(val).digest("hex").slice(0, 16)
        : "";
      parts.push(`${i}:${hashedVal}:${projVal}`);
    }
    return parts.join("|");
  }

  /**
   * Synchronizes the 5 optional key slots from environment configuration.
   * Preserves slot health if the environment has not changed; cleanly reloads when secrets change.
   */
  public syncFromEnv(force = false): void {
    const sig = this.computeEnvSignature();
    if (!force && sig === this.configSignature) {
      return;
    }

    const previousByFp = new Map<string, InternalKeySlot>();
    for (const s of this.slots) {
      previousByFp.set(s.fingerprint, s);
    }

    const nextSlots: InternalKeySlot[] = [];
    const seenFingerprints = new Map<string, number>();
    const duplicates: Array<{ slot: number; envVar: string; duplicateOfSlot: number }> = [];
    const invalids: Array<{ slot: number; envVar: string; reason: string }> = [];

    const hasExplicitGlobalProject = Boolean(this.envSource.GEMINI_PROJECT_ID?.trim());
    const sharedDefaultProject = this.normalizeProjectId(this.envSource.GEMINI_PROJECT_ID);

    for (let i = 0; i < MAX_GEMINI_KEY_SLOTS; i++) {
      const slotNumber = i + 1;
      const envVar =
        i === 0 && !this.envSource.GEMINI_API_KEY && this.envSource.GEMINI_API_KEY_1
          ? "GEMINI_API_KEY_1"
          : GEMINI_KEY_ENV_NAMES[i];
      const rawVal =
        i === 0
          ? this.envSource.GEMINI_API_KEY ?? this.envSource.GEMINI_API_KEY_1
          : this.envSource[GEMINI_KEY_ENV_NAMES[i]];

      const validation = validateConfiguredApiKey(rawVal);
      if (!validation.valid) {
        if (!validation.empty) {
          invalids.push({ slot: slotNumber, envVar, reason: validation.reason });
          this.onEvent?.({
            level: "warn",
            message: `[GeminiKeyManager] Ignoring ${envVar} (slot ${slotNumber}): ${validation.reason}`,
            slot: slotNumber,
          });
        }
        continue;
      }

      const fingerprint = computeKeyFingerprint(validation.normalized);
      const existingSlot = seenFingerprints.get(fingerprint);
      if (existingSlot !== undefined) {
        duplicates.push({ slot: slotNumber, envVar, duplicateOfSlot: existingSlot });
        this.onEvent?.({
          level: "warn",
          message: `[GeminiKeyManager] Skipping duplicate key in ${envVar} (slot ${slotNumber} matches slot ${existingSlot})`,
          slot: slotNumber,
        });
        continue;
      }
      seenFingerprints.set(fingerprint, slotNumber);

      const prev = !force ? previousByFp.get(fingerprint) : undefined;
      const rawSlotProject = this.envSource[GEMINI_PROJECT_ENV_NAMES[i]];
      const explicitSlotProject = Boolean(rawSlotProject?.trim());
      const isExplicitProject = explicitSlotProject || hasExplicitGlobalProject;
      const projectScope: KeyProjectScope = isExplicitProject
        ? "explicit"
        : prev?.projectScope === "discovered"
          ? "discovered"
          : "unverified";
      const projectId = explicitSlotProject
        ? this.normalizeProjectId(rawSlotProject)
        : hasExplicitGlobalProject
          ? sharedDefaultProject
          : prev && prev.projectScope === "discovered"
            ? prev.projectId
            : DEFAULT_PROJECT_ID;

      nextSlots.push({
        slot: slotNumber,
        envVar,
        rawKey: validation.normalized,
        fingerprint,
        projectId,
        explicitProjectId: isExplicitProject,
        projectScope,
        health: prev ? prev.health : "healthy",
        failureCategory: prev ? prev.failureCategory : null,
        lastFailureReason: prev ? prev.lastFailureReason : null,
        unavailableSince: prev ? prev.unavailableSince : null,
        lastProbeAt: prev ? prev.lastProbeAt : null,
        lastProbeOk: prev ? prev.lastProbeOk : null,
        lastProbeModel: prev ? prev.lastProbeModel : null,
        lastProbeReason: prev ? prev.lastProbeReason : null,
        totalRequests: prev ? prev.totalRequests : 0,
        consecutiveFailures: prev ? prev.consecutiveFailures : 0,
      });
    }

    const activeFps = new Set(nextSlots.map((s) => s.fingerprint));
    for (const fp of Array.from(this.clientCache.keys())) {
      if (!activeFps.has(fp)) {
        this.clientCache.delete(fp);
      }
    }

    if (this.configSignature !== "" && sig !== this.configSignature) {
      this.quotaMap.clear();
      this.slotQuotaMap.clear();
      this.projectConfigErrors.clear();
      this.batchLocks.clear();
      for (const [sid, rec] of Array.from(this.sessionLocks.entries())) {
        if (rec.fingerprint && !activeFps.has(rec.fingerprint)) {
          this.sessionLocks.delete(sid);
        }
      }
    }

    this.slots = nextSlots;
    this.duplicateSlotsSkipped = duplicates;
    this.invalidSlotsSkipped = invalids;
    this.configSignature = sig;

    const currentActive = this.slots.find(
      (s) => s.slot === this.activeSlotNumber && s.health === "healthy"
    );
    if (!currentActive) {
      const firstHealthy = this.slots.find((s) => s.health === "healthy");
      this.activeSlotNumber = firstHealthy ? firstHealthy.slot : this.slots[0]?.slot ?? null;
    }
  }

  private normalizeProjectId(raw: string | undefined): string {
    const cleaned = (raw ?? "").trim().replace(/^projects\//i, "");
    if (!cleaned) return DEFAULT_PROJECT_ID;
    return cleaned.startsWith("project:") ? cleaned : `project:${cleaned}`;
  }

  private getKnownSecrets(): string[] {
    return this.slots.map((s) => s.rawKey);
  }

  public isConfigured(): boolean {
    this.syncFromEnv();
    return this.slots.length > 0;
  }

  public getConfiguredKeyCount(): number {
    this.syncFromEnv();
    return this.slots.length;
  }

  private getOrCreateClient(slot: InternalKeySlot): GeminiClientLike {
    const cached = this.clientCache.get(slot.fingerprint);
    if (cached) return cached;
    const client = this.clientFactory(slot.rawKey, {
      slot: slot.slot,
      fingerprint: slot.fingerprint,
      projectId: slot.projectId,
    });
    this.clientCache.set(slot.fingerprint, client);
    return client;
  }

  private getQuotaKey(projectId: string, model: string): string {
    return `${projectId}::${model}`;
  }

  private getSlotQuotaKey(fingerprint: string, model: string): string {
    return `${fingerprint}::${model}`;
  }

  private computeDailyQuotaCooldownMs(providerRetryDelayMs: number | null): number {
    if (this.explicitDailyQuotaCooldownCapMs !== null) {
      return Math.min(
        providerRetryDelayMs ?? this.explicitDailyQuotaCooldownCapMs,
        this.explicitDailyQuotaCooldownCapMs
      );
    }
    if (providerRetryDelayMs !== null && providerRetryDelayMs >= 5 * 60_000) {
      return Math.min(providerRetryDelayMs, MAX_DAILY_QUOTA_COOLDOWN_CAP_MS);
    }
    return computeMsUntilNextPacificMidnight(this.now());
  }

  private getActiveQuotaEntry(projectId: string, model: string): ProjectModelQuotaEntry | null {
    const key = this.getQuotaKey(projectId, model);
    const entry = this.quotaMap.get(key);
    if (!entry) return null;
    if (entry.untilMs <= this.now()) {
      this.quotaMap.delete(key);
      return null;
    }
    return entry;
  }

  private getActiveSlotOnlyQuotaEntry(
    fingerprint: string,
    model: string
  ): ProjectModelQuotaEntry | null {
    const key = this.getSlotQuotaKey(fingerprint, model);
    const entry = this.slotQuotaMap.get(key);
    if (!entry) return null;
    if (entry.untilMs <= this.now()) {
      this.slotQuotaMap.delete(key);
      return null;
    }
    return entry;
  }

  /**
   * Returns active quota entry for a specific key slot + model, consulting both
   * per-key tracking and (when the slot belongs to an explicit or discovered Google Cloud
   * project) verified project-level tracking. Automatically clears expired entries.
   */
  private getActiveQuotaForSlotModel(
    slot: InternalKeySlot,
    model: string
  ): ProjectModelQuotaEntry | null {
    const slotEntry = this.getActiveSlotOnlyQuotaEntry(slot.fingerprint, model);
    const projEntry =
      slot.projectScope !== "unverified"
        ? this.getActiveQuotaEntry(slot.projectId, model)
        : null;

    if (!slotEntry) return projEntry;
    if (!projEntry) return slotEntry;
    if (slotEntry.status === "daily_quota_exhausted" && projEntry.status !== "daily_quota_exhausted") {
      return slotEntry;
    }
    if (projEntry.status === "daily_quota_exhausted" && slotEntry.status !== "daily_quota_exhausted") {
      return projEntry;
    }
    return slotEntry.untilMs >= projEntry.untilMs ? slotEntry : projEntry;
  }

  /**
   * Idempotently records quota exhaustion or temporary RPM/TPM cooldown for a slot + model.
   * For verified (explicit or discovered) projects, also records project-level quota so
   * other keys known to share that exact Google Cloud project are immediately skipped.
   */
  private recordQuotaForSlotModel(
    slot: InternalKeySlot,
    model: string,
    entry: ProjectModelQuotaEntry
  ): void {
    const slotKey = this.getSlotQuotaKey(slot.fingerprint, model);
    const existingSlot = this.getActiveSlotOnlyQuotaEntry(slot.fingerprint, model);
    if (
      !(
        existingSlot &&
        existingSlot.status === "daily_quota_exhausted" &&
        (entry.status !== "daily_quota_exhausted" || existingSlot.untilMs >= entry.untilMs)
      )
    ) {
      this.slotQuotaMap.set(slotKey, entry);
    }

    if (slot.projectScope !== "unverified") {
      const projKey = this.getQuotaKey(slot.projectId, model);
      const existingProj = this.getActiveQuotaEntry(slot.projectId, model);
      if (
        !(
          existingProj &&
          existingProj.status === "daily_quota_exhausted" &&
          (entry.status !== "daily_quota_exhausted" || existingProj.untilMs >= entry.untilMs)
        )
      ) {
        this.quotaMap.set(projKey, entry);
      }
    }
  }

  private isSlotDailyQuotaExhaustedForModel(slot: InternalKeySlot, model: string): boolean {
    const q = this.getActiveQuotaForSlotModel(slot, model);
    return q?.status === "daily_quota_exhausted";
  }

  private getActiveProjectConfigError(projectId: string): ProjectConfigErrorEntry | null {
    const entry = this.projectConfigErrors.get(projectId);
    if (!entry) return null;
    if (entry.untilMs <= this.now()) {
      this.projectConfigErrors.delete(projectId);
      for (const s of this.slots) {
        if (s.projectId === projectId && s.health === "project_misconfigured") {
          s.health = "healthy";
          s.failureCategory = null;
          s.lastFailureReason = null;
          s.unavailableSince = null;
        }
      }
      return null;
    }
    return entry;
  }

  private getActiveConfigErrorForSlot(slot: InternalKeySlot): ProjectConfigErrorEntry | null {
    if (slot.projectScope !== "unverified") {
      return this.getActiveProjectConfigError(slot.projectId);
    }
    const perSlotKey = `slot:${slot.fingerprint}`;
    const entry = this.projectConfigErrors.get(perSlotKey);
    if (!entry) return null;
    if (entry.untilMs <= this.now()) {
      this.projectConfigErrors.delete(perSlotKey);
      if (slot.health === "project_misconfigured") {
        slot.health = "healthy";
        slot.failureCategory = null;
        slot.lastFailureReason = null;
        slot.unavailableSince = null;
      }
      return null;
    }
    return entry;
  }

  private getOrCreateCounter(map: Map<string, UsageCounter>, key: string): UsageCounter {
    let counter = map.get(key);
    if (!counter) {
      counter = createEmptyUsageCounter();
      map.set(key, counter);
    }
    return counter;
  }

  private startUsageTracking(
    projectId: string,
    model: string,
    feature: GeminiFeature,
    requestType: GeminiRequestType
  ): () => void {
    const nowIso = new Date(this.now()).toISOString();
    const counters = [
      this.getOrCreateCounter(this.usageByProject, projectId),
      this.getOrCreateCounter(this.usageByModel, model),
      this.getOrCreateCounter(this.usageByProjectModel, this.getQuotaKey(projectId, model)),
      this.usageByFeature[feature],
      this.getOrCreateCounter(this.usageByRequestType, requestType),
    ];

    for (const c of counters) {
      c.totalRequests += 1;
      c.inFlight += 1;
      c.lastRequestAt = nowIso;
    }

    let released = false;
    return () => {
      if (released) return;
      released = true;
      for (const c of counters) {
        c.inFlight = Math.max(0, c.inFlight - 1);
      }
    };
  }

  private recordUsageOutcome(
    projectId: string,
    model: string,
    feature: GeminiFeature,
    requestType: GeminiRequestType,
    outcome: {
      ok: boolean;
      category?: GeminiErrorCategory;
      tokens?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      } | null;
    }
  ): void {
    const counters = [
      this.getOrCreateCounter(this.usageByProject, projectId),
      this.getOrCreateCounter(this.usageByModel, model),
      this.getOrCreateCounter(this.usageByProjectModel, this.getQuotaKey(projectId, model)),
      this.usageByFeature[feature],
      this.getOrCreateCounter(this.usageByRequestType, requestType),
    ];

    for (const c of counters) {
      if (outcome.ok) {
        c.succeeded += 1;
      } else {
        c.failed += 1;
        if (
          outcome.category === "quota_rpm" ||
          outcome.category === "quota_tpm" ||
          outcome.category === "quota_rpd"
        ) {
          c.rateLimited429 += 1;
        } else if (outcome.category === "upstream_unavailable") {
          c.transient503 += 1;
        } else if (outcome.category === "timeout") {
          c.timeouts += 1;
        }
      }
      if (outcome.tokens) {
        if (typeof outcome.tokens.promptTokenCount === "number") {
          c.promptTokens += outcome.tokens.promptTokenCount;
        }
        if (typeof outcome.tokens.candidatesTokenCount === "number") {
          c.candidatesTokens += outcome.tokens.candidatesTokenCount;
        }
        if (typeof outcome.tokens.totalTokenCount === "number") {
          c.totalTokens += outcome.tokens.totalTokenCount;
        }
      }
    }
  }

  /**
   * Returns true ONLY when two slots are verified or explicitly configured to belong
   * to genuinely different Google Cloud projects.
   */
  public isKnownDistinctProject(slotA: InternalKeySlot, slotB: InternalKeySlot): boolean {
    if (slotA.projectScope === "unverified" || slotB.projectScope === "unverified") {
      return false;
    }
    return slotA.projectId !== slotB.projectId;
  }

  /**
   * Returns true ONLY when two slots are explicitly configured OR proven via Google
   * API error metadata to belong to the exact same Google Cloud project.
   * Untagged keys without a shared GEMINI_PROJECT_ID are treated as independent
   * failover candidates until proven otherwise.
   */
  public areSlotsKnownSameProject(slotA: InternalKeySlot, slotB: InternalKeySlot): boolean {
    if (slotA.slot === slotB.slot) return true;
    if (slotA.projectScope === "unverified" || slotB.projectScope === "unverified") {
      return false;
    }
    return slotA.projectId === slotB.projectId;
  }

  private isSlotProbeFresh(slot: InternalKeySlot): boolean {
    if (slot.health !== "healthy") return false;
    if (this.getActiveConfigErrorForSlot(slot)) return false;
    if (slot.lastProbeOk !== true || slot.lastProbeAt === null) return false;
    return this.now() - slot.lastProbeAt < this.healthCacheTtlMs;
  }

  private isSlotQuotaBlockedForAllModels(slot: InternalKeySlot, models: readonly string[]): boolean {
    if (models.length === 0) return false;
    return models.every((m) => this.getActiveQuotaForSlotModel(slot, m) !== null);
  }

  private isSlotDailyQuotaExhaustedForAllModels(
    slot: InternalKeySlot,
    models: readonly string[]
  ): boolean {
    if (models.length === 0) return false;
    return models.every((m) => this.isSlotDailyQuotaExhaustedForModel(slot, m));
  }

  private findSlotByNumber(slotNum: number | null): InternalKeySlot | null {
    if (slotNum === null) return null;
    return this.slots.find((s) => s.slot === slotNum) ?? null;
  }

  /**
   * Finds the next eligible healthy slot for failover, skipping any slot in `excludedSlots`,
   * any slot with an active config error, any slot known to share `fromSlot`'s verified
   * Google Cloud project, and any slot whose daily quota is exhausted for `targetModels`.
   * Prefers slots without temporary RPM/TPM cooldown over cooling slots.
   */
  private findEligibleFailoverSlot(
    fromSlot: InternalKeySlot | null,
    excludedSlots: Set<number>,
    targetModels: readonly string[]
  ): InternalKeySlot | null {
    let coolingFallback: InternalKeySlot | null = null;
    for (const candidate of this.slots) {
      if (excludedSlots.has(candidate.slot)) continue;
      if (candidate.health !== "healthy") continue;
      if (this.getActiveConfigErrorForSlot(candidate)) continue;
      if (fromSlot && this.areSlotsKnownSameProject(fromSlot, candidate)) continue;
      if (
        targetModels.length > 0 &&
        this.isSlotDailyQuotaExhaustedForAllModels(candidate, targetModels)
      ) {
        continue;
      }
      if (targetModels.length > 0 && this.isSlotQuotaBlockedForAllModels(candidate, targetModels)) {
        if (!coolingFallback) coolingFallback = candidate;
        continue;
      }
      return candidate;
    }
    return coolingFallback;
  }

  private getOrHydrateSessionLock(
    sessionId: string | undefined,
    cookieHint?: SessionSelectionHint | null
  ): SessionLockRecord | null {
    if (!sessionId) return null;
    const nowMs = this.now();
    const existing = this.sessionLocks.get(sessionId);
    if (existing) {
      existing.lastAccessedAt = nowMs;
      // Refresh LRU ordering
      this.sessionLocks.delete(sessionId);
      this.sessionLocks.set(sessionId, existing);
      return existing;
    }

    // Hydrate from verified signed cookie if matching configured slot & fingerprint
    if (cookieHint && cookieHint.sid === sessionId && cookieHint.slot !== null && cookieHint.fp) {
      const matched = this.slots.find(
        (s) => s.slot === cookieHint.slot && s.fingerprint === cookieHint.fp
      );
      if (matched) {
        const hydrated: SessionLockRecord = {
          sessionId,
          slot: matched.slot,
          fingerprint: matched.fingerprint,
          projectId: matched.projectId,
          lockedAt: nowMs,
          lastAccessedAt: nowMs,
          lastPreflightAt: matched.lastProbeAt,
          lastPreflightStatus: matched.lastProbeOk ? "ready" : null,
          pendingNextSlot: null,
        };
        this.setSessionLock(sessionId, hydrated);
        return hydrated;
      }
    }

    return null;
  }

  private setSessionLock(sessionId: string, record: SessionLockRecord): void {
    if (this.sessionLocks.has(sessionId)) {
      this.sessionLocks.delete(sessionId);
    } else if (this.sessionLocks.size >= this.maxTrackedSessions) {
      const oldestKey = this.sessionLocks.keys().next().value;
      if (oldestKey) this.sessionLocks.delete(oldestKey);
    }
    this.sessionLocks.set(sessionId, record);
  }

  private lockSlotForSession(
    sessionId: string | undefined,
    slot: InternalKeySlot,
    preflightStatus?: GeminiPreflightStatus
  ): SessionLockRecord | null {
    const nowMs = this.now();
    if (!sessionId) {
      this.activeSlotNumber = slot.slot;
      return null;
    }
    const existing = this.sessionLocks.get(sessionId);
    const updated: SessionLockRecord = {
      sessionId,
      slot: slot.slot,
      fingerprint: slot.fingerprint,
      projectId: slot.projectId,
      lockedAt: existing && existing.slot === slot.slot ? existing.lockedAt : nowMs,
      lastAccessedAt: nowMs,
      lastPreflightAt: preflightStatus ? nowMs : existing?.lastPreflightAt ?? null,
      lastPreflightStatus: preflightStatus ?? existing?.lastPreflightStatus ?? null,
      pendingNextSlot: null,
    };
    this.setSessionLock(sessionId, updated);
    if (this.activeSlotNumber === null) {
      this.activeSlotNumber = slot.slot;
    }
    return updated;
  }

  private pruneExpiredBatchLocks(): void {
    const nowMs = this.now();
    for (const [id, lock] of Array.from(this.batchLocks.entries())) {
      if (nowMs - lock.createdAt > this.batchLockTtlMs) {
        this.batchLocks.delete(id);
      }
    }
  }

  /**
   * Read-only inspection of the current session's locked credential state.
   * Never triggers an upstream probe and never returns raw API keys.
   */
  public getSessionSelection(
    sessionId: string,
    cookieHint?: SessionSelectionHint | null
  ): SanitizedSessionSelection {
    this.syncFromEnv();
    if (this.slots.length === 0) {
      return {
        sessionId,
        hasSelection: false,
        slot: null,
        fingerprint: null,
        projectId: null,
        health: null,
        probeFresh: false,
        lastProbeAt: null,
        status: "no_usable_key",
        message: "No usable Gemini credential available.",
      };
    }

    const lock = this.getOrHydrateSessionLock(sessionId, cookieHint);
    const effectiveSlotNum = lock?.pendingNextSlot ?? lock?.slot ?? null;
    const slot = this.findSlotByNumber(effectiveSlotNum);
    if (!slot) {
      return {
        sessionId,
        hasSelection: false,
        slot: null,
        fingerprint: null,
        projectId: null,
        health: null,
        probeFresh: false,
        lastProbeAt: null,
        status: "unchecked",
        message: "Checking Gemini connection...",
      };
    }

    const probeFresh = this.isSlotProbeFresh(slot);
    const blocked = this.isSlotQuotaBlockedForAllModels(slot, [
      INTERACTIVE_MODEL,
      REASONING_MODEL,
    ]);
    const ready =
      slot.health === "healthy" &&
      !this.getActiveConfigErrorForSlot(slot) &&
      !blocked &&
      probeFresh;

    return {
      sessionId,
      hasSelection: true,
      slot: slot.slot,
      fingerprint: slot.fingerprint,
      projectId: slot.projectId,
      health: slot.health,
      probeFresh,
      lastProbeAt: slot.lastProbeAt ? new Date(slot.lastProbeAt).toISOString() : null,
      status: ready ? "ready" : lock?.lastPreflightStatus ?? "unchecked",
      message: ready
        ? "Gemini connection ready."
        : lock?.lastPreflightStatus === "temporarily_unavailable"
          ? "Gemini service temporarily unavailable."
          : lock?.lastPreflightStatus === "no_usable_key"
            ? "No usable Gemini credential available."
            : "Checking Gemini connection...",
    };
  }

  /**
   * Non-generation active-key selection for Scanner startup and credential verification.
   * Reuses persistent key-manager health, quota, and project state without issuing any
   * upstream Gemini generateContent request (0 generation requests, 0 tokens).
   */
  public selectActiveKeyWithoutGeneration(options: {
    sessionId: string;
    cookieHint?: SessionSelectionHint | null;
    preferredModels?: string[];
  }): GeminiPreflightResult {
    this.syncFromEnv();
    const {
      sessionId,
      cookieHint,
      preferredModels = [INTERACTIVE_MODEL],
    } = options;
    const nowIso = new Date(this.now()).toISOString();

    if (this.slots.length === 0) {
      return {
        ok: false,
        status: "no_usable_key",
        message: "No usable Gemini credential available.",
        switched: false,
        fromCache: true,
        slot: null,
        fingerprint: null,
        projectId: null,
        modelChecked: null,
        checkedAt: nowIso,
        retryAfterMs: null,
        probeCount: 0,
        quotaExhaustedProjects: [],
      };
    }

    for (const projectId of Array.from(this.projectConfigErrors.keys())) {
      this.getActiveProjectConfigError(projectId);
    }

    const existingSession = this.getOrHydrateSessionLock(sessionId, cookieHint);
    const previousSlotNumber = existingSession?.slot ?? null;
    const preferredSlotNumber =
      existingSession?.pendingNextSlot ?? existingSession?.slot ?? this.activeSlotNumber ?? null;
    const preferredSlot = this.findSlotByNumber(preferredSlotNumber);

    const orderedCandidates: InternalKeySlot[] = [];
    if (preferredSlot) {
      orderedCandidates.push(preferredSlot);
    }
    for (const s of this.slots) {
      if (!preferredSlot || s.slot !== preferredSlot.slot) {
        orderedCandidates.push(s);
      }
    }

    const blockedSlots: InternalKeySlot[] = [];
    const blockedProjectIds = new Set<string>();
    let failedEarlierSlot = false;
    let minRetryAfterMs: number | null = null;

    for (const slot of orderedCandidates) {
      if (slot.health !== "healthy") {
        failedEarlierSlot = true;
        continue;
      }

      if (this.getActiveConfigErrorForSlot(slot)) {
        blockedSlots.push(slot);
        blockedProjectIds.add(slot.projectId);
        failedEarlierSlot = true;
        continue;
      }

      let blockedByKnownSameProject = false;
      for (const blockedSlot of blockedSlots) {
        if (this.areSlotsKnownSameProject(blockedSlot, slot)) {
          blockedByKnownSameProject = true;
          break;
        }
      }
      if (blockedByKnownSameProject) {
        continue;
      }

      const unblockedModels = preferredModels.filter(
        (m) => !this.getActiveQuotaForSlotModel(slot, m)
      );
      if (unblockedModels.length === 0) {
        for (const m of preferredModels) {
          const entry = this.getActiveQuotaForSlotModel(slot, m);
          if (entry) {
            const rem = Math.max(0, entry.untilMs - this.now());
            minRetryAfterMs = minRetryAfterMs === null ? rem : Math.min(minRetryAfterMs, rem);
          }
        }
        blockedSlots.push(slot);
        blockedProjectIds.add(slot.projectId);
        failedEarlierSlot = true;
        continue;
      }

      const switched =
        (previousSlotNumber !== null && previousSlotNumber !== slot.slot) || failedEarlierSlot;
      this.activeSlotNumber = slot.slot;
      this.lockSlotForSession(sessionId, slot, "ready");
      return {
        ok: true,
        status: "ready",
        message: "Gemini connection ready.",
        switched,
        fromCache: true,
        slot: slot.slot,
        fingerprint: slot.fingerprint,
        projectId: slot.projectId,
        modelChecked: unblockedModels[0] ?? INTERACTIVE_MODEL,
        checkedAt: slot.lastProbeAt ? new Date(slot.lastProbeAt).toISOString() : nowIso,
        retryAfterMs: null,
        probeCount: 0,
        quotaExhaustedProjects: Array.from(blockedProjectIds),
      };
    }

    const anyRateLimitedOnly = blockedSlots.length > 0 && minRetryAfterMs !== null;
    const status: GeminiPreflightStatus = anyRateLimitedOnly
      ? "temporarily_unavailable"
      : "no_usable_key";
    const message =
      status === "temporarily_unavailable"
        ? "Gemini service temporarily unavailable."
        : "No usable Gemini credential available.";

    if (existingSession) {
      existingSession.lastPreflightAt = this.now();
      existingSession.lastPreflightStatus = status;
    }

    return {
      ok: false,
      status,
      message,
      switched: false,
      fromCache: true,
      slot: null,
      fingerprint: null,
      projectId: null,
      modelChecked: null,
      checkedAt: nowIso,
      retryAfterMs: minRetryAfterMs,
      probeCount: 0,
      quotaExhaustedProjects: Array.from(blockedProjectIds),
    };
  }

  /**
   * Returns a strictly non-sensitive list of configured Gemini API key slots and
   * their current availability for UI display and manual switching.
   * Never exposes raw API keys, prefixes, environment variable names, or project IDs.
   */
  public getPublicKeySlots(options?: {
    sessionId?: string;
    cookieHint?: SessionSelectionHint | null;
    preferredModels?: string[];
  }): PublicGeminiKeySlot[] {
    this.syncFromEnv();
    const preferredModels =
      options?.preferredModels && options.preferredModels.length > 0
        ? options.preferredModels
        : [INTERACTIVE_MODEL];
    const existingSession = options?.sessionId
      ? this.getOrHydrateSessionLock(options.sessionId, options.cookieHint)
      : null;
    const currentActiveSlot = existingSession?.slot ?? this.activeSlotNumber;

    return this.slots.map((slot) => {
      let status: PublicGeminiKeySlotStatus = "ready";
      let quotaResetAt: string | null = null;

      if (slot.health !== "healthy" || this.getActiveConfigErrorForSlot(slot)) {
        status = "unavailable";
      } else {
        const activeQuotas = preferredModels
          .map((m) => this.getActiveQuotaForSlotModel(slot, m))
          .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

        if (activeQuotas.length === preferredModels.length) {
          status = "quota_paused";
          const earliestUntilMs = activeQuotas.reduce(
            (min, entry) => Math.min(min, entry.untilMs),
            activeQuotas[0].untilMs
          );
          quotaResetAt = new Date(earliestUntilMs).toISOString();
        }
      }

      return {
        slot: slot.slot,
        status,
        isActive: currentActiveSlot === slot.slot,
        quotaResetAt,
      };
    });
  }

  /**
   * Manually selects a configured Gemini API key slot for the active user session
   * without triggering any upstream generation request (0 tokens, 0 quota consumed).
   * Preserves automatic failover if the chosen key later reaches its daily quota limit.
   */
  public selectKeySlotManually(options: {
    sessionId: string;
    slot: number;
    cookieHint?: SessionSelectionHint | null;
    preferredModels?: string[];
  }): ManualKeySelectionResult {
    this.syncFromEnv();
    const {
      sessionId,
      slot: requestedSlot,
      cookieHint,
      preferredModels = [INTERACTIVE_MODEL],
    } = options;
    const nowIso = new Date(this.now()).toISOString();

    const existingSession = this.getOrHydrateSessionLock(sessionId, cookieHint);
    const currentSlotObj = this.findSlotByNumber(existingSession?.slot ?? this.activeSlotNumber);

    if (
      typeof requestedSlot !== "number" ||
      !Number.isInteger(requestedSlot) ||
      requestedSlot < 1 ||
      requestedSlot > MAX_GEMINI_KEY_SLOTS
    ) {
      return {
        ok: false,
        status: currentSlotObj ? "ready" : "no_usable_key",
        code: "INVALID_SLOT",
        message: "Please choose a valid API key slot.",
        slot: currentSlotObj?.slot ?? null,
        fingerprint: currentSlotObj?.fingerprint ?? null,
        projectId: currentSlotObj?.projectId ?? null,
        checkedAt: nowIso,
        availableSlots: this.getPublicKeySlots({ sessionId, cookieHint, preferredModels }),
      };
    }

    const targetSlot = this.findSlotByNumber(requestedSlot);
    if (!targetSlot) {
      return {
        ok: false,
        status: currentSlotObj ? "ready" : "no_usable_key",
        code: "SLOT_NOT_FOUND",
        message: `API Key ${requestedSlot} is not configured on this server.`,
        slot: currentSlotObj?.slot ?? null,
        fingerprint: currentSlotObj?.fingerprint ?? null,
        projectId: currentSlotObj?.projectId ?? null,
        checkedAt: nowIso,
        availableSlots: this.getPublicKeySlots({ sessionId, cookieHint, preferredModels }),
      };
    }

    if (targetSlot.health !== "healthy" || this.getActiveConfigErrorForSlot(targetSlot)) {
      return {
        ok: false,
        status: currentSlotObj ? "ready" : "no_usable_key",
        code: "SLOT_UNAVAILABLE",
        message: `API Key ${requestedSlot} is currently unavailable.`,
        slot: currentSlotObj?.slot ?? null,
        fingerprint: currentSlotObj?.fingerprint ?? null,
        projectId: currentSlotObj?.projectId ?? null,
        checkedAt: nowIso,
        availableSlots: this.getPublicKeySlots({ sessionId, cookieHint, preferredModels }),
      };
    }

    const unblockedModels = preferredModels.filter(
      (m) => !this.getActiveQuotaForSlotModel(targetSlot, m)
    );
    if (unblockedModels.length === 0) {
      return {
        ok: false,
        status: currentSlotObj ? "ready" : "temporarily_unavailable",
        code: "SLOT_QUOTA_PAUSED",
        message: `API Key ${requestedSlot} is currently paused due to quota limits.`,
        slot: currentSlotObj?.slot ?? null,
        fingerprint: currentSlotObj?.fingerprint ?? null,
        projectId: currentSlotObj?.projectId ?? null,
        checkedAt: nowIso,
        availableSlots: this.getPublicKeySlots({ sessionId, cookieHint, preferredModels }),
      };
    }

    this.activeSlotNumber = targetSlot.slot;
    this.lockSlotForSession(sessionId, targetSlot, "ready");
    this.onEvent?.({
      level: "info",
      message: `[GeminiKeyManager] Manually switched active credential to slot ${targetSlot.slot} (${targetSlot.fingerprint}).`,
      slot: targetSlot.slot,
    });

    return {
      ok: true,
      status: "ready",
      message: "Gemini connection ready.",
      slot: targetSlot.slot,
      fingerprint: targetSlot.fingerprint,
      projectId: targetSlot.projectId,
      checkedAt: nowIso,
      availableSlots: this.getPublicKeySlots({ sessionId, cookieHint, preferredModels }),
    };
  }

  /**
   * Automatic startup preflight for Scanner first-visit:
   * 1. Checks the session's previously locked credential first if its health probe is still fresh.
   * 2. Otherwise probes eligible configured slots in priority order using a lightweight bounded
   *    generateContent request (minimal tokens, short timeout).
   * 3. Respects Google Cloud project-level quota grouping: never probes another key in a project
   *    known to be quota-exhausted or misconfigured; only moves to a genuinely distinct project.
   * 4. Locks the verified usable slot onto this user session without overwriting other sessions.
   */
  public async preflightAndSelectKey(options: {
    sessionId: string;
    cookieHint?: SessionSelectionHint | null;
    forceProbe?: boolean;
    probeModels?: string[];
    parentSignal?: AbortSignal;
  }): Promise<GeminiPreflightResult> {
    this.syncFromEnv();
    const {
      sessionId,
      cookieHint,
      forceProbe = false,
      probeModels = [INTERACTIVE_MODEL, REASONING_MODEL],
      parentSignal,
    } = options;

    if (!forceProbe) {
      const inflight = this.inFlightPreflights.get(sessionId);
      if (inflight) {
        return inflight;
      }
    }

    const promise = this.runPreflightInternal({
      sessionId,
      cookieHint,
      forceProbe,
      probeModels,
      parentSignal,
    });

    if (!forceProbe) {
      this.inFlightPreflights.set(sessionId, promise);
      promise.finally(() => {
        if (this.inFlightPreflights.get(sessionId) === promise) {
          this.inFlightPreflights.delete(sessionId);
        }
      });
    }

    return promise;
  }

  private async runPreflightInternal(options: {
    sessionId: string;
    cookieHint?: SessionSelectionHint | null;
    forceProbe: boolean;
    probeModels: string[];
    parentSignal?: AbortSignal;
  }): Promise<GeminiPreflightResult> {
    const { sessionId, cookieHint, forceProbe, probeModels, parentSignal } = options;
    const nowIso = () => new Date(this.now()).toISOString();

    if (this.slots.length === 0) {
      return {
        ok: false,
        status: "no_usable_key",
        message: "No usable Gemini credential available.",
        switched: false,
        fromCache: false,
        slot: null,
        fingerprint: null,
        projectId: null,
        modelChecked: null,
        checkedAt: nowIso(),
        retryAfterMs: null,
        probeCount: 0,
        quotaExhaustedProjects: [],
      };
    }

    // Expire any elapsed project config cooldowns
    for (const projectId of Array.from(this.projectConfigErrors.keys())) {
      this.getActiveProjectConfigError(projectId);
    }

    const existingSession = this.getOrHydrateSessionLock(sessionId, cookieHint);
    const previousSlotNumber = existingSession?.slot ?? null;
    const preferredSlotNumber = existingSession?.pendingNextSlot ?? existingSession?.slot ?? null;
    const preferredSlot = this.findSlotByNumber(preferredSlotNumber);

    // 1. Fast path: reuse previously active slot if cached health probe is fresh & slot not blocked
    if (
      !forceProbe &&
      preferredSlot &&
      this.isSlotProbeFresh(preferredSlot) &&
      !this.isSlotQuotaBlockedForAllModels(preferredSlot, probeModels)
    ) {
      const switched =
        previousSlotNumber !== null && previousSlotNumber !== preferredSlot.slot;
      this.lockSlotForSession(sessionId, preferredSlot, "ready");
      return {
        ok: true,
        status: "ready",
        message: "Gemini connection ready.",
        switched,
        fromCache: true,
        slot: preferredSlot.slot,
        fingerprint: preferredSlot.fingerprint,
        projectId: preferredSlot.projectId,
        modelChecked: preferredSlot.lastProbeModel ?? probeModels[0] ?? INTERACTIVE_MODEL,
        checkedAt: new Date(preferredSlot.lastProbeAt ?? this.now()).toISOString(),
        retryAfterMs: null,
        probeCount: 0,
        quotaExhaustedProjects: [],
      };
    }

    // 2. Build ordered candidate list: preferred slot first, then ascending configured slots
    const orderedCandidates: InternalKeySlot[] = [];
    if (preferredSlot) {
      orderedCandidates.push(preferredSlot);
    }
    for (const s of this.slots) {
      if (!preferredSlot || s.slot !== preferredSlot.slot) {
        orderedCandidates.push(s);
      }
    }

    let probeCount = 0;
    let sawTemporaryUnavailable = false;
    let minRetryAfterMs: number | null = null;
    const blockedSlots: InternalKeySlot[] = [];
    const blockedProjectIds = new Set<string>();
    let failedEarlierSlot = false;

    for (const slot of orderedCandidates) {
      if (parentSignal?.aborted) {
        return {
          ok: false,
          status: "temporarily_unavailable",
          message: "Gemini service temporarily unavailable.",
          switched: false,
          fromCache: false,
          slot: previousSlotNumber,
          fingerprint: existingSession?.fingerprint ?? null,
          projectId: existingSession?.projectId ?? null,
          modelChecked: null,
          checkedAt: nowIso(),
          retryAfterMs: null,
          probeCount,
          quotaExhaustedProjects: Array.from(blockedProjectIds),
        };
      }

      if (slot.health !== "healthy") {
        failedEarlierSlot = true;
        continue;
      }

      if (this.getActiveConfigErrorForSlot(slot)) {
        blockedSlots.push(slot);
        blockedProjectIds.add(slot.projectId);
        failedEarlierSlot = true;
        continue;
      }

      // Skip candidate ONLY if it is known (explicitly configured or discovered) to belong to
      // the exact same blocked Google Cloud project as an already-blocked slot.
      let blockedByKnownSameProject = false;
      for (const blockedSlot of blockedSlots) {
        if (this.areSlotsKnownSameProject(blockedSlot, slot)) {
          blockedByKnownSameProject = true;
          break;
        }
      }
      if (blockedByKnownSameProject) {
        continue;
      }

      // Skip slots whose quota is already blocked across all probe models
      const unblockedModels = probeModels.filter(
        (m) => !this.getActiveQuotaForSlotModel(slot, m)
      );
      if (unblockedModels.length === 0) {
        blockedSlots.push(slot);
        blockedProjectIds.add(slot.projectId);
        failedEarlierSlot = true;
        continue;
      }

      // Reuse fresh cached health on another slot (e.g. already probed by another session)
      if (!forceProbe && this.isSlotProbeFresh(slot)) {
        const switched =
          (previousSlotNumber !== null && previousSlotNumber !== slot.slot) || failedEarlierSlot;
        this.lockSlotForSession(sessionId, slot, "ready");
        return {
          ok: true,
          status: "ready",
          message: "Gemini connection ready.",
          switched,
          fromCache: true,
          slot: slot.slot,
          fingerprint: slot.fingerprint,
          projectId: slot.projectId,
          modelChecked: slot.lastProbeModel ?? unblockedModels[0],
          checkedAt: new Date(slot.lastProbeAt ?? this.now()).toISOString(),
          retryAfterMs: null,
          probeCount,
          quotaExhaustedProjects: Array.from(blockedProjectIds),
        };
      }

      // Perform lightweight minimal-token probe on this candidate slot
      const ai = this.getOrCreateClient(slot);
      let slotFailedAsCredential = false;
      let slotBlockedAsProject = false;

      for (const model of unblockedModels) {
        probeCount += 1;
        try {
          await runAttemptWithLinkedSignal(
            (signal) =>
              ai.models.generateContent({
                model,
                contents: "ok",
                config: {
                  abortSignal: signal,
                  maxOutputTokens: 2,
                  ...(model.startsWith("gemini-4-") ? {} : { temperature: 0 }),
                },
              }),
            this.probeTimeoutMs,
            parentSignal,
            `Preflight probe (${model})`
          );

          slot.lastProbeAt = this.now();
          slot.lastProbeOk = true;
          slot.lastProbeModel = model;
          slot.lastProbeReason = null;
          slot.consecutiveFailures = 0;

          const switched =
            (previousSlotNumber !== null && previousSlotNumber !== slot.slot) ||
            failedEarlierSlot;
          this.lockSlotForSession(sessionId, slot, "ready");

          this.onEvent?.({
            level: "info",
            message: `[GeminiKeyManager] Startup preflight verified slot ${slot.slot} (${slot.fingerprint}, ${slot.projectId}) on ${model}.`,
            model,
            slot: slot.slot,
          });

          return {
            ok: true,
            status: "ready",
            message: "Gemini connection ready.",
            switched,
            fromCache: false,
            slot: slot.slot,
            fingerprint: slot.fingerprint,
            projectId: slot.projectId,
            modelChecked: model,
            checkedAt: nowIso(),
            retryAfterMs: null,
            probeCount,
            quotaExhaustedProjects: Array.from(blockedProjectIds),
          };
        } catch (err) {
          const classified = classifyGeminiError(err, this.getKnownSecrets(), this.now());
          this.propagateDiscoveredProjectId(slot, classified.projectId);

          if (classified.shouldFailoverCredential) {
            this.markSlotUnavailable(slot, classified);
            slot.lastProbeAt = this.now();
            slot.lastProbeOk = false;
            slot.lastProbeModel = model;
            slot.lastProbeReason = classified.sanitizedReason;
            slotFailedAsCredential = true;
            failedEarlierSlot = true;
            break;
          }

          if (classified.shouldMarkProjectMisconfigured) {
            this.markProjectMisconfigured(slot, classified);
            slot.lastProbeAt = this.now();
            slot.lastProbeOk = false;
            slot.lastProbeModel = model;
            slot.lastProbeReason = classified.sanitizedReason;
            blockedSlots.push(slot);
            blockedProjectIds.add(slot.projectId);
            slotBlockedAsProject = true;
            failedEarlierSlot = true;
            break;
          }

          if (classified.shouldPauseDailyQuota) {
            const duration = this.computeDailyQuotaCooldownMs(classified.retryDelayMs);
            this.recordQuotaForSlotModel(slot, model, {
              status: "daily_quota_exhausted",
              scope: "rpd",
              untilMs: this.now() + duration,
              lastQuotaMetric: classified.quotaMetric,
              lastErrorReason: classified.sanitizedReason,
            });
            minRetryAfterMs =
              minRetryAfterMs === null ? duration : Math.min(minRetryAfterMs, duration);
            // Try next model on the same slot before marking slot blocked
            continue;
          }

          if (classified.shouldCooldownRateLimit) {
            const scope = classified.category === "quota_tpm" ? "tpm" : "rpm";
            const cooldownDuration = Math.min(
              classified.retryDelayMs ?? DEFAULT_RPM_COOLDOWN_MS,
              MAX_RPM_COOLDOWN_MS
            );
            this.recordQuotaForSlotModel(slot, model, {
              status: "rate_limited",
              scope,
              untilMs: this.now() + cooldownDuration,
              lastQuotaMetric: classified.quotaMetric,
              lastErrorReason: classified.sanitizedReason,
            });
            minRetryAfterMs =
              minRetryAfterMs === null
                ? cooldownDuration
                : Math.min(minRetryAfterMs, cooldownDuration);
            blockedSlots.push(slot);
            blockedProjectIds.add(slot.projectId);
            slotBlockedAsProject = true;
            failedEarlierSlot = true;
            break;
          }

          // Transient 503 / 504 timeout / network error -> DO NOT discard valid credential!
          if (
            classified.category === "upstream_unavailable" ||
            classified.category === "timeout" ||
            classified.category === "network_error"
          ) {
            sawTemporaryUnavailable = true;
            this.lockSlotForSession(sessionId, slot, "temporarily_unavailable");
            return {
              ok: false,
              status: "temporarily_unavailable",
              message: "Gemini service temporarily unavailable.",
              switched: false,
              fromCache: false,
              slot: slot.slot,
              fingerprint: slot.fingerprint,
              projectId: slot.projectId,
              modelChecked: model,
              checkedAt: nowIso(),
              retryAfterMs: classified.retryDelayMs ?? 5_000,
              probeCount,
              quotaExhaustedProjects: Array.from(blockedProjectIds),
            };
          }

          // Any other unexpected error during probe (e.g. 400/404): do not mark key invalid
          sawTemporaryUnavailable = true;
          break;
        }
      }

      if (!slotFailedAsCredential && !slotBlockedAsProject) {
        if (this.isSlotQuotaBlockedForAllModels(slot, probeModels)) {
          blockedSlots.push(slot);
          blockedProjectIds.add(slot.projectId);
          failedEarlierSlot = true;
        }
      }
    }

    const finalStatus: GeminiPreflightStatus = sawTemporaryUnavailable
      ? "temporarily_unavailable"
      : "no_usable_key";
    const finalMessage =
      finalStatus === "temporarily_unavailable"
        ? "Gemini service temporarily unavailable."
        : "No usable Gemini credential available.";

    if (existingSession) {
      existingSession.lastPreflightAt = this.now();
      existingSession.lastPreflightStatus = finalStatus;
    }

    return {
      ok: false,
      status: finalStatus,
      message: finalMessage,
      switched: false,
      fromCache: false,
      slot: null,
      fingerprint: null,
      projectId: null,
      modelChecked: null,
      checkedAt: nowIso(),
      retryAfterMs: minRetryAfterMs,
      probeCount,
      quotaExhaustedProjects: Array.from(blockedProjectIds),
    };
  }

  /**
   * Acquires (or returns an existing) batch-level key lock for a batch scanning run.
   * Captures a healthy, non-RPD-exhausted slot so concurrent images in a batch share one
   * coordinated credential. If the pinned slot becomes RPD-exhausted or invalid, the lock
   * atomically advances to the next eligible key so every request converges cleanly.
   */
  public acquireBatchLock(options: {
    sessionId: string;
    batchId: string;
    cookieHint?: SessionSelectionHint | null;
    preferredModels?: string[];
  }): BatchLockSnapshot {
    this.syncFromEnv();
    this.pruneExpiredBatchLocks();

    const {
      sessionId,
      batchId,
      cookieHint,
      preferredModels = [INTERACTIVE_MODEL, REASONING_MODEL],
    } = options;

    if (this.slots.length === 0) {
      throw createTaggedError(
        "Gemini AI service is not configured. Please add a Gemini API key in Settings > Secrets.",
        503,
        "AUTH_ERROR"
      );
    }

    const existing = this.batchLocks.get(batchId);
    if (existing) {
      const pinnedSlot = this.slots.find(
        (s) => s.slot === existing.slot && s.fingerprint === existing.fingerprint
      );
      if (
        pinnedSlot &&
        pinnedSlot.health === "healthy" &&
        !this.getActiveConfigErrorForSlot(pinnedSlot) &&
        !this.isSlotDailyQuotaExhaustedForAllModels(pinnedSlot, preferredModels)
      ) {
        return existing;
      }
      // Existing batch lock's slot is no longer usable -> atomically advance to next eligible slot
      const replacement = this.findEligibleFailoverSlot(
        pinnedSlot ?? null,
        pinnedSlot ? new Set([pinnedSlot.slot]) : new Set<number>(),
        preferredModels
      );
      if (replacement) {
        existing.slot = replacement.slot;
        existing.fingerprint = replacement.fingerprint;
        existing.projectId = replacement.projectId;
        existing.quotaExhaustedRecorded = true;
        this.activeSlotNumber = replacement.slot;
        this.lockSlotForSession(sessionId, replacement);
        return existing;
      }
      // Keep existing snapshot if no healthy replacement exists yet so execution surfaces the real quota error
      if (pinnedSlot) {
        return existing;
      }
      this.batchLocks.delete(batchId);
    }

    const sessionLock = this.getOrHydrateSessionLock(sessionId, cookieHint);
    const preferredNum =
      sessionLock?.pendingNextSlot ?? sessionLock?.slot ?? this.activeSlotNumber ?? null;
    let chosen: InternalKeySlot | null = this.findSlotByNumber(preferredNum);

    const primaryModel = preferredModels[0];
    if (chosen) {
      const chosenUnhealthy =
        chosen.health !== "healthy" || Boolean(this.getActiveConfigErrorForSlot(chosen));
      const chosenPrimaryExhausted = primaryModel
        ? this.isSlotDailyQuotaExhaustedForModel(chosen, primaryModel)
        : false;
      const chosenAllExhausted = this.isSlotDailyQuotaExhaustedForAllModels(chosen, preferredModels);

      if (chosenUnhealthy) {
        const failed = chosen;
        chosen = this.findEligibleFailoverSlot(
          failed.health === "project_misconfigured" ? failed : null,
          new Set([failed.slot]),
          preferredModels
        );
      } else if (chosenPrimaryExhausted || chosenAllExhausted) {
        const replacement = this.findEligibleFailoverSlot(
          chosen,
          new Set([chosen.slot]),
          primaryModel ? [primaryModel] : preferredModels
        );
        if (replacement) {
          chosen = replacement;
        }
      }
    }

    if (!chosen) {
      chosen =
        (primaryModel ? this.selectCandidateSlot(new Set<number>(), null, primaryModel) : null) ??
        this.selectCandidateSlot(new Set<number>());
    }

    if (!chosen) {
      const anyMisconfigured = this.slots.find((s) => s.health === "project_misconfigured");
      throw createTaggedError(
        anyMisconfigured?.lastFailureReason ||
          "All configured Gemini API credentials are currently unavailable.",
        403,
        anyMisconfigured ? "PROJECT_CONFIG_ERROR" : "AUTH_ERROR"
      );
    }

    this.activeSlotNumber = chosen.slot;
    this.lockSlotForSession(sessionId, chosen);

    const snapshot: BatchLockSnapshot = {
      batchId,
      sessionId,
      slot: chosen.slot,
      fingerprint: chosen.fingerprint,
      projectId: chosen.projectId,
      createdAt: this.now(),
      quotaExhaustedRecorded: false,
    };

    if (this.batchLocks.size >= this.maxTrackedBatches) {
      const oldestKey = this.batchLocks.keys().next().value;
      if (oldestKey) this.batchLocks.delete(oldestKey);
    }
    this.batchLocks.set(batchId, snapshot);
    return snapshot;
  }

  public getBatchLock(batchId: string): BatchLockSnapshot | null {
    this.pruneExpiredBatchLocks();
    return this.batchLocks.get(batchId) ?? null;
  }

  private selectCandidateSlot(
    excludedSlots: Set<number>,
    preferredSlotNumber?: number | null,
    model?: string
  ): InternalKeySlot | null {
    const isEligible = (slot: InternalKeySlot | undefined): slot is InternalKeySlot => {
      if (!slot) return false;
      if (excludedSlots.has(slot.slot)) return false;
      if (slot.health !== "healthy") return false;
      if (this.getActiveConfigErrorForSlot(slot)) return false;
      if (model && this.isSlotDailyQuotaExhaustedForModel(slot, model)) return false;
      return true;
    };

    const preferred = preferredSlotNumber ?? this.activeSlotNumber;
    let coolingFallback: InternalKeySlot | null = null;

    if (preferred !== null) {
      const active = this.slots.find((s) => s.slot === preferred);
      if (isEligible(active)) {
        if (!model || !this.getActiveQuotaForSlotModel(active, model)) {
          return active;
        }
        coolingFallback = active;
      }
    }

    for (const slot of this.slots) {
      if (!isEligible(slot)) continue;
      if (model && this.getActiveQuotaForSlotModel(slot, model)) {
        if (!coolingFallback) coolingFallback = slot;
        continue;
      }
      return slot;
    }

    return coolingFallback;
  }

  /**
   * Atomically coordinates failover when a slot hits RPD exhaustion, invalid credentials,
   * or a project configuration error. Converges simultaneous concurrent requests onto ONE
   * healthy replacement slot instead of double-skipping keys or racing on activeSlotNumber.
   */
  private advanceSlotOnFailure(params: {
    failedSlot: InternalKeySlot;
    model: string;
    excludedSlots: Set<number>;
    sessionId?: string;
    activeBatchLock: BatchLockSnapshot | null;
    skipSameProject: boolean;
  }): InternalKeySlot | null {
    const { failedSlot, model, excludedSlots, sessionId, activeBatchLock, skipSameProject } = params;

    const isUsableReplacement = (candidate: InternalKeySlot | null): candidate is InternalKeySlot => {
      if (!candidate) return false;
      if (candidate.slot === failedSlot.slot) return false;
      if (excludedSlots.has(candidate.slot)) return false;
      if (candidate.health !== "healthy") return false;
      if (this.getActiveConfigErrorForSlot(candidate)) return false;
      if (skipSameProject && this.areSlotsKnownSameProject(failedSlot, candidate)) return false;
      if (this.isSlotDailyQuotaExhaustedForModel(candidate, model)) return false;
      return true;
    };

    // 1. If a concurrent request in the same batch ALREADY moved the batch lock to a usable slot, converge onto it!
    if (activeBatchLock && activeBatchLock.slot !== failedSlot.slot) {
      const alreadyMoved = this.findSlotByNumber(activeBatchLock.slot);
      if (isUsableReplacement(alreadyMoved)) {
        return alreadyMoved;
      }
    }

    // 2. If another concurrent request ALREADY advanced global activeSlotNumber to a usable slot, converge onto it!
    if (this.activeSlotNumber !== null && this.activeSlotNumber !== failedSlot.slot) {
      const globalActive = this.findSlotByNumber(this.activeSlotNumber);
      if (isUsableReplacement(globalActive)) {
        if (activeBatchLock) {
          activeBatchLock.slot = globalActive.slot;
          activeBatchLock.fingerprint = globalActive.fingerprint;
          activeBatchLock.projectId = globalActive.projectId;
          activeBatchLock.quotaExhaustedRecorded = true;
        }
        if (sessionId) {
          this.lockSlotForSession(sessionId, globalActive);
        }
        return globalActive;
      }
    }

    // 3. Select the next eligible healthy slot in ascending priority order
    const nextSlot = this.findEligibleFailoverSlot(
      skipSameProject ? failedSlot : null,
      excludedSlots,
      [model]
    );

    if (nextSlot) {
      if (this.activeSlotNumber === null || this.activeSlotNumber === failedSlot.slot) {
        this.activeSlotNumber = nextSlot.slot;
      }
      if (activeBatchLock) {
        activeBatchLock.slot = nextSlot.slot;
        activeBatchLock.fingerprint = nextSlot.fingerprint;
        activeBatchLock.projectId = nextSlot.projectId;
        activeBatchLock.quotaExhaustedRecorded = true;
      }
      if (sessionId) {
        this.lockSlotForSession(sessionId, nextSlot);
      }
    }

    return nextSlot;
  }

  private markSlotUnavailable(
    slot: InternalKeySlot,
    classified: ClassifiedGeminiError
  ): void {
    slot.health = "unavailable";
    slot.failureCategory = classified.category;
    slot.lastFailureReason = classified.sanitizedReason;
    slot.unavailableSince = this.now();
    slot.consecutiveFailures += 1;

    this.onEvent?.({
      level: "warn",
      message: `[GeminiKeyManager] Marked slot ${slot.slot} (${slot.envVar}, ${slot.fingerprint}) unavailable: ${classified.sanitizedReason}`,
      slot: slot.slot,
      category: classified.category,
    });
  }

  private markProjectMisconfigured(
    slot: InternalKeySlot,
    classified: ClassifiedGeminiError
  ): void {
    const untilMs = this.now() + this.projectConfigCooldownMs;

    if (slot.projectScope !== "unverified") {
      this.projectConfigErrors.set(slot.projectId, {
        untilMs,
        reason: classified.sanitizedReason,
      });

      for (const s of this.slots) {
        if (
          s.projectScope !== "unverified" &&
          s.projectId === slot.projectId &&
          s.health === "healthy"
        ) {
          s.health = "project_misconfigured";
          s.failureCategory = classified.category;
          s.lastFailureReason = classified.sanitizedReason;
          s.unavailableSince = this.now();
        }
      }

      this.onEvent?.({
        level: "error",
        message: `[GeminiKeyManager] Project "${slot.projectId}" marked misconfigured (${classified.sanitizedReason}); skipping same-project credentials during cooldown.`,
        slot: slot.slot,
        category: classified.category,
      });
    } else {
      this.projectConfigErrors.set(`slot:${slot.fingerprint}`, {
        untilMs,
        reason: classified.sanitizedReason,
      });
      if (slot.health === "healthy") {
        slot.health = "project_misconfigured";
        slot.failureCategory = classified.category;
        slot.lastFailureReason = classified.sanitizedReason;
        slot.unavailableSince = this.now();
      }

      this.onEvent?.({
        level: "error",
        message: `[GeminiKeyManager] Slot ${slot.slot} (${slot.envVar}, ${slot.fingerprint}) reported project permission/config error (${classified.sanitizedReason}); marked unavailable during cooldown.`,
        slot: slot.slot,
        category: classified.category,
      });
    }
  }

  /**
   * Associates a Google Cloud project ID discovered from an upstream error payload ONLY with
   * the specific slot that received that error (never smearing it onto other untagged slots).
   * If another slot already shares that exact verified project ID, logs a shared-quota warning.
   */
  private propagateDiscoveredProjectId(
    slot: InternalKeySlot,
    discoveredProjectId: string | null
  ): void {
    if (!discoveredProjectId || slot.explicitProjectId) return;
    if (slot.projectScope === "discovered" && slot.projectId === discoveredProjectId) return;

    slot.projectId = discoveredProjectId;
    slot.projectScope = "discovered";

    // Mirror any existing per-slot quota entries onto the discovered project entry
    const prefix = `${slot.fingerprint}::`;
    for (const [k, v] of Array.from(this.slotQuotaMap.entries())) {
      if (k.startsWith(prefix)) {
        const model = k.slice(prefix.length);
        const projKey = this.getQuotaKey(discoveredProjectId, model);
        const existingProj = this.getActiveQuotaEntry(discoveredProjectId, model);
        if (!existingProj || existingProj.untilMs < v.untilMs) {
          this.quotaMap.set(projKey, v);
        }
      }
    }

    const sharedPeers = this.slots.filter(
      (other) =>
        other.slot !== slot.slot &&
        other.projectScope !== "unverified" &&
        other.projectId === discoveredProjectId
    );
    if (sharedPeers.length > 0) {
      const peerList = sharedPeers.map((p) => `slot ${p.slot}`).join(", ");
      this.onEvent?.({
        level: "warn",
        message: `[GeminiKeyManager] Shared Google Cloud project detected: slot ${slot.slot} shares ${discoveredProjectId} with ${peerList}. Google enforces Gemini quotas per project, so rotating between same-project keys cannot bypass project-level RPD quota.`,
        slot: slot.slot,
      });
    }
  }

  private computeBackoffWithJitterMs(
    attemptIndex: number,
    baseDelayMs: number,
    providerRetryDelayMs: number | null,
    maxDelayMs: number
  ): number {
    if (providerRetryDelayMs !== null && providerRetryDelayMs > 0) {
      const jitter = Math.round(this.random() * 150);
      return Math.min(maxDelayMs, providerRetryDelayMs + jitter);
    }
    const exp = baseDelayMs * Math.pow(2, attemptIndex);
    const jitterFactor = 0.75 + this.random() * 0.5;
    return Math.min(maxDelayMs, Math.round(exp * jitterFactor));
  }

  private checkEvoGuideCapacityGuard(
    slot: InternalKeySlot
  ):
    | { allowed: true; preferSecondaryModel: boolean }
    | { allowed: false; retryAfterMs: number; reason: string } {
    const nowMs = this.now();
    while (
      this.evoguideRecentTimestamps.length > 0 &&
      nowMs - this.evoguideRecentTimestamps[0] >= 60_000
    ) {
      this.evoguideRecentTimestamps.shift();
    }

    const scannerInFlight = this.usageByFeature.scanner.inFlight;
    const evoguideInFlight = this.usageByFeature.evoguide.inFlight;

    const effectiveMaxConcurrency =
      scannerInFlight >= 2 ? 1 : this.maxConcurrentEvoGuide;

    if (evoguideInFlight >= effectiveMaxConcurrency) {
      return {
        allowed: false,
        retryAfterMs: 3_000,
        reason:
          "EvoGuide is briefly pacing requests while active waste scans finish. Please retry in a few seconds.",
      };
    }

    const effectiveRpmLimit =
      scannerInFlight > 0 ? this.evoguideRpmBudgetUnderScannerLoad : this.evoguideRpmBudget;

    if (this.evoguideRecentTimestamps.length >= effectiveRpmLimit) {
      const oldest = this.evoguideRecentTimestamps[0] ?? nowMs;
      const retryAfterMs = Math.max(2_000, 60_000 - (nowMs - oldest));
      return {
        allowed: false,
        retryAfterMs,
        reason:
          "EvoGuide chat rate limit reached to preserve waste scanning capacity. Please wait a moment and try again.",
      };
    }

    const interactiveQuota = this.getActiveQuotaForSlotModel(slot, INTERACTIVE_MODEL);
    const preferSecondaryModel = scannerInFlight >= 3 || interactiveQuota !== null;

    this.evoguideRecentTimestamps.push(nowMs);
    return { allowed: true, preferSecondaryModel };
  }

  /**
   * Executes a managed Gemini request for both Scanner (`/api/vision-scan`, `/api/classify`,
   * `/api/analyze-objects`, `/api/analyze`) and EvoGuide (`/api/chat`, `/api/recycling-centers`):
   * - Automatic RPD exhaustion detection & immediate key failover across configured keys,
   *   preserving the original payload, selected model, prompt, and image data
   * - Per-key + verified-project quota tracking: skips RPD-exhausted keys immediately on
   *   subsequent/concurrent requests and avoids wasteful rotation between keys known to share
   *   the exact same Google Cloud project
   * - Atomic concurrency-safe failover coordination across simultaneous single & batch scans
   * - Credential failover on 401/400 API_KEY_INVALID/403 key restriction
   * - Bounded jittered backoff on temporary 429 RPM/TPM, 503, and network errors without
   *   permanently disabling keys or triggering unnecessary key rotation
   * - Strict abort propagation on timeout or client disconnect
   * - Scanner capacity protection when feature === "evoguide"
   */
  public async executeWithModelFallback<T>(
    options: ExecuteWithFallbackOptions<T>
  ): Promise<ExecuteWithFallbackOutcome<T>> {
    this.syncFromEnv();

    const {
      feature,
      requestType,
      preferredModels: rawPreferredModels,
      getTimeoutMs = getDefaultTimeoutForModel,
      parentSignal,
      sessionId,
      cookieHint,
      batchId,
      runner,
      hasContent,
      extractUsage,
    } = options;

    const isScannerRequest =
      feature === "scanner" ||
      requestType === "vision_scan" ||
      requestType === "classify" ||
      requestType === "analyze_objects";

    const preferredModels: string[] =
      rawPreferredModels && rawPreferredModels.length > 0
        ? [...rawPreferredModels]
        : isScannerRequest
          ? [INTERACTIVE_MODEL]
          : requestType === "advanced_reasoning"
            ? [REASONING_MODEL]
            : [INTERACTIVE_MODEL, REASONING_MODEL];

    if (this.slots.length === 0) {
      throw createTaggedError(
        "Gemini AI service is not configured. Please add a Gemini API key in Settings > Secrets.",
        503,
        "AUTH_ERROR"
      );
    }

    const globalExcludedSlots = new Set<number>();
    const sessionLock = this.getOrHydrateSessionLock(sessionId, cookieHint);
    const startingSessionSlotNum = sessionLock?.slot ?? this.activeSlotNumber;

    let activeBatchLock: BatchLockSnapshot | null = null;
    let initialSlot: InternalKeySlot | null = null;
    let slotSwitched = false;

    const primaryModel = preferredModels[0];

    if (batchId) {
      activeBatchLock = this.acquireBatchLock({
        sessionId: sessionId || `batch:${batchId}`,
        batchId,
        cookieHint,
        preferredModels,
      });
      initialSlot =
        this.slots.find(
          (s) => s.slot === activeBatchLock!.slot && s.fingerprint === activeBatchLock!.fingerprint
        ) ?? null;
    } else {
      const preferredSlotNum =
        sessionLock?.pendingNextSlot ?? sessionLock?.slot ?? this.activeSlotNumber ?? null;
      initialSlot =
        (primaryModel
          ? this.selectCandidateSlot(globalExcludedSlots, preferredSlotNum, primaryModel)
          : null) ?? this.selectCandidateSlot(globalExcludedSlots, preferredSlotNum);
    }

    if (!initialSlot) {
      const anyHealthyButExhausted = this.slots.some(
        (s) => s.health === "healthy" && !this.getActiveConfigErrorForSlot(s)
      );
      if (anyHealthyButExhausted) {
        throw createTaggedError(
          "All configured Gemini API keys have exhausted their daily quota (RPD). Please retry after the daily quota resets or configure an additional API key from a separate Google Cloud project.",
          429,
          "QUOTA_EXHAUSTED"
        );
      }
      const anyMisconfigured = this.slots.find((s) => s.health === "project_misconfigured");
      throw createTaggedError(
        anyMisconfigured?.lastFailureReason ||
          "All configured Gemini API credentials are currently unavailable.",
        403,
        anyMisconfigured ? "PROJECT_CONFIG_ERROR" : "AUTH_ERROR"
      );
    }

    if (startingSessionSlotNum !== null && initialSlot.slot !== startingSessionSlotNum) {
      slotSwitched = true;
    }
    if (sessionId && !activeBatchLock) {
      this.lockSlotForSession(sessionId, initialSlot);
    }

    let preferSecondaryModel = false;
    if (feature === "evoguide") {
      const guard = this.checkEvoGuideCapacityGuard(initialSlot);
      if (!guard.allowed) {
        throw createTaggedError(guard.reason, 429, "EVOGUIDE_CAPACITY_GUARD");
      }
      preferSecondaryModel = guard.preferSecondaryModel;
    }

    const orderedPreferred =
      preferSecondaryModel && preferredModels.length > 1
        ? [...preferredModels.slice(1), preferredModels[0]]
        : [...preferredModels];

    let attempts = 0;
    let failovers = 0;
    let lastError: unknown = null;
    let currentSlot: InternalKeySlot = initialSlot;
    let sawDailyQuotaExhaustion = false;

    for (let modelIdx = 0; modelIdx < orderedPreferred.length; modelIdx++) {
      const model = orderedPreferred[modelIdx];
      const hasMoreModels = modelIdx < orderedPreferred.length - 1;
      const supportsThinkingLow = model === REASONING_MODEL;
      const timeoutMs = getTimeoutMs(model);
      const maxTransientAttempts =
        typeof options.maxTransientAttempts === "number" && options.maxTransientAttempts >= 1
          ? Math.floor(options.maxTransientAttempts)
          : hasMoreModels
            ? 2
            : 3;

      const modelExcludedSlots = new Set<number>(globalExcludedSlots);
      let transientAttempt = 0;
      let iterations = 0;
      const maxIterations = Math.max(2, this.slots.length * (maxTransientAttempts + 2));

      // Resolve the starting eligible slot for this model before making any upstream call
      let activeSlotForModel: InternalKeySlot | null = null;
      if (activeBatchLock) {
        const pinned = this.findSlotByNumber(activeBatchLock.slot);
        if (
          pinned &&
          pinned.health === "healthy" &&
          !this.getActiveConfigErrorForSlot(pinned) &&
          !modelExcludedSlots.has(pinned.slot) &&
          !this.isSlotDailyQuotaExhaustedForModel(pinned, model)
        ) {
          activeSlotForModel = pinned;
        } else {
          if (pinned && this.isSlotDailyQuotaExhaustedForModel(pinned, model)) {
            sawDailyQuotaExhaustion = true;
            modelExcludedSlots.add(pinned.slot);
          }
          activeSlotForModel = pinned
            ? this.advanceSlotOnFailure({
                failedSlot: pinned,
                model,
                excludedSlots: modelExcludedSlots,
                sessionId,
                activeBatchLock,
                skipSameProject: true,
              })
            : this.selectCandidateSlot(modelExcludedSlots, currentSlot.slot, model);
          if (activeSlotForModel && pinned && activeSlotForModel.slot !== pinned.slot) {
            slotSwitched = true;
          }
        }
      } else {
        activeSlotForModel = this.selectCandidateSlot(modelExcludedSlots, currentSlot.slot, model);
        if (activeSlotForModel && activeSlotForModel.slot !== currentSlot.slot) {
          slotSwitched = true;
        }
      }

      if (!activeSlotForModel) {
        const anyRpd = this.slots.some(
          (s) =>
            s.health === "healthy" &&
            !this.getActiveConfigErrorForSlot(s) &&
            this.isSlotDailyQuotaExhaustedForModel(s, model)
        );
        if (anyRpd) {
          sawDailyQuotaExhaustion = true;
          lastError = createTaggedError(
            "All configured Gemini API keys have exhausted their daily quota (RPD) for this model.",
            429,
            "QUOTA_EXHAUSTED"
          );
        }
        continue;
      }

      currentSlot = activeSlotForModel;

      while (transientAttempt < maxTransientAttempts && iterations < maxIterations) {
        iterations += 1;

        if (parentSignal?.aborted) {
          const abortErr = createTaggedError("Request cancelled by client.", 504, "TIMEOUT");
          abortErr.name = "AbortError";
          throw abortErr;
        }

        // Re-check immediately before calling upstream (catches concurrent RPD exhaustion!)
        if (
          currentSlot.health !== "healthy" ||
          this.getActiveConfigErrorForSlot(currentSlot) ||
          this.isSlotDailyQuotaExhaustedForModel(currentSlot, model)
        ) {
          if (this.isSlotDailyQuotaExhaustedForModel(currentSlot, model)) {
            sawDailyQuotaExhaustion = true;
          }
          modelExcludedSlots.add(currentSlot.slot);
          const nextSlot = this.advanceSlotOnFailure({
            failedSlot: currentSlot,
            model,
            excludedSlots: modelExcludedSlots,
            sessionId,
            activeBatchLock,
            skipSameProject: currentSlot.health !== "unavailable",
          });
          if (!nextSlot) {
            if (sawDailyQuotaExhaustion) {
              lastError = createTaggedError(
                "All configured Gemini API keys have exhausted their daily quota (RPD).",
                429,
                "QUOTA_EXHAUSTED"
              );
            }
            break;
          }
          slotSwitched = true;
          currentSlot = nextSlot;
          transientAttempt = 0;
          continue;
        }

        const slot = currentSlot;
        if (!sessionId && this.activeSlotNumber === null) {
          this.activeSlotNumber = slot.slot;
        }

        const ai = this.getOrCreateClient(slot);
        attempts += 1;
        slot.totalRequests += 1;

        const releaseInFlight = this.startUsageTracking(
          slot.projectId,
          model,
          feature,
          requestType
        );

        try {
          const response = await runAttemptWithLinkedSignal(
            (signal) =>
              runner({
                ai,
                model,
                supportsThinkingLow,
                abortSignal: signal,
                slot: slot.slot,
                projectId: slot.projectId,
              }),
            timeoutMs,
            parentSignal,
            `Model ${model}`
          );

          if (!hasContent(response)) {
            throw new Error(`Empty response from ${model}`);
          }

          slot.consecutiveFailures = 0;
          slot.lastProbeAt = this.now();
          slot.lastProbeOk = true;
          slot.lastProbeModel = model;
          slot.lastProbeReason = null;
          this.activeSlotNumber = slot.slot;

          if (sessionId) {
            this.lockSlotForSession(sessionId, slot);
          }

          const tokens = extractUsage ? extractUsage(response) : null;
          this.recordUsageOutcome(slot.projectId, model, feature, requestType, {
            ok: true,
            tokens,
          });

          return {
            result: response,
            model,
            attempts,
            slot: slot.slot,
            fingerprint: slot.fingerprint,
            projectId: slot.projectId,
            failovers,
            slotSwitched,
          };
        } catch (err) {
          lastError = err;
          const classified = classifyGeminiError(err, this.getKnownSecrets(), this.now());
          this.propagateDiscoveredProjectId(slot, classified.projectId);

          this.recordUsageOutcome(slot.projectId, model, feature, requestType, {
            ok: false,
            category: classified.category,
          });

          this.lastFailure = {
            at: new Date(this.now()).toISOString(),
            category: classified.category,
            httpStatus: classified.httpStatus,
            feature,
            requestType,
            model,
            slot: slot.slot,
            projectId: slot.projectId,
            reason: classified.sanitizedReason,
          };

          // 1. Individual invalid/revoked/restricted credential -> mark unavailable and fail over immediately
          if (classified.shouldFailoverCredential) {
            this.markSlotUnavailable(slot, classified);
            globalExcludedSlots.add(slot.slot);
            modelExcludedSlots.add(slot.slot);
            const nextSlot = this.advanceSlotOnFailure({
              failedSlot: slot,
              model,
              excludedSlots: modelExcludedSlots,
              sessionId,
              activeBatchLock,
              skipSameProject: false,
            });

            if (nextSlot) {
              failovers += 1;
              slotSwitched = true;
              currentSlot = nextSlot;
              transientAttempt = 0;
              this.onEvent?.({
                level: "warn",
                message: `[GeminiKeyManager] Failing over from slot ${slot.slot} to slot ${nextSlot.slot} after credential failure (${classified.category}).`,
                feature,
                requestType,
                model,
                slot: nextSlot.slot,
                category: classified.category,
              });
              continue;
            }
            throw err;
          }

          // 2. Project-level permission/config error -> mark project/slot misconfigured; fail over only to non-same-project slot
          if (classified.shouldMarkProjectMisconfigured) {
            this.markProjectMisconfigured(slot, classified);
            globalExcludedSlots.add(slot.slot);
            modelExcludedSlots.add(slot.slot);
            for (const other of this.slots) {
              if (this.areSlotsKnownSameProject(slot, other)) {
                globalExcludedSlots.add(other.slot);
                modelExcludedSlots.add(other.slot);
              }
            }
            const nextSlot = this.advanceSlotOnFailure({
              failedSlot: slot,
              model,
              excludedSlots: modelExcludedSlots,
              sessionId,
              activeBatchLock,
              skipSameProject: true,
            });

            if (nextSlot) {
              failovers += 1;
              slotSwitched = true;
              currentSlot = nextSlot;
              transientAttempt = 0;
              this.onEvent?.({
                level: "warn",
                message: `[GeminiKeyManager] Failing over from slot ${slot.slot} to slot ${nextSlot.slot} after project permission/config error.`,
                feature,
                requestType,
                model,
                slot: nextSlot.slot,
                category: classified.category,
              });
              continue;
            }
            throw err;
          }

          // 3. HTTP 404 model access / not found -> report cleanly or try next model; NEVER treat as quota exhaustion or disable key
          if (classified.category === "model_access_error") {
            break;
          }

          // 4. HTTP 400 malformed request -> abort immediately, never rotate or retry
          if (classified.category === "invalid_request") {
            throw err;
          }

          // 5. Daily quota (RPD) exhausted -> mark key unavailable until reset and IMMEDIATELY switch to next eligible key!
          if (classified.shouldPauseDailyQuota) {
            sawDailyQuotaExhaustion = true;
            const duration = this.computeDailyQuotaCooldownMs(classified.retryDelayMs);
            const resetUntilMs = this.now() + duration;
            this.recordQuotaForSlotModel(slot, model, {
              status: "daily_quota_exhausted",
              scope: "rpd",
              untilMs: resetUntilMs,
              lastQuotaMetric: classified.quotaMetric,
              lastErrorReason: classified.sanitizedReason,
            });

            modelExcludedSlots.add(slot.slot);
            for (const other of this.slots) {
              if (this.areSlotsKnownSameProject(slot, other)) {
                modelExcludedSlots.add(other.slot);
              }
            }

            const nextSlot = this.advanceSlotOnFailure({
              failedSlot: slot,
              model,
              excludedSlots: modelExcludedSlots,
              sessionId,
              activeBatchLock,
              skipSameProject: true,
            });

            if (nextSlot) {
              failovers += 1;
              slotSwitched = true;
              currentSlot = nextSlot;
              transientAttempt = 0;
              this.onEvent?.({
                level: "warn",
                message: `[GeminiKeyManager] Slot ${slot.slot} (${slot.fingerprint}) reached RPD quota on ${model} (paused until ${new Date(resetUntilMs).toISOString()}); automatically switching to slot ${nextSlot.slot} (${nextSlot.fingerprint}).`,
                feature,
                requestType,
                model,
                slot: nextSlot.slot,
                category: classified.category,
              });
              continue;
            }

            // No other eligible key for this model -> break to try next model in orderedPreferred (if any)
            break;
          }

          // 6. Temporary 429 RPM/TPM rate limit -> bounded backoff with jitter on SAME key; NEVER permanently disable key
          if (classified.shouldCooldownRateLimit) {
            const scope = classified.category === "quota_tpm" ? "tpm" : "rpm";
            const providerWait = classified.retryDelayMs;

            if (
              transientAttempt < maxTransientAttempts - 1 &&
              (providerWait === null || providerWait <= 5_000)
            ) {
              const waitMs = this.computeBackoffWithJitterMs(
                transientAttempt,
                800,
                providerWait,
                5_000
              );
              transientAttempt += 1;
              await this.sleep(waitMs);
              continue;
            }

            const cooldownDuration = Math.min(
              providerWait ?? DEFAULT_RPM_COOLDOWN_MS,
              MAX_RPM_COOLDOWN_MS
            );
            this.recordQuotaForSlotModel(slot, model, {
              status: "rate_limited",
              scope,
              untilMs: this.now() + cooldownDuration,
              lastQuotaMetric: classified.quotaMetric,
              lastErrorReason: classified.sanitizedReason,
            });
            break;
          }

          // 7. Timeout -> brief model cooldown; move to next model if available; NEVER rotate keys
          if (classified.category === "timeout") {
            if (parentSignal?.aborted) {
              throw err;
            }
            this.recordQuotaForSlotModel(slot, model, {
              status: "rate_limited",
              scope: "rpm",
              untilMs: this.now() + 20_000,
              lastQuotaMetric: null,
              lastErrorReason: classified.sanitizedReason,
            });
            break;
          }

          // 8. Transient 503 / network -> bounded exponential backoff with jitter on SAME key; NEVER rotate keys
          if (classified.isRetryableTransient && transientAttempt < maxTransientAttempts - 1) {
            const waitMs = this.computeBackoffWithJitterMs(
              transientAttempt,
              900,
              classified.retryDelayMs,
              4_000
            );
            transientAttempt += 1;
            await this.sleep(waitMs);
            continue;
          }

          break;
        } finally {
          releaseInFlight();
        }
      }
    }

    if (sawDailyQuotaExhaustion) {
      const classifiedLast = lastError
        ? classifyGeminiError(lastError, this.getKnownSecrets(), this.now())
        : null;
      if (!classifiedLast || classifiedLast.category === "quota_rpd") {
        throw createTaggedError(
          "All configured Gemini API keys have exhausted their daily quota (RPD). Please retry after the daily quota resets.",
          429,
          "QUOTA_EXHAUSTED"
        );
      }
    }

    throw lastError;
  }

  /**
   * Admin-only operational recovery: re-syncs environment variables and optionally
   * resets slot unavailability or transient cooldowns after credentials are updated.
   */
  public resetHealthState(options?: {
    slot?: number;
    clearQuotas?: boolean;
    reloadEnv?: boolean;
  }): void {
    if (options?.reloadEnv) {
      this.syncFromEnv(true);
    }
    for (const s of this.slots) {
      if (options?.slot !== undefined && s.slot !== options.slot) continue;
      s.health = "healthy";
      s.failureCategory = null;
      s.lastFailureReason = null;
      s.unavailableSince = null;
      s.lastProbeAt = null;
      s.lastProbeOk = null;
      s.lastProbeModel = null;
      s.lastProbeReason = null;
      s.consecutiveFailures = 0;
    }
    this.projectConfigErrors.clear();
    if (options?.clearQuotas) {
      this.quotaMap.clear();
      this.slotQuotaMap.clear();
    }
    this.batchLocks.clear();
    const firstHealthy = this.slots.find((s) => s.health === "healthy");
    this.activeSlotNumber = firstHealthy ? firstHealthy.slot : null;
  }

  /**
   * Returns a strictly sanitized operational status snapshot.
   * NEVER exposes raw API keys, key substrings, or sensitive upstream error details.
   */
  public getSanitizedStatus(): SanitizedGeminiManagerStatus {
    this.syncFromEnv();
    const nowMs = this.now();

    for (const key of Array.from(this.projectConfigErrors.keys())) {
      if (key.startsWith("slot:")) {
        const entry = this.projectConfigErrors.get(key);
        if (entry && entry.untilMs <= nowMs) {
          this.projectConfigErrors.delete(key);
        }
      } else {
        this.getActiveProjectConfigError(key);
      }
    }

    const quotaStatus: ProjectModelQuotaStatus[] = [];
    const seenVerifiedKeys = new Set<string>();

    // 1. Verified project-level quota entries
    for (const [key, entry] of Array.from(this.quotaMap.entries())) {
      const [projectId, model] = key.split("::");
      if (entry.untilMs <= nowMs) {
        this.quotaMap.delete(key);
        continue;
      }
      seenVerifiedKeys.add(key);
      quotaStatus.push({
        projectId,
        model,
        status: entry.status,
        quotaScope: entry.scope,
        cooldownUntil: new Date(entry.untilMs).toISOString(),
        remainingCooldownMs: Math.max(0, entry.untilMs - nowMs),
        lastQuotaMetric: entry.lastQuotaMetric,
        lastErrorReason: entry.lastErrorReason,
      });
    }

    // 2. Per-slot quota entries (for unverified/slot-scoped keys not already represented by a verified project entry)
    const fpToSlot = new Map<string, InternalKeySlot>();
    for (const s of this.slots) {
      fpToSlot.set(s.fingerprint, s);
    }

    for (const [key, entry] of Array.from(this.slotQuotaMap.entries())) {
      const sepIdx = key.indexOf("::");
      if (sepIdx < 0) continue;
      const fp = key.slice(0, sepIdx);
      const model = key.slice(sepIdx + 2);
      if (entry.untilMs <= nowMs) {
        this.slotQuotaMap.delete(key);
        continue;
      }
      const slotObj = fpToSlot.get(fp);
      if (!slotObj) continue;
      if (
        slotObj.projectScope !== "unverified" &&
        seenVerifiedKeys.has(this.getQuotaKey(slotObj.projectId, model))
      ) {
        continue;
      }
      quotaStatus.push({
        projectId: slotObj.projectId,
        slot: slotObj.slot,
        model,
        status: entry.status,
        quotaScope: entry.scope,
        cooldownUntil: new Date(entry.untilMs).toISOString(),
        remainingCooldownMs: Math.max(0, entry.untilMs - nowMs),
        lastQuotaMetric: entry.lastQuotaMetric,
        lastErrorReason: entry.lastErrorReason,
      });
    }

    const projectSet = new Set<string>(this.slots.map((s) => s.projectId));
    const projectConfigStatus = Array.from(projectSet).map((projectId) => {
      const err = this.projectConfigErrors.get(projectId);
      return {
        projectId,
        status: err ? ("misconfigured" as const) : ("ok" as const),
        cooldownUntil: err ? new Date(err.untilMs).toISOString() : null,
        reason: err ? err.reason : null,
      };
    });

    const activeSlotObj =
      this.activeSlotNumber !== null
        ? this.slots.find((s) => s.slot === this.activeSlotNumber) ?? null
        : null;

    const slotsStatus: SanitizedKeySlotStatus[] = this.slots.map((s) => {
      const rpdModels = new Set<string>();
      let maxResetMs: number | null = null;
      const fpPrefix = `${s.fingerprint}::`;
      for (const [k, entry] of this.slotQuotaMap.entries()) {
        if (k.startsWith(fpPrefix) && entry.status === "daily_quota_exhausted" && entry.untilMs > nowMs) {
          rpdModels.add(k.slice(fpPrefix.length));
          maxResetMs = maxResetMs === null ? entry.untilMs : Math.max(maxResetMs, entry.untilMs);
        }
      }
      if (s.projectScope !== "unverified") {
        const projPrefix = `${s.projectId}::`;
        for (const [k, entry] of this.quotaMap.entries()) {
          if (k.startsWith(projPrefix) && entry.status === "daily_quota_exhausted" && entry.untilMs > nowMs) {
            rpdModels.add(k.slice(projPrefix.length));
            maxResetMs = maxResetMs === null ? entry.untilMs : Math.max(maxResetMs, entry.untilMs);
          }
        }
      }

      return {
        slot: s.slot,
        envVar: s.envVar,
        fingerprint: s.fingerprint,
        projectId: s.projectId,
        projectScope: s.projectScope,
        health: s.health,
        isActive: activeSlotObj?.slot === s.slot,
        rpdExhaustedModels: Array.from(rpdModels),
        quotaResetAt: maxResetMs ? new Date(maxResetMs).toISOString() : null,
        failureCategory: s.failureCategory,
        lastFailureReason: s.lastFailureReason,
        unavailableSince: s.unavailableSince ? new Date(s.unavailableSince).toISOString() : null,
        lastProbeAt: s.lastProbeAt ? new Date(s.lastProbeAt).toISOString() : null,
        lastProbeOk: s.lastProbeOk,
        lastProbeModel: s.lastProbeModel,
        totalRequests: s.totalRequests,
        consecutiveFailures: s.consecutiveFailures,
      };
    });

    const unavailableCredentials = slotsStatus
      .filter((s) => s.health !== "healthy")
      .map((s) => ({
        slot: s.slot,
        envVar: s.envVar,
        fingerprint: s.fingerprint,
        projectId: s.projectId,
        health: s.health,
        reason: s.lastFailureReason,
        since: s.unavailableSince,
      }));

    const mapToRecord = (map: Map<string, UsageCounter>): Record<string, UsageCounter> => {
      const out: Record<string, UsageCounter> = {};
      for (const [k, v] of map.entries()) {
        out[k] = cloneUsageCounter(v);
      }
      return out;
    };

    return {
      configuredKeyCount: this.slots.length,
      availableKeyCount: slotsStatus.filter((s) => s.health === "healthy").length,
      maxSlots: MAX_GEMINI_KEY_SLOTS,
      activeSlot: activeSlotObj?.slot ?? null,
      activeFingerprint: activeSlotObj?.fingerprint ?? null,
      activeProjectId: activeSlotObj?.projectId ?? null,
      modelAvailability: this.getIndependentModelHealth(),
      duplicateSlotsSkipped: [...this.duplicateSlotsSkipped],
      invalidSlotsSkipped: [...this.invalidSlotsSkipped],
      unavailableCredentials,
      lastFailure: this.lastFailure ? { ...this.lastFailure } : null,
      slots: slotsStatus,
      quotaStatus,
      projectConfigStatus,
      capacityProtection: {
        scannerInFlight: this.usageByFeature.scanner.inFlight,
        evoguideInFlight: this.usageByFeature.evoguide.inFlight,
        maxConcurrentScanner: this.maxConcurrentScanner,
        maxConcurrentEvoGuide: this.maxConcurrentEvoGuide,
        evoguideDegradedUnderScannerLoad: this.usageByFeature.scanner.inFlight >= 2,
      },
      usage: {
        byProject: mapToRecord(this.usageByProject),
        byModel: mapToRecord(this.usageByModel),
        byProjectModel: mapToRecord(this.usageByProjectModel),
        byFeature: {
          scanner: cloneUsageCounter(this.usageByFeature.scanner),
          evoguide: cloneUsageCounter(this.usageByFeature.evoguide),
        },
        byRequestType: mapToRecord(this.usageByRequestType),
      },
    };
  }

  /**
   * Computes completely independent availability and quota state for a single Gemini model
   * without letting another model's quota or failures interfere.
   */
  public getModelAvailability(model: string): IndependentModelAvailability {
    this.syncFromEnv();
    const nowMs = this.now();
    const totalSlotsCount = this.slots.length;

    if (totalSlotsCount === 0) {
      return {
        model,
        available: false,
        status: "not_configured",
        cooldownUntil: null,
        remainingCooldownMs: 0,
        healthySlotsCount: 0,
        totalSlotsCount: 0,
      };
    }

    let healthySlotsCount = 0;
    let availableSlotsCount = 0;
    let rpdBlockedCount = 0;
    let cooldownBlockedCount = 0;
    let earliestResetMs: number | null = null;

    for (const slot of this.slots) {
      if (slot.health !== "healthy" || this.getActiveConfigErrorForSlot(slot)) {
        continue;
      }
      healthySlotsCount += 1;
      const quotaEntry = this.getActiveQuotaForSlotModel(slot, model);
      if (!quotaEntry) {
        availableSlotsCount += 1;
        continue;
      }
      if (quotaEntry.status === "daily_quota_exhausted") {
        rpdBlockedCount += 1;
      } else {
        cooldownBlockedCount += 1;
      }
      if (earliestResetMs === null || quotaEntry.untilMs < earliestResetMs) {
        earliestResetMs = quotaEntry.untilMs;
      }
    }

    if (availableSlotsCount > 0) {
      return {
        model,
        available: true,
        status: "available",
        cooldownUntil: null,
        remainingCooldownMs: 0,
        healthySlotsCount,
        totalSlotsCount,
      };
    }

    if (healthySlotsCount === 0) {
      return {
        model,
        available: false,
        status: "unavailable",
        cooldownUntil: null,
        remainingCooldownMs: 0,
        healthySlotsCount: 0,
        totalSlotsCount,
      };
    }

    const remainingCooldownMs =
      earliestResetMs !== null ? Math.max(0, earliestResetMs - nowMs) : 0;
    const status =
      rpdBlockedCount > 0 && cooldownBlockedCount === 0
        ? "quota_exhausted"
        : cooldownBlockedCount > 0 && rpdBlockedCount === 0
          ? "cooldown"
          : "quota_exhausted";

    return {
      model,
      available: false,
      status,
      cooldownUntil: earliestResetMs !== null ? new Date(earliestResetMs).toISOString() : null,
      remainingCooldownMs,
      healthySlotsCount,
      totalSlotsCount,
    };
  }

  /**
   * Returns completely decoupled model health snapshots for:
   * - flashLite (gemini-3.1-flash-lite — exclusive scanning model)
   * - hydrogen (gemini-4-hydrogen — independent optional reasoning model)
   */
  public getIndependentModelHealth(): IndependentModelsHealth {
    return {
      flashLite: this.getModelAvailability(INTERACTIVE_MODEL),
      hydrogen: this.getModelAvailability(REASONING_MODEL),
    };
  }
}
