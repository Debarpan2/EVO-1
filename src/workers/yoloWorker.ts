/// <reference lib="webworker" />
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
import { ORT_WASM_CDN_PATH } from "../utils/onnxWasmMutex";

export type YoloWorkerRequest =
  | {
      id: number;
      type: "preload";
      modelUrl: string;
    }
  | {
      id: number;
      type: "localize";
      modelUrl: string;
      naturalWidth: number;
      naturalHeight: number;
      bitmap?: ImageBitmap;
      rgbaBuffer?: ArrayBuffer;
      rgbaWidth?: number;
      rgbaHeight?: number;
    };

export type YoloWorkerResponse =
  | {
      id: number;
      type: "preload";
      ok: true;
      sessionCreated: boolean;
      sessionInitMs: number;
    }
  | {
      id: number;
      type: "localize";
      ok: true;
      sessionCreated: boolean;
      sessionInitMs: number;
      proposals: YoloLocalizationProposal[];
      rawCount: number;
      modelsUsed: string[];
      inferenceTimeMs: number;
      stageTiming: {
        modelInitMs: number;
        preprocessMs: number;
        inferenceMs: number;
        postprocessMs: number;
        totalMs: number;
        provider: "wasm";
      };
    }
  | {
      id: number;
      type: "preload" | "localize";
      ok: false;
      error: string;
    };

let ortConfigured = false;
let cachedSession: ort.InferenceSession | null = null;
let cachedModelUrl: string | null = null;

function configureOrt(): void {
  if (ortConfigured) return;
  ort.env.wasm.wasmPaths =
    typeof self !== "undefined" && self.location?.origin && self.location.origin !== "null"
      ? `${self.location.origin.replace(/\/+$/, "")}${ORT_WASM_CDN_PATH}`
      : ORT_WASM_CDN_PATH;
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.simd = true;
  ort.env.wasm.proxy = false;
  ortConfigured = true;
}

async function ensureSession(
  modelUrl: string
): Promise<{ session: ort.InferenceSession; sessionCreated: boolean; sessionInitMs: number }> {
  if (cachedSession && cachedModelUrl === modelUrl) {
    return { session: cachedSession, sessionCreated: false, sessionInitMs: 0 };
  }
  configureOrt();
  const startedAt = performance.now();
  const res = await fetch(modelUrl, { cache: "force-cache" });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${modelUrl}`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (!isLikelyOnnxBinary(bytes)) {
    throw new Error(`Invalid ONNX binary at ${modelUrl}`);
  }
  const session = await ort.InferenceSession.create(bytes, {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  });
  cachedSession = session;
  cachedModelUrl = modelUrl;
  return {
    session,
    sessionCreated: true,
    sessionInitMs: Math.round((performance.now() - startedAt) * 100) / 100,
  };
}

self.onmessage = async (event: MessageEvent<YoloWorkerRequest>) => {
  const msg = event.data;
  if (!msg || typeof msg.id !== "number") return;

  if (msg.type === "preload") {
    try {
      const { sessionCreated, sessionInitMs } = await ensureSession(msg.modelUrl);
      const response: YoloWorkerResponse = {
        id: msg.id,
        type: "preload",
        ok: true,
        sessionCreated,
        sessionInitMs,
      };
      self.postMessage(response);
    } catch (err) {
      const response: YoloWorkerResponse = {
        id: msg.id,
        type: "preload",
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
      self.postMessage(response);
    }
    return;
  }

  let inputTensor: ort.Tensor | null = null;
  let outputTensor: ort.Tensor | null = null;

  try {
    const totalStart = performance.now();
    const targetSize = WASTE_YOLO_V2_INPUT_SIZE;
    const { session, sessionCreated, sessionInitMs } = await ensureSession(msg.modelUrl);

    const preStart = performance.now();
    const letterbox = computeLetterboxTransform(msg.naturalWidth, msg.naturalHeight, targetSize);
    let rgba: Uint8ClampedArray;

    if (msg.bitmap) {
      const canvas = new OffscreenCanvas(targetSize, targetSize);
      try {
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
          throw new Error("OffscreenCanvas 2D context unavailable in YOLO worker.");
        }
        ctx.fillStyle = "#727272";
        ctx.fillRect(0, 0, targetSize, targetSize);
        ctx.drawImage(
          msg.bitmap,
          0,
          0,
          msg.naturalWidth,
          msg.naturalHeight,
          letterbox.padX,
          letterbox.padY,
          letterbox.resizedWidth,
          letterbox.resizedHeight
        );
        rgba = ctx.getImageData(0, 0, targetSize, targetSize).data;
      } finally {
        canvas.width = 0;
        canvas.height = 0;
        msg.bitmap.close();
      }
    } else if (msg.rgbaBuffer) {
      rgba = new Uint8ClampedArray(msg.rgbaBuffer);
    } else {
      throw new Error("YOLO worker received neither bitmap nor rgbaBuffer.");
    }

    const chw = rgbaToYoloChwFloat32(rgba, targetSize);
    const preprocessMs = performance.now() - preStart;

    const inferStart = performance.now();
    inputTensor = new ort.Tensor("float32", chw, [1, 3, targetSize, targetSize]);
    const inputName = session.inputNames[0] ?? "images";
    const outputName = session.outputNames[0] ?? "output0";
    const outputs = await session.run({ [inputName]: inputTensor });
    outputTensor = outputs[outputName] ?? Object.values(outputs)[0] ?? null;
    if (!outputTensor) {
      throw new Error("YOLO worker inference returned no output tensor.");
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
      msg.naturalWidth,
      msg.naturalHeight,
      DUAL_YOLO_NMS_IOU_THRESHOLD
    );
    const postprocessMs = performance.now() - postStart;
    const totalMs = performance.now() - totalStart;

    const response: YoloWorkerResponse = {
      id: msg.id,
      type: "localize",
      ok: true,
      sessionCreated,
      sessionInitMs,
      proposals,
      rawCount: rawCandidates.length,
      modelsUsed: ["waste_yolo_v2_best.onnx"],
      inferenceTimeMs: Math.round(totalMs * 100) / 100,
      stageTiming: {
        modelInitMs: Math.round(sessionInitMs * 100) / 100,
        preprocessMs: Math.round(preprocessMs * 100) / 100,
        inferenceMs: Math.round(inferenceMs * 100) / 100,
        postprocessMs: Math.round(postprocessMs * 100) / 100,
        totalMs: Math.round(totalMs * 100) / 100,
        provider: "wasm",
      },
    };
    self.postMessage(response);
  } catch (err) {
    const response: YoloWorkerResponse = {
      id: msg.id,
      type: "localize",
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(response);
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
};
