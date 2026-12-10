import test from "node:test";
import assert from "node:assert/strict";
import {
  ApiKeyPool,
  DEFAULT_PARALLEL_MODEL_LANES,
  FLASH_LANE,
  HYDROGEN_LANE,
  ParallelModelOrchestrator,
  firstValidResult,
  sanitizeRawEnvKey,
} from "./parallelGeminiOrchestrator";
import {
  extractItemsArrayFromParsed,
  normalizeEvoCategory,
  normalizeServerAnalyzeObjectEntry,
  safeExtractAndParseJson,
} from "./geminiResponseParser";
import {
  fuseYoloProposalsWithGemini,
  normalizeGeminiVisionScan,
} from "./hybridFusion";
import type { YoloLocalizationProposal } from "../types/yolo";
import type { GenerateContentResponse } from "@google/genai";
import type { GeminiClientLike } from "./geminiKeyManager";

const HYDROGEN_ID = HYDROGEN_LANE.model;
const FLASH_ID = FLASH_LANE.model;

const dummyClientFactory = (): GeminiClientLike => ({
  models: {
    generateContent: async () => ({ text: "{}" }) as unknown as GenerateContentResponse,
  },
});

// ---------------------------------------------------------------------------
// Module A: Dynamic Multi-Key Pool & Per-(Key, Model) Cooldown Tracking
// ---------------------------------------------------------------------------

