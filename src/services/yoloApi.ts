import type { Language } from "../types/eco";
import type {
  GeminiObjectAnalysis,
  ObjectCropPayload,
  YoloDetectedObject,
  YoloLocalizationProposal,
} from "../types/yolo";
import {
  normalizeGeminiVisionBatchScan,
  normalizeGeminiVisionScan,
  type GeminiVisionBatchScanPayload,
  type GeminiVisionScanPayload,
} from "../utils/hybridFusion";
import { normalizeGeminiObjectAnalysis } from "../utils/yoloPipeline";
import {
  isBenchmarkNoCacheEnabled,
  trackGeminiRequestEnd,
  trackGeminiRequestStart,
  type ImagePipelineTelemetry,
} from "../utils/scanTelemetry";

const GEMINI_ANALYZE_TIMEOUT_MS = 85_000;
const GEMINI_VISION_SINGLE_CLIENT_TIMEOUT_MS = 32_000;
const GEMINI_VISION_BATCH_CLIENT_TIMEOUT_MS = 65_000;
const GEMINI_ACTIVE_SLOT_EVENT = "evo:gemini-active-slot";

function notifyActiveGeminiSlot(slot: number | null | undefined): void {
  if (typeof window === "undefined") return;
  if (typeof slot !== "number" || !Number.isInteger(slot) || slot < 1 || slot > 5) return;
  window.dispatchEvent(new CustomEvent(GEMINI_ACTIVE_SLOT_EVENT, { detail: { slot } }));
}

export class GeminiAnalysisError extends Error {
  readonly httpStatus?: number;
  readonly code?: string;
  readonly isQuotaError: boolean;
  readonly isDailyQuotaExhausted: boolean;
  readonly isTransient: boolean;

  constructor(message: string, httpStatus?: number, code?: string) {
    super(message);
    this.name = "GeminiAnalysisError";
    this.httpStatus = httpStatus;
    this.code = code;
    this.isDailyQuotaExhausted = code === "QUOTA_EXHAUSTED";
    this.isQuotaError =
      httpStatus === 429 || code === "RATE_LIMIT" || code === "QUOTA_EXHAUSTED";
    this.isTransient =
      !this.isQuotaError &&
      (httpStatus === undefined ||
        httpStatus === 500 ||
        httpStatus === 502 ||
        httpStatus === 503 ||
        httpStatus === 504);
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function createLinkedController(timeoutMs: number, externalSignal?: AbortSignal): {
  controller: AbortController;
  cleanup: () => void;
  didTimeout: () => boolean;
} {
  const controller = new AbortController();
  let timedOut = false;

  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  return {
    controller,
    didTimeout: () => timedOut,
    cleanup: () => {
      globalThis.clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    },
  };
}

// In-memory cache to avoid redundant Gemini API calls for the same detection session
const geminiSessionCache = new Map<string, Record<string, GeminiObjectAnalysis>>();

export function buildGeminiCacheKey(
  imageFingerprint: string,
  objects: YoloDetectedObject[],
  language: Language
): string {
  const sig = objects
    .map(
      (o) =>
        `${o.objectId}:${o.detectedClass}:${Math.round(o.confidence * 100)}:${o.box2d
          .map((n) => Math.round(n))
          .join(",")}`
    )
    .join("|");
  return `${language}::${imageFingerprint}::${sig}`;
}

async function postAnalyzeObjectsOnce(params: {
  crops: ObjectCropPayload[];
  contextBase64: string;
  contextMimeType: string;
  language: Language;
  signal?: AbortSignal;
}): Promise<Array<Record<string, unknown>>> {
  const { controller, cleanup, didTimeout } = createLinkedController(
    GEMINI_ANALYZE_TIMEOUT_MS,
    params.signal
  );

  try {
    const response = await fetch("/api/analyze-objects", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "EVO-Client",
      },
      signal: controller.signal,
      body: JSON.stringify({
        language: params.language,
        imageContextBase64: params.contextBase64 || undefined,
        imageContextMimeType: params.contextMimeType || "image/jpeg",
        objects: params.crops,
      }),
    });

    let data: {
      success?: boolean;
      activeSlot?: number | null;
      analyses?: Array<Record<string, unknown>>;
      items?: Array<Record<string, unknown>>;
      objects?: Array<Record<string, unknown>>;
      detections?: Array<Record<string, unknown>>;
      code?: string;
      error?: string;
    } = {};

    try {
      const parsed = (await response.json()) as unknown;
      if (Array.isArray(parsed)) {
        data = { success: true, analyses: parsed as Array<Record<string, unknown>> };
      } else if (parsed && typeof parsed === "object") {
        data = parsed as typeof data;
      }
    } catch {
      throw new GeminiAnalysisError(
        "Gemini analysis service returned an unreadable response.",
        response.status,
        "INVALID_JSON"
      );
    }

    const resolvedAnalyses = Array.isArray(data.analyses)
      ? data.analyses
      : Array.isArray(data.items)
        ? data.items
        : Array.isArray(data.objects)
          ? data.objects
          : Array.isArray(data.detections)
            ? data.detections
            : null;

    if (!response.ok || !resolvedAnalyses) {
      throw new GeminiAnalysisError(
        data.error ||
          (response.status === 429
            ? "Gemini reached its temporary API rate limit. Your local ONNX segmentation mask is preserved—please retry in a few seconds."
            : "Detailed Gemini waste analysis is temporarily unavailable. Your local ONNX segmentation mask is preserved."),
        response.status,
        data.code
      );
    }

    if (typeof data.activeSlot === "number") {
      notifyActiveGeminiSlot(data.activeSlot);
    }

    return resolvedAnalyses;
  } catch (err) {
    if (err instanceof GeminiAnalysisError) {
      throw err;
    }
    if (didTimeout()) {
      throw new GeminiAnalysisError(
        "Gemini analysis timed out. Your local ONNX segmentation mask is preserved—click Retry to try again.",
        504,
        "TIMEOUT"
      );
    }
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new GeminiAnalysisError(
      "Unable to reach the Gemini analysis service right now. Your local ONNX segmentation mask is preserved.",
      undefined,
      "NETWORK_ERROR"
    );
  } finally {
    cleanup();
  }
}

