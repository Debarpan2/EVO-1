import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { GenerateContentResponse } from "@google/genai";
import {
  GeminiKeyManager,
  classifyGeminiError,
  computeMsUntilNextPacificMidnight,
  type GeminiClientLike,
} from "./geminiKeyManager.ts";
import { INTERACTIVE_MODEL, REASONING_MODEL } from "./geminiFallback.ts";
import { createGeminiSessionId } from "./geminiSessionCookie.ts";

const KEY_A = "AIzaSyFailoverTestKeySlotAlpha_111111111";
const KEY_B = "AIzaSyFailoverTestKeySlotBravo_222222222";
const KEY_C = "AIzaSyFailoverTestKeySlotCharlie33333333";

function mockSuccessResponse(text: string): GenerateContentResponse {
  return {
    text,
    candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }],
    usageMetadata: {
      promptTokenCount: 120,
      candidatesTokenCount: 40,
      totalTokenCount: 160,
    },
  } as unknown as GenerateContentResponse;
}

function makeMockClient(
  handler: (params: Parameters<GeminiClientLike["models"]["generateContent"]>[0]) => Promise<GenerateContentResponse>
): GeminiClientLike {
  return {
    models: {
      generateContent: handler,
    },
  };
}

function makeRpdError(options?: {
  projectId?: string;
  retryDelay?: string;
  quotaId?: string;
}): Error {
  const projectSuffix = options?.projectId ? ` on projects/${options.projectId}` : "";
  const details: Array<Record<string, unknown>> = [
    {
      "@type": "type.googleapis.com/google.rpc.QuotaFailure",
      violations: [
        {
          ...(options?.projectId ? { subject: `projects/${options.projectId}` } : {}),
          quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests",
          quotaId: options?.quotaId ?? "GenerateRequestsPerDayPerProjectPerModel-FreeTier",
        },
      ],
    },
  ];
  if (options?.retryDelay) {
    details.push({
      "@type": "type.googleapis.com/google.rpc.RetryInfo",
      retryDelay: options.retryDelay,
    });
  }
  return new Error(
    JSON.stringify({
      error: {
        code: 429,
        status: "RESOURCE_EXHAUSTED",
        message: `You exceeded your current quota for GenerateRequestsPerDayPerProjectPerModel-FreeTier${projectSuffix}.`,
        details,
      },
    })
  );
}

function makeRpmError(retryDelay = "2s"): Error {
  return new Error(
    JSON.stringify({
      error: {
        code: 429,
        status: "RESOURCE_EXHAUSTED",
        message: "Quota exceeded for GenerateRequestsPerMinutePerProjectPerModel-FreeTier.",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
            violations: [
              {
                quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests",
                quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier",
              },
            ],
          },
          {
            "@type": "type.googleapis.com/google.rpc.RetryInfo",
            retryDelay,
          },
        ],
      },
    })
  );
}

function makeInvalidKeyError(): Error {
  return new Error(
    JSON.stringify({
      error: {
        code: 400,
        status: "INVALID_ARGUMENT",
        message: "API key not valid. Please pass a valid API key.",
        details: [{ reason: "API_KEY_INVALID" }],
      },
    })
  );
}