test("Module A: loads, trims, unquotes, deduplicates, and ignores placeholders across all env vars", () => {
  const rawKeyA = "AIzaSyExampleKeyAlpha0000000001";
  const rawKeyB = "AIzaSyExampleKeyBravo0000000002";
  const rawKeyC = "AIzaSyExampleKeyCharlie00000003";
  const rawKeyD = "AIzaSyExampleKeyDelta0000000004";

  assert.equal(sanitizeRawEnvKey(`  "${rawKeyA}"  `), rawKeyA);
  assert.equal(sanitizeRawEnvKey(`'${rawKeyB}'`), rawKeyB);

  const pool = new ApiKeyPool({
    env: {
      GEMINI_API_KEY: `  "${rawKeyA}"  `,
      GEMINI_API_KEY_1: rawKeyA, // duplicate should be dropped
      GEMINI_API_KEY_2: `'${rawKeyB}'`,
      GEMINI_API_KEY_3: "YOUR_API_KEY_HERE", // placeholder
      GEMINI_API_KEYS: `${rawKeyC}, "${rawKeyB}",   , placeholder, ${rawKeyD}`,
      API_KEY: rawKeyD, // duplicate
    },
    clientFactory: dummyClientFactory,
  });

  const keys = pool.getEntries();
  assert.equal(keys.length, 4);
  assert.deepEqual(
    keys.map((k) => k.rawKey),
    [rawKeyA, rawKeyB, rawKeyC, rawKeyD]
  );

  // Strict masking guarantee: maskedId must NEVER contain raw key substrings
  for (const entry of keys) {
    assert.match(entry.maskedId, /^key#\d+ \(\.\.\.[a-f0-9]{4}\)$/);
    assert.equal(entry.maskedId.includes(entry.rawKey.slice(0, 8)), false);
    assert.equal(entry.maskedId.includes(entry.rawKey.slice(-6)), false);
  }
});

test("Module A: per-(keyHash, modelId) cooldown isolation keeps Flash eligible when Hydrogen hits 429 on Key #1", () => {
  let fakeNow = 1_000_000;
  const pool = new ApiKeyPool({
    env: {
      GEMINI_API_KEY_1: "AIzaSyIsolationKeyOne0000000001",
      GEMINI_API_KEY_2: "AIzaSyIsolationKeyTwo0000000002",
    },
    now: () => fakeNow,
    clientFactory: dummyClientFactory,
  });

  const [key1, key2] = pool.getEntries();

  // Key #1 hits 429 RPD on Hydrogen only
  const cooldown = pool.markModelKeyCooldown(
    key1,
    HYDROGEN_ID,
    Object.assign(new Error("429 RESOURCE_EXHAUSTED daily quota limit exceeded"), { status: 429 }),
    "daily quota"
  );

  assert.equal(cooldown.kind, "rpd");
  assert.equal(cooldown.durationMs, 10 * 60_000);

  // Hydrogen should skip Key #1 and return Key #2
  const hydrogenCandidates = pool.getOrderedCandidates(HYDROGEN_ID);
  assert.deepEqual(
    hydrogenCandidates.map((k) => k.slot),
    [key2.slot]
  );

  // Flash MUST STILL see Key #1 immediately eligible!
  const flashCandidates = pool.getOrderedCandidates(FLASH_ID);
  assert.deepEqual(
    flashCandidates.map((k) => k.slot),
    [key1.slot, key2.slot]
  );

  // If Key #2 also hits 429 RPM (60s) on Hydrogen, all-keys-in-cooldown fallback returns soonest-expiring Key #2
  fakeNow += 5_000;
  pool.markModelKeyCooldown(
    key2,
    HYDROGEN_ID,
    Object.assign(new Error("429 Rate limit per minute exceeded"), { status: 429 }),
    "rpm limit"
  );

  const fallbackOrder = pool.getOrderedCandidates(HYDROGEN_ID);
  assert.equal(fallbackOrder.length, 2);
  assert.equal(fallbackOrder[0].slot, key2.slot); // 60s expires well before 10m
});

test("Module A: 401/403 marks key unhealthy across models (30 min), while diagnostics never leak raw keys", () => {
  const fakeNow = 2_000_000;
  const rawKey1 = "AIzaSyAuthTestKeyOne00000000001";
  const rawKey2 = "AIzaSyAuthTestKeyTwo00000000002";

  const pool = new ApiKeyPool({
    env: {
      GEMINI_API_KEY_1: rawKey1,
      GEMINI_API_KEY_2: rawKey2,
    },
    now: () => fakeNow,
    clientFactory: dummyClientFactory,
  });
  const [key1, key2] = pool.getEntries();

  // 403 API key invalid marks key1 unhealthy across ALL models for 30 min
  const untilMs = pool.markKeyUnhealthy(key1, "403 PERMISSION_DENIED API key not valid");
  assert.equal(untilMs, fakeNow + 30 * 60_000);

  assert.deepEqual(
    pool.getOrderedCandidates(FLASH_ID).map((k) => k.slot),
    [key2.slot]
  );
  assert.deepEqual(
    pool.getOrderedCandidates(HYDROGEN_ID).map((k) => k.slot),
    [key2.slot]
  );

  const snapshot = pool.getDiagnosticsSnapshot();
  assert.equal(snapshot.keyCount, 2);
  assert.equal(snapshot.modelLanes.hydrogen, HYDROGEN_ID);
  assert.equal(snapshot.modelLanes.flash, FLASH_ID);
  const serialized = JSON.stringify(snapshot);
  assert.equal(serialized.includes(rawKey1), false);
  assert.equal(serialized.includes(rawKey2), false);
});

// ---------------------------------------------------------------------------
// Module B: True Parallel & Independent Model Execution (Hydrogen || Flash)
// ---------------------------------------------------------------------------

test("Module B: Simulated Hydrogen Failure (429 / INVALID_JSON) NEVER aborts or blocks Flash", async () => {
  const logs: string[] = [];
  const rawKey1 = "AIzaSyParallelSecretKeyOne00001";
  const rawKey2 = "AIzaSyParallelSecretKeyTwo00002";

  const pool = new ApiKeyPool({
    env: {
      GEMINI_API_KEY_1: rawKey1,
      GEMINI_API_KEY_2: rawKey2,
    },
    clientFactory: dummyClientFactory,
  });

  const orchestrator = new ParallelModelOrchestrator({
    keyPool: pool,
    sleep: async () => {},
    logger: {
      info: (m) => logs.push(m),
      warn: (m) => logs.push(m),
      error: (m) => logs.push(m),
    },
  });

  let flashAbortedBeforeCompletion = false;
  let flashFinished = false;

  const outcome = await orchestrator.executeParallelLanes({
    routeLabel: "ANALYZE",
    lanes: DEFAULT_PARALLEL_MODEL_LANES,
    getTimeoutMs: () => 2_000,
    describeResult: (res: { objects: unknown[] }) => `${res.objects.length} classified objects`,
    runner: async ({ laneName, abortSignal }) => {
      if (laneName === "Hydrogen") {
        // Hydrogen fails immediately with 429 quota error on every key
        throw Object.assign(new Error("429 RESOURCE_EXHAUSTED daily quota exhausted"), {
          status: 429,
        });
      }

      // Flash takes 40ms — must NOT be aborted when Hydrogen fails!
      await new Promise((resolve) => setTimeout(resolve, 40));
      if (abortSignal.aborted) {
        flashAbortedBeforeCompletion = true;
        throw new Error("Flash was unexpectedly aborted!");
      }
      flashFinished = true;
      return { objects: [{ label: "Plastic Bottle", category: "Plastic" }] };
    },
  });

  assert.equal(flashAbortedBeforeCompletion, false);
  assert.equal(flashFinished, true);
  assert.equal(outcome.laneName, "Flash");
  assert.equal(outcome.model, FLASH_ID);
  assert.equal(outcome.data.objects.length, 1);

  // Verify zero raw keys ever appear in logs
  const joinedLogs = logs.join("\n");
  assert.equal(joinedLogs.includes(rawKey1), false);
  assert.equal(joinedLogs.includes(rawKey2), false);
  assert.match(joinedLogs, /Launching parallel lanes: Hydrogen/);
  assert.match(joinedLogs, /Resolved via Flash/);
});

test("Module B: Automatic Key Switch rotates Key #1 -> Key #2 -> Key #3 within the same single scan request", async () => {
  const logs: string[] = [];
  const pool = new ApiKeyPool({
    env: {
      GEMINI_API_KEY_1: "AIzaSyAutoRotateKeyOne000000001",
      GEMINI_API_KEY_2: "AIzaSyAutoRotateKeyTwo000000002",
      GEMINI_API_KEY_3: "AIzaSyAutoRotateKeyThree0000003",
    },
    clientFactory: dummyClientFactory,
  });

  const orchestrator = new ParallelModelOrchestrator({
    keyPool: pool,
    sleep: async () => {},
    logger: {
      info: (m) => logs.push(m),
      warn: (m) => logs.push(m),
      error: (m) => logs.push(m),
    },
  });

  const flashAttemptedSlots: number[] = [];

  const outcome = await orchestrator.executeParallelLanes({
    routeLabel: "ANALYZE",
    lanes: DEFAULT_PARALLEL_MODEL_LANES,
    getTimeoutMs: () => 2_000,
    runner: async ({ laneName, slot }) => {
      if (laneName === "Hydrogen") {
        throw Object.assign(new Error("Invalid AI response."), { code: "INVALID_JSON" });
      }

      flashAttemptedSlots.push(slot);
      if (slot === 1) {
        throw Object.assign(new Error("429 RESOURCE_EXHAUSTED"), { status: 429 });
      }
      if (slot === 2) {
        throw Object.assign(new Error("401 UNAUTHENTICATED invalid API key"), { status: 401 });
      }
      // Key #3 succeeds!
      return { ok: true, slot };
    },
  });

  assert.deepEqual(flashAttemptedSlots, [1, 2, 3]);
  assert.equal(outcome.laneName, "Flash");
  assert.equal(outcome.slot, 3);
  assert.equal(outcome.data.ok, true);

  // Verify Key #2 was marked unhealthy and Key #1 is cooled down on Flash, so next request starts directly on Key #3!
  const nextFlashKeys = pool.getOrderedCandidates(FLASH_ID);
  assert.equal(nextFlashKeys[0].slot, 3);
});

test("Module B: 503 transient error does not ban Key #1 and retries or fails over cleanly", async () => {
  const pool = new ApiKeyPool({
    env: {
      GEMINI_API_KEY_1: "AIzaSyTransientKeyOne0000000001",
      GEMINI_API_KEY_2: "AIzaSyTransientKeyTwo0000000002",
    },
    clientFactory: dummyClientFactory,
  });

  const orchestrator = new ParallelModelOrchestrator({
    keyPool: pool,
    sleep: async () => {},
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  });

  const outcome = await orchestrator.executeParallelLanes({
    routeLabel: "ANALYZE",
    lanes: [FLASH_LANE],
    getTimeoutMs: () => 2_000,
    runner: async ({ slot }) => {
      if (slot === 1) {
        throw Object.assign(new Error("503 Service Unavailable"), { status: 503 });
      }
      return { recoveredOnSlot: slot };
    },
  });

  assert.equal(outcome.data.recoveredOnSlot, 2);
  // Key #1 must NOT be banned or cooled down after a transient 503!
  assert.equal(pool.getOrderedCandidates(FLASH_ID)[0].slot, 1);
});

test("Module B: Winner cancels the slower in-flight lane ONLY after resolving with valid data", async () => {
  const pool = new ApiKeyPool({
    env: {
      GEMINI_API_KEY_1: "AIzaSyWinnerCancelKeyOne0000001",
    },
    clientFactory: dummyClientFactory,
  });

  const orchestrator = new ParallelModelOrchestrator({
    keyPool: pool,
    sleep: async () => {},
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  });

  let hydrogenSignalAbortedAtEnd = false;

  const outcome = await orchestrator.executeParallelLanes({
    routeLabel: "ANALYZE",
    lanes: DEFAULT_PARALLEL_MODEL_LANES,
    getTimeoutMs: () => 3_000,
    runner: async ({ laneName, abortSignal }) => {
      if (laneName === "Flash") {
        await new Promise((r) => setTimeout(r, 15));
        return { winner: "flash" };
      }

      // Hydrogen takes much longer; listen for post-win abort
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 1_500);
        abortSignal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            hydrogenSignalAbortedAtEnd = true;
            resolve();
          },
          { once: true }
        );
      });
      return { winner: "hydrogen" };
    },
  });

  assert.equal(outcome.laneName, "Flash");
  assert.equal(outcome.data.winner, "flash");
  assert.equal(hydrogenSignalAbortedAtEnd, true);
});

