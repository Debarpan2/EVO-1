import assert from "node:assert/strict";
import test from "node:test";
import { SlidingWindowRateLimiter, isSafeHttpUrl } from "./serverSecurity.ts";
import {
  ORT_WASM_CDN_PATH,
  configureOnnxWasmEnvironment,
  enqueueOnnxWasmTask,
} from "./onnxWasmMutex.ts";

test("SlidingWindowRateLimiter enforces per-IP limits and resets after window expiry", () => {
  const limiter = new SlidingWindowRateLimiter({
    windowMs: 10_000,
    maxRequests: 3,
    maxTrackedClients: 64,
  });

  const t0 = 1_000_000;
  assert.equal(limiter.check("203.0.113.1", t0), true);
  assert.equal(limiter.check("203.0.113.1", t0 + 100), true);
  assert.equal(limiter.check("203.0.113.1", t0 + 200), true);
  assert.equal(limiter.check("203.0.113.1", t0 + 300), false);

  // Separate client IP is isolated
  assert.equal(limiter.check("203.0.113.2", t0 + 300), true);

  // After window expires, requests are allowed again
  assert.equal(limiter.check("203.0.113.1", t0 + 10_500), true);
});

test("SlidingWindowRateLimiter prunes expired buckets and enforces maxTrackedClients cap", () => {
  const limiter = new SlidingWindowRateLimiter({
    windowMs: 5_000,
    maxRequests: 10,
    maxTrackedClients: 64,
  });

  const t0 = 2_000_000;
  for (let i = 0; i < 80; i += 1) {
    assert.equal(limiter.check(`198.51.100.${i}`, t0 + i), true);
  }
  assert.ok(
    limiter.trackedClientCount <= 64,
    `Expected trackedClientCount <= 64, got ${limiter.trackedClientCount}`
  );

  // Once the sliding window lapses, pruning removes stale IPs
  const removed = limiter.prune(t0 + 20_000);
  assert.ok(removed > 0);
  assert.equal(limiter.trackedClientCount, 0);
});

test("isSafeHttpUrl allows only valid http/https URLs and blocks dangerous schemes", () => {
  assert.equal(isSafeHttpUrl("https://maps.google.com/?cid=12345"), true);
  assert.equal(isSafeHttpUrl("http://example.org/recycling"), true);

  assert.equal(isSafeHttpUrl("javascript:alert(1)"), false);
  assert.equal(isSafeHttpUrl("JAVASCRIPT:void(0)"), false);
  assert.equal(isSafeHttpUrl("data:text/html,<script>alert(1)</script>"), false);
  assert.equal(isSafeHttpUrl("file:///etc/passwd"), false);
  assert.equal(isSafeHttpUrl("vbscript:msgbox(1)"), false);
  assert.equal(isSafeHttpUrl(""), false);
  assert.equal(isSafeHttpUrl(null), false);
  assert.equal(isSafeHttpUrl("not a url"), false);
  assert.equal(isSafeHttpUrl(`https://example.com/${"a".repeat(2100)}`), false);
});

test("enqueueOnnxWasmTask serializes tasks strictly FIFO and recovers after rejections", async () => {
  const order: string[] = [];

  const first = enqueueOnnxWasmTask(async () => {
    order.push("start-1");
    await new Promise((r) => setTimeout(r, 15));
    order.push("end-1");
    return "ok-1";
  });

  const second = enqueueOnnxWasmTask(async () => {
    order.push("start-2");
    throw new Error("simulated wasm failure");
  });

  const third = enqueueOnnxWasmTask(async () => {
    order.push("start-3");
    order.push("end-3");
    return "ok-3";
  });

  assert.equal(await first, "ok-1");
  await assert.rejects(second, /simulated wasm failure/);
  assert.equal(await third, "ok-3");
  assert.deepEqual(order, ["start-1", "end-1", "start-2", "start-3", "end-3"]);
});

test("configureOnnxWasmEnvironment sets CDN path and single-thread fallback idempotently", () => {
  const fakeOrt = {
    env: {
      wasm: {
        wasmPaths: undefined as string | Record<string, string> | undefined,
        numThreads: 4 as number | undefined,
      },
    },
  };
  configureOnnxWasmEnvironment(fakeOrt);
  assert.equal(fakeOrt.env.wasm.wasmPaths, ORT_WASM_CDN_PATH);
  assert.equal(fakeOrt.env.wasm.numThreads, 1);
});
