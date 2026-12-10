import crypto from "crypto";
import { GoogleGenAI } from "@google/genai";
import {
  INTERACTIVE_MODEL,
  REASONING_MODEL,
  extractRetryDelayMs,
  getDefaultTimeoutForModel,
  isDailyQuotaError,
  isTimeoutError,
} from "./geminiFallback.ts";
import {
  classifyGeminiError,
  sanitizeDiagnosticText,
  validateConfiguredApiKey,
  type GeminiClientLike,
} from "./geminiKeyManager.ts";

export interface ModelLaneSpec {
  laneName: "Hydrogen" | "Flash" | string;
  model: string;
}

export const HYDROGEN_LANE: ModelLaneSpec = {
  laneName: "Hydrogen",
  model: REASONING_MODEL,
};

export const FLASH_LANE: ModelLaneSpec = {
  laneName: "Flash",
  model: INTERACTIVE_MODEL,
};

export const DEFAULT_PARALLEL_MODEL_LANES: readonly ModelLaneSpec[] = [
  HYDROGEN_LANE,
  FLASH_LANE,
];

export interface PooledApiKeyEntry {
  /** 1-based slot index */
  slot: number;
  envVar: string;
  rawKey: string;
  /** Full SHA-256 hex digest of the raw key (never reversible) */
  keyHash: string;
  /** Masked display ID for safe logs only, e.g. "key#1 (...a9f2)" */
  maskedId: string;
}

interface ModelKeyCooldown {
  untilMs: number;
  kind: "rpm" | "rpd";
  reason: string;
}

interface UnhealthyKeyRecord {
  untilMs: number;
  reason: string;
}

export interface ApiKeyPoolOptions {
  env?: Record<string, string | undefined>;
  clientFactory?: (apiKey: string, entry: PooledApiKeyEntry) => GeminiClientLike;
  now?: () => number;
  /** Cooldown for 429 per-minute / rate-limit errors on a (key, model) pair (default 60s). */
  rpmCooldownMs?: number;
  /** Cooldown for 429 daily quota exhaustion on a (key, model) pair (default 10 min). */
  rpdCooldownMs?: number;
  /** Cooldown for 401/403 invalid/revoked key errors (default 30 min). */
  unhealthyKeyCooldownMs?: number;
  logger?: {
    info?: (msg: string) => void;
    warn?: (msg: string) => void;
    error?: (msg: string) => void;
  };
}

const DEFAULT_RPM_COOLDOWN_MS = 60_000;
const DEFAULT_RPD_COOLDOWN_MS = 10 * 60_000;
const DEFAULT_UNHEALTHY_KEY_COOLDOWN_MS = 30 * 60_000;

/**
 * Strips whitespace and accidental wrapping quotes from env values before validation.
 */