test("Module B: firstValidResult rejects only when ALL lanes fail across ALL keys", async () => {
  await assert.rejects(
    () =>
      firstValidResult([
        Promise.reject(new Error("Hydrogen failed")),
        Promise.reject(new Error("Flash failed")),
      ]),
    /All parallel Gemini model lanes failed/
  );
});

// ---------------------------------------------------------------------------
// Module C & D: Zero [INVALID_JSON] Recovery, Schema Normalization & 5-Object YOLO Binding
// ---------------------------------------------------------------------------

test("Module C: Stage 4 recovers trailing commas and MAX_TOKENS truncated JSON arrays cleanly", () => {
  // Trailing comma + markdown fence
  const trailingCommaPayload = `\`\`\`json
  {
    "results": [
      { "label": "Plastic Bottle", "category": "pet bottle", "box_2d": [100, 100, 500, 300], },
      { "label": "Aluminum Can", "category": "aluminum", "box_2d": { "x": 0.4, "y": 0.2, "width": 0.2, "height": 0.3 }, },
    ],
  }
  \`\`\``;

  const parsed1 = safeExtractAndParseJson(trailingCommaPayload);
  assert.equal(parsed1.ok, true);
  if (!parsed1.ok) return;
  assert.equal(parsed1.method, "repaired-trailing-comma");
  const items1 = extractItemsArrayFromParsed(parsed1.value);
  assert.ok(items1);
  assert.equal(items1.length, 2);

  // Truncated mid-object (simulating MAX_TOKENS cutting off the 4th item)
  const truncatedPayload = `{"objects":[{"label":"Plastic Bottle","category":"Plastic","box_2d":[100,50,600,250]},{"label":"Cardboard Box","category":"box","box_2d":[120,270,640,520]},{"label":"Glass Jar","category":"Glass","box_2d":[200,550,620,760]},{"label":"Banana Peel","category":"Orga`;

  const parsed2 = safeExtractAndParseJson(truncatedPayload);
  assert.equal(parsed2.ok, true);
  if (!parsed2.ok) return;
  assert.equal(parsed2.method, "repaired-truncated");
  const items2 = extractItemsArrayFromParsed(parsed2.value);
  assert.ok(items2);
  assert.equal(items2.length, 3);
  assert.equal((items2[0] as Record<string, unknown>).label, "Plastic Bottle");
  assert.equal((items2[1] as Record<string, unknown>).label, "Cardboard Box");
  assert.equal((items2[2] as Record<string, unknown>).label, "Glass Jar");
});

