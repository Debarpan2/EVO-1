/**
 * Off-Main-Thread Local YOLO Localization Service (`waste_yolo_v2_best.onnx`).
 *
 * Phase 3 Architecture:
 * - Runs `waste_yolo_v2_best.onnx` inside a dedicated Web Worker (`src/workers/yoloWorker.ts`)
 *   with persistent ONNX Runtime WASM session caching and explicit `.dispose()` on tensors.
 * - Produces ONLY class-agnostic bounding-box localization proposals (`conf >= 0.25`,
 *   `NMS IoU = 0.45`) — NEVER assigns YOLO's predicted class label as the final waste category.
 * - Falls back automatically to main-thread WASM (with FIFO mutex + `.dispose()`) if
 *   Web Workers are unavailable in the runtime environment.
 */

import * as ort from "onnxruntime-web";
import type { YoloLocalizationProposal } from "../types/yolo";
import {
  DEFAULT_YOLO_CONFIDENCE_THRESHOLD,
  DUAL_YOLO_NMS_IOU_THRESHOLD,
  WASTE_YOLO_V2_INPUT_SIZE,
  WASTE_YOLO_V2_NUM_CLASSES,
  buildYoloLocalizationProposals,
  computeLetterboxTransform,
  decodeYoloLocalizationCandidates,
  isLikelyOnnxBinary,
  rgbaToYoloChwFloat32,
} from "../utils/dualYoloEnsemble";
import {
  releaseCanvas,
  resolveDecodedImageSource,
  type DecodedImageSource,
} from "../utils/imageLoader";
import { enqueueOnnxWasmTask } from "../utils/onnxWasmMutex";
import { recordModelSessionCreate, type OnnxStageBreakdown } from "../utils/scanTelemetry";
import type { YoloWorkerRequest, YoloWorkerResponse } from "../workers/yoloWorker";

const WASTE_YOLO_V2_MODEL_URL = "/waste_yolo_v2_best.onnx";

export type LocalModelStatus = "idle" | "loading" | "ready" | "error";

export interface LocalModelManifest {
  dwsg: string | null;
  v2: string | null;
}

export interface YoloLocalizationResult {
  proposals: YoloLocalizationProposal[];
  rawCount: number;
  modelsUsed: string[];
  executionMode: "worker-wasm" | "main-thread-wasm";
  inferenceTimeMs: number;
  naturalWidth: number;
  naturalHeight: number;
  stageTiming?: OnnxStageBreakdown;
}

let modelStatus: LocalModelStatus = "idle";
let modelError: string | null = null;
const statusListeners = new Set<(status: LocalModelStatus, error: string | null) => void>();

let manifestPromise: Promise<LocalModelManifest> | null = null;
let cachedManifest: LocalModelManifest | null = null;

// Dedicated Worker state
let workerInstance: Worker | null = null;
let workerFailed = false;
let nextRequestId = 1;
const pendingWorkerRequests = new Map<
  number,
  {
    resolve: (res: YoloWorkerResponse) => void;
    reject: (err: Error) => void;
  }
>();
let workerQueue: Promise<void> = Promise.resolve();
let preloadPromise: Promise<void> | null = null;

// Main-thread fallback session cache (used only if Worker creation fails)
let fallbackOrtConfigured = false;
let fallbackV2Session: ort.InferenceSession | null = null;
let fallbackV2Promise: Promise<ort.InferenceSession> | null = null;

function setLocalModelStatus(next: LocalModelStatus, err: string | null = null): void {
  modelStatus = next;
  modelError = err;
  for (const listener of statusListeners) {
    listener(next, err);
  }
}

export function getLocalModelStatus(): { status: LocalModelStatus; error: string | null } {
  return { status: modelStatus, error: modelError };
}

export function subscribeLocalModelStatus(
  listener: (status: LocalModelStatus, error: string | null) => void
): () => void {
  statusListeners.add(listener);
  listener(modelStatus, modelError);
  return () => {
    statusListeners.delete(listener);
  };
}

export interface HealthManifest {
  status?: string;
  aiConfigured?: boolean;
  localModels?: LocalModelManifest;
}

let healthManifestPromise: Promise<HealthManifest | null> | null = null;

export async function fetchHealthManifest(): Promise<HealthManifest | null> {
  if (!healthManifestPromise) {
    healthManifestPromise = fetch("/api/health", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as {
          status?: string;
          aiConfigured?: boolean;
          localModels?: { dwsg?: string | null; v2?: string | null; v2Onnx?: string | null };
        };
        const resolvedV2 =
          typeof json.localModels?.v2Onnx === "string"
            ? json.localModels.v2Onnx
            : typeof json.localModels?.v2 === "string"
              ? json.localModels.v2
              : WASTE_YOLO_V2_MODEL_URL;
        const localModels: LocalModelManifest = {
          dwsg: typeof json.localModels?.dwsg === "string" ? json.localModels.dwsg : null,
          v2: resolvedV2,
        };
        cachedManifest = localModels;
        return {
          status: json.status,
          aiConfigured: json.aiConfigured,
          localModels,
        };
      })
      .catch(() => null);
  }
  return healthManifestPromise;
}

