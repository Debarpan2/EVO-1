import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  validateBatchFileSelection,
  validateSingleBatchFile,
} from "./batchScanner.ts";
import {
  buildProvisionalUnclassifiedObjects,
  normalizeGeminiVisionBatchScan,
  normalizeGeminiVisionScan,
} from "./hybridFusion.ts";
import {
  isSafeOrtAssetFilename,
  validateBase64ImagePayload,
} from "./serverSecurity.ts";
import { adaptCompactVisionBatchResponse } from "./visionBatchProtocol.ts";
import {
  createUserScopedRequestCache,
  isSafeUserScopedStoragePath,
} from "../services/supabaseScans.ts";
import {
  GeminiAnalysisError,
  runGeminiVisionScan,
  runGeminiVisionScanBatch,
} from "../services/yoloApi.ts";

describe("Production Readiness — Scanner Input & Batch Validation Failure Cases", () => {
  it("rejects empty, oversized (>10MB), SVG, PDF, and MIME-spoofed files while accepting valid files in mixed batches", () => {
    const mixedFiles = [
      { name: "bottle.jpg", type: "image/jpeg", size: 250_000 },
      { name: "corrupt.svg", type: "image/svg+xml", size: 12_000 },
      { name: "spoofed.jpg", type: "text/plain", size: 4_000 },
      { name: "too-big.png", type: "image/png", size: 12 * 1024 * 1024 },
      { name: "empty.webp", type: "image/webp", size: 0 },
      { name: "can.png", type: "image/png", size: 180_000 },
      { name: "box.webp", type: "image/webp", size: 310_000 },
    ];

    const outcome = validateBatchFileSelection(mixedFiles, 0, 6);
    assert.deepEqual(
      outcome.accepted.map((f) => f.name),
      ["bottle.jpg", "can.png", "box.webp"]
    );
    assert.equal(outcome.rejected.length, 4);
    assert.equal(outcome.limitExceeded, false);

    // Enforces strict 6-image ceiling even with 8 valid files
    const eightValid = Array.from({ length: 8 }, (_, i) => ({
      name: `photo_${i + 1}.jpg`,
      type: "image/jpeg",
      size: 100_000,
    }));
    const capped = validateBatchFileSelection(eightValid, 0, 6);
    assert.equal(capped.accepted.length, 6);
    assert.equal(capped.limitExceeded, true);
    assert.ok(capped.limitMessage);

    assert.equal(validateSingleBatchFile({ name: "doc.pdf", type: "application/pdf", size: 5000 }).valid, false);
  });

  it("rejects corrupted/spoofed base64 raster payloads on the server boundary", () => {
    const fakeSvgB64 = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>").toString("base64");
    const svgRes = validateBase64ImagePayload(fakeSvgB64, "image/jpeg", 5 * 1024 * 1024);
    assert.equal(svgRes.ok, false);

    const corruptB64 = "!!!not-valid-base64-at-all!!!".repeat(4);
    const corruptRes = validateBase64ImagePayload(corruptB64, "image/png", 5 * 1024 * 1024);
    assert.equal(corruptRes.ok, false);

    // Valid JPEG magic header passes
    const validJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array(64).fill(0x11)]).toString("base64");
    const okRes = validateBase64ImagePayload(validJpeg, "image/jpeg", 5 * 1024 * 1024);
    assert.equal(okRes.ok, true);
    if (okRes.ok) {
      assert.equal(okRes.detectedMimeType, "image/jpeg");
    }
  });
});