test("Module D: normalizes case-insensitive category synonyms and {x,y,width,height} / [0..1] / [0..100] / [0..1000] boxes", () => {
  assert.equal(normalizeEvoCategory("aluminum"), "Metal");
  assert.equal(normalizeEvoCategory("PET bottle"), "Plastic");
  assert.equal(normalizeEvoCategory("food waste"), "Organic");
  assert.equal(normalizeEvoCategory("cardboard box"), "Cardboard");
  assert.equal(normalizeEvoCategory("box"), "Cardboard");
  assert.equal(normalizeEvoCategory("electronics"), "Other");

  const obj1 = normalizeServerAnalyzeObjectEntry(
    {
      label: "Soda Can",
      category: "aluminum",
    },
    "obj-1"
  );
  assert.equal(obj1.dashboardCategory, "Metal");
  assert.ok(obj1.disposalInstructions.length > 0);

  const obj2 = normalizeServerAnalyzeObjectEntry(
    {
      label: "Shipping Box",
      category: "box",
    },
    "obj-2"
  );
  assert.equal(obj2.dashboardCategory, "Cardboard");

  // Also test {x, y, width, height} normalized [0..1] box AND [0..100] box via normalizeGeminiVisionScan
  const scanned = normalizeGeminiVisionScan({
    results: [
      {
        label: "Soda Can",
        category: "aluminum",
        box_2d: { x: 0.2, y: 0.3, width: 0.25, height: 0.4 },
      },
      {
        label: "Shipping Box",
        category: "box",
        bbox: [10, 20, 60, 80],
      },
    ],
  });
  assert.equal(scanned.objects.length, 2);
  assert.equal(scanned.objects[0].category, "Metal");
  // y=0.3->300, x=0.2->200, y2=0.7->700, x2=0.45->450
  assert.deepEqual(scanned.objects[0].box_2d, [300, 200, 700, 450]);
  assert.equal(scanned.objects[1].category, "Cardboard");
  assert.deepEqual(scanned.objects[1].box_2d, [100, 200, 600, 800]);
});

