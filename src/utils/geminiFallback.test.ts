import test from "node:test";
import assert from "node:assert/strict";
import {
  INTERACTIVE_MODEL,
  REASONING_MODEL,
  extractRetryDelayMs,
  getDefaultTimeoutForModel,
  isDailyQuotaError,
  runModelFallback,
  withTimeoutSignal,
} from "./geminiFallback";

test("withTimeoutSignal aborts AbortSignal and rejects when deadline expires", async () => {
  let aborted = false;
  await assert.rejects(
    () =>
      withTimeoutSignal(
        (signal) =>
          new Promise<string>((_resolve) => {
            signal.addEventListener("abort", () => {
              aborted = true;
            });
          }),
        25,
        "Model test-slow"
      ),
    /Model test-slow timed out after 25ms/
  );
  assert.equal(aborted, true);
});

test("runModelFallback prioritizes interactive model and falls back cleanly on timeout with cooldown", async () => {
  const cooldownMap = new Map<string, number>();
  const tried: string[] = [];
  let fakeNow = 100_000;

  const result = await runModelFallback<string>({
    cooldownMap,
    now: () => fakeNow,
    sleep: async () => {},
    getTimeoutMs: () => 25,
    hasContent: (text) => text.trim().length > 0,
    runner: async (model, supportsThinkingLow, signal) => {
      tried.push(`${model}:${supportsThinkingLow}`);
      if (model === INTERACTIVE_MODEL) {
        return await new Promise<string>(() => {
          signal.addEventListener("abort", () => {});
        });
      }
      return "fallback-ok";
    },
  });

  assert.equal(result, "fallback-ok");
  assert.deepEqual(tried, [`${INTERACTIVE_MODEL}:false`, `${REASONING_MODEL}:true`]);
  assert.equal(cooldownMap.get(INTERACTIVE_MODEL), fakeNow + 30_000);

  // Subsequent call within cooldown should go straight to REASONING_MODEL first
  const secondTried: string[] = [];
  const secondResult = await runModelFallback<string>({
    cooldownMap,
    now: () => fakeNow + 5_000,
    sleep: async () => {},
    hasContent: (text) => text.trim().length > 0,
    runner: async (model) => {
      secondTried.push(model);
      return "fast-path";
    },
  });

  assert.equal(secondResult, "fast-path");
  assert.deepEqual(secondTried, [REASONING_MODEL]);
});

test("runModelFallback aborts immediately on 403 auth errors without retrying", async () => {
  const cooldownMap = new Map<string, number>();
  let calls = 0;

  await assert.rejects(
    () =>
      runModelFallback<string>({
        cooldownMap,
        sleep: async () => {},
        hasContent: (t) => t.length > 0,
        runner: async () => {
          calls++;
          const err = new Error("PERMISSION_DENIED") as Error & { status?: number };
          err.status = 403;
          throw err;
        },
      }),
    /PERMISSION_DENIED/
  );

  assert.equal(calls, 1);
});

test("default timeout gives reasoning model a larger budget than interactive model", () => {
  assert.ok(
    getDefaultTimeoutForModel(REASONING_MODEL) > getDefaultTimeoutForModel(INTERACTIVE_MODEL)
  );
  assert.ok(getDefaultTimeoutForModel(REASONING_MODEL) >= 35_000);
});

test("isDailyQuotaError and extractRetryDelayMs recognize Free Tier daily quota 429 payloads", () => {
  const dailyErr = new Error(
    '{"error":{"code":429,"message":"You exceeded your current quota... generate_content_free_tier_requests, limit: 20, model: gemini-4-hydrogen... Please retry in 16h59m18s.","status":"RESOURCE_EXHAUSTED","details":[{"retryDelay":"61158s"}]}}'
  ) as Error & { status?: number };
  dailyErr.status = 429;

  assert.equal(isDailyQuotaError(dailyErr), true);
  assert.equal(extractRetryDelayMs(dailyErr), 61_158_000);

  const shortRpmErr = new Error(
    '{"error":{"code":429,"message":"Rate limit exceeded. Please retry in 12s.","status":"RESOURCE_EXHAUSTED"}}'
  ) as Error & { status?: number };
  shortRpmErr.status = 429;

  assert.equal(isDailyQuotaError(shortRpmErr), false);
  assert.equal(extractRetryDelayMs(shortRpmErr), 12_000);
});

test("runModelFallback skips daily-quota-exhausted models on subsequent calls and retries transient 503", async () => {
  const cooldownMap = new Map<string, number>();
  const dailyQuotaMap = new Map<string, number>();
  const fakeNow = 500_000;

  // Call 1: interactive hits 503 twice, fallback hits Free Tier daily quota 429
  await assert.rejects(
    () =>
      runModelFallback<string>({
        cooldownMap,
        dailyQuotaMap,
        now: () => fakeNow,
        sleep: async () => {},
        hasContent: (t) => t.length > 0,
        runner: async (model) => {
          if (model === INTERACTIVE_MODEL) {
            const err = new Error("503 UNAVAILABLE") as Error & { status?: number };
            err.status = 503;
            throw err;
          }
          const err = new Error(
            '429 RESOURCE_EXHAUSTED GenerateRequestsPerDayPerProjectPerModel-FreeTier "retryDelay":"61158s"'
          ) as Error & { status?: number };
          err.status = 429;
          throw err;
        },
      }),
    /429/
  );

  assert.ok((dailyQuotaMap.get(REASONING_MODEL) ?? 0) > fakeNow);

  // Call 2: REASONING_MODEL is skipped; INTERACTIVE_MODEL gets 3 bounded attempts on transient 503 and recovers on attempt 3
  const calledModels: string[] = [];
  let attempts = 0;
  const recovered = await runModelFallback<string>({
    cooldownMap,
    dailyQuotaMap,
    now: () => fakeNow + 10_000,
    sleep: async () => {},
    hasContent: (t) => t.length > 0,
    runner: async (model) => {
      calledModels.push(model);
      attempts++;
      if (attempts < 3) {
        const err = new Error("503 UNAVAILABLE") as Error & { status?: number };
        err.status = 503;
        throw err;
      }
      return "recovered-after-spike";
    },
  });

  assert.equal(recovered, "recovered-after-spike");
  assert.deepEqual(calledModels, [INTERACTIVE_MODEL, INTERACTIVE_MODEL, INTERACTIVE_MODEL]);

  // If ALL models are daily-quota-exhausted, fail fast with QUOTA_EXHAUSTED without calling upstream
  dailyQuotaMap.set(INTERACTIVE_MODEL, fakeNow + 600_000);
  let upstreamCalls = 0;
  await assert.rejects(
    () =>
      runModelFallback<string>({
        cooldownMap,
        dailyQuotaMap,
        now: () => fakeNow + 20_000,
        sleep: async () => {},
        hasContent: (t) => t.length > 0,
        runner: async () => {
          upstreamCalls++;
          return "should-not-run";
        },
      }),
    (err: unknown) =>
      err instanceof Error &&
      (err as Error & { code?: string; status?: number }).code === "QUOTA_EXHAUSTED" &&
      (err as Error & { status?: number }).status === 429
  );
  assert.equal(upstreamCalls, 0);
});