export function sanitizeRawEnvKey(raw: string | undefined): string {
  if (typeof raw !== "string") return "";
  let cleaned = raw.trim();
  while (
    cleaned.length >= 2 &&
    ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'")))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned;
}

function collectRawEnvCandidates(
  env: Record<string, string | undefined>
): Array<{ envVar: string; rawValue: string; preferredSlot?: number }> {
  const candidates: Array<{ envVar: string; rawValue: string; preferredSlot?: number }> = [];

  // Primary + numbered slots (GEMINI_API_KEY, GEMINI_API_KEY_1..10)
  if (env.GEMINI_API_KEY) {
    candidates.push({ envVar: "GEMINI_API_KEY", rawValue: env.GEMINI_API_KEY, preferredSlot: 1 });
  }
  if (env.GEMINI_API_KEY_1) {
    candidates.push({ envVar: "GEMINI_API_KEY_1", rawValue: env.GEMINI_API_KEY_1, preferredSlot: 1 });
  }
  for (let i = 2; i <= 10; i += 1) {
    const envVar = `GEMINI_API_KEY_${i}`;
    if (env[envVar]) {
      candidates.push({ envVar, rawValue: env[envVar]!, preferredSlot: i });
    }
  }

  // Comma / semicolon / newline separated GEMINI_API_KEYS
  if (env.GEMINI_API_KEYS) {
    const rawList = sanitizeRawEnvKey(env.GEMINI_API_KEYS);
    const pieces = rawList.split(/[,;\n\r]+/);
    pieces.forEach((piece, idx) => {
      const cleaned = sanitizeRawEnvKey(piece);
      if (cleaned) {
        candidates.push({ envVar: `GEMINI_API_KEYS[${idx}]`, rawValue: cleaned });
      }
    });
  }

  // Generic API_KEY fallback
  if (env.API_KEY) {
    candidates.push({ envVar: "API_KEY", rawValue: env.API_KEY });
  }

  return candidates;
}

/**
 * Dynamic multi-key pool with strict per-(keyHash, modelId) cooldown tracking.
 *
 * Critical invariant:
 * - A 429 / RESOURCE_EXHAUSTED / quota failure on (Key #1, Hydrogen) ONLY cools down
 *   `(key1Hash, gemini-4-hydrogen)`. `(key1Hash, gemini-3.1-flash-lite)` remains
 *   100% immediately eligible and active.
 */
export class ApiKeyPool {
  private readonly envSource: Record<string, string | undefined>;
  private readonly clientFactory: (apiKey: string, entry: PooledApiKeyEntry) => GeminiClientLike;
  private readonly now: () => number;
  private readonly rpmCooldownMs: number;
  private readonly rpdCooldownMs: number;
  private readonly unhealthyKeyCooldownMs: number;
  private readonly logger: {
    info: (msg: string) => void;
    warn: (msg: string) => void;
    error: (msg: string) => void;
  };

  private entries: PooledApiKeyEntry[] = [];
  private configSignature = "";
  private readonly clientCache = new Map<string, GeminiClientLike>();
  /** Cooldown map keyed strictly by `${keyHash}::${modelId}` */
  private readonly modelCooldowns = new Map<string, ModelKeyCooldown>();
  /** Key-wide auth failure map keyed by `${keyHash}` (401/403 invalid/revoked key only) */
  private readonly unhealthyKeys = new Map<string, UnhealthyKeyRecord>();

  constructor(options: ApiKeyPoolOptions = {}) {
    this.envSource = options.env ?? process.env;
    this.now = options.now ?? Date.now;
    this.rpmCooldownMs = options.rpmCooldownMs ?? DEFAULT_RPM_COOLDOWN_MS;
    this.rpdCooldownMs = options.rpdCooldownMs ?? DEFAULT_RPD_COOLDOWN_MS;
    this.unhealthyKeyCooldownMs =
      options.unhealthyKeyCooldownMs ?? DEFAULT_UNHEALTHY_KEY_COOLDOWN_MS;
    this.logger = {
      info: options.logger?.info ?? ((m) => console.log(m)),
      warn: options.logger?.warn ?? ((m) => console.warn(m)),
      error: options.logger?.error ?? ((m) => console.error(m)),
    };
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

  private computeSignature(): string {
    const rawItems = collectRawEnvCandidates(this.envSource);
    return rawItems
      .map((item) => {
        const cleaned = sanitizeRawEnvKey(item.rawValue);
        const h = cleaned
          ? crypto.createHash("sha256").update(cleaned).digest("hex").slice(0, 16)
          : "";
        return `${item.envVar}:${h}`;
      })
      .join("|");
  }

  public syncFromEnv(force = false): void {
    const sig = this.computeSignature();
    if (!force && sig === this.configSignature) return;

    const rawCandidates = collectRawEnvCandidates(this.envSource);
    const seenHashes = new Set<string>();
    const nextEntries: PooledApiKeyEntry[] = [];
    const usedSlots = new Set<number>();

    for (const cand of rawCandidates) {
      const stripped = sanitizeRawEnvKey(cand.rawValue);
      const validation = validateConfiguredApiKey(stripped);
      if (!validation.valid) continue;

      const keyHash = crypto
        .createHash("sha256")
        .update(validation.normalized)
        .digest("hex");
      if (seenHashes.has(keyHash)) continue;
      seenHashes.add(keyHash);

      let slot = cand.preferredSlot ?? nextEntries.length + 1;
      while (usedSlots.has(slot)) {
        slot += 1;
      }
      usedSlots.add(slot);

      const suffix = keyHash.slice(0, 4);
      nextEntries.push({
        slot,
        envVar: cand.envVar,
        rawKey: validation.normalized,
        keyHash,
        maskedId: `key#${slot} (...${suffix})`,
      });
    }

    nextEntries.sort((a, b) => a.slot - b.slot);

    const activeHashes = new Set(nextEntries.map((e) => e.keyHash));
    for (const hash of Array.from(this.clientCache.keys())) {
      if (!activeHashes.has(hash)) this.clientCache.delete(hash);
    }

    this.entries = nextEntries;
    this.configSignature = sig;
  }

  public getKeyCount(): number {
    this.syncFromEnv();
    return this.entries.length;
  }

  public getEntries(): readonly PooledApiKeyEntry[] {
    this.syncFromEnv();
    return this.entries;
  }

  public getKnownSecrets(): string[] {
    return this.entries.map((e) => e.rawKey);
  }

  public getMaskedKeySummary(): string[] {
    this.syncFromEnv();
    return this.entries.map((e) => e.maskedId);
  }

  public getClient(entry: PooledApiKeyEntry): GeminiClientLike {
    const cached = this.clientCache.get(entry.keyHash);
    if (cached) return cached;
    const created = this.clientFactory(entry.rawKey, entry);
    this.clientCache.set(entry.keyHash, created);
    return created;
  }

  private getPairKey(keyHash: string, modelId: string): string {
    return `${keyHash}::${modelId}`;
  }

  public getModelCooldown(keyHash: string, modelId: string): ModelKeyCooldown | null {
    const pairKey = this.getPairKey(keyHash, modelId);
    const rec = this.modelCooldowns.get(pairKey);
    if (!rec) return null;
    if (rec.untilMs <= this.now()) {
      this.modelCooldowns.delete(pairKey);
      return null;
    }
    return rec;
  }

  public getUnhealthyRecord(keyHash: string): UnhealthyKeyRecord | null {
    const rec = this.unhealthyKeys.get(keyHash);
    if (!rec) return null;
    if (rec.untilMs <= this.now()) {
      this.unhealthyKeys.delete(keyHash);
      return null;
    }
    return rec;
  }

  /**
   * Marks ONLY `(keyHash, modelId)` as cooling down on 429 / quota exhaustion.
   * Never touches cooldown state for any other model on this same key.
   */
  public markModelKeyCooldown(
    entry: PooledApiKeyEntry,
    modelId: string,
    err: unknown,
    reason: string
  ): { kind: "rpm" | "rpd"; durationMs: number; untilMs: number } {
    const isDaily = isDailyQuotaError(err);
    const providerDelay = extractRetryDelayMs(err);
    let durationMs: number;
    if (isDaily) {
      durationMs =
        providerDelay !== null
          ? Math.max(this.rpdCooldownMs, Math.min(providerDelay, 60 * 60_000))
          : this.rpdCooldownMs;
    } else {
      durationMs =
        providerDelay !== null
          ? Math.max(5_000, Math.min(providerDelay, 120_000))
          : this.rpmCooldownMs;
    }

    const untilMs = this.now() + durationMs;
    const kind = isDaily ? "rpd" : "rpm";
    this.modelCooldowns.set(this.getPairKey(entry.keyHash, modelId), {
      untilMs,
      kind,
      reason,
    });
    return { kind, durationMs, untilMs };
  }

  /**
   * Marks a key unhealthy across models after confirmed 401/403 credential failure.
   */
  public markKeyUnhealthy(entry: PooledApiKeyEntry, reason: string): number {
    const untilMs = this.now() + this.unhealthyKeyCooldownMs;
    this.unhealthyKeys.set(entry.keyHash, { untilMs, reason });
    return untilMs;
  }

  /**
   * Clears any transient model cooldown on a key after a successful call.
   */
  public markSuccess(entry: PooledApiKeyEntry, modelId: string): void {
    this.modelCooldowns.delete(this.getPairKey(entry.keyHash, modelId));
    this.unhealthyKeys.delete(entry.keyHash);
  }

  /**
   * Returns an ordered list of keys to try for `modelId` during one request:
   * 1. Healthy, non-cooling keys for `(key, modelId)` (honoring `preferredSlot` first).
   * 2. If ALL healthy keys for `modelId` are currently in cooldown, falls back to
   *    trying the key(s) whose cooldown expires SOONEST rather than failing blindly.
   * 3. If ALL keys are marked auth-unhealthy, still tries the soonest-expiring key as
   *    a last resort rather than returning an empty candidate list.
   */
  public getOrderedCandidates(
    modelId: string,
    preferredSlot?: number | null
  ): PooledApiKeyEntry[] {
    this.syncFromEnv();
    if (this.entries.length === 0) return [];

    const ready: PooledApiKeyEntry[] = [];
    const cooling: Array<{ entry: PooledApiKeyEntry; untilMs: number }> = [];
    const unhealthy: Array<{ entry: PooledApiKeyEntry; untilMs: number }> = [];

    for (const entry of this.entries) {
      const dead = this.getUnhealthyRecord(entry.keyHash);
      if (dead) {
        unhealthy.push({ entry, untilMs: dead.untilMs });
        continue;
      }
      const cd = this.getModelCooldown(entry.keyHash, modelId);
      if (cd) {
        cooling.push({ entry, untilMs: cd.untilMs });
      } else {
        ready.push(entry);
      }
    }

    // Honor preferredSlot first among ready keys
    if (preferredSlot && ready.length > 1) {
      const idx = ready.findIndex((e) => e.slot === preferredSlot);
      if (idx > 0) {
        const [picked] = ready.splice(idx, 1);
        ready.unshift(picked);
      }
    }

    cooling.sort((a, b) => a.untilMs - b.untilMs);
    unhealthy.sort((a, b) => a.untilMs - b.untilMs);

    if (ready.length > 0) {
      // Try all ready keys first; if every ready key fails, do NOT skip soonest-expiring cooling keys
      // when all ready keys exhausted (Wait: appending cooling lets a lane still try soonest fallback only if needed,
      // while avoiding re-hitting already-failed keys in the same request).
      return [...ready];
    }

    if (cooling.length > 0) {
      // All keys for this model are currently in cooldown -> attempt the soonest-expiring key(s)
      return cooling.map((c) => c.entry);
    }

    return unhealthy.map((u) => u.entry);
  }

  public getDiagnosticsSnapshot(
    lanes: readonly ModelLaneSpec[] = DEFAULT_PARALLEL_MODEL_LANES
  ): {
    keyCount: number;
    maskedKeys: string[];
    modelLanes: Record<string, string>;
    perModelReadyCounts: Record<string, number>;
  } {
    this.syncFromEnv();
    const modelLanes: Record<string, string> = {};
    const perModelReadyCounts: Record<string, number> = {};

    for (const lane of lanes) {
      modelLanes[lane.laneName.toLowerCase()] = lane.model;
      let readyCount = 0;
      for (const entry of this.entries) {
        if (
          !this.getUnhealthyRecord(entry.keyHash) &&
          !this.getModelCooldown(entry.keyHash, lane.model)
        ) {
          readyCount += 1;
        }
      }
      perModelReadyCounts[lane.model] = readyCount;
    }

    return {
      keyCount: this.entries.length,
      maskedKeys: this.entries.map((e) => e.maskedId),
      modelLanes,
      perModelReadyCounts,
    };
  }
}

export interface LaneFailureRecord {
  laneName: string;
  model: string;
  keyLabel: string;
  slot: number;
  cause:
    | "429 QUOTA"
    | "401 AUTH"
    | "MAX_TOKENS"
    | "INVALID_JSON"
    | "TIMEOUT"
    | "5XX UPSTREAM"
    | "ABORTED"
    | "ERROR";
  httpStatus: number;
  code: string;
  detail: string;
}

export interface ParallelLaneWinner<TData> {
  laneName: string;
  model: string;
  slot: number;
  keyLabel: string;
  data: TData;
  elapsedMs: number;
  attempts: number;
  laneFailures: LaneFailureRecord[];
}

export interface ParallelExecuteOptions<TData> {
  routeLabel: string;
  lanes?: readonly ModelLaneSpec[];
  preferredSlot?: number | null;
  parentSignal?: AbortSignal;
  getTimeoutMs?: (model: string) => number;
  /** Optional description for the winning log line, e.g. "5 classified objects" */
  describeResult?: (data: TData) => string;
  /**
   * Executes one attempt on `(ai, model, abortSignal)` and returns a FULLY VALIDATED,
   * schema-normalized result. Must throw if HTTP fails, JSON is invalid, or payload is invalid.
   */
  runner: (ctx: {
    ai: GeminiClientLike;
    model: string;
    laneName: string;
    abortSignal: AbortSignal;
    slot: number;
    keyLabel: string;
  }) => Promise<TData>;
}

function classifyLaneFailureCause(
  err: unknown,
  knownSecrets: string[]
): {
  cause: LaneFailureRecord["cause"];
  httpStatus: number;
  code: string;
  detail: string;
  shouldCooldownModelKey: boolean;
  shouldMarkKeyUnhealthy: boolean;
  isTransient: boolean;
} {
  const errObj =
    typeof err === "object" && err !== null
      ? (err as { code?: unknown; status?: unknown; message?: unknown; name?: unknown })
      : {};
  const explicitCode = typeof errObj.code === "string" ? errObj.code : "";
  const rawMessage = typeof errObj.message === "string" ? errObj.message : String(err ?? "");
  const safeDetail = sanitizeDiagnosticText(rawMessage, knownSecrets);

  if (explicitCode === "INVALID_JSON") {
    const isMaxTokens = /MAX_TOKENS|LENGTH|Truncated/i.test(rawMessage);
    return {
      cause: isMaxTokens ? "MAX_TOKENS" : "INVALID_JSON",
      httpStatus: 502,
      code: "INVALID_JSON",
      detail: safeDetail,
      shouldCooldownModelKey: false,
      shouldMarkKeyUnhealthy: false,
      isTransient: false,
    };
  }

  if (errObj.name === "AbortError" && !/timed out|timeout/i.test(rawMessage)) {
    return {
      cause: "ABORTED",
      httpStatus: 499,
      code: "ABORTED",
      detail: safeDetail || "Lane aborted",
      shouldCooldownModelKey: false,
      shouldMarkKeyUnhealthy: false,
      isTransient: false,
    };
  }

  if (isTimeoutError(err) || explicitCode === "TIMEOUT") {
    return {
      cause: "TIMEOUT",
      httpStatus: 504,
      code: "TIMEOUT",
      detail: safeDetail,
      shouldCooldownModelKey: false,
      shouldMarkKeyUnhealthy: false,
      isTransient: true,
    };
  }

  const classified = classifyGeminiError(err, knownSecrets);

  if (
    classified.category === "quota_rpd" ||
    classified.category === "quota_rpm" ||
    classified.category === "quota_tpm" ||
    classified.httpStatus === 429
  ) {
    return {
      cause: "429 QUOTA",
      httpStatus: 429,
      code: classified.category === "quota_rpd" ? "QUOTA_EXHAUSTED" : "RATE_LIMIT",
      detail: classified.sanitizedReason,
      shouldCooldownModelKey: true,
      shouldMarkKeyUnhealthy: false,
      isTransient: false,
    };
  }

  if (
    classified.category === "credential_invalid" ||
    classified.category === "credential_restricted" ||
    classified.category === "project_config_error" ||
    classified.httpStatus === 401 ||
    classified.httpStatus === 403
  ) {
    return {
      cause: "401 AUTH",
      httpStatus: classified.httpStatus || 403,
      code: "AUTH_ERROR",
      detail: classified.sanitizedReason,
      shouldCooldownModelKey: false,
      shouldMarkKeyUnhealthy: true,
      isTransient: false,
    };
  }

  if (
    classified.category === "upstream_unavailable" ||
    classified.category === "network_error" ||
    classified.httpStatus === 500 ||
    classified.httpStatus === 502 ||
    classified.httpStatus === 503 ||
    classified.httpStatus === 504
  ) {
    return {
      cause: "5XX UPSTREAM",
      httpStatus: classified.httpStatus || 503,
      code: "UPSTREAM_UNAVAILABLE",
      detail: classified.sanitizedReason,
      shouldCooldownModelKey: false,
      shouldMarkKeyUnhealthy: false,
      isTransient: true,
    };
  }

  return {
    cause: "ERROR",
    httpStatus: classified.httpStatus || 502,
    code: classified.code || "UPSTREAM_UNAVAILABLE",
    detail: classified.sanitizedReason || safeDetail,
    shouldCooldownModelKey: false,
    shouldMarkKeyUnhealthy: false,
    isTransient: false,
  };
}

function runWithIndependentTimeout<T>(
  runner: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  laneSignal: AbortSignal,
  label: string
): Promise<T> {
  const attemptController = new AbortController();

  const onLaneAbort = () => {
    attemptController.abort();
  };
  if (laneSignal.aborted) {
    attemptController.abort();
  } else {
    laneSignal.addEventListener("abort", onLaneAbort, { once: true });
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      attemptController.abort();
      const err = new Error(`${label} timed out after ${timeoutMs}ms`) as Error & {
        code?: string;
        status?: number;
      };
      err.code = "TIMEOUT";
      err.status = 504;
      reject(err);
    }, timeoutMs);

    const cleanup = () => {
      clearTimeout(timer);
      laneSignal.removeEventListener("abort", onLaneAbort);
    };

    Promise.resolve()
      .then(() => runner(attemptController.signal))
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
          reject(err);
        }
      );
  });
}

