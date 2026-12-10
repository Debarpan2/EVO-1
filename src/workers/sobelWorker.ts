/// <reference lib="webworker" />
import { computeSobelGradientMap } from "../utils/sobelEdgeDetector";

export interface SobelWorkerRequest {
  id: number;
  width: number;
  height: number;
  bitmap?: ImageBitmap;
  rgbaBuffer?: ArrayBuffer;
}

export type SobelWorkerResponse =
  | {
      id: number;
      ok: true;
      width: number;
      height: number;
      magnitudesBuffer: ArrayBuffer;
      maxRawMagnitude: number;
    }
  | {
      id: number;
      ok: false;
      error: string;
    };

self.onmessage = (event: MessageEvent<SobelWorkerRequest>) => {
  const msg = event.data;
  if (!msg || typeof msg.id !== "number") return;

  try {
    let rgba: Uint8ClampedArray;
    if (msg.bitmap) {
      const canvas = new OffscreenCanvas(msg.width, msg.height);
      try {
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
          throw new Error("OffscreenCanvas 2D context unavailable in Sobel worker.");
        }
        ctx.drawImage(msg.bitmap, 0, 0, msg.width, msg.height);
        rgba = ctx.getImageData(0, 0, msg.width, msg.height).data;
      } finally {
        canvas.width = 0;
        canvas.height = 0;
        msg.bitmap.close();
      }
    } else if (msg.rgbaBuffer) {
      rgba = new Uint8ClampedArray(msg.rgbaBuffer);
    } else {
      throw new Error("Sobel worker received neither bitmap nor rgbaBuffer.");
    }

    const result = computeSobelGradientMap(rgba, msg.width, msg.height);
    const magBuffer = result.magnitudes.buffer as ArrayBuffer;
    const response: SobelWorkerResponse = {
      id: msg.id,
      ok: true,
      width: result.width,
      height: result.height,
      magnitudesBuffer: magBuffer,
      maxRawMagnitude: result.maxRawMagnitude,
    };
    self.postMessage(response, [magBuffer]);
  } catch (err) {
    const response: SobelWorkerResponse = {
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(response);
  }
};