async function postAnalyzeObjectsWithBackoff(params: {
  crops: ObjectCropPayload[];
  contextBase64: string;
  contextMimeType: string;
  language: Language;
  signal?: AbortSignal;
}): Promise<Array<Record<string, unknown>>> {
  try {
    return await postAnalyzeObjectsOnce(params);
  } catch (err) {
    if (
      err instanceof GeminiAnalysisError &&
      err.isTransient &&
      err.code !== "TIMEOUT" &&
      err.httpStatus !== 504 &&
      !params.signal?.aborted
    ) {
      await sleep(1_200, params.signal);
      return await postAnalyzeObjectsOnce(params);
    }
    throw err;
  }
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  const safeLimit = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx]);
    }
  }

  await Promise.all(Array.from({ length: safeLimit }, () => next()));
}

/**
 * Analyses a single locally segmented region via Gemini (/api/analyze-objects).
 */
export async function analyzeSingleObjectWithGemini(params: {
  object: YoloDetectedObject;
  crop: ObjectCropPayload;
  contextBase64: string;
  contextMimeType: string;
  language: Language;
  signal?: AbortSignal;
}): Promise<GeminiObjectAnalysis> {
  const rawAnalyses = await postAnalyzeObjectsWithBackoff({
    crops: [params.crop],
    contextBase64: params.contextBase64,
    contextMimeType: params.contextMimeType,
    language: params.language,
    signal: params.signal,
  });

  const matched =
    rawAnalyses.find(
      (item) =>
        item &&
        typeof item === "object" &&
        typeof item.objectId === "string" &&
        item.objectId.trim() === params.object.objectId
    ) ?? rawAnalyses[0];

  if (!matched || typeof matched !== "object") {
    throw new GeminiAnalysisError(
      `Gemini did not return an analysis for ${params.object.objectId}.`,
      502,
      "MISSING_OBJECT"
    );
  }

  return normalizeGeminiObjectAnalysis(matched, params.object);
}

/**
 * Calls the server-side Gemini endpoint (/api/analyze-objects) to analyse
 * each locally detected ONNX segmentation region individually.
 */