/**
 * Resolves with the FIRST valid lane result (like Promise.any), without letting
 * any failing lane reject or cancel the remaining lanes.
 */
export async function firstValidResult<T>(
  lanePromises: ReadonlyArray<Promise<T>>
): Promise<T> {
  if (lanePromises.length === 0) {
    throw new Error("No execution lanes configured.");
  }

  return new Promise<T>((resolve, reject) => {
    let resolved = false;
    let remaining = lanePromises.length;
    const errors: unknown[] = new Array(lanePromises.length);

    lanePromises.forEach((promise, idx) => {
      Promise.resolve(promise).then(
        (val) => {
          if (resolved) return;
          resolved = true;
          resolve(val);
        },
        (err) => {
          errors[idx] = err;
          remaining -= 1;
          if (!resolved && remaining === 0) {
            const agg = new AggregateError(
              errors,
              "All parallel Gemini model lanes failed."
            ) as AggregateError & { laneErrors?: unknown[] };
            agg.laneErrors = errors;
            reject(agg);
          }
        }
      );
    });
  });
}

export interface ParallelModelOrchestratorOptions {
  keyPool: ApiKeyPool;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  logger?: {
    info?: (msg: string) => void;
    warn?: (msg: string) => void;
    error?: (msg: string) => void;
  };
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Runs Hydrogen and Flash in completely isolated parallel execution lanes:
 * - Separate AbortControllers (NO shared AbortController across lanes)
 * - Separate per-request timeouts
 * - Separate per-(key, model) key-rotation loops
 * - NO Promise.all() — resolves via `firstValidResult` as soon as EITHER lane
 *   produces a validated, schema-normalized payload, and only then aborts the slower lane.
 */
export class ParallelModelOrchestrator {
  public readonly keyPool: ApiKeyPool;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly logger: {
    info: (msg: string) => void;
    warn: (msg: string) => void;
    error: (msg: string) => void;
  };

