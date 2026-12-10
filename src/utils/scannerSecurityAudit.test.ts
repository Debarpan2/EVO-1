import test from "node:test";
import assert from "node:assert/strict";
import {
  SlidingWindowRateLimiter,
  detectImageFormatFromBytes,
  isSafeOrtAssetFilename,
  validateBase64ImagePayload,
} from "./serverSecurity.ts";
import { isAllowedSessionOriginRequest } from "./geminiSessionCookie.ts";
import { ORT_WASM_CDN_PATH, resolveSameOriginOrtWasmPath } from "./onnxWasmMutex.ts";
import { isSafeUserScopedStoragePath } from "../services/supabaseScans.ts";
import { computeSobelGradientMap } from "./sobelEdgeDetector.ts";

function padBytes(header: number[], totalLen = 32): Uint8Array {
  const out = new Uint8Array(totalLen);
  for (let i = 0; i < header.length; i += 1) {
    out[i] = header[i];
  }
  return out;
}

test("detectImageFormatFromBytes and validateBase64ImagePayload accept genuine raster formats", () => {
  const cases: Array<{ label: string; header: number[]; declared: string; expected: string }> = [
    {
      label: "JPEG",
      header: [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01],
      declared: "image/jpeg",
      expected: "image/jpeg",
    },
    {
      label: "PNG",
      header: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d],
      declared: "image/png",
      expected: "image/png",
    },
    {
      label: "WEBP",
      header: [0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50],
      declared: "image/webp",
      expected: "image/webp",
    },
    {
      label: "GIF89a",
      header: [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00],
      declared: "image/gif",
      expected: "image/gif",
    },
    {
      label: "HEIC",
      header: [0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63],
      declared: "image/heic",
      expected: "image/heic",
    },
  ];

  for (const tc of cases) {
    const bytes = padBytes(tc.header, 36);
    assert.equal(detectImageFormatFromBytes(bytes), tc.expected, tc.label);
    const b64 = Buffer.from(bytes).toString("base64");
    const result = validateBase64ImagePayload(b64, tc.declared, 1024);
    assert.equal(result.ok, true, `${tc.label} should pass validation`);
    if (result.ok) {
      assert.equal(result.detectedMimeType, tc.expected);
    }
  }
});

test("validateBase64ImagePayload rejects spoofed SVG, HTML, text, malformed base64, and oversized payloads", () => {
  const svgB64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString("base64");
  const htmlB64 = Buffer.from("<!DOCTYPE html><html><body><script>evil()</script></body></html>").toString("base64");
  const pdfB64 = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n").toString("base64");

  for (const spoofed of [svgB64, htmlB64, pdfB64]) {
    const res = validateBase64ImagePayload(spoofed, "image/jpeg", 4096);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, "INVALID_IMAGE");
  }

  // Unsupported MIME even with valid JPEG bytes
  const validJpegB64 = Buffer.from(
    padBytes([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01], 36)
  ).toString("base64");
  const badMime = validateBase64ImagePayload(validJpegB64, "image/svg+xml", 4096);
  assert.equal(badMime.ok, false);
  if (!badMime.ok) assert.equal(badMime.code, "UNSUPPORTED_FORMAT");

  // Malformed base64 characters
  const badB64 = validateBase64ImagePayload("!!!!not-valid-base64-payload-at-all!!!!", "image/jpeg", 4096);
  assert.equal(badB64.ok, false);
  if (!badB64.ok) assert.equal(badB64.code, "INVALID_IMAGE");

  // Payload size limit enforcement
  const tooLarge = validateBase64ImagePayload(validJpegB64, "image/jpeg", 16);
  assert.equal(tooLarge.ok, false);
  if (!tooLarge.ok) assert.equal(tooLarge.code, "PAYLOAD_TOO_LARGE");
});

test("isSafeOrtAssetFilename strictly whitelists onnxruntime-web assets and blocks traversal", () => {
  assert.equal(isSafeOrtAssetFilename("ort-wasm-simd-threaded.wasm"), true);
  assert.equal(isSafeOrtAssetFilename("ort-wasm-simd-threaded.mjs"), true);
  assert.equal(isSafeOrtAssetFilename("ort-wasm-simd-threaded.jsep.wasm"), true);

  assert.equal(isSafeOrtAssetFilename("../package.json"), false);
  assert.equal(isSafeOrtAssetFilename("ort-wasm/../../.env"), false);
  assert.equal(isSafeOrtAssetFilename("ort-wasm-simd-threaded.wasm.txt"), false);
  assert.equal(isSafeOrtAssetFilename("ort-wasm\\evil.wasm"), false);
  assert.equal(isSafeOrtAssetFilename("ort-wasm\0.wasm"), false);
  assert.equal(isSafeOrtAssetFilename("server.ts"), false);
  assert.equal(isSafeOrtAssetFilename(""), false);
});

