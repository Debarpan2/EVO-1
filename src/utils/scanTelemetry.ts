/**
 * Lightweight browser-side performance telemetry collector for EVO AI's
 * hybrid scanning pipeline.
 *
 * Strictly records non-sensitive timing, concurrency, runtime capability,
 * and model metadata metrics — never stores raw image bytes, base64 payloads,
 * API keys, user emails, or private paths.
 */

export interface GeminiServerPerfMetadata {
  serverTotalMs?: number;
  geminiApiMs?: number;
  cacheHit?: boolean;
  modelUsed?: string;
  activeSlot?: number | null;
  modelVersion?: string;
  responseId?: string;
  finishReason?: string;
  attempts?: number;
  payloadBytes?: number;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
  };
}

export interface OnnxStageBreakdown {
  totalMs: number;
  initMs: number;
  preprocessMs: number;
  mutexWaitMs: number;
  sessionRunMs: number;
  postprocessMs: number;
  executionProvider?: string;
}

export interface ImagePipelineTelemetry {
  id: string;
  label: string;
  startOffsetMs: number;
  endOffsetMs?: number;
  totalMs?: number;
  decodeMs?: number;
  compressMs?: number;
  compressPayloadBytes?: number;
  compressWidth?: number;
  compressHeight?: number;
  naturalWidth?: number;
  naturalHeight?: number;
  sobelMs?: number;
  dswd?: OnnxStageBreakdown;
  dualYolo?: OnnxStageBreakdown;
  geminiStartOffsetMs?: number;
  geminiEndOffsetMs?: number;
  geminiHttpMs?: number;
  geminiStatus?: number;
  geminiRetries?: number;
  geminiServerPerf?: GeminiServerPerfMetadata;
  fusionMs?: number;
  renderCommitMs?: number;
  geminiSucceeded?: boolean;
  geminiError?: string | null;
  objectCount?: number;
  objectsSummary?: Array<{
    label: string;
    category: string;
    confidence: number;
    source?: string;
  }>;
}

export interface RuntimeCapabilitiesSnapshot {
  hardwareConcurrency: number | null;
  crossOriginIsolated: boolean;
  sharedArrayBufferAvailable: boolean;
  ortWasmNumThreads: number | null;
  webGpuSupported: boolean;
  webGpuAdapterAvailable: boolean | null;
  webGpuAdapterInfo?: string | null;
  dswdSessionCreates: number;
  dswdFirstInitMs: number | null;
  dwsgSessionCreates: number;
  dwsgFirstInitMs: number | null;
  yoloV2SessionCreates: number;
  yoloV2FirstInitMs: number | null;
  activeDswdEp: string | null;
  activeYoloEp: string | null;
}

export interface BatchRunTelemetry {
  runId: string;
  mode: "batch" | "single";
  startedAtIso: string;
  batchStartPerfMs: number;
  batchTotalMs?: number;
  firstUsefulResultMs?: number;
  fileValidationMs?: number;
  imagesRequested: number;
  succeededCount: number;
  failedCount: number;
  totalDetectedObjects: number;
  maxSimultaneousImages: number;
  maxSimultaneousGeminiRequests: number;
  images: ImagePipelineTelemetry[];
  runtime: RuntimeCapabilitiesSnapshot;
}

interface TelemetryStore {
  currentBatch: BatchRunTelemetry | null;
  history: BatchRunTelemetry[];
  activeImages: number;
  activeGeminiRequests: number;
  lastFileValidationMs: number;
  runtime: RuntimeCapabilitiesSnapshot;
}