export async function analyzeYoloObjectsWithGemini(params: {
  objects: YoloDetectedObject[];
  crops: ObjectCropPayload[];
  contextBase64: string;
  contextMimeType: string;
  language: Language;
  cacheKey?: string;
  bypassCache?: boolean;
  signal?: AbortSignal;
}): Promise<{
  analysesById: Record<string, GeminiObjectAnalysis>;
  errorsById: Record<string, string>;
  missingObjectIds: string[];
  fromCache: boolean;
}> {
  const {
    objects,
    crops,
    contextBase64,
    contextMimeType,
    language,
    cacheKey,
    bypassCache,
    signal,
  } = params;

  if (cacheKey && !bypassCache) {
    const cached = geminiSessionCache.get(cacheKey);
    if (cached) {
      return {
        analysesById: cached,
        errorsById: {},
        missingObjectIds: objects
          .filter((o) => !cached[o.objectId])
          .map((o) => o.objectId),
        fromCache: true,
      };
    }
  }

  const cropById = new Map<string, ObjectCropPayload>(
    crops.map((c) => [c.objectId, c])
  );
  const analysesById: Record<string, GeminiObjectAnalysis> = {};
  const errorsById: Record<string, string> = {};

  let batchFailedErr: GeminiAnalysisError | null = null;

  try {
    const rawAnalyses = await postAnalyzeObjectsWithBackoff({
      crops,
      contextBase64,
      contextMimeType,
      language,
      signal,
    });

    const rawById = new Map<string, Record<string, unknown>>();
    for (const item of rawAnalyses) {
      if (item && typeof item === "object" && typeof item.objectId === "string") {
        rawById.set(item.objectId.trim(), item);
      }
    }

    for (const obj of objects) {
      const matched =
        rawById.get(obj.objectId) ??
        (objects.length === 1 ? rawAnalyses[0] : undefined);
      if (matched && typeof matched === "object") {
        analysesById[obj.objectId] = normalizeGeminiObjectAnalysis(matched, obj);
      }
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    if (err instanceof GeminiAnalysisError) {
      batchFailedErr = err;
      if (
        err.isQuotaError ||
        err.httpStatus === 403 ||
        err.httpStatus === 400 ||
        objects.length <= 1
      ) {
        throw err;
      }
    } else {
      throw new GeminiAnalysisError(
        "Unable to reach the Gemini analysis service right now. Your local ONNX segmentation mask is preserved."
      );
    }
  }

  const missingObjects = objects.filter((o) => !analysesById[o.objectId]);
  if (missingObjects.length > 0 && !signal?.aborted) {
    let hitQuota = false;
    await runWithConcurrency(missingObjects, 2, async (obj) => {
      if (hitQuota || signal?.aborted) {
        errorsById[obj.objectId] =
          "Gemini analysis skipped due to temporary rate limit. Click Retry on this object.";
        return;
      }
      const crop = cropById.get(obj.objectId) ?? {
        objectId: obj.objectId,
        detectedClass: obj.detectedClass,
        confidence: obj.confidence,
        box2d: obj.box2d,
        hasSegmentation: obj.hasSegmentation,
      };
      try {
        analysesById[obj.objectId] = await analyzeSingleObjectWithGemini({
          object: obj,
          crop,
          contextBase64,
          contextMimeType,
          language,
          signal,
        });
      } catch (singleErr) {
        if (singleErr instanceof DOMException && singleErr.name === "AbortError") {
          return;
        }
        if (singleErr instanceof GeminiAnalysisError && singleErr.isQuotaError) {
          hitQuota = true;
        }
        errorsById[obj.objectId] =
          singleErr instanceof Error
            ? singleErr.message
            : "Gemini analysis failed for this object. Click Retry to try again.";
      }
    });
  }

  const missingObjectIds = objects
    .filter((o) => !analysesById[o.objectId])
    .map((o) => o.objectId);

  if (Object.keys(analysesById).length === 0) {
    if (batchFailedErr) {
      throw batchFailedErr;
    }
    const firstMsg =
      Object.values(errorsById)[0] ||
      "Detailed Gemini waste analysis is temporarily unavailable. Your local ONNX segmentation mask is preserved.";
    throw new GeminiAnalysisError(firstMsg);
  }

  if (cacheKey && missingObjectIds.length === 0) {
    if (geminiSessionCache.size >= 24) {
      const firstKey = geminiSessionCache.keys().next().value;
      if (firstKey) geminiSessionCache.delete(firstKey);
    }
    geminiSessionCache.set(cacheKey, analysesById);
  }

  return {
    analysesById,
    errorsById,
    missingObjectIds,
    fromCache: false,
  };
}

function mapClientVisionHttpError(
  status: number,
  serverCode?: string,
  serverMessage?: string
): { code: string; message: string } {
  if (serverCode === "TIMEOUT" || status === 504) {
    return { code: "TIMEOUT", message: "Gemini classification timed out." };
  }
  if (serverCode === "QUOTA_EXHAUSTED") {
    return { code: "QUOTA_EXHAUSTED", message: "API rate limit or quota." };
  }
  if (serverCode === "RATE_LIMIT" || status === 429) {
    return { code: "RATE_LIMIT", message: "API rate limit or quota." };
  }
  if (serverCode === "AUTH_ERROR" || status === 401 || status === 403) {
    return { code: "AUTH_ERROR", message: "Authentication or configuration failure." };
  }
  if (serverCode === "INVALID_REQUEST" || status === 400 || status === 413) {
    return { code: "INVALID_REQUEST", message: "Invalid request." };
  }
  if (serverCode === "INVALID_JSON") {
    return { code: "INVALID_JSON", message: "Invalid AI response." };
  }
  if (status === 503 || status === 502 || status === 500) {
    return {
      code: serverCode || "UPSTREAM_UNAVAILABLE",
      message: "AI service temporarily unavailable.",
    };
  }
  return {
    code: serverCode || "UPSTREAM_UNAVAILABLE",
    message: serverMessage || "AI service temporarily unavailable.",
  };
}

/**
 * Calls server-side POST /api/vision-scan for a single compressed (<=1024px JPEG 0.85) image.
 * Strictly 1 request per call with ZERO automatic retries.
 */
export async function runGeminiVisionScan(params: {
  imageBase64: string;
  mimeType?: string;
  language: Language;
  yoloProposals?: readonly YoloLocalizationProposal[];
  batchId?: string;
  signal?: AbortSignal;
  telemetry?: ImagePipelineTelemetry;
}): Promise<GeminiVisionScanPayload> {
  const { controller, cleanup, didTimeout } = createLinkedController(
    GEMINI_VISION_SINGLE_CLIENT_TIMEOUT_MS,
    params.signal
  );
  const reqStartMs = trackGeminiRequestStart(params.telemetry);

  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Requested-With": "EVO-Client",
    };
    if (params.batchId) {
      headers["x-evo-batch-id"] = params.batchId;
    }
    if (isBenchmarkNoCacheEnabled()) {
      headers["x-evo-bench-nocache"] = "1";
    }
    const response = await fetch("/api/vision-scan", {
      method: "POST",
      credentials: "same-origin",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        imageBase64: params.imageBase64,
        mimeType: params.mimeType || "image/jpeg",
        language: params.language,
        ...(params.batchId ? { batchId: params.batchId } : {}),
      }),
    });
    if (params.telemetry) {
      params.telemetry.geminiStatus = response.status;
      params.telemetry.geminiRetries = 0;
    }

    let data: Record<string, unknown> = {};
    try {
      const parsedJson = (await response.json()) as unknown;
      if (Array.isArray(parsedJson)) {
        data = { objects: parsedJson };
      } else if (parsedJson && typeof parsedJson === "object") {
        data = parsedJson as Record<string, unknown>;
      } else {
        throw new Error("Non-object JSON payload");
      }
    } catch {
      throw new GeminiAnalysisError(
        "Invalid AI response.",
        response.status || 502,
        "INVALID_JSON"
      );
    }

    if (!response.ok) {
      const mapped = mapClientVisionHttpError(
        response.status,
        typeof data.code === "string" ? data.code : undefined,
        typeof data.error === "string" ? data.error.trim() : undefined
      );
      throw new GeminiAnalysisError(mapped.message, response.status, mapped.code);
    }

    const firstImageResult =
      Array.isArray(data.image_results) &&
      data.image_results.length > 0 &&
      data.image_results[0] &&
      typeof data.image_results[0] === "object"
        ? (data.image_results[0] as Record<string, unknown>)
        : null;

    const normalizedSource: Record<string, unknown> =
      Array.isArray(data.objects) ||
      Array.isArray(data.items) ||
      Array.isArray(data.detections) ||
      Array.isArray(data.results) ||
      Array.isArray(data.o)
        ? data
        : firstImageResult &&
            (Array.isArray(firstImageResult.objects) ||
              Array.isArray(firstImageResult.items) ||
              Array.isArray(firstImageResult.detections) ||
              Array.isArray(firstImageResult.results))
          ? {
              ...data,
              objects:
                firstImageResult.objects ??
                firstImageResult.items ??
                firstImageResult.detections ??
                firstImageResult.results,
            }
          : (() => {
              throw new GeminiAnalysisError("Invalid AI response.", 502, "INVALID_JSON");
            })();

    const normalized = normalizeGeminiVisionScan(normalizedSource);
    if (data._perf && typeof data._perf === "object") {
      normalized.serverPerf = data._perf as GeminiVisionScanPayload["serverPerf"];
      if (params.telemetry) {
        params.telemetry.geminiServerPerf = normalized.serverPerf;
      }
    }
    const reportedSlot =
      typeof data.activeSlot === "number"
        ? data.activeSlot
        : normalized.serverPerf?.activeSlot;
    notifyActiveGeminiSlot(reportedSlot);
    return normalized;
  } catch (err) {
    if (err instanceof GeminiAnalysisError) throw err;
    if (didTimeout()) {
      throw new GeminiAnalysisError("Gemini classification timed out.", 504, "TIMEOUT");
    }
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new GeminiAnalysisError("Connection error.", undefined, "NETWORK_ERROR");
  } finally {
    trackGeminiRequestEnd(reqStartMs, params.telemetry);
    cleanup();
  }
}