export async function getLocalModelManifest(): Promise<LocalModelManifest> {
  if (cachedManifest) return cachedManifest;
  if (!manifestPromise) {
    manifestPromise = fetchHealthManifest().then((health) => {
      const manifest: LocalModelManifest = health?.localModels ?? {
        dwsg: null,
        v2: WASTE_YOLO_V2_MODEL_URL,
      };
      cachedManifest = manifest;
      return manifest;
    });
  }
  return manifestPromise;
}

function getOrCreateYoloWorker(): Worker | null {
  if (workerFailed || typeof Worker === "undefined") {
    return null;
  }
  if (workerInstance) {
    return workerInstance;
  }

  try {
    const worker = new Worker(new URL("../workers/yoloWorker.ts", import.meta.url), {
      type: "module",
    });

    worker.onmessage = (event: MessageEvent<YoloWorkerResponse>) => {
      const msg = event.data;
      if (!msg || typeof msg.id !== "number") return;
      const pending = pendingWorkerRequests.get(msg.id);
      if (!pending) return;
      pendingWorkerRequests.delete(msg.id);
      pending.resolve(msg);
    };

    worker.onerror = (event: ErrorEvent) => {
      const errMsg = event.message || "YOLO Web Worker encountered a fatal error.";
      workerFailed = true;
      workerInstance = null;
      for (const [, pending] of pendingWorkerRequests) {
        pending.reject(new Error(errMsg));
      }
      pendingWorkerRequests.clear();
    };

    workerInstance = worker;
    return worker;
  } catch {
    workerFailed = true;
    return null;
  }
}

