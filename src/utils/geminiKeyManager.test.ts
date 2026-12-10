import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { GenerateContentResponse } from "@google/genai";
import { INTERACTIVE_MODEL, REASONING_MODEL } from "./geminiFallback";
import {
  DEFAULT_PROJECT_ID,
  GeminiKeyManager,
  classifyGeminiError,
  computeKeyFingerprint,
  sanitizeDiagnosticText,
  validateConfiguredApiKey,
  type GeminiClientLike,
} from "./geminiKeyManager";
import { verifySupabaseAdminToken } from "./serverSecurity";

const KEY_1 = "AIzaSyMockPrimaryKey000000000000000001";
const KEY_2 = "AIzaSyMockSecondKey0000000000000000002";
const KEY_3 = "AIzaSyMockThirdKey00000000000000000003";
const KEY_4 = "AIzaSyMockFourthKey0000000000000000004";
const KEY_5 = "AIzaSyMockFifthKey00000000000000000005";

function mockResponse(text: string, tokens = { promptTokenCount: 100, candidatesTokenCount: 50, totalTokenCount: 150 }): GenerateContentResponse {
  return {
    text,
    usageMetadata: tokens,
  } as unknown as GenerateContentResponse;
}

function makeMockClient(
  handler: (params: { model: string; config?: { abortSignal?: AbortSignal } }) => Promise<GenerateContentResponse>
): GeminiClientLike {
  return {
    models: {
      generateContent: (params) =>
        handler(params as unknown as { model: string; config?: { abortSignal?: AbortSignal } }),
    },
  };
}

