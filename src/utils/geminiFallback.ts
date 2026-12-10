export const INTERACTIVE_MODEL = "gemini-3.1-flash-lite";
export const REASONING_MODEL = "gemini-4-hydrogen";

/** Exclusive Gemini model permitted for waste scanning and classification. */
export const FLASH_LITE_SCAN_MODEL = INTERACTIVE_MODEL;
/** Independent Gemini model reserved exclusively for optional advanced reasoning. */
export const HYDROGEN_REASONING_MODEL = REASONING_MODEL;

export const SCANNER_ALLOWED_MODELS = [FLASH_LITE_SCAN_MODEL] as const;
export const REASONING_ALLOWED_MODELS = [HYDROGEN_REASONING_MODEL] as const;

export function assertScannerModelAllowed(model: string): void {
  if (model !== FLASH_LITE_SCAN_MODEL) {
    const err = new Error(
      `Model separation violation: scanning must strictly use ${FLASH_LITE_SCAN_MODEL}, received ${model}.`
    ) as Error & { status?: number; code?: string };
    err.status = 500;
    err.code = "MODEL_SEPARATION_VIOLATION";
    throw err;
  }
}

export function assertReasoningModelAllowed(model: string): void {
  if (model !== HYDROGEN_REASONING_MODEL) {
    const err = new Error(
      `Model separation violation: advanced reasoning must strictly use ${HYDROGEN_REASONING_MODEL}, received ${model}.`
    ) as Error & { status?: number; code?: string };
    err.status = 500;
    err.code = "MODEL_SEPARATION_VIOLATION";
    throw err;
  }
}

export const VISION_SCAN_DEADLINE_MS = 25_000;

export const DEFAULT_MODEL_TIMEOUTS_MS: Record<string, number> = {
  [INTERACTIVE_MODEL]: 35_000,
  [REASONING_MODEL]: 45_000,
};

export function getDefaultTimeoutForModel(model: string): number {
  return DEFAULT_MODEL_TIMEOUTS_MS[model] ?? 30_000;
}

export function extractErrorStatus(err: unknown): number {
  if (typeof err !== "object" || err === null) return 0;
  const obj = err as { status?: unknown; code?: unknown; message?: unknown };
  const direct = Number(obj.status ?? obj.code ?? 0);
  if (direct > 0) return direct;
  const msg = String(obj.message ?? "");
  if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) return 429;
  if (msg.includes("403") || msg.includes("PERMISSION_DENIED") || msg.includes("API_KEY_INVALID")) {
    return 403;
  }
  if (msg.includes("400") || msg.includes("INVALID_ARGUMENT")) return 400;
  if (msg.includes("503") || msg.includes("UNAVAILABLE")) return 503;
  if (msg.includes("500") || msg.includes("INTERNAL")) return 500;
  if (msg.includes("404") || msg.includes("NOT_FOUND")) return 404;
  return 0;
}

export function isTransientStatus(status: number): boolean {
  return status === 500 || status === 502 || status === 503 || status === 504 || status === 0;
}

export function extractRetryDelayMs(err: unknown): number | null {
  const msg =
    typeof err === "object" && err !== null && "message" in err
      ? String((err as { message?: unknown }).message ?? "")
      : String(err ?? "");

  // Match JSON field: "retryDelay":"61158s"
  const jsonDelay = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i.exec(msg);
  if (jsonDelay) {
    const secs = Number(jsonDelay[1]);
    if (Number.isFinite(secs) && secs > 0) return Math.round(secs * 1000);
  }

  // Match human message: "Please retry in 16h59m18s" or "Please retry in 45.2s"
  const humanDelay =
    /retry in\s+(?:(\d+)h)?(?:(\d+)m)?(\d+(?:\.\d+)?)s/i.exec(msg);
  if (humanDelay) {
    const hours = Number(humanDelay[1] ?? 0);
    const mins = Number(humanDelay[2] ?? 0);
    const secs = Number(humanDelay[3] ?? 0);
    const totalMs = Math.round((hours * 3600 + mins * 60 + secs) * 1000);
    if (Number.isFinite(totalMs) && totalMs > 0) return totalMs;
  }

  return null;
}

export function isDailyQuotaError(err: unknown): boolean {
  const status = extractErrorStatus(err);
  const msg =
    typeof err === "object" && err !== null && "message" in err
      ? String((err as { message?: unknown }).message ?? "")
      : String(err ?? "");
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: unknown }).code ?? "")
      : "";

  if (code === "QUOTA_EXHAUSTED") return true;
  if (status !== 429 && !msg.includes("RESOURCE_EXHAUSTED")) return false;

  if (/PerMinute|TokensPerMinute|requests per minute/i.test(msg)) {
    return false;
  }

  if (
    /PerDay|free_tier_requests|requests per day|daily quota|FreeTier/i.test(msg)
  ) {
    return true;
  }

  const retryMs = extractRetryDelayMs(err);
  return retryMs !== null && retryMs >= 5 * 60_000;
}