  constructor(options: ParallelModelOrchestratorOptions) {
    this.keyPool = options.keyPool;
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? Date.now;
    this.logger = {
      info: options.logger?.info ?? ((m) => console.log(m)),
      warn: options.logger?.warn ?? ((m) => console.warn(m)),
      error: options.logger?.error ?? ((m) => console.error(m)),
    };
  }

  public async executeParallelLanes<TData>(
    options: ParallelExecuteOptions<TData>
  ): Promise<ParallelLaneWinner<TData>> {
    const {
      routeLabel,
      lanes = DEFAULT_PARALLEL_MODEL_LANES,
      preferredSlot = null,
      parentSignal,
      getTimeoutMs = getDefaultTimeoutForModel,
      describeResult,
      runner,
    } = options;

    this.keyPool.syncFromEnv();
    if (this.keyPool.getKeyCount() === 0) {
      const err = new Error(
        "Gemini AI service is not configured. Please add a Gemini API key in Settings > Secrets."
      ) as Error & { status?: number; code?: string };
      err.status = 503;
      err.code = "AUTH_ERROR";
      throw err;
    }

    const startMs = this.now();
    const laneNamesDisplay = lanes.map((l) => `${l.laneName} (${l.model})`).join(" || ");
    this.logger.info(`[${routeLabel}] Launching parallel lanes: ${laneNamesDisplay}`);

    // Strictly separate AbortController per lane — failure in one lane NEVER aborts another!
    const laneControllers = lanes.map(() => new AbortController());
    const allFailures: LaneFailureRecord[] = [];
    let winnerChosen = false;

    const onParentAbort = () => {
      for (const ctrl of laneControllers) {
        if (!ctrl.signal.aborted) ctrl.abort();
      }
    };
    if (parentSignal) {
      if (parentSignal.aborted) {
        onParentAbort();
      } else {
        parentSignal.addEventListener("abort", onParentAbort, { once: true });
      }
    }

    const runIsolatedLane = async (
      lane: ModelLaneSpec,
      laneIndex: number
    ): Promise<ParallelLaneWinner<TData>> => {
      const laneController = laneControllers[laneIndex];
      const laneFailures: LaneFailureRecord[] = [];
      let laneAttempts = 0;

      const candidates = this.keyPool.getOrderedCandidates(lane.model, preferredSlot);
      if (candidates.length === 0) {
        const err = new Error(`No API keys available for ${lane.laneName} (${lane.model}).`) as Error & {
          status?: number;
          code?: string;
        };
        err.status = 503;
        err.code = "AUTH_ERROR";
        throw err;
      }

      let lastErr: unknown = null;
      const singleKeyTransientBudget = candidates.length === 1 ? 1 : 0;
      let singleKeyRetriesUsed = 0;

      for (let idx = 0; idx < candidates.length; idx += 1) {
        if (laneController.signal.aborted || parentSignal?.aborted || winnerChosen) {
          const abortErr = new Error(`${lane.laneName} lane cancelled.`) as Error & {
            code?: string;
            status?: number;
          };
          abortErr.name = "AbortError";
          abortErr.code = "ABORTED";
          abortErr.status = 499;
          throw abortErr;
        }

        const entry = candidates[idx];
        const ai = this.keyPool.getClient(entry);
        const timeoutMs = getTimeoutMs(lane.model);
        laneAttempts += 1;

        try {
          const data = await runWithIndependentTimeout(
            (attemptSignal) =>
              runner({
                ai,
                model: lane.model,
                laneName: lane.laneName,
                abortSignal: attemptSignal,
                slot: entry.slot,
                keyLabel: entry.maskedId,
              }),
            timeoutMs,
            laneController.signal,
            `${lane.laneName} (${lane.model})`
          );

          this.keyPool.markSuccess(entry, lane.model);
          const elapsedMs = Math.max(0, this.now() - startMs);
          return {
            laneName: lane.laneName,
            model: lane.model,
            slot: entry.slot,
            keyLabel: entry.maskedId,
            data,
            elapsedMs,
            attempts: laneAttempts,
            laneFailures,
          };
        } catch (err) {
          lastErr = err;
          if (winnerChosen || laneController.signal.aborted || parentSignal?.aborted) {
            throw err;
          }

          const info = classifyLaneFailureCause(err, this.keyPool.getKnownSecrets());
          const failureRec: LaneFailureRecord = {
            laneName: lane.laneName,
            model: lane.model,
            keyLabel: entry.maskedId,
            slot: entry.slot,
            cause: info.cause,
            httpStatus: info.httpStatus,
            code: info.code,
            detail: info.detail,
          };
          laneFailures.push(failureRec);
          allFailures.push(failureRec);

          let cooldownNote = "";
          if (info.shouldCooldownModelKey) {
            const cd = this.keyPool.markModelKeyCooldown(entry, lane.model, err, info.detail);
            cooldownNote = ` (cooldown ${Math.round(cd.durationMs / 1000)}s for ${lane.laneName} only)`;
          } else if (info.shouldMarkKeyUnhealthy) {
            this.keyPool.markKeyUnhealthy(entry, info.detail);
            cooldownNote = " (key marked unhealthy 30m)";
          }

          const nextCandidate = candidates[idx + 1];
          if (nextCandidate) {
            this.logger.warn(
              `[${routeLabel}] ${lane.laneName} failed on ${entry.maskedId} [${info.cause}]${cooldownNote} -> Switching ${lane.laneName} to ${nextCandidate.maskedId}`
            );
            continue;
          }

          // Transient 5xx/timeout with only 1 configured key: retry once with short backoff
          if (info.isTransient && singleKeyRetriesUsed < singleKeyTransientBudget) {
            singleKeyRetriesUsed += 1;
            this.logger.warn(
              `[${routeLabel}] ${lane.laneName} transient [${info.cause}] on ${entry.maskedId} -> retrying once after short backoff`
            );
            await this.sleep(350);
            idx -= 1;
            continue;
          }

          this.logger.warn(
            `[${routeLabel}] ${lane.laneName} exhausted all ${candidates.length} key(s) [last=${info.cause}${cooldownNote}]`
          );
        }
      }

      throw lastErr ?? new Error(`${lane.laneName} lane failed across all keys.`);
    };

    try {
      const lanePromises = lanes.map((lane, idx) => runIsolatedLane(lane, idx));
      const winner = await firstValidResult(lanePromises);
      winnerChosen = true;

      // Cancel slower in-flight lane(s) ONLY AFTER a valid classified payload has won!
      lanes.forEach((lane, idx) => {
        if (lane.laneName !== winner.laneName && !laneControllers[idx].signal.aborted) {
          laneControllers[idx].abort();
        }
      });

      const summarySuffix = describeResult ? ` -> ${describeResult(winner.data)}` : "";
      const secondsStr = (winner.elapsedMs / 1000).toFixed(2);
      this.logger.info(
        `[${routeLabel}] Resolved via ${winner.laneName} (${winner.keyLabel})${summarySuffix} in ${secondsStr}s`
      );

      return {
        ...winner,
        laneFailures: [...allFailures],
      };
    } catch (aggErr) {
      if (parentSignal?.aborted) {
        const abortErr = new Error("Request cancelled by client.") as Error & {
          status?: number;
          code?: string;
        };
        abortErr.name = "AbortError";
        abortErr.status = 504;
        abortErr.code = "TIMEOUT";
        throw abortErr;
      }

      // Pick the most actionable error across all failed lanes (preferring 429/504/503/502 over generic errors)
      const preferredFailure =
        allFailures.find((f) => f.cause === "429 QUOTA") ??
        allFailures.find((f) => f.cause === "401 AUTH") ??
        allFailures.find((f) => f.cause === "TIMEOUT") ??
        allFailures.find((f) => f.cause === "5XX UPSTREAM") ??
        allFailures.find((f) => f.cause === "INVALID_JSON" || f.cause === "MAX_TOKENS") ??
        allFailures[allFailures.length - 1];

      const summary = allFailures
        .map((f) => `${f.laneName}/${f.keyLabel}:${f.cause}`)
        .join(", ");

      const finalErr = new Error(
        preferredFailure
          ? `All model lanes failed (${summary}). Last detail: ${preferredFailure.detail}`
          : aggErr instanceof Error
            ? aggErr.message
            : "All parallel Gemini model lanes failed."
      ) as Error & {
        status?: number;
        code?: string;
        laneFailures?: LaneFailureRecord[];
      };
      finalErr.status = preferredFailure?.httpStatus ?? 503;
      finalErr.code = preferredFailure?.code ?? "UPSTREAM_UNAVAILABLE";
      finalErr.laneFailures = [...allFailures];
      throw finalErr;
    } finally {
      if (parentSignal) {
        parentSignal.removeEventListener("abort", onParentAbort);
      }
    }
  }
}