describe("Production Readiness — Gemini Failure, Malformed Response & Cancellation Recovery (Mocked)", () => {
  it("handles Gemini 504 timeout, 503 unavailable, 429 rate-limit, and malformed JSON without fabricating classifications", async () => {
    const originalFetch = globalThis.fetch;
    const validJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array(64).fill(0x22)]).toString("base64");

    const scenarios: Array<{
      name: string;
      response: () => Response;
      expectedCode: string;
    }> = [
      {
        name: "504 timeout",
        response: () =>
          new Response(JSON.stringify({ code: "TIMEOUT", error: "Upstream timed out" }), {
            status: 504,
            headers: { "Content-Type": "application/json" },
          }),
        expectedCode: "TIMEOUT",
      },
      {
        name: "503 unavailable",
        response: () =>
          new Response(JSON.stringify({ code: "UPSTREAM_UNAVAILABLE", error: "Service overloaded" }), {
            status: 503,
            headers: { "Content-Type": "application/json" },
          }),
        expectedCode: "UPSTREAM_UNAVAILABLE",
      },
      {
        name: "429 rate limit",
        response: () =>
          new Response(JSON.stringify({ code: "RATE_LIMIT", error: "Too many requests" }), {
            status: 429,
            headers: { "Content-Type": "application/json" },
          }),
        expectedCode: "RATE_LIMIT",
      },
      {
        name: "malformed non-JSON body",
        response: () => new Response("<html>502 Bad Gateway</html>", { status: 502 }),
        expectedCode: "INVALID_JSON",
      },
    ];

    try {
      for (const scenario of scenarios) {
        let calls = 0;
        globalThis.fetch = (async () => {
          calls += 1;
          return scenario.response();
        }) as typeof fetch;

        await assert.rejects(
          () =>
            runGeminiVisionScan({
              imageBase64: validJpeg,
              mimeType: "image/jpeg",
              language: "en",
            }),
          (err: unknown) => {
            assert.ok(err instanceof GeminiAnalysisError, `${scenario.name}: expected GeminiAnalysisError`);
            assert.equal(err.code, scenario.expectedCode, `${scenario.name}: code mismatch`);
            return true;
          }
        );
        // Strictly 1 request — zero hidden automatic retries
        assert.equal(calls, 1, `${scenario.name}: must not silently retry`);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }

    // Verify provisional fallback from YOLO proposals NEVER fabricates waste categories
    const provisional = buildProvisionalUnclassifiedObjects(
      [
        {
          proposalId: "P1",
          box2d: [100, 100, 500, 500],
          pixelBox: [100, 100, 500, 500],
          confidence: 0.88,
          origin: "v2",
        },
      ],
      1000,
      1000,
      "img_fail_1",
      "Gemini classification timed out."
    );
    assert.equal(provisional.objects.length, 1);
    assert.equal(provisional.objects[0].classificationStatus, "unclassified");
    assert.equal(provisional.objects[0].category, undefined);
    assert.equal(provisional.objects[0].analysis, null);
    assert.deepEqual(Object.values(provisional.categoryCounts), [0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("rejects missing OR duplicated image_id entries in both server adapter and client batch normalizer", () => {
    // Server adapter rejects duplicated image_id
    assert.throws(
      () =>
        adaptCompactVisionBatchResponse({
          parsed: {
            r: [
              { id: "img_1", o: [{ l: "Bottle", c: "Plastic", m: "PET", p: 0.9, b: [10, 10, 200, 200] }] },
              { id: "img_1", o: [{ l: "Can", c: "Metal", m: "Aluminium", p: 0.9, b: [20, 20, 220, 220] }] },
              { id: "img_2", o: [] },
            ],
          },
          expectedImageIds: ["img_1", "img_2"],
        }),
      /duplicate image_id/i
    );

    // Server adapter rejects missing image_id
    assert.throws(
      () =>
        adaptCompactVisionBatchResponse({
          parsed: {
            r: [{ id: "img_1", o: [] }],
          },
          expectedImageIds: ["img_1", "img_2"],
        }),
      /omitted results for image ID/i
    );

    // Client batch normalizer rejects duplicated image_id
    assert.throws(
      () =>
        normalizeGeminiVisionBatchScan(
          {
            image_results: [
              { image_id: "img_1", objects: [] },
              { image_id: "img_1", objects: [] },
              { image_id: "img_2", objects: [] },
            ],
          },
          ["img_1", "img_2"]
        ),
      /duplicate image_id/i
    );

    // Malformed single-image payload with background labels is safely sanitized without crashing
    const sanitized = normalizeGeminiVisionScan({
      objects: [
        { label: "Wooden Table", category: "Other", confidence: 0.99, box_2d: [0, 0, 1000, 1000] },
        { label: "Invalid Tiny Box", category: "Plastic", confidence: 0.9, box_2d: [10, 10, 12, 12] },
      ],
    });
    assert.equal(sanitized.objects.length, 0);
  });

  it("aborts cleanly with AbortError when cancelled mid-batch (simulating navigation away or user stop)", async () => {
    const originalFetch = globalThis.fetch;
    const controller = new AbortController();

    globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        const sig = init?.signal;
        if (sig?.aborted) {
          reject(new DOMException("Aborted", "AbortError"));
          return;
        }
        sig?.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true }
        );
      });
    }) as typeof fetch;

    try {
      const pending = runGeminiVisionScanBatch({
        images: [
          { image_id: "img_1", imageBase64: "QUJDREVGRw==", mimeType: "image/jpeg" },
          { image_id: "img_2", imageBase64: "SElKS0xNTg==", mimeType: "image/jpeg" },
        ],
        language: "en",
        signal: controller.signal,
      });

      controller.abort();

      await assert.rejects(
        () => pending,
        (err: unknown) => err instanceof DOMException && err.name === "AbortError"
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("Production Readiness — Supabase Cache Isolation & Security Boundaries", () => {
  it("isolates cached records strictly per userId, discards stale in-flight fetches on sign-out/save/delete", async () => {
    let clock = 1000;
    const cache = createUserScopedRequestCache<{ ok: boolean; userId?: string; tag: string }>(
      5 * 60 * 1000,
      () => clock
    );

    let fetchCount = 0;
    let activeUser = "user-alpha";

    // 1. User Alpha loads -> cached
    const r1 = await cache.getOrFetch({
      resolveUser: async () => ({ ok: true, userId: activeUser }),
      fetcher: async (uid) => {
        fetchCount += 1;
        return { ok: true, userId: uid, tag: `data-${uid}-${fetchCount}` };
      },
    });
    assert.equal(r1.tag, "data-user-alpha-1");

    // 2. Revisit within TTL -> cache hit (0 extra fetches)
    clock += 30_000;
    const r2 = await cache.getOrFetch({
      resolveUser: async () => ({ ok: true, userId: activeUser }),
      fetcher: async (uid) => {
        fetchCount += 1;
        return { ok: true, userId: uid, tag: `data-${uid}-${fetchCount}` };
      },
    });
    assert.equal(r2.tag, "data-user-alpha-1");
    assert.equal(fetchCount, 1);

    // 3. Switch to User Beta WITHOUT even calling invalidate -> User Alpha's cache is immediately discarded
    activeUser = "user-beta";
    const r3 = await cache.getOrFetch({
      resolveUser: async () => ({ ok: true, userId: activeUser }),
      fetcher: async (uid) => {
        fetchCount += 1;
        return { ok: true, userId: uid, tag: `data-${uid}-${fetchCount}` };
      },
    });
    assert.equal(r3.tag, "data-user-beta-2");
    assert.equal(fetchCount, 2);

    // 4. Stale in-flight fetch invalidated mid-flight (sign-out/delete) must NOT pollute cache
    let releaseSlowFetch!: () => void;
    const slowPromise = cache.getOrFetch({
      forceRefresh: true,
      resolveUser: async () => ({ ok: true, userId: activeUser }),
      fetcher: async (uid) => {
        await new Promise<void>((res) => {
          releaseSlowFetch = res;
        });
        return { ok: true, userId: uid, tag: "stale-inflight" };
      },
    });
    await new Promise((r) => setTimeout(r, 5));
    cache.invalidate();
    releaseSlowFetch();
    await slowPromise;
    assert.equal(cache.getSnapshot().hasEntry, false, "Invalidated in-flight fetch must not populate cache");
  });

  it("enforces strict user-scoped storage paths and same-origin ONNX WASM asset allowlist", () => {
    assert.equal(isSafeUserScopedStoragePath("user-123/batch-1/original.jpg", "user-123"), true);
    assert.equal(isSafeUserScopedStoragePath("user-999/batch-1/original.jpg", "user-123"), false);
    assert.equal(isSafeUserScopedStoragePath("user-123/../user-999/original.jpg", "user-123"), false);
    assert.equal(isSafeUserScopedStoragePath("/user-123/original.jpg", "user-123"), false);

    assert.equal(isSafeOrtAssetFilename("ort-wasm-simd-threaded.jsep.wasm"), true);
    assert.equal(isSafeOrtAssetFilename("ort-wasm-simd-threaded.jsep.mjs"), true);
    assert.equal(isSafeOrtAssetFilename("../package.json"), false);
    assert.equal(isSafeOrtAssetFilename("evil.js"), false);
  });
});