export function isTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === "AbortError" ||
    err.message.toLowerCase().includes("timed out") ||
    err.message.toLowerCase().includes("timeout")
  );
}

export function withTimeoutSignal<T>(
  runner: (signal: AbortSignal) => Promise<T>,
  ms: number,
  label: string
): Promise<T> {
  const controller = new AbortController();
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      controller.abort();
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);

    Promise.resolve()
      .then(() => runner(controller.signal))
      .then(
        (val) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(val);
        },
        (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      );
  });
}

export interface FallbackAttemptEvent {
  model: string;
  attempt: number;
  status: number;
  message: string;
  hasMoreModels: boolean;
}

export interface RunModelFallbackOptions<T> {
  runner: (model: string, supportsThinkingLow: boolean, abortSignal: AbortSignal) => Promise<T>;
  hasContent: (result: T) => boolean;
  preferredModels?: string[];
  getTimeoutMs?: (model: string) => number;
  cooldownMap: Map<string, number>;
  dailyQuotaMap?: Map<string, number>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  onAttemptFailed?: (event: FallbackAttemptEvent) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const MAX_DAILY_QUOTA_COOLDOWN_MS = 15 * 60_000;

export async function runModelFallback<T>(options: RunModelFallbackOptions<T>): Promise<T> {
  const {
    runner,
    hasContent,
    preferredModels = [INTERACTIVE_MODEL, REASONING_MODEL],
    getTimeoutMs = getDefaultTimeoutForModel,
    cooldownMap,
    dailyQuotaMap,
    now = Date.now,
    sleep = defaultSleep,
    onAttemptFailed,
  } = options;

  const currentTs = now();

  // Do not re-call models known to have exhausted their Free Tier daily quota
  const eligibleModels = dailyQuotaMap
    ? preferredModels.filter((m) => (dailyQuotaMap.get(m) ?? 0) <= currentTs)
    : preferredModels;

  if (eligibleModels.length === 0) {
    const quotaErr = new Error(
      "Gemini API free-tier daily quota was exceeded on all configured models. Please select a billing-enabled API key in Settings > Secrets or retry later."
    ) as Error & { status?: number; code?: string };
    quotaErr.status = 429;
    quotaErr.code = "QUOTA_EXHAUSTED";
    throw quotaErr;
  }

  const ready = eligibleModels.filter((m) => (cooldownMap.get(m) ?? 0) <= currentTs);
  const cooling = eligibleModels.filter((m) => (cooldownMap.get(m) ?? 0) > currentTs);
  const modelOrder = [...ready, ...cooling];

  let lastError: unknown;

  for (let modelIdx = 0; modelIdx < modelOrder.length; modelIdx++) {
    const model = modelOrder[modelIdx];
    const hasMoreModels = modelIdx < modelOrder.length - 1;
    const supportsThinkingLow = model === REASONING_MODEL;
    const timeoutMs = getTimeoutMs(model);
    // Allow 2 bounded retries with exponential backoff for transient 503/5xx spikes
    // (3 total attempts) when this is the last eligible model, or 1 retry otherwise.
    const maxAttempts = hasMoreModels ? 2 : 3;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const response = await withTimeoutSignal(
          (signal) => runner(model, supportsThinkingLow, signal),
          timeoutMs,
          `Model ${model}`
        );
        if (hasContent(response)) {
          return response;
        }
        throw new Error(`Empty response from ${model}`);
      } catch (err) {
        lastError = err;
        const status = extractErrorStatus(err);
        const message = err instanceof Error ? err.message.slice(0, 240) : String(err);

        onAttemptFailed?.({
          model,
          attempt: attempt + 1,
          status,
          message,
          hasMoreModels,
        });

        // Auth or bad-request errors will fail on every attempt — abort immediately
        if (status === 403 || status === 400) {
          throw err;
        }

        if (status === 429) {
          if (isDailyQuotaError(err)) {
            const parsedDelay = extractRetryDelayMs(err);
            const cooldownDuration = Math.min(
              parsedDelay ?? MAX_DAILY_QUOTA_COOLDOWN_MS,
              MAX_DAILY_QUOTA_COOLDOWN_MS
            );
            const until = now() + cooldownDuration;
            cooldownMap.set(model, until);
            dailyQuotaMap?.set(model, until);
          } else {
            const parsedDelay = extractRetryDelayMs(err);
            cooldownMap.set(model, now() + Math.min(parsedDelay ?? 35_000, 120_000));
          }
          break;
        }

        if (isTimeoutError(err)) {
          cooldownMap.set(model, now() + 30_000);
          break;
        }

        if (attempt < maxAttempts - 1 && isTransientStatus(status)) {
          await sleep(1_200 * (attempt + 1));
          continue;
        }
        break;
      }
    }
  }

  throw lastError;
}