describe("GeminiKeyManager — Critical RPD Cycling & Automatic Failover (10 Mandatory Scenarios)", () => {
  // Test Case 1: Key A reaches RPD; Key B succeeds (preserving exact payload, prompt, image data, and selected model)
  it("Test 1: Key A reaches RPD; automatically switches to Key B and preserves original payload and model", async () => {
    const receivedCalls: Array<{
      slot: number;
      model: string;
      contents: unknown;
    }> = [];

    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_A,
        GEMINI_API_KEY_2: KEY_B,
      },
      sleep: async () => {},
      clientFactory: (_apiKey, slot) =>
        makeMockClient(async (params) => {
          receivedCalls.push({
            slot: slot.slot,
            model: params.model,
            contents: params.contents,
          });
          if (slot.slot === 1) {
            throw makeRpdError();
          }
          return mockSuccessResponse('{"o":[{"n":"PET Bottle","c":"Plastic"}]}');
        }),
    });

    const originalPayload = [
      { text: "Classify this waste item" },
      { inlineData: { mimeType: "image/jpeg", data: "BASE64_IMAGE_PAYLOAD_PRESERVED_001" } },
    ];

    const outcome = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      preferredModels: [INTERACTIVE_MODEL, REASONING_MODEL],
      maxTransientAttempts: 1,
      runner: ({ ai, model }) =>
        ai.models.generateContent({
          model,
          contents: originalPayload,
        }),
      hasContent: (r) => Boolean(r.text),
    });

    assert.equal(outcome.slot, 2);
    assert.equal(outcome.model, INTERACTIVE_MODEL, "Must preserve the selected primary model on failover");
    assert.equal(outcome.failovers, 1);
    assert.equal(outcome.slotSwitched, true);
    assert.equal(receivedCalls.length, 2);
    assert.equal(receivedCalls[0].slot, 1);
    assert.equal(receivedCalls[1].slot, 2);
    assert.deepEqual(
      receivedCalls[1].contents,
      originalPayload,
      "Must preserve the exact prompt and image payload without restarting the pipeline"
    );

    const status = manager.getSanitizedStatus();
    assert.equal(status.activeSlot, 2);
    assert.deepEqual(status.slots[0].rpdExhaustedModels, [INTERACTIVE_MODEL]);
    assert.ok(status.slots[0].quotaResetAt, "Exhausted slot must record its quota reset timestamp");
  });

  // Test Case 2: Key A and Key B are exhausted; Key C succeeds
  it("Test 2: Key A and Key B are RPD-exhausted; automatically cycles through to Key C and succeeds", async () => {
    const attemptSequence: number[] = [];

    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_A,
        GEMINI_API_KEY_2: KEY_B,
        GEMINI_API_KEY_3: KEY_C,
      },
      sleep: async () => {},
      clientFactory: (_apiKey, slot) =>
        makeMockClient(async () => {
          attemptSequence.push(slot.slot);
          if (slot.slot === 1 || slot.slot === 2) {
            throw makeRpdError();
          }
          return mockSuccessResponse('{"o":[{"n":"Aluminum Can","c":"Metal"}]}');
        }),
    });

    const outcome = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      preferredModels: [INTERACTIVE_MODEL, REASONING_MODEL],
      maxTransientAttempts: 1,
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "scan-img" }),
      hasContent: (r) => Boolean(r.text),
    });

    assert.equal(outcome.slot, 3);
    assert.equal(outcome.model, INTERACTIVE_MODEL);
    assert.equal(outcome.failovers, 2);
    assert.deepEqual(attemptSequence, [1, 2, 3]);
    assert.equal(manager.getSanitizedStatus().activeSlot, 3);
  });

  // Test Case 3: All configured keys are exhausted; clear error returned
  it("Test 3: all configured keys are RPD-exhausted; returns clear 429 QUOTA_EXHAUSTED error", async () => {
    const attempts: Array<{ slot: number; model: string }> = [];

    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_A,
        GEMINI_API_KEY_2: KEY_B,
        GEMINI_API_KEY_3: KEY_C,
      },
      sleep: async () => {},
      clientFactory: (_apiKey, slot) =>
        makeMockClient(async ({ model }) => {
          attempts.push({ slot: slot.slot, model });
          throw makeRpdError();
        }),
    });

    await assert.rejects(
      () =>
        manager.executeWithModelFallback({
          feature: "scanner",
          requestType: "vision_scan",
          preferredModels: [INTERACTIVE_MODEL],
          maxTransientAttempts: 1,
          runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "scan-img" }),
          hasContent: (r) => Boolean(r.text),
        }),
      (err: unknown) => {
        const rec = err as { status?: number; code?: string; message?: string };
        assert.equal(rec.status, 429);
        assert.equal(rec.code, "QUOTA_EXHAUSTED");
        assert.match(rec.message ?? "", /daily quota|RPD/i);
        return true;
      }
    );

    assert.deepEqual(
      attempts.map((a) => a.slot),
      [1, 2, 3],
      "Every eligible key should be attempted once before reporting total exhaustion"
    );

    // Follow-up request while all keys remain exhausted makes 0 upstream calls
    const beforeCalls = attempts.length;
    await assert.rejects(
      () =>
        manager.executeWithModelFallback({
          feature: "scanner",
          requestType: "vision_scan",
          preferredModels: [INTERACTIVE_MODEL],
          maxTransientAttempts: 1,
          runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "scan-img-2" }),
          hasContent: (r) => Boolean(r.text),
        }),
      (err: unknown) => (err as { code?: string }).code === "QUOTA_EXHAUSTED"
    );
    assert.equal(attempts.length, beforeCalls, "Must not send requests to any exhausted key");
  });

  // Test Case 4: Exhausted key is skipped on subsequent requests (even with stale session cookie pointing to Key A)
  it("Test 4: RPD-exhausted Key A is skipped with zero upstream calls on all subsequent requests", async () => {
    const slotsCalled: number[] = [];

    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_A,
        GEMINI_API_KEY_2: KEY_B,
      },
      sleep: async () => {},
      clientFactory: (_apiKey, slot) =>
        makeMockClient(async () => {
          slotsCalled.push(slot.slot);
          if (slot.slot === 1) {
            throw makeRpdError();
          }
          return mockSuccessResponse('{"o":[{"n":"Cardboard Box","c":"Cardboard"}]}');
        }),
    });

    const sid1 = createGeminiSessionId();
    const first = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      preferredModels: [INTERACTIVE_MODEL],
      sessionId: sid1,
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "img-1" }),
      hasContent: (r) => Boolean(r.text),
    });
    assert.equal(first.slot, 2);
    assert.deepEqual(slotsCalled, [1, 2]);

    // Subsequent requests from same session AND a new session with stale cookie pointing to slot 1
    const sid2 = createGeminiSessionId();
    const staleSlot1Fp = manager.getSanitizedStatus().slots[0].fingerprint;
    for (let i = 0; i < 4; i++) {
      const out = await manager.executeWithModelFallback({
        feature: "scanner",
        requestType: "vision_scan",
        preferredModels: [INTERACTIVE_MODEL],
        sessionId: i % 2 === 0 ? sid1 : sid2,
        cookieHint:
          i % 2 === 1
            ? { sid: sid2, slot: 1, fp: staleSlot1Fp, projectId: "project:default" }
            : null,
        runner: ({ ai, model }) => ai.models.generateContent({ model, contents: `img-${i + 2}` }),
        hasContent: (r) => Boolean(r.text),
      });
      assert.equal(out.slot, 2);
      assert.equal(out.failovers, 0);
    }

    assert.deepEqual(
      slotsCalled,
      [1, 2, 2, 2, 2, 2],
      "Slot 1 must never be called again after RPD exhaustion"
    );
  });

  // Test Case 5: Temporary RPM limitation does not permanently disable a key
  it("Test 5: temporary RPM rate limit backs off and retries on the same key without disabling or rotating it", async () => {
    let nowMs = Date.UTC(2026, 4, 15, 18, 0, 0);
    const sleeps: number[] = [];
    const slotsCalled: number[] = [];
    let attemptNum = 0;

    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_A,
        GEMINI_API_KEY_2: KEY_B,
      },
      now: () => nowMs,
      sleep: async (ms) => {
        sleeps.push(ms);
        nowMs += ms;
      },
      random: () => 0.5,
      clientFactory: (_apiKey, slot) =>
        makeMockClient(async () => {
          slotsCalled.push(slot.slot);
          attemptNum += 1;
          if (attemptNum === 1) {
            throw makeRpmError("2s");
          }
          return mockSuccessResponse('{"o":[{"n":"Glass Jar","c":"Glass"}]}');
        }),
    });

    const outcome = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      preferredModels: [INTERACTIVE_MODEL],
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "img-rpm" }),
      hasContent: (r) => Boolean(r.text),
    });

    assert.equal(outcome.slot, 1);
    assert.equal(outcome.failovers, 0);
    assert.deepEqual(slotsCalled, [1, 1], "Must retry on slot 1 and never rotate on temporary RPM");
    assert.equal(sleeps.length, 1);
    assert.equal(sleeps[0], 2075);

    const status = manager.getSanitizedStatus();
    assert.equal(status.slots[0].health, "healthy");
    assert.deepEqual(status.slots[0].rpdExhaustedModels, []);
  });

  // Test Case 6: Invalid API key is identified and skipped
  it("Test 6: invalid API key is marked unavailable, fails over immediately, and is skipped on subsequent calls", async () => {
    const slotsCalled: number[] = [];

    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_A,
        GEMINI_API_KEY_2: KEY_B,
      },
      sleep: async () => {},
      clientFactory: (_apiKey, slot) =>
        makeMockClient(async () => {
          slotsCalled.push(slot.slot);
          if (slot.slot === 1) {
            throw makeInvalidKeyError();
          }
          return mockSuccessResponse('{"o":[{"n":"Paper Bag","c":"Paper"}]}');
        }),
    });

    const out1 = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      preferredModels: [INTERACTIVE_MODEL],
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "img-1" }),
      hasContent: (r) => Boolean(r.text),
    });
    assert.equal(out1.slot, 2);
    assert.equal(out1.failovers, 1);

    const status = manager.getSanitizedStatus();
    assert.equal(status.slots[0].health, "unavailable");
    assert.equal(status.slots[0].failureCategory, "credential_invalid");
    assert.equal(status.slots[1].health, "healthy");

    // Subsequent call skips invalid slot 1 directly
    const out2 = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      preferredModels: [INTERACTIVE_MODEL],
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "img-2" }),
      hasContent: (r) => Boolean(r.text),
    });
    assert.equal(out2.slot, 2);
    assert.deepEqual(slotsCalled, [1, 2, 2]);
  });

  // Test Case 7: Temporary network error does not trigger unnecessary key rotation
  it("Test 7: temporary network error retries with backoff on the same key and does NOT rotate keys", async () => {
    const sleeps: number[] = [];
    const slotsCalled: number[] = [];
    let attemptNum = 0;

    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_A,
        GEMINI_API_KEY_2: KEY_B,
      },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      random: () => 0.5,
      clientFactory: (_apiKey, slot) =>
        makeMockClient(async () => {
          slotsCalled.push(slot.slot);
          attemptNum += 1;
          if (attemptNum <= 2) {
            throw new Error("fetch failed: ECONNRESET socket hang up");
          }
          return mockSuccessResponse('{"o":[{"n":"Tin Can","c":"Metal"}]}');
        }),
    });

    const outcome = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      preferredModels: [INTERACTIVE_MODEL],
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "img-net" }),
      hasContent: (r) => Boolean(r.text),
    });

    assert.equal(outcome.slot, 1);
    assert.equal(outcome.failovers, 0);
    assert.deepEqual(slotsCalled, [1, 1, 1], "Network errors must retry on slot 1 without rotating to slot 2");
    assert.equal(sleeps.length, 2);
    assert.equal(manager.getSanitizedStatus().slots[0].health, "healthy");
  });

  // Test Case 8: Multiple simultaneous scan requests do not cause key-selection race conditions
  it("Test 8: simultaneous scan requests converge cleanly onto Key B without double-skipping or corrupting Key C", async () => {
    const slotsCalled: number[] = [];

    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_A,
        GEMINI_API_KEY_2: KEY_B,
        GEMINI_API_KEY_3: KEY_C,
      },
      sleep: async () => {},
      clientFactory: (_apiKey, slot) =>
        makeMockClient(async () => {
          slotsCalled.push(slot.slot);
          // Slight async delay so all 6 requests overlap in flight
          await new Promise((r) => setTimeout(r, 8));
          if (slot.slot === 1) {
            throw makeRpdError();
          }
          return mockSuccessResponse(`ok-slot-${slot.slot}`);
        }),
    });

    const outcomes = await Promise.all(
      Array.from({ length: 6 }, (_, idx) =>
        manager.executeWithModelFallback({
          feature: "scanner",
          requestType: "vision_scan",
          preferredModels: [INTERACTIVE_MODEL],
          maxTransientAttempts: 1,
          runner: ({ ai, model }) => ai.models.generateContent({ model, contents: `concurrent-${idx}` }),
          hasContent: (r) => Boolean(r.text),
        })
      )
    );

    assert.equal(outcomes.length, 6);
    assert.equal(
      outcomes.every((o) => o.slot === 2 && o.model === INTERACTIVE_MODEL),
      true,
      "All 6 concurrent requests must converge onto slot 2"
    );
    assert.equal(
      slotsCalled.includes(3),
      false,
      "Concurrent failover must NOT race and double-skip healthy slot 2 to slot 3"
    );

    const status = manager.getSanitizedStatus();
    assert.equal(status.activeSlot, 2);
    assert.deepEqual(status.slots[0].rpdExhaustedModels, [INTERACTIVE_MODEL]);
    assert.deepEqual(status.slots[1].rpdExhaustedModels, []);
    assert.deepEqual(status.slots[2].rpdExhaustedModels, []);
  });

  // Test Case 9: Batch scanning continues to work correctly after failover
  it("Test 9: 6-image grouped batch scan fails over cleanly from Key A to Key B and subsequent batches start on Key B", async () => {
    const batchCalls: Array<{ slot: number; imageCount: number }> = [];

    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_A,
        GEMINI_API_KEY_2: KEY_B,
      },
      sleep: async () => {},
      clientFactory: (_apiKey, slot) =>
        makeMockClient(async ({ contents }) => {
          const parts = Array.isArray(contents) ? contents : [];
          const imageCount = parts.filter(
            (p) => typeof p === "object" && p !== null && "inlineData" in p
          ).length;
          batchCalls.push({ slot: slot.slot, imageCount });
          if (slot.slot === 1) {
            throw makeRpdError();
          }
          return mockSuccessResponse(
            JSON.stringify({
              r: Array.from({ length: imageCount }, (_, i) => ({
                i: `img_${i + 1}`,
                o: [{ n: `Item ${i + 1}`, c: "Plastic" }],
              })),
            })
          );
        }),
    });

    const sid = createGeminiSessionId();
    const sixImageParts = [
      { text: "Analyze all 6 images in one grouped request" },
      ...Array.from({ length: 6 }, (_, i) => ({
        inlineData: { mimeType: "image/jpeg", data: `IMG_DATA_${i + 1}` },
      })),
    ];

    const batch1 = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      preferredModels: [INTERACTIVE_MODEL, REASONING_MODEL],
      maxTransientAttempts: 1,
      sessionId: sid,
      batchId: "grouped_batch_001",
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: sixImageParts }),
      hasContent: (r) => Boolean(r.text),
    });

    assert.equal(batch1.slot, 2);
    assert.equal(batch1.model, INTERACTIVE_MODEL);
    assert.equal(batch1.failovers, 1);
    assert.deepEqual(batchCalls, [
      { slot: 1, imageCount: 6 },
      { slot: 2, imageCount: 6 },
    ]);
    assert.equal(manager.getBatchLock("grouped_batch_001")?.slot, 2);

    // Second 6-image batch goes straight to slot 2 (0 calls to exhausted slot 1)
    const batch2 = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      preferredModels: [INTERACTIVE_MODEL, REASONING_MODEL],
      maxTransientAttempts: 1,
      sessionId: sid,
      batchId: "grouped_batch_002",
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: sixImageParts }),
      hasContent: (r) => Boolean(r.text),
    });

    assert.equal(batch2.slot, 2);
    assert.equal(batch2.failovers, 0);
    assert.deepEqual(batchCalls, [
      { slot: 1, imageCount: 6 },
      { slot: 2, imageCount: 6 },
      { slot: 2, imageCount: 6 },
    ]);
  });

  // Test Case 10: Quota status is correctly cleared when the appropriate reset period arrives
  it("Test 10: RPD exhaustion pauses until Pacific midnight (or retryDelay) and automatically clears after reset", async () => {
    // 2026-05-15 23:00:00 PDT = 2026-05-16 06:00:00 UTC -> 1 hour until Pacific midnight!
    let nowMs = Date.UTC(2026, 4, 16, 6, 0, 0);
    const msToMidnight = computeMsUntilNextPacificMidnight(nowMs);
    assert.ok(
      msToMidnight >= 59 * 60_000 && msToMidnight <= 61 * 60_000,
      `Expected ~1 hour until Pacific midnight, got ${msToMidnight}ms`
    );

    let keyAExhausted = true;
    const slotsCalled: number[] = [];

    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_A,
        GEMINI_API_KEY_2: KEY_B,
      },
      now: () => nowMs,
      sleep: async () => {},
      clientFactory: (_apiKey, slot) =>
        makeMockClient(async () => {
          slotsCalled.push(slot.slot);
          if (slot.slot === 1 && keyAExhausted) {
            throw makeRpdError();
          }
          return mockSuccessResponse(`ok-from-slot-${slot.slot}`);
        }),
    });

    // Exhaust Key A -> fails over to Key B
    const out1 = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      preferredModels: [INTERACTIVE_MODEL],
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "before-midnight" }),
      hasContent: (r) => Boolean(r.text),
    });
    assert.equal(out1.slot, 2);

    // 30 minutes later (still before Pacific midnight): Key A MUST remain paused
    nowMs += 30 * 60_000;
    const midStatus = manager.getSanitizedStatus();
    assert.deepEqual(midStatus.slots[0].rpdExhaustedModels, [INTERACTIVE_MODEL]);

    // Advance past Pacific midnight reset (+31 more minutes)
    nowMs += 31 * 60_000;
    keyAExhausted = false;

    const afterResetStatus = manager.getSanitizedStatus();
    assert.deepEqual(
      afterResetStatus.slots[0].rpdExhaustedModels,
      [],
      "Expired RPD quota status must clear automatically after reset period arrives"
    );
    assert.equal(afterResetStatus.slots[0].quotaResetAt, null);
    assert.equal(afterResetStatus.quotaStatus.length, 0);

    // If Key B now hits RPD after midnight, manager seamlessly cycles back to recovered Key A!
    const sid = createGeminiSessionId();
    const outAfterReset = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      preferredModels: [INTERACTIVE_MODEL],
      sessionId: sid,
      cookieHint: {
        sid,
        slot: 1,
        fp: afterResetStatus.slots[0].fingerprint,
        projectId: "project:default",
      },
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "after-midnight" }),
      hasContent: (r) => Boolean(r.text),
    });
    assert.equal(outAfterReset.slot, 1, "Recovered Key A must be eligible again after reset period");
  });

  // Error classification guard: 404 model access and 403 permission errors are NEVER misclassified as RPD
  it("Classifies 404 model_access_error and 403 project_config_error accurately without misclassifying as RPD and redacts secrets", () => {
    const err404 = new Error(
      JSON.stringify({
        error: {
          code: 404,
          status: "NOT_FOUND",
          message: `models/gemini-unknown is not found for API version v1beta (key=${KEY_A})`,
        },
      })
    );
    const classified404 = classifyGeminiError(err404, [KEY_A]);
    assert.equal(classified404.category, "model_access_error");
    assert.equal(classified404.httpStatus, 404);
    assert.equal(classified404.code, "MODEL_ACCESS_ERROR");
    assert.equal(classified404.shouldPauseDailyQuota, false);
    assert.equal(classified404.sanitizedReason.includes(KEY_A), false);

    const err403 = new Error(
      JSON.stringify({
        error: {
          code: 403,
          status: "PERMISSION_DENIED",
          message: "Generative Language API has not been used in project 987654 or it is disabled.",
          details: [{ reason: "SERVICE_DISABLED", metadata: { consumer: "projects/987654" } }],
        },
      })
    );
    const classified403 = classifyGeminiError(err403, [KEY_A]);
    assert.equal(classified403.category, "project_config_error");
    assert.equal(classified403.httpStatus, 403);
    assert.equal(classified403.shouldPauseDailyQuota, false);
  });

  it("Manual key switching updates session slot without generation calls, rejects invalid/paused slots, and preserves auto-failover", async () => {
    const calledSlots: number[] = [];
    let keyBExhausted = false;

    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_A,
        GEMINI_API_KEY_2: KEY_B,
        GEMINI_API_KEY_3: KEY_C,
      },
      sleep: async () => {},
      clientFactory: (_apiKey, slot) =>
        makeMockClient(async () => {
          calledSlots.push(slot.slot);
          if (slot.slot === 2 && keyBExhausted) {
            throw makeRpdError();
          }
          return mockSuccessResponse(`ok-from-slot-${slot.slot}`);
        }),
    });

    const sid = createGeminiSessionId();

    // Initial selection defaults to Slot 1 with 0 generation calls
    const initial = manager.selectActiveKeyWithoutGeneration({
      sessionId: sid,
      preferredModels: [INTERACTIVE_MODEL],
    });
    assert.equal(initial.slot, 1);
    assert.equal(calledSlots.length, 0);

    // Public slot summary exposes ONLY non-sensitive keys
    const publicSlots = manager.getPublicKeySlots({
      sessionId: sid,
      preferredModels: [INTERACTIVE_MODEL],
    });
    assert.equal(publicSlots.length, 3);
    assert.deepEqual(
      publicSlots.map((s) => ({ slot: s.slot, status: s.status, isActive: s.isActive })),
      [
        { slot: 1, status: "ready", isActive: true },
        { slot: 2, status: "ready", isActive: false },
        { slot: 3, status: "ready", isActive: false },
      ]
    );
    const serialized = JSON.stringify(publicSlots);
    assert.equal(serialized.includes(KEY_A), false);
    assert.equal(serialized.includes(KEY_B), false);
    assert.equal(serialized.includes("GEMINI_API_KEY"), false);
    assert.equal(serialized.includes("fingerprint"), false);

    // Manually switch to Slot 2 -> succeeds immediately with 0 generation calls
    const switched = manager.selectKeySlotManually({
      sessionId: sid,
      slot: 2,
      preferredModels: [INTERACTIVE_MODEL],
    });
    assert.equal(switched.ok, true);
    assert.equal(switched.slot, 2);
    assert.equal(calledSlots.length, 0);
    assert.equal(
      switched.availableSlots.find((s) => s.slot === 2)?.isActive,
      true
    );

    // Next execution uses manually selected Slot 2
    const resSlot2 = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      preferredModels: [INTERACTIVE_MODEL],
      sessionId: sid,
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "scan-1" }),
      hasContent: (r) => Boolean(r.text),
    });
    assert.equal(resSlot2.slot, 2);

    // Invalid / unconfigured slot is rejected cleanly without losing current selection
    const notFound = manager.selectKeySlotManually({
      sessionId: sid,
      slot: 5,
      preferredModels: [INTERACTIVE_MODEL],
    });
    assert.equal(notFound.ok, false);
    assert.equal(notFound.code, "SLOT_NOT_FOUND");
    assert.equal(notFound.slot, 2);

    const invalidSlot = manager.selectKeySlotManually({
      sessionId: sid,
      slot: 0,
      preferredModels: [INTERACTIVE_MODEL],
    });
    assert.equal(invalidSlot.ok, false);
    assert.equal(invalidSlot.code, "INVALID_SLOT");

    // If manually selected Slot 2 hits RPD quota, auto-failover switches to next healthy key!
    keyBExhausted = true;
    const resFailover = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      preferredModels: [INTERACTIVE_MODEL],
      sessionId: sid,
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "scan-2" }),
      hasContent: (r) => Boolean(r.text),
    });
    assert.notEqual(resFailover.slot, 2, "Must automatically fail over away from quota-exhausted Slot 2");

    // Attempting to manually select quota-paused Slot 2 is cleanly rejected & marked quota_paused
    const pausedSelect = manager.selectKeySlotManually({
      sessionId: sid,
      slot: 2,
      preferredModels: [INTERACTIVE_MODEL],
    });
    assert.equal(pausedSelect.ok, false);
    assert.equal(pausedSelect.code, "SLOT_QUOTA_PAUSED");
    assert.equal(
      pausedSelect.availableSlots.find((s) => s.slot === 2)?.status,
      "quota_paused"
    );
  });
});

