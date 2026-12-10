import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { GenerateContentResponse } from "@google/genai";
import { INTERACTIVE_MODEL, REASONING_MODEL } from "./geminiFallback";
import {
  DEFAULT_PROJECT_ID,
  GeminiKeyManager,
  type GeminiClientLike,
} from "./geminiKeyManager";
import {
  DEFAULT_GEMINI_SESSION_TTL_MS,
  EVO_CLIENT_REQUEST_HEADER,
  EVO_CLIENT_REQUEST_VALUE,
  GEMINI_SESSION_COOKIE_NAME,
  buildSetGeminiSessionCookieHeader,
  createGeminiSessionId,
  isAllowedSessionOriginRequest,
  isSecureRequest,
  parseCookieHeader,
  signGeminiSessionCookie,
  verifyGeminiSessionCookie,
} from "./geminiSessionCookie";

const KEY_1 = "AIzaSyMockPreflightKey000000000000001";
const KEY_2 = "AIzaSyMockPreflightKey000000000000002";
const KEY_3 = "AIzaSyMockPreflightKey000000000000003";
const KEY_4 = "AIzaSyMockPreflightKey000000000000004";
const KEY_5 = "AIzaSyMockPreflightKey000000000000005";

function mockOk(text = "ok"): GenerateContentResponse {
  return {
    text,
    usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 2, totalTokenCount: 6 },
  } as unknown as GenerateContentResponse;
}