test("ONNX Runtime WASM configuration resolves same-origin /ort/ with zero external CDN URLs", () => {
  assert.equal(ORT_WASM_CDN_PATH, "/ort/");
  assert.equal(ORT_WASM_CDN_PATH.includes("jsdelivr"), false);
  const resolved = resolveSameOriginOrtWasmPath();
  assert.equal(resolved.endsWith("/ort/"), true);
  assert.equal(resolved.includes("http://cdn") || resolved.includes("https://cdn"), false);
});

test("isSafeUserScopedStoragePath prevents cross-user access and path traversal", () => {
  const uid = "user-abc-123";
  assert.equal(isSafeUserScopedStoragePath(`${uid}/batch-1/original.jpg`, uid), true);
  assert.equal(isSafeUserScopedStoragePath(`${uid}/batch-1/annotated.webp`, uid), true);

  // Traversal & cross-user attacks must all be rejected
  assert.equal(isSafeUserScopedStoragePath(`${uid}/../other-user/original.jpg`, uid), false);
  assert.equal(isSafeUserScopedStoragePath(`${uid}/batch/../../other-user/file.jpg`, uid), false);
  assert.equal(isSafeUserScopedStoragePath(`other-user/batch-1/original.jpg`, uid), false);
  assert.equal(isSafeUserScopedStoragePath(`${uid}-spoof/batch-1/original.jpg`, uid), false);
  assert.equal(isSafeUserScopedStoragePath(`/${uid}/batch-1/original.jpg`, uid), false);
  assert.equal(isSafeUserScopedStoragePath(`${uid}//batch-1/original.jpg`, uid), false);
  assert.equal(isSafeUserScopedStoragePath(`${uid}\\batch-1\\original.jpg`, uid), false);
  assert.equal(isSafeUserScopedStoragePath(`${uid}/batch-1/\0original.jpg`, uid), false);
  assert.equal(isSafeUserScopedStoragePath(uid, uid), false);
});

test("isAllowedSessionOriginRequest blocks cross-origin CSRF POSTs while allowing EVO client requests", () => {
  const blockedCrossOrigin = isAllowedSessionOriginRequest({
    headers: {
      origin: "https://evil-attacker.example",
      host: "evo-ai.example",
    },
  });
  assert.equal(blockedCrossOrigin, false);

  const allowedSameOrigin = isAllowedSessionOriginRequest({
    headers: {
      origin: "https://evo-ai.example",
      host: "evo-ai.example",
    },
  });
  assert.equal(allowedSameOrigin, true);

  const allowedEvoHeader = isAllowedSessionOriginRequest({
    headers: {
      "x-requested-with": "EVO-Client",
      host: "evo-ai.example",
    },
  });
  assert.equal(allowedEvoHeader, true);
});

test("dedicated vision rate limiter enforces tighter per-IP cap than general API limiter", () => {
  let nowMs = 1_000_000;
  const visionLimiter = new SlidingWindowRateLimiter({
    windowMs: 60_000,
    maxRequests: 20,
  });

  for (let i = 0; i < 20; i += 1) {
    assert.equal(visionLimiter.check("198.51.100.10", nowMs), true);
  }
  assert.equal(visionLimiter.check("198.51.100.10", nowMs), false);
  // Distinct client IP remains unaffected
  assert.equal(visionLimiter.check("198.51.100.11", nowMs), true);

  // Recovers after 60s window expires
  nowMs += 61_000;
  assert.equal(visionLimiter.check("198.51.100.10", nowMs), true);
});

test("640px Sobel extraction reduces gradient buffer footprint by >55% vs 960px with intact edge output", () => {
  const makeSyntheticRgba = (w: number, h: number): Uint8ClampedArray => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const inside = x > w * 0.25 && x < w * 0.75 && y > h * 0.25 && y < h * 0.75;
        const v = inside ? 230 : 25;
        data[idx] = v;
        data[idx + 1] = v;
        data[idx + 2] = v;
        data[idx + 3] = 255;
      }
    }
    return data;
  };

  const map960 = computeSobelGradientMap(makeSyntheticRgba(960, 720), 960, 720);
  const map640 = computeSobelGradientMap(makeSyntheticRgba(640, 480), 640, 480);

  assert.ok(map640.maxRawMagnitude > 0, "640px Sobel must preserve strong edge response");
  const reductionRatio = 1 - map640.magnitudes.byteLength / map960.magnitudes.byteLength;
  assert.ok(
    reductionRatio > 0.55,
    `Expected >55% memory reduction, got ${(reductionRatio * 100).toFixed(1)}%`
  );
});