describe("GeminiKeyManager — 16 Mandatory Scenarios & Security", () => {
  // Scenario 1: 1 configured key (+ cached client reuse)
  it("Scenario 1: works with 1 configured key and caches the client instance", async () => {
    let factoryCalls = 0;
    const manager = new GeminiKeyManager({
      env: { GEMINI_API_KEY: KEY_1 },
      clientFactory: () => {
        factoryCalls += 1;
        return makeMockClient(async () => mockResponse('{"summary":"ok","objects":[]}'));
      },
    });

    assert.equal(manager.isConfigured(), true);
    assert.equal(manager.getConfiguredKeyCount(), 1);

    const out1 = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "test-1" }),
      hasContent: (r) => Boolean(r.text),
    });
    const out2 = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "test-2" }),
      hasContent: (r) => Boolean(r.text),
    });

    assert.equal(out1.slot, 1);
    assert.equal(out2.slot, 1);
    assert.equal(factoryCalls, 1, "Client should be cached and reused for the same key fingerprint");
    const status = manager.getSanitizedStatus();
    assert.equal(status.configuredKeyCount, 1);
    assert.equal(status.activeSlot, 1);
    assert.equal(status.slots[0].totalRequests, 2);
  });

  // Scenario 2: 2 configured keys
  it("Scenario 2: loads 2 configured keys cleanly", () => {
    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_2: KEY_2,
      },
    });

    const status = manager.getSanitizedStatus();
    assert.equal(status.configuredKeyCount, 2);
    assert.equal(status.availableKeyCount, 2);
    assert.equal(status.activeSlot, 1);
    assert.deepEqual(
      status.slots.map((s) => s.slot),
      [1, 2]
    );
  });

  // Scenario 3: 5 configured keys
  it("Scenario 3: supports all 5 optional Gemini API key slots", () => {
    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_2: KEY_2,
        GEMINI_API_KEY_3: KEY_3,
        GEMINI_API_KEY_4: KEY_4,
        GEMINI_API_KEY_5: KEY_5,
      },
    });

    const status = manager.getSanitizedStatus();
    assert.equal(status.configuredKeyCount, 5);
    assert.equal(status.availableKeyCount, 5);
    assert.equal(status.maxSlots, 5);
    assert.deepEqual(
      status.slots.map((s) => s.envVar),
      [
        "GEMINI_API_KEY",
        "GEMINI_API_KEY_2",
        "GEMINI_API_KEY_3",
        "GEMINI_API_KEY_4",
        "GEMINI_API_KEY_5",
      ]
    );
  });

  // Scenario 4: Sparse configuration with empty middle slots
  it("Scenario 4: handles sparse configurations with empty middle slots", async () => {
    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: "",
        GEMINI_API_KEY_2: KEY_2,
        GEMINI_API_KEY_3: "   ",
        GEMINI_API_KEY_4: undefined,
        GEMINI_API_KEY_5: KEY_5,
      },
      clientFactory: () => makeMockClient(async () => mockResponse("sparse ok")),
    });

    const status = manager.getSanitizedStatus();
    assert.equal(status.configuredKeyCount, 2);
    assert.deepEqual(
      status.slots.map((s) => s.slot),
      [2, 5]
    );
    assert.equal(status.activeSlot, 2);

    const out = await manager.executeWithModelFallback({
      feature: "evoguide",
      requestType: "evoguide_chat",
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "hi" }),
      hasContent: (r) => Boolean(r.text),
    });
    assert.equal(out.slot, 2);
  });

  // Scenario 5: 0 configured keys (+ invalid/placeholder rejection)
  it("Scenario 5: handles 0 configured keys and rejects placeholders/malformed values safely", async () => {
    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: "YOUR_GEMINI_API_KEY",
        GEMINI_API_KEY_2: "short",
        GEMINI_API_KEY_3: "key with spaces inside 12345",
        GEMINI_API_KEY_4: "",
        GEMINI_API_KEY_5: "placeholder",
      },
    });

    assert.equal(manager.isConfigured(), false);
    assert.equal(manager.getConfiguredKeyCount(), 0);
    const status = manager.getSanitizedStatus();
    assert.equal(status.activeSlot, null);
    assert.equal(status.invalidSlotsSkipped.length, 4);

    await assert.rejects(
      () =>
        manager.executeWithModelFallback({
          feature: "scanner",
          requestType: "vision_scan",
          runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "x" }),
          hasContent: (r) => Boolean(r.text),
        }),
      (err: unknown) => {
        const e = err as { status?: number; code?: string };
        return e.status === 503 && e.code === "AUTH_ERROR";
      }
    );

    assert.equal(validateConfiguredApiKey(`"${KEY_1}"`).valid, true);
    assert.equal(validateConfiguredApiKey("xxxxxxxxxxxx").valid, false);
  });

  // Scenario 6: Duplicate keys across slots
  it("Scenario 6: deduplicates identical keys across slots by SHA-256 fingerprint", () => {
    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_2: ` ${KEY_1} `,
        GEMINI_API_KEY_3: KEY_2,
        GEMINI_API_KEY_4: `"${KEY_1}"`,
      },
    });

    const status = manager.getSanitizedStatus();
    assert.equal(status.configuredKeyCount, 2);
    assert.deepEqual(
      status.slots.map((s) => s.slot),
      [1, 3]
    );
    assert.equal(status.duplicateSlotsSkipped.length, 2);
    assert.deepEqual(status.duplicateSlotsSkipped[0], {
      slot: 2,
      envVar: "GEMINI_API_KEY_2",
      duplicateOfSlot: 1,
    });
    assert.deepEqual(status.duplicateSlotsSkipped[1], {
      slot: 4,
      envVar: "GEMINI_API_KEY_4",
      duplicateOfSlot: 1,
    });
  });

  // Scenario 7: Invalid primary key failing over to valid secondary key + project-level 403 distinction
  it("Scenario 7: fails over from invalid primary key (401/400 API_KEY_INVALID/403 key restriction) to valid secondary key, while NOT thrashing same-project keys on project-level 403", async () => {
    const attemptedSlots: number[] = [];
    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_2: KEY_2,
        GEMINI_API_KEY_3: KEY_3,
      },
      clientFactory: (_apiKey, slot) =>
        makeMockClient(async () => {
          attemptedSlots.push(slot.slot);
          if (slot.slot === 1) {
            const err = new Error(
              JSON.stringify({
                error: {
                  code: 400,
                  status: "INVALID_ARGUMENT",
                  message: "API key not valid. Please pass a valid API key.",
                  details: [{ reason: "API_KEY_INVALID" }],
                },
              })
            );
            throw err;
          }
          if (slot.slot === 2) {
            const err = new Error(
              JSON.stringify({
                error: {
                  code: 403,
                  status: "PERMISSION_DENIED",
                  message: "Requests from referer are blocked.",
                  details: [{ reason: "API_KEY_HTTP_REFERRER_BLOCKED" }],
                },
              })
            );
            throw err;
          }
          return mockResponse("Recovered via slot 3");
        }),
    });

    const outcome = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "img" }),
      hasContent: (r) => Boolean(r.text),
    });

    assert.equal(outcome.slot, 3);
    assert.equal(outcome.failovers, 2);
    assert.deepEqual(attemptedSlots, [1, 2, 3]);

    const status = manager.getSanitizedStatus();
    assert.equal(status.activeSlot, 3);
    assert.equal(status.availableKeyCount, 1);
    assert.equal(status.unavailableCredentials.length, 2);
    assert.equal(status.slots.find((s) => s.slot === 1)?.health, "unavailable");
    assert.equal(status.slots.find((s) => s.slot === 2)?.health, "unavailable");
    assert.equal(status.slots.find((s) => s.slot === 3)?.health, "healthy");

    // Now test project-level 403 SERVICE_DISABLED on two keys in the SAME project:
    // Must NOT wastefully retry slot 2 in the same project!
    const projectAttempts: number[] = [];
    const projManager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_2: KEY_2,
        GEMINI_PROJECT_ID: "123456",
      },
      clientFactory: (_key, slot) =>
        makeMockClient(async () => {
          projectAttempts.push(slot.slot);
          throw new Error(
            JSON.stringify({
              error: {
                code: 403,
                status: "PERMISSION_DENIED",
                message: "Generative Language API has not been used in project 123456 or it is disabled.",
                details: [{ reason: "SERVICE_DISABLED", metadata: { consumer: "projects/123456" } }],
              },
            })
          );
        }),
    });

    await assert.rejects(() =>
      projManager.executeWithModelFallback({
        feature: "scanner",
        requestType: "vision_scan",
        runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "img" }),
        hasContent: (r) => Boolean(r.text),
      })
    );
    assert.deepEqual(
      projectAttempts,
      [1],
      "Must NOT retry another key in the same project after project-level 403 SERVICE_DISABLED"
    );
    assert.equal(projManager.getSanitizedStatus().projectConfigStatus[0]?.status, "misconfigured");
  });

  // Scenario 8: HTTP 429 RPM and TPM rate limits (backoff with jitter, NEVER rotate keys)
  it("Scenario 8: handles HTTP 429 RPM and TPM with jittered backoff respecting Retry-After/retryDelay and NEVER rotates keys", async () => {
    let nowMs = 1_700_000_000_000;
    const sleeps: number[] = [];
    const slotsUsed: number[] = [];
    let callNum = 0;

    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_2: KEY_2,
      },
      now: () => nowMs,
      sleep: async (ms) => {
        sleeps.push(ms);
        nowMs += ms;
      },
      random: () => 0.5,
      clientFactory: (_key, slot) =>
        makeMockClient(async () => {
          slotsUsed.push(slot.slot);
          callNum += 1;
          if (callNum === 1) {
            // Structured 429 RPM with RetryInfo.retryDelay = 2s
            const err = new Error(
              JSON.stringify({
                error: {
                  code: 429,
                  status: "RESOURCE_EXHAUSTED",
                  message: "Quota exceeded for GenerateRequestsPerMinutePerProjectPerModel-FreeTier",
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
                      retryDelay: "2s",
                    },
                  ],
                },
              })
            );
            throw err;
          }
          return mockResponse("Succeeded after RPM backoff");
        }),
    });

    const outcome = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "img" }),
      hasContent: (r) => Boolean(r.text),
    });

    assert.equal(outcome.slot, 1);
    assert.equal(outcome.failovers, 0);
    assert.deepEqual(slotsUsed, [1, 1], "Must stay on slot 1 and NEVER rotate keys on 429 RPM");
    assert.equal(sleeps.length, 1);
    assert.equal(sleeps[0], 2075, "Should respect 2s retryDelay + deterministic 75ms jitter");

    // Verify TPM error with HTTP Retry-After header classifies as quota_tpm without failover
    const tpmErr = Object.assign(
      new Error("429 RESOURCE_EXHAUSTED: TokensPerMinute limit exceeded"),
      { status: 429, headers: { "Retry-After": "3" } }
    );
    const classifiedTpm = classifyGeminiError(tpmErr);
    assert.equal(classifiedTpm.category, "quota_tpm");
    assert.equal(classifiedTpm.shouldFailoverCredential, false);
    assert.equal(classifiedTpm.retryDelayMs, 3000);
  });

  // Scenario 9: HTTP 429 daily quota exhaustion (RPD)
  it("Scenario 9: pauses (project, model) on 429 RPD without rotating keys while allowing independent secondary model quota", async () => {
    const calls: Array<{ slot: number; model: string }> = [];
    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_2: KEY_2,
        GEMINI_PROJECT_ID: "shared-project-9",
      },
      sleep: async () => {},
      clientFactory: (_key, slot) =>
        makeMockClient(async ({ model }) => {
          calls.push({ slot: slot.slot, model });
          if (model === INTERACTIVE_MODEL) {
            throw new Error(
              JSON.stringify({
                error: {
                  code: 429,
                  status: "RESOURCE_EXHAUSTED",
                  message: "Quota exceeded for GenerateRequestsPerDayPerProjectPerModel-FreeTier",
                  details: [
                    {
                      "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                      violations: [
                        {
                          quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests",
                          quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier",
                        },
                      ],
                    },
                    { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "3600s" },
                  ],
                },
              })
            );
          }
          return mockResponse("Secondary model independent quota succeeded");
        }),
    });

    const out = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      preferredModels: [INTERACTIVE_MODEL, REASONING_MODEL],
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "img" }),
      hasContent: (r) => Boolean(r.text),
    });

    assert.equal(out.slot, 1, "Must NEVER rotate to slot 2 on 429 RPD");
    assert.equal(out.model, REASONING_MODEL);
    assert.equal(out.failovers, 0);
    assert.deepEqual(calls, [
      { slot: 1, model: INTERACTIVE_MODEL },
      { slot: 1, model: REASONING_MODEL },
    ]);

    const status = manager.getSanitizedStatus();
    const interactiveQuota = status.quotaStatus.find((q) => q.model === INTERACTIVE_MODEL);
    assert.equal(interactiveQuota?.status, "daily_quota_exhausted");
    assert.equal(interactiveQuota?.quotaScope, "rpd");
    assert.equal(status.availableKeyCount, 2, "Slot 1 remains healthy (not disabled) on quota error");

    // Subsequent call must skip INTERACTIVE_MODEL immediately and go directly to REASONING_MODEL
    const out2 = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      preferredModels: [INTERACTIVE_MODEL, REASONING_MODEL],
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "img-2" }),
      hasContent: (r) => Boolean(r.text),
    });
    assert.equal(out2.model, REASONING_MODEL);
    assert.equal(calls.length, 3);
    assert.equal(calls[2].model, REASONING_MODEL);
  });

  // Scenario 10: HTTP 503 temporary upstream failure
  it("Scenario 10: performs bounded retries with backoff+jitter on HTTP 503 without disabling or rotating keys", async () => {
    const sleeps: number[] = [];
    const slotsUsed: number[] = [];
    let attempt = 0;

    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_2: KEY_2,
      },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      random: () => 0.5,
      clientFactory: (_key, slot) =>
        makeMockClient(async () => {
          slotsUsed.push(slot.slot);
          attempt += 1;
          if (attempt <= 2) {
            const err = Object.assign(new Error("503 UNAVAILABLE: Service temporarily overloaded"), {
              status: 503,
            });
            throw err;
          }
          return mockResponse("Recovered on retry 3");
        }),
    });

    const outcome = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      preferredModels: [INTERACTIVE_MODEL],
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "img" }),
      hasContent: (r) => Boolean(r.text),
    });

    assert.equal(outcome.slot, 1);
    assert.equal(outcome.attempts, 3);
    assert.equal(outcome.failovers, 0);
    assert.deepEqual(slotsUsed, [1, 1, 1]);
    assert.equal(sleeps.length, 2);
    assert.equal(manager.getSanitizedStatus().slots[0].health, "healthy");
    assert.equal(manager.getSanitizedStatus().usage.byFeature.scanner.transient503, 2);
  });

  // Scenario 11: HTTP 504 timeout & AbortSignal propagation
  it("Scenario 11: propagates AbortSignal on timeout (504) and client abort without rotating keys", async () => {
    let observedAbort = false;
    const slotsUsed: number[] = [];

    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_2: KEY_2,
      },
      clientFactory: (_key, slot) =>
        makeMockClient(
          ({ config }) =>
            new Promise((_resolve, reject) => {
              slotsUsed.push(slot.slot);
              config?.abortSignal?.addEventListener("abort", () => {
                observedAbort = true;
                const err = new Error("Aborted");
                err.name = "AbortError";
                reject(err);
              });
            })
        ),
    });

    await assert.rejects(
      () =>
        manager.executeWithModelFallback({
          feature: "scanner",
          requestType: "vision_scan",
          preferredModels: [INTERACTIVE_MODEL],
          getTimeoutMs: () => 25,
          runner: ({ ai, model, abortSignal }) =>
            ai.models.generateContent({ model, contents: "slow", config: { abortSignal } }),
          hasContent: (r) => Boolean(r.text),
        }),
      (err: unknown) => {
        const classified = classifyGeminiError(err);
        return classified.category === "timeout" && classified.httpStatus === 504;
      }
    );

    assert.equal(observedAbort, true, "AbortSignal must fire when timeout expires");
    assert.deepEqual(slotsUsed, [1], "Must NOT rotate keys on 504 timeout");
    assert.equal(manager.getSanitizedStatus().slots[0].health, "healthy");
    assert.equal(manager.getSanitizedStatus().usage.byFeature.scanner.timeouts, 1);
  });

  // Scenario 12: HTTP 400 invalid API request
  it("Scenario 12: fails fast on HTTP 400 INVALID_ARGUMENT (including Invalid JSON schema) with zero retries and zero key rotation", async () => {
    const calls: number[] = [];
    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_2: KEY_2,
      },
      clientFactory: (_key, slot) =>
        makeMockClient(async () => {
          calls.push(slot.slot);
          throw Object.assign(new Error("400 INVALID_ARGUMENT: Invalid JSON schema in request."), {
            status: 400,
          });
        }),
    });

    await assert.rejects(
      () =>
        manager.executeWithModelFallback({
          feature: "scanner",
          requestType: "vision_scan",
          preferredModels: [INTERACTIVE_MODEL, REASONING_MODEL],
          runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "bad" }),
          hasContent: (r) => Boolean(r.text),
        }),
      (err: unknown) => {
        const classified = classifyGeminiError(err);
        return (
          classified.category === "invalid_request" &&
          classified.httpStatus === 400 &&
          classified.code === "INVALID_REQUEST"
        );
      }
    );

    assert.deepEqual(calls, [1], "Must NOT retry or rotate keys on HTTP 400 malformed request");
    assert.equal(manager.getSanitizedStatus().availableKeyCount, 2);
  });

  // Scenarios 13 & 14: EvoGuide and Waste Categorization sharing the centralized manager + capacity protection
  it("Scenarios 13 & 14: EvoGuide and Waste Categorization share one manager with separate usage tracking and Scanner capacity protection", async () => {
    const resolvers: Array<() => void> = [];
    const evoguideModelsUsed: string[] = [];

    const manager = new GeminiKeyManager({
      env: { GEMINI_API_KEY: KEY_1 },
      maxConcurrentScanner: 6,
      maxConcurrentEvoGuide: 2,
      evoguideRpmBudget: 20,
      evoguideRpmBudgetUnderScannerLoad: 6,
      clientFactory: () =>
        makeMockClient(async ({ model }) => {
          if (model === "hold-scanner") {
            await new Promise<void>((resolve) => resolvers.push(resolve));
          }
          return mockResponse("ok");
        }),
    });

    // Hold 3 active scanner requests to simulate active batch load
    const activeScans = [0, 1, 2].map(() =>
      manager.executeWithModelFallback({
        feature: "scanner",
        requestType: "vision_scan",
        preferredModels: ["hold-scanner"],
        runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "scan" }),
        hasContent: (r) => Boolean(r.text),
        extractUsage: (r) =>
          (r as unknown as { usageMetadata?: { totalTokenCount?: number } }).usageMetadata ?? null,
      })
    );

    // Wait a tick for all 3 scanner jobs to register inFlight
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(manager.getSanitizedStatus().capacityProtection.scannerInFlight, 3);
    assert.equal(manager.getSanitizedStatus().capacityProtection.evoguideDegradedUnderScannerLoad, true);

    // While 3 scanner requests are in-flight, EvoGuide should automatically prefer the secondary model
    const chatOutcome = await manager.executeWithModelFallback({
      feature: "evoguide",
      requestType: "evoguide_chat",
      preferredModels: [INTERACTIVE_MODEL, REASONING_MODEL],
      runner: ({ ai, model }) => {
        evoguideModelsUsed.push(model);
        return ai.models.generateContent({ model, contents: "how to recycle glass?" });
      },
      hasContent: (r) => Boolean(r.text),
      extractUsage: (r) =>
        (r as unknown as { usageMetadata?: { totalTokenCount?: number } }).usageMetadata ?? null,
    });

    assert.equal(chatOutcome.model, REASONING_MODEL);
    assert.deepEqual(evoguideModelsUsed, [REASONING_MODEL]);

    // Release active scanner requests
    for (const r of resolvers) r();
    await Promise.all(activeScans);

    const status = manager.getSanitizedStatus();
    assert.equal(status.usage.byFeature.scanner.succeeded, 3);
    assert.equal(status.usage.byFeature.evoguide.succeeded, 1);
    assert.equal(status.usage.byRequestType.vision_scan.succeeded, 3);
    assert.equal(status.usage.byRequestType.evoguide_chat.succeeded, 1);
    assert.equal(status.usage.byProject[DEFAULT_PROJECT_ID].totalRequests, 4);
    assert.equal(status.usage.byProject[DEFAULT_PROJECT_ID].totalTokens, 600);
  });

  // Scenario 15: Concurrent 6-image scanning
  it("Scenario 15: executes 6 concurrent vision scans with independent result association and single-image failure isolation", async () => {
    const manager = new GeminiKeyManager({
      env: { GEMINI_API_KEY: KEY_1 },
      clientFactory: () =>
        makeMockClient(async () => mockResponse("ok")),
    });

    const imageIds = ["img-1", "img-2", "img-3", "img-4", "img-5", "img-6"];
    const settled = await Promise.allSettled(
      imageIds.map((id, idx) =>
        manager.executeWithModelFallback({
          feature: "scanner",
          requestType: "vision_scan",
          preferredModels: [INTERACTIVE_MODEL],
          runner: async () => {
            await new Promise((r) => setTimeout(r, (6 - idx) * 5));
            if (id === "img-4") {
              throw Object.assign(new Error("400 INVALID_ARGUMENT: Corrupt image bytes"), {
                status: 400,
              });
            }
            return mockResponse(JSON.stringify({ id, objects: [{ label: `item-${id}` }] }));
          },
          hasContent: (r) => Boolean(r.text),
        })
      )
    );

    const fulfilled = settled
      .map((s, idx) => ({ idx, s }))
      .filter(
        (
          x
        ): x is {
          idx: number;
          s: PromiseFulfilledResult<{
            result: GenerateContentResponse;
            model: string;
            attempts: number;
            slot: number;
            fingerprint: string;
            projectId: string;
            failovers: number;
            slotSwitched: boolean;
          }>;
        } => x.s.status === "fulfilled"
      );
    const rejected = settled.filter((s) => s.status === "rejected");

    assert.equal(fulfilled.length, 5);
    assert.equal(rejected.length, 1);
    for (const item of fulfilled) {
      const parsed = JSON.parse(item.s.value.result.text ?? "{}") as { id: string };
      assert.equal(parsed.id, imageIds[item.idx], "Each concurrent image must keep its exact result association");
    }

    const status = manager.getSanitizedStatus();
    assert.equal(status.usage.byFeature.scanner.totalRequests, 6);
    assert.equal(status.usage.byFeature.scanner.succeeded, 5);
    assert.equal(status.usage.byFeature.scanner.failed, 1);
    assert.equal(status.usage.byFeature.scanner.inFlight, 0);
  });

  // Scenario 16: Multiple keys from the same project recognized as sharing one quota
  it("Scenario 16: recognizes multiple keys in the same Google Cloud project as sharing one quota and discovers shared project IDs safely", async () => {
    // 16a. Explicitly configured shared project -> 0 wasted probes on slot 2
    let explicitAttempts = 0;
    const explicitShared = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_2: KEY_2,
        GEMINI_PROJECT_ID: "evo-shared-proj",
      },
      sleep: async () => {},
      clientFactory: () =>
        makeMockClient(async () => {
          explicitAttempts += 1;
          throw new Error(
            JSON.stringify({
              error: {
                code: 429,
                status: "RESOURCE_EXHAUSTED",
                message: "Quota exceeded for GenerateRequestsPerDayPerProjectPerModel-FreeTier on projects/evo-shared-proj",
                details: [
                  {
                    "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                    violations: [
                      {
                        subject: "projects/evo-shared-proj",
                        quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier",
                      },
                    ],
                  },
                ],
              },
            })
          );
        }),
    });

    await assert.rejects(() =>
      explicitShared.executeWithModelFallback({
        feature: "scanner",
        requestType: "vision_scan",
        preferredModels: [INTERACTIVE_MODEL],
        runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "img" }),
        hasContent: (r) => Boolean(r.text),
      })
    );
    assert.equal(explicitAttempts, 1, "Must NOT retry slot 2 when both slots explicitly share one project");

    // 16b. Untagged keys that BOTH report projects/evo-shared-proj -> discovered & warned once, then 0 calls on subsequent requests
    let discoveredAttempts = 0;
    const warnings: string[] = [];
    const discoveredShared = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_2: KEY_2,
      },
      sleep: async () => {},
      onEvent: (ev) => {
        if (ev.level === "warn") warnings.push(ev.message);
      },
      clientFactory: () =>
        makeMockClient(async () => {
          discoveredAttempts += 1;
          throw new Error(
            JSON.stringify({
              error: {
                code: 429,
                status: "RESOURCE_EXHAUSTED",
                message: "Quota exceeded for GenerateRequestsPerDayPerProjectPerModel-FreeTier on projects/evo-shared-proj",
                details: [
                  {
                    "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                    violations: [
                      {
                        subject: "projects/evo-shared-proj",
                        quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier",
                      },
                    ],
                  },
                ],
              },
            })
          );
        }),
    });

    const before = discoveredShared.getSanitizedStatus();
    assert.equal(before.slots[0].projectId, DEFAULT_PROJECT_ID);
    assert.equal(before.slots[1].projectId, DEFAULT_PROJECT_ID);
    assert.equal(before.slots[0].projectScope, "unverified");

    await assert.rejects(() =>
      discoveredShared.executeWithModelFallback({
        feature: "scanner",
        requestType: "vision_scan",
        preferredModels: [INTERACTIVE_MODEL],
        runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "img" }),
        hasContent: (r) => Boolean(r.text),
      })
    );
    assert.equal(discoveredAttempts, 2, "Untagged slot 2 is tried once and confirmed to share the same Google Cloud project");
    assert.equal(
      warnings.some((w) => w.includes("Shared Google Cloud project detected")),
      true,
      "Should emit a clear warning when two untagged keys are discovered to share one Google Cloud project"
    );

    const after = discoveredShared.getSanitizedStatus();
    assert.equal(after.slots[0].projectId, "project:evo-shared-proj");
    assert.equal(after.slots[1].projectId, "project:evo-shared-proj");
    assert.equal(after.slots[0].projectScope, "discovered");
    assert.equal(after.slots[1].projectScope, "discovered");
    assert.equal(after.quotaStatus.length, 1);
    assert.equal(after.quotaStatus[0].projectId, "project:evo-shared-proj");
    assert.equal(after.quotaStatus[0].status, "daily_quota_exhausted");

    // Subsequent request must make ZERO upstream calls because shared project quota is now known exhausted
    await assert.rejects(
      () =>
        discoveredShared.executeWithModelFallback({
          feature: "scanner",
          requestType: "vision_scan",
          preferredModels: [INTERACTIVE_MODEL],
          runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "img-2" }),
          hasContent: (r) => Boolean(r.text),
        }),
      (err: unknown) => (err as { code?: string }).code === "QUOTA_EXHAUSTED"
    );
    assert.equal(discoveredAttempts, 2, "Second request must be blocked immediately with 0 upstream calls");
  });

  // Security & secret redaction verification
  it("Security: never leaks raw API keys in fingerprints, sanitized status, or diagnostic logs", () => {
    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_2: KEY_2,
      },
    });

    const fp1 = computeKeyFingerprint(KEY_1);
    assert.match(fp1, /^fp:[a-f0-9]{12}$/);
    assert.equal(fp1.includes("AIza"), false);
    assert.equal(fp1.includes(KEY_1.slice(-6)), false);

    const statusJson = JSON.stringify(manager.getSanitizedStatus());
    assert.equal(statusJson.includes(KEY_1), false);
    assert.equal(statusJson.includes(KEY_2), false);
    assert.equal(statusJson.includes("AIza"), false);

    const scrubbed = sanitizeDiagnosticText(
      `Request failed for https://generativelanguage.googleapis.com/v1?key=${KEY_1} header x-goog-api-key: ${KEY_2}`,
      [KEY_1, KEY_2]
    );
    assert.equal(scrubbed.includes(KEY_1), false);
    assert.equal(scrubbed.includes(KEY_2), false);
    assert.equal(scrubbed.includes("[REDACTED_KEY]"), true);
  });

  // Admin verification middleware unit tests
  it("Security: verifySupabaseAdminToken rejects unconfigured, missing, invalid, and non-admin tokens and allows verified admins", async () => {
    const unconfigured = await verifySupabaseAdminToken({
      authorizationHeader: "Bearer test-token",
      supabaseUrl: "",
      supabasePublishableKey: "",
    });
    assert.equal(unconfigured.ok, false);
    assert.equal(unconfigured.status, 503);

    const missing = await verifySupabaseAdminToken({
      authorizationHeader: undefined,
      supabaseUrl: "https://example.supabase.co",
      supabasePublishableKey: "sb_publishable_test",
    });
    assert.equal(missing.ok, false);
    assert.equal(missing.status, 401);

    const malformed = await verifySupabaseAdminToken({
      authorizationHeader: "Bearer short",
      supabaseUrl: "https://example.supabase.co",
      supabasePublishableKey: "sb_publishable_test",
    });
    assert.equal(malformed.ok, false);
    assert.equal(malformed.status, 401);

    const unauthorized = await verifySupabaseAdminToken({
      authorizationHeader: "Bearer eyJhbGciOiJIUzI1NiJ9.bad_token_payload.sig1234",
      supabaseUrl: "https://example.supabase.co",
      supabasePublishableKey: "sb_publishable_test",
      fetchImpl: async () => new Response("Unauthorized", { status: 401 }),
    });
    assert.equal(unauthorized.ok, false);
    assert.equal(unauthorized.status, 401);

    const nonAdmin = await verifySupabaseAdminToken({
      authorizationHeader: "Bearer eyJhbGciOiJIUzI1NiJ9.regular_user_payload.sig5678",
      supabaseUrl: "https://example.supabase.co",
      supabasePublishableKey: "sb_publishable_test",
      fetchImpl: async () => new Response("false", { status: 200 }),
    });
    assert.equal(nonAdmin.ok, false);
    assert.equal(nonAdmin.status, 403);

    const admin = await verifySupabaseAdminToken({
      authorizationHeader: "Bearer eyJhbGciOiJIUzI1NiJ9.verified_admin_payload.sig9999",
      supabaseUrl: "https://example.supabase.co",
      supabasePublishableKey: "sb_publishable_test",
      fetchImpl: async () => new Response("true", { status: 200 }),
    });
    assert.equal(admin.ok, true);
    assert.equal(admin.status, 200);
  });
});