const store: TelemetryStore = {
  currentBatch: null,
  history: [],
  activeImages: 0,
  activeGeminiRequests: 0,
  lastFileValidationMs: 0,
  runtime: {
    hardwareConcurrency:
      typeof navigator !== "undefined" && typeof navigator.hardwareConcurrency === "number"
        ? navigator.hardwareConcurrency
        : null,
    crossOriginIsolated:
      typeof globalThis !== "undefined" && Boolean(globalThis.crossOriginIsolated),
    sharedArrayBufferAvailable: typeof SharedArrayBuffer !== "undefined",
    ortWasmNumThreads: null,
    webGpuSupported: typeof navigator !== "undefined" && "gpu" in navigator,
    webGpuAdapterAvailable: null,
    webGpuAdapterInfo: null,
    dswdSessionCreates: 0,
    dswdFirstInitMs: null,
    dwsgSessionCreates: 0,
    dwsgFirstInitMs: null,
    yoloV2SessionCreates: 0,
    yoloV2FirstInitMs: null,
    activeDswdEp: null,
    activeYoloEp: null,
  },
};

let webGpuProbePromise: Promise<boolean> | null = null;

export function probeWebGpuCapability(): Promise<boolean> {
  if (webGpuProbePromise) return webGpuProbePromise;
  webGpuProbePromise = (async () => {
    try {
      const nav = typeof navigator !== "undefined" ? (navigator as Navigator & {
        gpu?: {
          requestAdapter?: () => Promise<{
            info?: { vendor?: string; architecture?: string; device?: string };
          } | null>;
        };
      }) : null;
      if (!nav?.gpu?.requestAdapter) {
        store.runtime.webGpuSupported = false;
        store.runtime.webGpuAdapterAvailable = false;
        return false;
      }
      store.runtime.webGpuSupported = true;
      const adapter = await nav.gpu.requestAdapter();
      if (!adapter) {
        store.runtime.webGpuAdapterAvailable = false;
        return false;
      }
      store.runtime.webGpuAdapterAvailable = true;
      const info = adapter.info;
      store.runtime.webGpuAdapterInfo = info
        ? [info.vendor, info.architecture, info.device].filter(Boolean).join(" / ") || "available"
        : "available";
      return true;
    } catch {
      store.runtime.webGpuAdapterAvailable = false;
      return false;
    }
  })();
  return webGpuProbePromise;
}

export function recordOrtRuntimeConfig(numThreads: number | undefined): void {
  store.runtime.ortWasmNumThreads = typeof numThreads === "number" ? numThreads : null;
}

export function recordModelSessionCreate(
  model: "dswd" | "dwsg" | "v2",
  initMs: number,
  executionProvider = "wasm"
): void {
  const rounded = Number(initMs.toFixed(2));
  if (model === "dswd") {
    store.runtime.dswdSessionCreates += 1;
    if (store.runtime.dswdFirstInitMs === null) {
      store.runtime.dswdFirstInitMs = rounded;
    }
    store.runtime.activeDswdEp = executionProvider;
  } else if (model === "dwsg") {
    store.runtime.dwsgSessionCreates += 1;
    if (store.runtime.dwsgFirstInitMs === null) {
      store.runtime.dwsgFirstInitMs = rounded;
    }
    store.runtime.activeYoloEp = executionProvider;
  } else {
    store.runtime.yoloV2SessionCreates += 1;
    if (store.runtime.yoloV2FirstInitMs === null) {
      store.runtime.yoloV2FirstInitMs = rounded;
    }
    store.runtime.activeYoloEp = executionProvider;
  }
}

export function recordFileValidationDuration(ms: number): void {
  store.lastFileValidationMs = Number(ms.toFixed(2));
}

export function beginBatchTelemetry(
  runId: string,
  mode: "batch" | "single",
  imagesRequested: number
): BatchRunTelemetry {
  void probeWebGpuCapability();
  const batch: BatchRunTelemetry = {
    runId,
    mode,
    startedAtIso: new Date().toISOString(),
    batchStartPerfMs: performance.now(),
    fileValidationMs: store.lastFileValidationMs,
    imagesRequested,
    succeededCount: 0,
    failedCount: 0,
    totalDetectedObjects: 0,
    maxSimultaneousImages: 0,
    maxSimultaneousGeminiRequests: 0,
    images: [],
    runtime: { ...store.runtime },
  };
  store.currentBatch = batch;
  store.activeImages = 0;
  store.activeGeminiRequests = 0;
  return batch;
}