function makeDailyQuotaError(project?: string): Error {
  return new Error(
    JSON.stringify({
      error: {
        code: 429,
        status: "RESOURCE_EXHAUSTED",
        message: `Quota exceeded for GenerateRequestsPerDayPerProjectPerModel-FreeTier${project ? ` on projects/${project}` : ""}`,
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
            violations: [
              {
                ...(project ? { subject: `projects/${project}` } : {}),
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

function makeMockClient(
  handler: (params: {
    model: string;
    contents: unknown;
    config?: { abortSignal?: AbortSignal; maxOutputTokens?: number };
  }) => Promise<GenerateContentResponse>
): GeminiClientLike {
  return {
    models: {
      generateContent: (params) =>
        handler(
          params as unknown as {
            model: string;
            contents: unknown;
            config?: { abortSignal?: AbortSignal; maxOutputTokens?: number };
          }
        ),
    },
  };
}

describe("GeminiSessionCookie — Signed HTTP-Only Persistence & CSRF Defense", () => {
  const SECRET = "test-signing-secret-with-high-entropy-0123456789";

  it("signs, parses, and verifies non-sensitive session cookies without storing raw API keys", () => {
    const sid = createGeminiSessionId();
    const nowMs = 1_750_000_000_000;
    const token = signGeminiSessionCookie(
      {
        v: 1,
        sid,
        slot: 2,
        fp: "fp:abcdef012345",
        projectId: "project:beta",
        iat: nowMs,
        exp: nowMs + DEFAULT_GEMINI_SESSION_TTL_MS,
      },
      SECRET
    );

    assert.equal(token.includes("AIza"), false);
    const verified = verifyGeminiSessionCookie(token, SECRET, nowMs + 1000);
    assert.ok(verified);
    assert.equal(verified.sid, sid);
    assert.equal(verified.slot, 2);
    assert.equal(verified.fp, "fp:abcdef012345");
    assert.equal(verified.projectId, "project:beta");

    // Tampered payload or signature must fail verification
    const [payloadPart, sigPart] = token.split(".");
    assert.equal(verifyGeminiSessionCookie(`${payloadPart}X.${sigPart}`, SECRET, nowMs + 1000), null);
    assert.equal(verifyGeminiSessionCookie(token, "wrong-secret-0123456789", nowMs + 1000), null);
    // Expired cookie must fail verification
    assert.equal(
      verifyGeminiSessionCookie(token, SECRET, nowMs + DEFAULT_GEMINI_SESSION_TTL_MS + 1),
      null
    );
  });

  it("emits HttpOnly + Secure + SameSite=None + Partitioned on HTTPS and HttpOnly + SameSite=Lax on local HTTP", () => {
    const httpsHdr = buildSetGeminiSessionCookieHeader("abc.def", { secure: true, maxAgeSec: 3600 });
    assert.match(httpsHdr, new RegExp(`^${GEMINI_SESSION_COOKIE_NAME}=`));
    assert.equal(httpsHdr.includes("HttpOnly"), true);
    assert.equal(httpsHdr.includes("Secure"), true);
    assert.equal(httpsHdr.includes("SameSite=None"), true);
    assert.equal(httpsHdr.includes("Partitioned"), true);

    const httpHdr = buildSetGeminiSessionCookieHeader("abc.def", { secure: false, maxAgeSec: 3600 });
    assert.equal(httpHdr.includes("HttpOnly"), true);
    assert.equal(httpHdr.includes("SameSite=Lax"), true);
    assert.equal(httpHdr.includes("Secure"), false);

    assert.equal(isSecureRequest({ headers: { "x-forwarded-proto": "https" } }), true);
    assert.equal(isSecureRequest({ secure: false, protocol: "http", headers: {} }), false);

    const parsed = parseCookieHeader(`foo=1; ${GEMINI_SESSION_COOKIE_NAME}=abc.def; bar=2`);
    assert.equal(parsed[GEMINI_SESSION_COOKIE_NAME], "abc.def");
  });

  it("enforces same-origin or X-Requested-With header on cookie-authenticated POST requests", () => {
    assert.equal(
      isAllowedSessionOriginRequest({
        headers: { [EVO_CLIENT_REQUEST_HEADER]: EVO_CLIENT_REQUEST_VALUE, origin: "https://evil.example" },
      }),
      true
    );
    assert.equal(
      isAllowedSessionOriginRequest({
        headers: { origin: "http://localhost:3000", host: "localhost:3000" },
      }),
      true
    );
    assert.equal(
      isAllowedSessionOriginRequest({
        headers: { origin: "https://evil.example", host: "localhost:3000" },
      }),
      false
    );
  });
});

describe("Persistent Active Gemini Key Selection, Startup Preflight & Batch Locking (15 Scenarios)", () => {
  // Scenario 1: One configured key
  it("Scenario 1: one configured key runs lightweight startup probe once and locks slot 1", async () => {
    const probedTokens: Array<number | undefined> = [];
    const manager = new GeminiKeyManager({
      env: { GEMINI_API_KEY: KEY_1 },
      clientFactory: () =>
        makeMockClient(async ({ config }) => {
          probedTokens.push(config?.maxOutputTokens);
          return mockOk();
        }),
    });

    const sid = createGeminiSessionId();
    const res = await manager.preflightAndSelectKey({ sessionId: sid });

    assert.equal(res.ok, true);
    assert.equal(res.status, "ready");
    assert.equal(res.message, "Gemini connection ready.");
    assert.equal(res.slot, 1);
    assert.equal(res.fromCache, false);
    assert.equal(res.probeCount, 1);
    assert.deepEqual(probedTokens, [2], "Startup probe should request minimal output tokens");
  });

  // Scenario 2: Five configured keys (no round-robin rotation; locks slot 1)
  it("Scenario 2: five configured keys lock slot 1 and keep using it without round-robin rotation", async () => {
    const slotsCalled: number[] = [];
    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_2: KEY_2,
        GEMINI_API_KEY_3: KEY_3,
        GEMINI_API_KEY_4: KEY_4,
        GEMINI_API_KEY_5: KEY_5,
      },
      clientFactory: (_k, slot) =>
        makeMockClient(async () => {
          slotsCalled.push(slot.slot);
          return mockOk("scan ok");
        }),
    });

    const sid = createGeminiSessionId();
    const preflight = await manager.preflightAndSelectKey({ sessionId: sid });
    assert.equal(preflight.slot, 1);
    assert.equal(preflight.probeCount, 1);

    for (let i = 0; i < 4; i++) {
      const out = await manager.executeWithModelFallback({
        feature: i % 2 === 0 ? "scanner" : "evoguide",
        requestType: i % 2 === 0 ? "vision_scan" : "evoguide_chat",
        sessionId: sid,
        runner: ({ ai, model }) => ai.models.generateContent({ model, contents: `req-${i}` }),
        hasContent: (r) => Boolean(r.text),
      });
      assert.equal(out.slot, 1);
    }
    assert.deepEqual(slotsCalled, [1, 1, 1, 1, 1], "Must never round-robin across slots 2..5");
  });

  // Scenario 3: Empty optional slots
  it("Scenario 3: skips empty optional slots and selects first populated valid slot", async () => {
    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: "",
        GEMINI_API_KEY_2: "",
        GEMINI_API_KEY_3: KEY_3,
        GEMINI_API_KEY_4: undefined,
        GEMINI_API_KEY_5: KEY_5,
      },
      clientFactory: () => makeMockClient(async () => mockOk()),
    });

    const sid = createGeminiSessionId();
    const res = await manager.preflightAndSelectKey({ sessionId: sid });
    assert.equal(res.ok, true);
    assert.equal(res.slot, 3);
    assert.equal(res.probeCount, 1);
  });

  // Scenario 4: Invalid first key followed by a valid key
  it("Scenario 4: skips invalid first key during startup preflight and locks valid second key", async () => {
    const probedSlots: number[] = [];
    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_2: KEY_2,
      },
      clientFactory: (_k, slot) =>
        makeMockClient(async () => {
          probedSlots.push(slot.slot);
          if (slot.slot === 1) throw makeInvalidKeyError();
          return mockOk();
        }),
    });

    const sid = createGeminiSessionId();
    const res = await manager.preflightAndSelectKey({ sessionId: sid });
    assert.equal(res.ok, true);
    assert.equal(res.status, "ready");
    assert.equal(res.slot, 2);
    assert.equal(res.switched, true);
    assert.deepEqual(probedSlots, [1, 2]);
    assert.equal(manager.getSanitizedStatus().slots[0].health, "unavailable");
    assert.equal(manager.getSanitizedStatus().slots[1].health, "healthy");
  });

  // Scenario 5: Previously active key remains selected on subsequent visits & per-user session isolation
  it("Scenario 5: previously active key stays locked for that user across visits without overwriting another user's session", async () => {
    let slot1WorksNow = false;
    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_2: KEY_2,
      },
      clientFactory: (_k, slot) =>
        makeMockClient(async () => {
          if (slot.slot === 1 && !slot1WorksNow) throw makeInvalidKeyError();
          return mockOk(`slot-${slot.slot}`);
        }),
    });

    const userA = createGeminiSessionId();
    const userB = createGeminiSessionId();

    // User A starts while slot 1 is invalid -> locks slot 2
    const preA = await manager.preflightAndSelectKey({ sessionId: userA });
    assert.equal(preA.slot, 2);

    // Admin recovers slot 1 later
    slot1WorksNow = true;
    manager.resetHealthState({ slot: 1 });

    // User B starts fresh -> selects slot 1
    const preB = await manager.preflightAndSelectKey({ sessionId: userB });
    assert.equal(preB.slot, 1);

    // User A returns -> MUST still remain locked to slot 2 (User B did not overwrite User A!)
    const preA2 = await manager.preflightAndSelectKey({ sessionId: userA });
    assert.equal(preA2.slot, 2);
    assert.equal(preA2.fromCache, true);

    const outA = await manager.executeWithModelFallback({
      feature: "scanner",
      requestType: "vision_scan",
      sessionId: userA,
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "scan-A" }),
      hasContent: (r) => Boolean(r.text),
    });
    const outB = await manager.executeWithModelFallback({
      feature: "evoguide",
      requestType: "evoguide_chat",
      sessionId: userB,
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "chat-B" }),
      hasContent: (r) => Boolean(r.text),
    });

    assert.equal(outA.slot, 2, "User A must keep locked slot 2");
    assert.equal(outB.slot, 1, "User B must keep locked slot 1");
  });

  // Scenario 6: Successful startup probe and cached health state
  it("Scenario 6: caches successful startup probe health and avoids redundant probes until TTL expires", async () => {
    let nowMs = 1_750_000_000_000;
    let totalProbes = 0;

    const manager = new GeminiKeyManager({
      env: { GEMINI_API_KEY: KEY_1 },
      now: () => nowMs,
      healthCacheTtlMs: 60_000,
      clientFactory: () =>
        makeMockClient(async () => {
          totalProbes += 1;
          return mockOk();
        }),
    });

    const sid = createGeminiSessionId();
    const first = await manager.preflightAndSelectKey({ sessionId: sid });
    assert.equal(first.ok, true);
    assert.equal(first.fromCache, false);
    assert.equal(first.probeCount, 1);
    assert.equal(totalProbes, 1);

    // 30s later (still within 60s TTL): must reuse cached health with 0 probes!
    nowMs += 30_000;
    const second = await manager.preflightAndSelectKey({ sessionId: sid });
    assert.equal(second.ok, true);
    assert.equal(second.fromCache, true);
    assert.equal(second.probeCount, 0);
    assert.equal(totalProbes, 1);

    // 31s later (past 60s TTL): probes once again
    nowMs += 31_000;
    const third = await manager.preflightAndSelectKey({ sessionId: sid });
    assert.equal(third.ok, true);
    assert.equal(third.fromCache, false);
    assert.equal(third.probeCount, 1);
    assert.equal(totalProbes, 2);
  });

  // Scenario 7: Generation quota exhaustion
  it("Scenario 7: handles generation quota exhaustion on primary model and across all models cleanly", async () => {
    const modelsProbed: string[] = [];
    const manager = new GeminiKeyManager({
      env: { GEMINI_API_KEY: KEY_1 },
      clientFactory: () =>
        makeMockClient(async ({ model }) => {
          modelsProbed.push(model);
          if (model === INTERACTIVE_MODEL) {
            throw makeDailyQuotaError("solo-project");
          }
          return mockOk("reasoning ok");
        }),
    });

    const sid = createGeminiSessionId();
    const res = await manager.preflightAndSelectKey({ sessionId: sid });
    assert.equal(res.ok, true);
    assert.equal(res.slot, 1);
    assert.equal(res.modelChecked, REASONING_MODEL);
    assert.deepEqual(modelsProbed, [INTERACTIVE_MODEL, REASONING_MODEL]);

    // If BOTH models exhaust daily quota on the only configured project:
    const allExhaustedMgr = new GeminiKeyManager({
      env: { GEMINI_API_KEY: KEY_1 },
      clientFactory: () =>
        makeMockClient(async () => {
          throw makeDailyQuotaError("solo-project");
        }),
    });
    const resExhausted = await allExhaustedMgr.preflightAndSelectKey({
      sessionId: createGeminiSessionId(),
    });
    assert.equal(resExhausted.ok, false);
    assert.equal(resExhausted.status, "no_usable_key");
    assert.equal(resExhausted.message, "No usable Gemini credential available.");
  });

  // Scenario 8: Multiple keys belonging to the same project
  it("Scenario 8: NEVER switches between keys in the same Google Cloud project when quota is exhausted", async () => {
    const slotsProbed: number[] = [];
    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_2: KEY_2,
        GEMINI_API_KEY_3: KEY_3,
        GEMINI_PROJECT_ID: "shared-cloud-proj",
      },
      clientFactory: (_k, slot) =>
        makeMockClient(async () => {
          slotsProbed.push(slot.slot);
          throw makeDailyQuotaError("shared-cloud-proj");
        }),
    });

    const sid = createGeminiSessionId();
    const res = await manager.preflightAndSelectKey({ sessionId: sid });
    assert.equal(res.ok, false);
    assert.equal(res.status, "no_usable_key");
    // Only slot 1 should have been probed (interactive + reasoning); slots 2 & 3 MUST be skipped!
    assert.deepEqual(
      slotsProbed,
      [1, 1],
      "Must NEVER probe slots 2 or 3 when they belong to the same exhausted project"
    );
    assert.equal(
      manager.getSanitizedStatus().slots.every((s) => s.projectId === "project:shared-cloud-proj"),
      true
    );
  });

  // Scenario 9: Multiple keys belonging to different projects
  it("Scenario 9: switches to a key in a genuinely different configured Google Cloud project when project A exhausts quota", async () => {
    const probed: Array<{ slot: number; projectId: string }> = [];
    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_PROJECT_1: "proj-alpha",
        GEMINI_API_KEY_2: KEY_2,
        GEMINI_API_KEY_PROJECT_2: "proj-alpha", // same project as slot 1 -> must be skipped!
        GEMINI_API_KEY_3: KEY_3,
        GEMINI_API_KEY_PROJECT_3: "proj-beta", // distinct project -> eligible!
      },
      clientFactory: (_k, slot) =>
        makeMockClient(async () => {
          probed.push({ slot: slot.slot, projectId: slot.projectId });
          if (slot.projectId === "project:proj-alpha") {
            throw makeDailyQuotaError("proj-alpha");
          }
          return mockOk("beta ready");
        }),
    });

    const sid = createGeminiSessionId();
    const res = await manager.preflightAndSelectKey({ sessionId: sid });
    assert.equal(res.ok, true);
    assert.equal(res.slot, 3);
    assert.equal(res.projectId, "project:proj-beta");
    assert.equal(res.switched, true);
    // Slot 2 (same proj-alpha) MUST NOT have been probed!
    assert.equal(probed.some((p) => p.slot === 2), false);
    assert.equal(probed.some((p) => p.slot === 3), true);
  });

  // Scenario 10: Navigation between Scanner, Dashboard, EvoGuide and other pages
  it("Scenario 10: keeps the same locked key across Scanner and EvoGuide without repeated preflight probes", async () => {
    let preflightCalls = 0;
    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_2: KEY_2,
      },
      clientFactory: (_k, slot) =>
        makeMockClient(async ({ contents }) => {
          if (contents === "ok") preflightCalls += 1;
          return mockOk(`ok-slot-${slot.slot}`);
        }),
    });

    const sid = createGeminiSessionId();
    // 1. Initial Scanner entry runs preflight once
    const p1 = await manager.preflightAndSelectKey({ sessionId: sid });
    assert.equal(p1.slot, 1);
    assert.equal(preflightCalls, 1);

    // 2. Navigate to EvoGuide -> uses locked slot 1
    const chat = await manager.executeWithModelFallback({
      feature: "evoguide",
      requestType: "evoguide_chat",
      sessionId: sid,
      runner: ({ ai, model }) => ai.models.generateContent({ model, contents: "recycle bottle?" }),
      hasContent: (r) => Boolean(r.text),
    });
    assert.equal(chat.slot, 1);

    // 3. Navigate to Dashboard / Materials / back to Scanner -> read-only session check & cached preflight make 0 probes
    const sessionSnap = manager.getSessionSelection(sid);
    assert.equal(sessionSnap.status, "ready");
    assert.equal(sessionSnap.probeFresh, true);
    assert.equal(sessionSnap.slot, 1);

    const p2 = await manager.preflightAndSelectKey({ sessionId: sid });
    assert.equal(p2.fromCache, true);
    assert.equal(p2.probeCount, 0);
    assert.equal(preflightCalls, 1, "Page navigation must NOT trigger repeated startup probes");
  });

  // Scenario 11: Browser refresh with a valid signed session cookie
  it("Scenario 11: preserves active slot selection across browser refresh via signed HTTP-only cookie", async () => {
    const SECRET = "refresh-test-secret-0123456789abcdef";
    const env = {
      GEMINI_API_KEY: KEY_1,
      GEMINI_API_KEY_2: KEY_2,
    };

    const manager1 = new GeminiKeyManager({
      env,
      clientFactory: (_k, slot) =>
        makeMockClient(async () => {
          if (slot.slot === 1) throw makeInvalidKeyError();
          return mockOk();
        }),
    });

    const sid = createGeminiSessionId();
    const initial = await manager1.preflightAndSelectKey({ sessionId: sid });
    assert.equal(initial.slot, 2);

    // Issue signed cookie as server.ts does
    const nowMs = Date.now();
    const signedCookie = signGeminiSessionCookie(
      {
        v: 1,
        sid,
        slot: initial.slot,
        fp: initial.fingerprint,
        projectId: initial.projectId,
        iat: nowMs,
        exp: nowMs + DEFAULT_GEMINI_SESSION_TTL_MS,
      },
      SECRET
    );

    // Simulate browser refresh on same manager: zero re-probe because slot 2 health is fresh
    const verified = verifyGeminiSessionCookie(signedCookie, SECRET);
    assert.ok(verified);
    const afterRefreshSame = await manager1.preflightAndSelectKey({
      sessionId: verified.sid,
      cookieHint: verified,
    });
    assert.equal(afterRefreshSame.slot, 2);
    assert.equal(afterRefreshSame.fromCache, true);
    assert.equal(afterRefreshSame.probeCount, 0);

    // Simulate refresh hitting a second server instance (empty in-memory sessionLocks)
    const manager2 = new GeminiKeyManager({
      env,
      clientFactory: () => makeMockClient(async () => mockOk()),
    });
    const hydrated = manager2.getSessionSelection(verified.sid, verified);
    assert.equal(hydrated.hasSelection, true);
    assert.equal(hydrated.slot, 2, "Signed cookie must restore previously locked slot 2");
    const pre2 = await manager2.preflightAndSelectKey({
      sessionId: verified.sid,
      cookieHint: verified,
    });
    assert.equal(pre2.slot, 2, "Preflight checks cookie's previously active slot 2 FIRST");
  });

  // Scenario 12: Six simultaneous image requests using exactly the same selected key slot
  it("Scenario 12: six simultaneous image scans in one batch all execute strictly on the exact same locked key slot", async () => {
    const usedSlots: number[] = [];
    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_PROJECT_1: "proj-alpha",
        GEMINI_API_KEY_2: KEY_2,
        GEMINI_API_KEY_PROJECT_2: "proj-beta",
      },
      clientFactory: (_k, slot) =>
        makeMockClient(async () => {
          usedSlots.push(slot.slot);
          await new Promise((r) => setTimeout(r, 5));
          return mockOk(`img-on-slot-${slot.slot}`);
        }),
    });

    const sid = createGeminiSessionId();
    await manager.preflightAndSelectKey({ sessionId: sid });

    const batchId = "batch_six_images_001";
    const lock = manager.acquireBatchLock({ sessionId: sid, batchId });
    assert.equal(lock.slot, 1);

    const outcomes = await Promise.all(
      Array.from({ length: 6 }, (_, idx) =>
        manager.executeWithModelFallback({
          feature: "scanner",
          requestType: "vision_scan",
          preferredModels: [INTERACTIVE_MODEL],
          sessionId: sid,
          batchId,
          runner: ({ ai, model }) => ai.models.generateContent({ model, contents: `image-${idx}` }),
          hasContent: (r) => Boolean(r.text),
        })
      )
    );

    assert.equal(outcomes.length, 6);
    assert.equal(outcomes.every((o) => o.slot === 1), true);
    assert.equal(outcomes.every((o) => o.failovers === 0), true);
    // 1 startup probe + 6 image scans = 7 calls, all on slot 1
    assert.deepEqual(usedSlots, [1, 1, 1, 1, 1, 1, 1]);
  });

  // Scenarios 13 & 14: Simultaneous 429s atomically converge onto slot 2 without double-skipping, then Batch 2 starts directly on slot 2
  it("Scenarios 13 & 14: simultaneous 429s atomically converge onto independent project slot 2 without double-skipping, and Batch 2 starts directly on slot 2", async () => {
    const batch1Slots: number[] = [];
    const batch2Slots: number[] = [];
    let currentBatchLabel = "preflight";

    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: KEY_1,
        GEMINI_API_KEY_PROJECT_1: "proj-alpha",
        GEMINI_API_KEY_2: KEY_2,
        GEMINI_API_KEY_PROJECT_2: "proj-beta",
        GEMINI_API_KEY_3: KEY_3,
        GEMINI_API_KEY_PROJECT_3: "proj-gamma",
      },
      sleep: async () => {},
      clientFactory: (_k, slot) =>
        makeMockClient(async () => {
          if (currentBatchLabel === "batch1") {
            batch1Slots.push(slot.slot);
            await new Promise((r) => setTimeout(r, 5));
            if (slot.slot === 1) {
              throw makeDailyQuotaError("proj-alpha");
            }
            return mockOk(`batch1-slot-${slot.slot}`);
          }
          if (currentBatchLabel === "batch2") {
            batch2Slots.push(slot.slot);
            return mockOk(`batch2-slot-${slot.slot}`);
          }
          return mockOk("preflight-ok");
        }),
    });

    const sid = createGeminiSessionId();
    const pre = await manager.preflightAndSelectKey({ sessionId: sid });
    assert.equal(pre.slot, 1);

    // Scenario 13: Batch 1 — 6 simultaneous requests hit RPD on proj-alpha and converge cleanly onto proj-beta (slot 2)
    currentBatchLabel = "batch1";
    const batch1Id = "batch_quota_hit_001";
    const lock1 = manager.acquireBatchLock({ sessionId: sid, batchId: batch1Id });
    assert.equal(lock1.slot, 1);

    const batch1Outcomes = await Promise.all(
      Array.from({ length: 6 }, (_, idx) =>
        manager.executeWithModelFallback({
          feature: "scanner",
          requestType: "vision_scan",
          preferredModels: [INTERACTIVE_MODEL, REASONING_MODEL],
          sessionId: sid,
          batchId: batch1Id,
          runner: ({ ai, model }) => ai.models.generateContent({ model, contents: `b1-img-${idx}` }),
          hasContent: (r) => Boolean(r.text),
        })
      )
    );

    assert.equal(batch1Outcomes.length, 6);
    assert.equal(
      batch1Outcomes.every((o) => o.slot === 2 && o.model === INTERACTIVE_MODEL),
      true,
      "ALL 6 simultaneous requests in Batch 1 must converge cleanly onto slot 2 while preserving INTERACTIVE_MODEL"
    );
    assert.equal(batch1Slots.includes(3), false, "Must NOT double-skip past healthy slot 2 to slot 3");
    assert.equal(manager.getBatchLock(batch1Id)?.slot, 2);
    assert.equal(manager.getBatchLock(batch1Id)?.quotaExhaustedRecorded, true);

    // Scenario 14: Batch 2 — acquires a fresh batch lock directly on slot 2 with ZERO calls to exhausted slot 1
    currentBatchLabel = "batch2";
    const batch2Id = "batch_next_proj_002";
    const lock2 = manager.acquireBatchLock({ sessionId: sid, batchId: batch2Id });
    assert.equal(lock2.slot, 2);
    assert.equal(lock2.projectId, "project:proj-beta");

    const batch2Outcomes = await Promise.all(
      Array.from({ length: 6 }, (_, idx) =>
        manager.executeWithModelFallback({
          feature: "scanner",
          requestType: "vision_scan",
          preferredModels: [INTERACTIVE_MODEL, REASONING_MODEL],
          sessionId: sid,
          batchId: batch2Id,
          runner: ({ ai, model }) => ai.models.generateContent({ model, contents: `b2-img-${idx}` }),
          hasContent: (r) => Boolean(r.text),
        })
      )
    );

    assert.equal(batch2Outcomes.length, 6);
    assert.equal(batch2Outcomes.every((o) => o.slot === 2), true);
    assert.deepEqual(batch2Slots, [2, 2, 2, 2, 2, 2]);
  });

  // Scenario 15: Empty configuration, all keys unavailable, and 503 temporary outage
  it("Scenario 15: reports clean states for empty configuration, all-keys-invalid, and temporary 503 without discarding valid keys", async () => {
    // 15a. Empty configuration
    const emptyMgr = new GeminiKeyManager({ env: {} });
    const emptyRes = await emptyMgr.preflightAndSelectKey({ sessionId: createGeminiSessionId() });
    assert.equal(emptyRes.ok, false);
    assert.equal(emptyRes.status, "no_usable_key");
    assert.equal(emptyRes.message, "No usable Gemini credential available.");
    assert.equal(emptyRes.probeCount, 0);

    // 15b. All keys invalid/revoked
    const allBadMgr = new GeminiKeyManager({
      env: { GEMINI_API_KEY: KEY_1, GEMINI_API_KEY_2: KEY_2 },
      clientFactory: () =>
        makeMockClient(async () => {
          throw makeInvalidKeyError();
        }),
    });
    const allBadRes = await allBadMgr.preflightAndSelectKey({ sessionId: createGeminiSessionId() });
    assert.equal(allBadRes.ok, false);
    assert.equal(allBadRes.status, "no_usable_key");
    assert.equal(allBadRes.message, "No usable Gemini credential available.");
    assert.equal(allBadMgr.getSanitizedStatus().availableKeyCount, 0);

    // 15c. Transient 503 outage -> reports temporarily_unavailable and keeps valid key healthy!
    const outageMgr = new GeminiKeyManager({
      env: { GEMINI_API_KEY: KEY_1, GEMINI_API_KEY_2: KEY_2 },
      clientFactory: () =>
        makeMockClient(async () => {
          throw Object.assign(new Error("503 UNAVAILABLE: Service overloaded"), { status: 503 });
        }),
    });
    const outageRes = await outageMgr.preflightAndSelectKey({ sessionId: createGeminiSessionId() });
    assert.equal(outageRes.ok, false);
    assert.equal(outageRes.status, "temporarily_unavailable");
    assert.equal(outageRes.message, "Gemini service temporarily unavailable.");
    assert.equal(outageRes.probeCount, 1, "Must stop immediately on 503 instead of hammering all keys");
    assert.equal(
      outageMgr.getSanitizedStatus().slots[0].health,
      "healthy",
      "Valid key must NOT be permanently marked invalid on transient 503"
    );
    assert.equal(outageMgr.getSanitizedStatus().slots[0].projectId, DEFAULT_PROJECT_ID);
  });
});
