/**
 * Real-time Client-Side Sobel Edge Detection:
 * Grayscale -> 3x3 Gaussian blur -> Sobel gradient magnitude (0..255)
 * -> Thresholded high-contrast cyan / neon-green wireframe RGBA buffer.
 */

import {
  releaseCanvas,
  resolveDecodedImageSource,
  type DecodedImageSource,
} from "./imageLoader";
import type { SobelWorkerRequest, SobelWorkerResponse } from "../workers/sobelWorker";

export interface SobelGradientMap {
  width: number;
  height: number;
  /** Normalized Sobel gradient magnitudes in [0..255] */
  magnitudes: Uint8Array;
  maxRawMagnitude: number;
}

/**
 * Computes grayscale + 3x3 Gaussian blur + Sobel gradient magnitude map on an RGBA pixel buffer.
 * Keeping the magnitude map cached allows instant real-time threshold slider adjustments.
 */
export function computeSobelGradientMap(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): SobelGradientMap {
  const total = width * height;
  if (rgba.length < total * 4) {
    throw new Error(
      `Expected at least ${total * 4} RGBA bytes for ${width}x${height}, received ${rgba.length}.`
    );
  }

  const gray = new Float32Array(total);
  for (let i = 0, o = 0; i < total; i++, o += 4) {
    gray[i] = 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
  }

  // 3x3 Gaussian blur ([1,2,1; 2,4,2; 1,2,1] / 16) with hoisted row offsets
  const blurred = new Float32Array(total);
  const lastY = height - 1;
  const lastX = width - 1;
  for (let y = 1; y < lastY; y++) {
    const currRow = y * width;
    const prevRow = currRow - width;
    const nextRow = currRow + width;
    for (let x = 1; x < lastX; x++) {
      blurred[currRow + x] =
        (gray[prevRow + x - 1] +
          2 * gray[prevRow + x] +
          gray[prevRow + x + 1] +
          2 * gray[currRow + x - 1] +
          4 * gray[currRow + x] +
          2 * gray[currRow + x + 1] +
          gray[nextRow + x - 1] +
          2 * gray[nextRow + x] +
          gray[nextRow + x + 1]) *
        0.0625;
    }
  }

  // Copy border pixels cleanly so frame edges don't create false borders
  const bottomRow = lastY * width;
  for (let x = 0; x < width; x++) {
    blurred[x] = gray[x];
    blurred[bottomRow + x] = gray[bottomRow + x];
  }
  for (let y = 0; y < height; y++) {
    const row = y * width;
    blurred[row] = gray[row];
    blurred[row + lastX] = gray[row + lastX];
  }

  // Reuse `gray` buffer for Sobel raw magnitudes (saves 1 full-frame Float32Array allocation)
  const rawMag = gray;
  for (let x = 0; x < width; x++) {
    rawMag[x] = 0;
    rawMag[bottomRow + x] = 0;
  }
  for (let y = 0; y < height; y++) {
    const row = y * width;
    rawMag[row] = 0;
    rawMag[row + lastX] = 0;
  }

  let maxRawMagnitude = 0;
  for (let y = 1; y < lastY; y++) {
    const currRow = y * width;
    const prevRow = currRow - width;
    const nextRow = currRow + width;
    for (let x = 1; x < lastX; x++) {
      const tl = blurred[prevRow + x - 1];
      const tc = blurred[prevRow + x];
      const tr = blurred[prevRow + x + 1];
      const ml = blurred[currRow + x - 1];
      const mr = blurred[currRow + x + 1];
      const bl = blurred[nextRow + x - 1];
      const bc = blurred[nextRow + x];
      const br = blurred[nextRow + x + 1];

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const m = Math.sqrt(gx * gx + gy * gy);
      rawMag[currRow + x] = m;
      if (m > maxRawMagnitude) maxRawMagnitude = m;
    }
  }

  // Normalize to 0..255 (with a sensible minimum divisor so flat frames stay zeroed)
  const magnitudes = new Uint8Array(total);
  if (maxRawMagnitude > 1e-3) {
    const scale = 255 / Math.max(maxRawMagnitude, 64);
    for (let i = 0; i < total; i++) {
      const v = Math.round(rawMag[i] * scale);
      magnitudes[i] = v > 255 ? 255 : v;
    }
  }

  return {
    width,
    height,
    magnitudes,
    maxRawMagnitude,
  };
}

/**
 * Renders a precomputed SobelGradientMap into an RGBA overlay buffer using
 * crisp cyan (#22D3EE) -> neon emerald (#34D399) edge contours on a transparent canvas.
 */