export function beginImageTelemetry(id: string, label: string): ImagePipelineTelemetry {
  const now = performance.now();
  const batch = store.currentBatch;
  const startOffsetMs = batch ? Number((now - batch.batchStartPerfMs).toFixed(2)) : 0;
  const entry: ImagePipelineTelemetry = {
    id,
    label,
    startOffsetMs,
  };
  if (batch) {
    batch.images.push(entry);
    store.activeImages += 1;
    if (store.activeImages > batch.maxSimultaneousImages) {
      batch.maxSimultaneousImages = store.activeImages;
    }
  }
  return entry;
}

export function finishImageTelemetry(
  entry: ImagePipelineTelemetry,
  succeeded: boolean,
  objectCount: number
): void {
  const now = performance.now();
  const batch = store.currentBatch;
  const endOffsetMs = batch ? Number((now - batch.batchStartPerfMs).toFixed(2)) : 0;
  entry.endOffsetMs = endOffsetMs;
  entry.totalMs = Number((endOffsetMs - entry.startOffsetMs).toFixed(2));
  entry.objectCount = objectCount;

  if (batch) {
    store.activeImages = Math.max(0, store.activeImages - 1);
    if (succeeded) {
      batch.succeededCount += 1;
      batch.totalDetectedObjects += objectCount;
      if (batch.firstUsefulResultMs === undefined) {
        batch.firstUsefulResultMs = endOffsetMs;
      }
    } else {
      batch.failedCount += 1;
    }
  }
}

export function trackGeminiRequestStart(entry?: ImagePipelineTelemetry): number {
  const now = performance.now();
  store.activeGeminiRequests += 1;
  const batch = store.currentBatch;
  if (batch) {
    if (store.activeGeminiRequests > batch.maxSimultaneousGeminiRequests) {
      batch.maxSimultaneousGeminiRequests = store.activeGeminiRequests;
    }
    if (entry && entry.geminiStartOffsetMs === undefined) {
      entry.geminiStartOffsetMs = Number((now - batch.batchStartPerfMs).toFixed(2));
    }
  }
  return now;
}

export function trackGeminiRequestEnd(
  startedAtMs: number,
  entry?: ImagePipelineTelemetry
): number {
  const now = performance.now();
  store.activeGeminiRequests = Math.max(0, store.activeGeminiRequests - 1);
  const httpMs = Number((now - startedAtMs).toFixed(2));
  const batch = store.currentBatch;
  if (entry) {
    entry.geminiHttpMs = httpMs;
    if (batch) {
      entry.geminiEndOffsetMs = Number((now - batch.batchStartPerfMs).toFixed(2));
    }
  }
  return httpMs;
}

export function finishBatchTelemetry(): BatchRunTelemetry | null {
  const batch = store.currentBatch;
  if (!batch) return null;
  batch.batchTotalMs = Number((performance.now() - batch.batchStartPerfMs).toFixed(2));
  batch.runtime = { ...store.runtime };
  store.history.push(batch);
  if (store.history.length > 20) {
    store.history.shift();
  }
  return batch;
}

export function isBenchmarkNoCacheEnabled(): boolean {
  if (typeof window === "undefined") return false;
  const win = window as Window & { __evoPerfBypassCache?: boolean };
  return win.__evoPerfBypassCache === true;
}

export function getTelemetrySnapshot(): {
  currentBatch: BatchRunTelemetry | null;
  history: BatchRunTelemetry[];
  runtime: RuntimeCapabilitiesSnapshot;
} {
  return {
    currentBatch: store.currentBatch,
    history: store.history,
    runtime: { ...store.runtime },
  };
}

// Expose read-only inspection API on window for local automated benchmarking
if (typeof window !== "undefined") {
  const win = window as Window & {
    __evoPerf?: {
      getSnapshot: typeof getTelemetrySnapshot;
      probeWebGpu: typeof probeWebGpuCapability;
      clearHistory: () => void;
    };
  };
  win.__evoPerf = {
    getSnapshot: getTelemetrySnapshot,
    probeWebGpu: probeWebGpuCapability,
    clearHistory: () => {
      store.history = [];
      store.currentBatch = null;
    },
  };
}
