/**
 * Shared global FIFO mutex and runtime configuration for all browser
 * onnxruntime-web WASM operations (InferenceSession.create and session.run
 * across DSWD TinyUNet and Dual-YOLO).
 *
 * When running single-threaded WASM (numThreads = 1 inside non-crossOriginIsolated
 * preview iframes), invoking InferenceSession.create or session.run concurrently
 * across different ONNX models can collide inside the shared WASM module and
 * cause silent cold-start failures on the first scan. Serializing through one
 * lightweight global promise chain eliminates those first-scan races completely.
 */

import { recordOrtRuntimeConfig } from "./scanTelemetry";

// Match installed onnxruntime-web@1.31.1 WASM binaries on jsDelivr CDN
export const ORT_WASM_CDN_PATH =
  "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/";

let wasmConfigured = false;

export function configureOnnxWasmEnvironment(ortModule: {
  env: { wasm: { wasmPaths?: unknown; numThreads?: number } };
}): void {
  if (wasmConfigured) return;
  ortModule.env.wasm.wasmPaths = ORT_WASM_CDN_PATH;
  // Avoid SharedArrayBuffer worker errors inside non-crossOriginIsolated preview iframes
  if (typeof globalThis !== "undefined" && !globalThis.crossOriginIsolated) {
    ortModule.env.wasm.numThreads = 1;
  }
  recordOrtRuntimeConfig(ortModule.env.wasm.numThreads);
  wasmConfigured = true;
}

let globalOnnxWasmQueue: Promise<unknown> = Promise.resolve();

export function enqueueOnnxWasmTask<T>(task: () => Promise<T>): Promise<T> {
  const next = globalOnnxWasmQueue.then(task, task);
  globalOnnxWasmQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export interface TimedMutexResult<T> {
  value: T;
  waitMs: number;
  execMs: number;
}

export function enqueueOnnxWasmTaskTimed<T>(
  task: () => Promise<T>
): Promise<TimedMutexResult<T>> {
  const enqueuedAt = performance.now();
  return enqueueOnnxWasmTask(async () => {
    const startedAt = performance.now();
    const waitMs = Number((startedAt - enqueuedAt).toFixed(2));
    const value = await task();
    const execMs = Number((performance.now() - startedAt).toFixed(2));
    return { value, waitMs, execMs };
  });
}