export function renderSobelEdgesToRgba(
  gradientMap: SobelGradientMap,
  threshold = 42
): { rgba: Uint8ClampedArray; edgePixelCount: number } {
  const { width, height, magnitudes } = gradientMap;
  const total = width * height;
  const rgba = new Uint8ClampedArray(total * 4);
  const clampedThresh = Math.max(5, Math.min(240, Math.round(threshold)));
  const span = Math.max(1, 255 - clampedThresh);

  let edgePixelCount = 0;

  for (let i = 0; i < total; i++) {
    const m = magnitudes[i];
    if (m >= clampedThresh) {
      edgePixelCount += 1;
      const strength = Math.min(1, (m - clampedThresh) / span);
      const o = i * 4;
      // Blend from crisp cyan (34, 211, 238) on medium edges to luminous neon-green (52, 245, 168) on strong edges
      rgba[o] = Math.round(34 + strength * 18);
      rgba[o + 1] = Math.round(211 + strength * 34);
      rgba[o + 2] = Math.round(238 - strength * 70);
      rgba[o + 3] = Math.round(145 + strength * 105);
    }
  }

  return { rgba, edgePixelCount };
}

let sobelWorkerInstance: Worker | null = null;
let sobelWorkerFailed = false;
let sobelRequestId = 1;
const pendingSobelRequests = new Map<
  number,
  {
    resolve: (res: SobelGradientMap) => void;
    reject: (err: Error) => void;
  }
>();

function getOrCreateSobelWorker(): Worker | null {
  if (sobelWorkerFailed || typeof Worker === "undefined") return null;
  if (sobelWorkerInstance) return sobelWorkerInstance;

  try {
    const worker = new Worker(new URL("../workers/sobelWorker.ts", import.meta.url), {
      type: "module",
    });

    worker.onmessage = (event: MessageEvent<SobelWorkerResponse>) => {
      const msg = event.data;
      if (!msg || typeof msg.id !== "number") return;
      const pending = pendingSobelRequests.get(msg.id);
      if (!pending) return;
      pendingSobelRequests.delete(msg.id);

      if (msg.ok) {
        pending.resolve({
          width: msg.width,
          height: msg.height,
          magnitudes: new Uint8Array(msg.magnitudesBuffer),
          maxRawMagnitude: msg.maxRawMagnitude,
        });
      } else {
        pending.reject(new Error(msg.error));
      }
    };

    worker.onerror = (event: ErrorEvent) => {
      const errMsg = event.message || "Sobel Web Worker failed.";
      sobelWorkerFailed = true;
      sobelWorkerInstance = null;
      for (const [, pending] of pendingSobelRequests) {
        pending.reject(new Error(errMsg));
      }
      pendingSobelRequests.clear();
    };

    sobelWorkerInstance = worker;
    return worker;
  } catch {
    sobelWorkerFailed = true;
    return null;
  }
}

/**
 * Browser helper: extracts Sobel gradient map off the main thread inside a dedicated
 * Web Worker (using transferable ImageBitmap + zero-copy ArrayBuffer transfer) so Sobel
 * edge rendering never blocks primary YOLO/Gemini scanning. Falls back automatically
 * to main-thread canvas computation if Web Workers or OffscreenCanvas are unavailable.
 */
export async function extractSobelMapFromImage(
  imageSource: string | DecodedImageSource,
  maxDimension = 640
): Promise<SobelGradientMap> {
  const { resolved, ownsDecoded } = await resolveDecodedImageSource(imageSource);
  let canvas: HTMLCanvasElement | null = null;
  try {
    const natW = resolved.naturalWidth || 256;
    const natH = resolved.naturalHeight || 256;
    const scale = Math.min(1, maxDimension / Math.max(natW, natH));
    const w = Math.max(32, Math.round(natW * scale));
    const h = Math.max(32, Math.round(natH * scale));

    const worker = getOrCreateSobelWorker();
    if (worker) {
      try {
        const id = sobelRequestId++;
        if (
          typeof createImageBitmap === "function" &&
          typeof OffscreenCanvas !== "undefined"
        ) {
          const bitmap = await createImageBitmap(resolved.image);
          const req: SobelWorkerRequest = { id, width: w, height: h, bitmap };
          return await new Promise<SobelGradientMap>((resolve, reject) => {
            pendingSobelRequests.set(id, { resolve, reject });
            try {
              worker.postMessage(req, [bitmap]);
            } catch (postErr) {
              pendingSobelRequests.delete(id);
              try {
                bitmap.close();
              } catch {
                // Already detached or closed
              }
              reject(postErr);
            }
          });
        }

        // Fallback RGBA transfer when OffscreenCanvas is absent
        canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(resolved.image, 0, 0, w, h);
          const rgbaCopy = new Uint8ClampedArray(ctx.getImageData(0, 0, w, h).data);
          const buf = rgbaCopy.buffer as ArrayBuffer;
          const req: SobelWorkerRequest = { id, width: w, height: h, rgbaBuffer: buf };
          return await new Promise<SobelGradientMap>((resolve, reject) => {
            pendingSobelRequests.set(id, { resolve, reject });
            worker.postMessage(req, [buf]);
          });
        }
      } catch {
        sobelWorkerFailed = true;
        sobelWorkerInstance?.terminate();
        sobelWorkerInstance = null;
      }
    }

    canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("2D canvas context unavailable for Sobel edge detection.");
    }

    ctx.drawImage(resolved.image, 0, 0, w, h);
    const imageData = ctx.getImageData(0, 0, w, h);
    return computeSobelGradientMap(imageData.data, w, h);
  } finally {
    releaseCanvas(canvas);
    if (ownsDecoded) {
      resolved.release?.();
    }
  }
}