function sendWorkerMessage(
  worker: Worker,
  request: YoloWorkerRequest,
  transferables: Transferable[] = []
): Promise<YoloWorkerResponse> {
  const run = () =>
    new Promise<YoloWorkerResponse>((resolve, reject) => {
      pendingWorkerRequests.set(request.id, { resolve, reject });
      try {
        worker.postMessage(request, transferables);
      } catch (err) {
        pendingWorkerRequests.delete(request.id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });

  // Serialize messages through the single worker FIFO queue so session init & run never collide
  const prev = workerQueue;
  let release!: () => void;
  workerQueue = new Promise<void>((r) => {
    release = r;
  });

  return prev.then(async () => {
    try {
      return await run();
    } finally {
      release();
    }
  });
}

async function loadFallbackV2Session(modelUrl: string): Promise<ort.InferenceSession> {
  if (fallbackV2Session) return fallbackV2Session;
  if (fallbackV2Promise) return fallbackV2Promise;

  if (!fallbackOrtConfigured) {
    ort.env.wasm.wasmPaths =
      typeof window !== "undefined" && window.location?.origin
        ? new URL("/ort/", window.location.origin).href
        : "/ort/";
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.simd = true;
    ort.env.wasm.proxy = false;
    fallbackOrtConfigured = true;
  }

  const nextPromise: Promise<ort.InferenceSession> = enqueueOnnxWasmTask(async () => {
    const startedAt = performance.now();
    const res = await fetch(modelUrl, { cache: "force-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${modelUrl}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!isLikelyOnnxBinary(bytes)) {
      throw new Error(`Invalid ONNX binary at ${modelUrl}`);
    }
    const session = await ort.InferenceSession.create(bytes, {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "all",
    });
    fallbackV2Session = session;
    recordModelSessionCreate("v2", performance.now() - startedAt, "wasm");
    return session;
  }).catch((err: unknown) => {
    fallbackV2Promise = null;
    throw err;
  });

  fallbackV2Promise = nextPromise;
  return nextPromise;
}

/**
 * Warms up the dedicated YOLO localization Web Worker on app startup so the first
 * user scan does not pay ONNX model fetch & session compilation latency.
 */
export async function preloadYoloLocalizer(): Promise<void> {
  if (modelStatus === "ready") return;
  if (preloadPromise) return preloadPromise;

  setLocalModelStatus("loading", null);
  preloadPromise = (async () => {
    const manifest = await getLocalModelManifest();
    const modelUrl = manifest.v2 || WASTE_YOLO_V2_MODEL_URL;
    const worker = getOrCreateYoloWorker();

    if (worker) {
      try {
        const res = await sendWorkerMessage(worker, {
          id: nextRequestId++,
          type: "preload",
          modelUrl,
        });
        if (!res.ok) {
          throw new Error(res.error);
        }
        if (res.type === "preload" && res.sessionCreated) {
          recordModelSessionCreate("v2", res.sessionInitMs, "worker-wasm");
        }
        setLocalModelStatus("ready", null);
        return;
      } catch {
        // Fall through to main-thread WASM fallback
        workerFailed = true;
        workerInstance?.terminate();
        workerInstance = null;
      }
    }

    await loadFallbackV2Session(modelUrl);
    setLocalModelStatus("ready", null);
  })().catch((err) => {
    preloadPromise = null;
    const message =
      err instanceof Error ? err.message : "Failed to initialize local YOLO localization model.";
    setLocalModelStatus("error", message);
    throw err;
  });

  return preloadPromise;
}

function createLetterboxedRgbaOnMainThread(
  img: CanvasImageSource,
  naturalWidth: number,
  naturalHeight: number,
  targetSize: number
): { rgba: Uint8ClampedArray; letterbox: ReturnType<typeof computeLetterboxTransform> } {
  const letterbox = computeLetterboxTransform(naturalWidth, naturalHeight, targetSize);
  let canvas: HTMLCanvasElement | null = null;
  try {
    canvas = document.createElement("canvas");
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("2D canvas context unavailable for YOLO letterbox preprocessing.");
    }
    ctx.fillStyle = "#727272";
    ctx.fillRect(0, 0, targetSize, targetSize);
    ctx.drawImage(
      img,
      0,
      0,
      naturalWidth,
      naturalHeight,
      letterbox.padX,
      letterbox.padY,
      letterbox.resizedWidth,
      letterbox.resizedHeight
    );
    const data = ctx.getImageData(0, 0, targetSize, targetSize).data;
    return { rgba: new Uint8ClampedArray(data), letterbox };
  } finally {
    releaseCanvas(canvas);
  }
}

async function runFallbackMainThreadLocalization(
  decoded: DecodedImageSource,
  modelUrl: string
): Promise<YoloLocalizationResult> {
  const totalStart = performance.now();
  const targetSize = WASTE_YOLO_V2_INPUT_SIZE;
  const sessionReused = fallbackV2Session !== null;

  const initStart = performance.now();
  const session = await loadFallbackV2Session(modelUrl);
  const modelInitMs = performance.now() - initStart;

  const preStart = performance.now();
  const { rgba, letterbox } = createLetterboxedRgbaOnMainThread(
    decoded.image,
    decoded.naturalWidth,
    decoded.naturalHeight,
    targetSize
  );
  const chw = rgbaToYoloChwFloat32(rgba, targetSize);
  const preprocessMs = performance.now() - preStart;

  let inputTensor: ort.Tensor | null = null;
  let outputTensor: ort.Tensor | null = null;

  try {
    const inferStart = performance.now();
    inputTensor = new ort.Tensor("float32", chw, [1, 3, targetSize, targetSize]);
    const inputName = session.inputNames[0] ?? "images";
    const outputName = session.outputNames[0] ?? "output0";
    const outputs = await enqueueOnnxWasmTask(() => session.run({ [inputName]: inputTensor! }));
    outputTensor = outputs[outputName] ?? Object.values(outputs)[0] ?? null;
    if (!outputTensor) {
      throw new Error("Fallback YOLO inference returned no output tensor.");
    }
    const outputData = new Float32Array(outputTensor.data as Float32Array);
    const outputDims = [...outputTensor.dims];
    const inferenceMs = performance.now() - inferStart;

    const postStart = performance.now();
    const rawCandidates = decodeYoloLocalizationCandidates(outputData, outputDims, {
      origin: "v2",
      letterbox,
      expectedNumClasses: WASTE_YOLO_V2_NUM_CLASSES,
      confidenceThreshold: DEFAULT_YOLO_CONFIDENCE_THRESHOLD,
    });
    const proposals = buildYoloLocalizationProposals(
      rawCandidates,
      decoded.naturalWidth,
      decoded.naturalHeight,
      DUAL_YOLO_NMS_IOU_THRESHOLD
    );
    const postprocessMs = performance.now() - postStart;
    const totalMs = performance.now() - totalStart;

    return {
      proposals,
      rawCount: rawCandidates.length,
      modelsUsed: ["waste_yolo_v2_best.onnx"],
      executionMode: "main-thread-wasm",
      inferenceTimeMs: Math.round(totalMs * 100) / 100,
      naturalWidth: decoded.naturalWidth,
      naturalHeight: decoded.naturalHeight,
      stageTiming: {
        initMs: Math.round((sessionReused ? 0 : modelInitMs) * 100) / 100,
        preprocessMs: Math.round(preprocessMs * 100) / 100,
        mutexWaitMs: 0,
        sessionRunMs: Math.round(inferenceMs * 100) / 100,
        postprocessMs: Math.round(postprocessMs * 100) / 100,
        totalMs: Math.round(totalMs * 100) / 100,
        executionProvider: "wasm",
      },
    };
  } finally {
    try {
      inputTensor?.dispose();
    } catch {
      // Ignore dispose error
    }
    try {
      outputTensor?.dispose();
    } catch {
      // Ignore dispose error
    }
  }
}

/**
 * Runs local YOLO object localization (`waste_yolo_v2_best.onnx`) in the dedicated Web Worker
 * (falling back automatically to main-thread WASM if Workers are unavailable).
 *
 * Returns class-agnostic normalized bounding-box proposals (`conf >= 0.25`, `IoU = 0.45`)
 * that are passed as location-only hints to Gemini Vision.
 */
export async function runYoloLocalization(
  imageSource: string | DecodedImageSource
): Promise<YoloLocalizationResult> {
  const { resolved, ownsDecoded } = await resolveDecodedImageSource(imageSource);

  try {
    const manifest = await getLocalModelManifest();
    const modelUrl = manifest.v2 || WASTE_YOLO_V2_MODEL_URL;
    const worker = getOrCreateYoloWorker();

    if (worker) {
      try {
        const id = nextRequestId++;
        let request: YoloWorkerRequest;
        let transferables: Transferable[] = [];

        let createdBitmap: ImageBitmap | null = null;
        if (
          typeof createImageBitmap === "function" &&
          typeof OffscreenCanvas !== "undefined"
        ) {
          createdBitmap = await createImageBitmap(resolved.image);
          request = {
            id,
            type: "localize",
            modelUrl,
            naturalWidth: resolved.naturalWidth,
            naturalHeight: resolved.naturalHeight,
            bitmap: createdBitmap,
          };
          transferables = [createdBitmap];
        } else {
          const { rgba } = createLetterboxedRgbaOnMainThread(
            resolved.image,
            resolved.naturalWidth,
            resolved.naturalHeight,
            WASTE_YOLO_V2_INPUT_SIZE
          );
          const buf = rgba.buffer as ArrayBuffer;
          request = {
            id,
            type: "localize",
            modelUrl,
            naturalWidth: resolved.naturalWidth,
            naturalHeight: resolved.naturalHeight,
            rgbaBuffer: buf,
            rgbaWidth: WASTE_YOLO_V2_INPUT_SIZE,
            rgbaHeight: WASTE_YOLO_V2_INPUT_SIZE,
          };
          transferables = [buf];
        }

        let res: YoloWorkerResponse;
        try {
          res = await sendWorkerMessage(worker, request, transferables);
        } catch (sendErr) {
          if (createdBitmap) {
            try {
              createdBitmap.close();
            } catch {
              // Already transferred or closed
            }
          }
          throw sendErr;
        }
        if (!res.ok || res.type !== "localize") {
          throw new Error(res.ok ? "Unexpected YOLO worker response type." : res.error);
        }

        if (res.sessionCreated) {
          recordModelSessionCreate("v2", res.sessionInitMs, "worker-wasm");
        }
        if (modelStatus !== "ready") {
          setLocalModelStatus("ready", null);
        }

        return {
          proposals: res.proposals,
          rawCount: res.rawCount,
          modelsUsed: res.modelsUsed,
          executionMode: "worker-wasm",
          inferenceTimeMs: res.inferenceTimeMs,
          naturalWidth: resolved.naturalWidth,
          naturalHeight: resolved.naturalHeight,
          stageTiming: {
            initMs: res.stageTiming.modelInitMs,
            preprocessMs: res.stageTiming.preprocessMs,
            mutexWaitMs: 0,
            sessionRunMs: res.stageTiming.inferenceMs,
            postprocessMs: res.stageTiming.postprocessMs,
            totalMs: res.stageTiming.totalMs,
            executionProvider: res.stageTiming.provider,
          },
        };
      } catch (workerErr) {
        console.warn("[EVO YOLO] Worker execution failed; falling back to main-thread WASM:", workerErr);
        workerFailed = true;
        workerInstance?.terminate();
        workerInstance = null;
      }
    }

    const fallbackResult = await runFallbackMainThreadLocalization(resolved, modelUrl);
    if (modelStatus !== "ready") {
      setLocalModelStatus("ready", null);
    }
    return fallbackResult;
  } finally {
    if (ownsDecoded) {
      resolved.release?.();
    }
  }
}