export interface GroupedVisionImageInput {
  image_id: string;
  imageBase64: string;
  mimeType?: string;
}

/**
 * Calls server-side POST /api/vision-scan ONCE with 1..6 compressed images together
 * in ONE synchronous multimodal Gemini request.
 *
 * Guarantees:
 * - Zero automatic retries (explicit user-initiated batch retry only).
 * - Zero silent fallback to separate per-image requests.
 * - Strict image_id verification on the returned image_results array.
 */
export async function runGeminiVisionScanBatch(params: {
  images: readonly GroupedVisionImageInput[];
  language: Language;
  batchId?: string;
  signal?: AbortSignal;
  telemetryByImageId?: Record<string, ImagePipelineTelemetry | undefined>;
}): Promise<GeminiVisionBatchScanPayload> {
  if (params.images.length === 0) {
    throw new GeminiAnalysisError("No images provided for grouped vision scan.", 400, "INVALID_REQUEST");
  }

  const timeoutMs =
    params.images.length > 1
      ? GEMINI_VISION_BATCH_CLIENT_TIMEOUT_MS
      : GEMINI_VISION_SINGLE_CLIENT_TIMEOUT_MS;
  const { controller, cleanup, didTimeout } = createLinkedController(timeoutMs, params.signal);

  const expectedIds = params.images.map((img) => img.image_id);
  const startTimes = new Map<string, number>();
  for (const id of expectedIds) {
    const t = params.telemetryByImageId?.[id];
    startTimes.set(id, trackGeminiRequestStart(t));
  }

  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Requested-With": "EVO-Client",
    };
    if (params.batchId) {
      headers["x-evo-batch-id"] = params.batchId;
    }
    if (isBenchmarkNoCacheEnabled()) {
      headers["x-evo-bench-nocache"] = "1";
    }

    const response = await fetch("/api/vision-scan", {
      method: "POST",
      credentials: "same-origin",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        images: params.images.map((img) => ({
          image_id: img.image_id,
          imageBase64: img.imageBase64,
          mimeType: img.mimeType || "image/jpeg",
        })),
        language: params.language,
        ...(params.batchId ? { batchId: params.batchId } : {}),
      }),
    });

    for (const id of expectedIds) {
      const t = params.telemetryByImageId?.[id];
      if (t) {
        t.geminiStatus = response.status;
        t.geminiRetries = 0;
      }
    }

    let data: Record<string, unknown> = {};
    try {
      data = (await response.json()) as Record<string, unknown>;
    } catch {
      throw new GeminiAnalysisError(
        "Invalid AI response.",
        response.status || 502,
        "INVALID_JSON"
      );
    }

    if (!response.ok) {
      const mapped = mapClientVisionHttpError(
        response.status,
        typeof data.code === "string" ? data.code : undefined,
        typeof data.error === "string" ? data.error.trim() : undefined
      );
      throw new GeminiAnalysisError(mapped.message, response.status, mapped.code);
    }

    let normalized: GeminiVisionBatchScanPayload;
    try {
      normalized = normalizeGeminiVisionBatchScan(data, expectedIds);
    } catch {
      throw new GeminiAnalysisError("Invalid AI response.", 502, "INVALID_JSON");
    }

    if (data._perf && typeof data._perf === "object") {
      normalized.serverPerf = data._perf as GeminiVisionBatchScanPayload["serverPerf"];
      for (const id of expectedIds) {
        const t = params.telemetryByImageId?.[id];
        if (t) {
          t.geminiServerPerf = normalized.serverPerf;
        }
      }
    }
    const reportedBatchSlot =
      typeof data.activeSlot === "number"
        ? data.activeSlot
        : normalized.serverPerf?.activeSlot;
    notifyActiveGeminiSlot(reportedBatchSlot);

    return normalized;
  } catch (err) {
    if (err instanceof GeminiAnalysisError) throw err;
    if (didTimeout()) {
      throw new GeminiAnalysisError("Gemini classification timed out.", 504, "TIMEOUT");
    }
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new GeminiAnalysisError("Connection error.", undefined, "NETWORK_ERROR");
  } finally {
    for (const id of expectedIds) {
      const t = params.telemetryByImageId?.[id];
      const startMs = startTimes.get(id) ?? performance.now();
      trackGeminiRequestEnd(startMs, t);
    }
    cleanup();
  }
}