test("Module D: 5-Object Studio Sample end-to-end classification & YOLO label binding leaves zero Unclassified Objects", () => {
  // 5 YOLO proposals representing a mixed studio tabletop scene
  const yoloProposals: YoloLocalizationProposal[] = [
    { proposalId: "P1", box2d: [180, 60, 740, 210], pixelBox: [60, 180, 210, 740], confidence: 0.88, origin: "ensemble" },
    { proposalId: "P2", box2d: [160, 230, 760, 440], pixelBox: [230, 160, 440, 760], confidence: 0.81, origin: "ensemble" },
    { proposalId: "P3", box2d: [280, 460, 740, 600], pixelBox: [460, 280, 600, 740], confidence: 0.85, origin: "ensemble" },
    { proposalId: "P4", box2d: [420, 620, 760, 790], pixelBox: [620, 420, 790, 760], confidence: 0.72, origin: "ensemble" },
    { proposalId: "P5", box2d: [220, 810, 750, 950], pixelBox: [810, 220, 950, 750], confidence: 0.79, origin: "ensemble" },
  ];

  // Cloud response returned under `"results"` wrapper with mixed synonym categories & slightly shifted boxes
  const cloudResponse = {
    results: [
      {
        label: "Plastic Bottle",
        category: "pet bottle",
        material: "PET #1 Clear Plastic",
        confidence: 0.94,
        box_2d: [190, 65, 735, 205],
        disposal_instructions: "Empty liquid, crush slightly, and place in the Blue Recycling Bin.",
        preparation_steps: ["Empty liquid", "Rinse quickly"],
        reuse_guidance: "DIY watering spout or seedling planter",
        environmental_impact: "PET takes ~450 years to degrade in landfills.",
      },
      {
        label: "Cardboard Box",
        category: "box",
        material: "Corrugated Kraft Cardboard",
        confidence: 0.91,
        box_2d: [170, 240, 750, 435],
        disposal_instructions: "Flatten completely and place in dry paper/cardboard recycling.",
      },
      {
        label: "Beverage Can",
        category: "aluminum",
        material: "Aluminum",
        confidence: 0.92,
        box_2d: [285, 465, 735, 595],
        disposal_instructions: "Rinse and recycle in the Metal/Blue Bin.",
      },
      {
        label: "Banana Peel",
        category: "food waste",
        material: "Organic Plant Matter",
        confidence: 0.89,
        box_2d: [425, 625, 755, 785],
        disposal_instructions: "Place in the Green Compost / Organics Bin.",
      },
      {
        label: "Glass Jar",
        category: "glass",
        material: "Clear Soda-Lime Glass",
        confidence: 0.93,
        box_2d: [225, 815, 745, 945],
        disposal_instructions: "Rinse, remove lid, and place in Glass Recycling.",
      },
    ],
  };

  const normalizedCloud = normalizeGeminiVisionScan(cloudResponse);
  assert.equal(normalizedCloud.objects.length, 5);

  const fused = fuseYoloProposalsWithGemini({
    proposals: yoloProposals,
    geminiObjects: normalizedCloud.objects,
    imageWidth: 1000,
    imageHeight: 1000,
  });
  assert.equal(fused.objects.length, 5);

  const expectedPairs: Array<[string, string]> = [
    ["Plastic Bottle", "Plastic"],
    ["Cardboard Box", "Cardboard"],
    ["Beverage Can", "Metal"],
    ["Banana Peel", "Organic"],
    ["Glass Jar", "Glass"],
  ];

  for (const [expectedLabel, expectedCategory] of expectedPairs) {
    const match = fused.objects.find((item) => item.displayLabel === expectedLabel);
    assert.ok(match, `Expected fused item "${expectedLabel}" to be present`);
    assert.equal(match.category, expectedCategory);
    assert.notEqual(match.displayLabel, "Unclassified Object");
    assert.ok((match.analysis?.disposalInstructions ?? "").length > 0);
  }
});
