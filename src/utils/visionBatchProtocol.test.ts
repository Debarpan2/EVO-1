import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ALLOWED_WASTE_CATEGORIES,
  COMPACT_BATCH_VISION_SCHEMA,
  COMPACT_SINGLE_VISION_SCHEMA,
  adaptAndHydrateVisionObjects,
  adaptCompactVisionBatchResponse,
  buildMultimodalVisionParts,
  buildOptimizedVisionPrompt,
  type ValidatedBatchImageInput,
} from "./visionBatchProtocol.ts";
import {
  fuseYoloProposalsWithGemini,
  normalizeGeminiVisionBatchScan,
  normalizeGeminiVisionScan,
} from "./hybridFusion.ts";
import { GeminiKeyManager, type GeminiClientLike } from "./geminiKeyManager.ts";
import { INTERACTIVE_MODEL } from "./geminiFallback.ts";
import { GeminiAnalysisError, runGeminiVisionScanBatch } from "../services/yoloApi.ts";

function makeDummyImages(count: number): ValidatedBatchImageInput[] {
  return Array.from({ length: count }, (_, idx) => ({
    image_id: `batch_img_${idx + 1}`,
    imageBase64: `QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVowMTIzNDU2Nzg5_${idx + 1}`,
    mimeType: "image/jpeg",
  }));
}

describe("visionBatchProtocol & grouped 6-image request contract", () => {
  it("packs 6 images into ONE multimodal request with 6 explicit Image ID markers and 1 shared prompt", () => {
    const images = makeDummyImages(6);
    const parts = buildMultimodalVisionParts({ images, language: "English" });

    // 6 * (Image ID text + inlineData) + 1 shared prompt = 13 parts
    assert.equal(parts.length, 13);

    const inlineParts = parts.filter((p) => "inlineData" in p);
    assert.equal(inlineParts.length, 6);

    const textParts = parts.filter((p): p is { text: string } => "text" in p);
    assert.equal(textParts.length, 7);

    // First 6 text parts are strictly Image ID markers paired immediately before each image
    for (let i = 0; i < 6; i++) {
      assert.deepEqual(parts[i * 2], { text: `Image ID: batch_img_${i + 1}` });
      assert.ok("inlineData" in parts[i * 2 + 1]);
    }

    // Final part is the ONE shared compressed prompt (not repeated 6 times)
    const promptPart = parts[12];
    assert.ok("text" in promptPart);
    assert.ok(promptPart.text.includes('Image ID: <id>'));
    assert.ok(promptPart.text.includes("never mix objects across images"));

    // Verify compressed prompt stays far smaller than legacy 424-token prompt (~1,800+ chars)
    assert.ok(promptPart.text.length < 950, `Expected compact prompt <950 chars, got ${promptPart.text.length}`);
    const singlePrompt = buildOptimizedVisionPrompt({ language: "English", isBatch: false });
    assert.ok(singlePrompt.length < 800, `Expected compact single prompt <800 chars, got ${singlePrompt.length}`);
  });

  it("omits scene overview, is_background_surface, disposal_instructions, and keeps optional fields non-required in schema", () => {
    const singleProps = COMPACT_SINGLE_VISION_SCHEMA.properties as Record<string, unknown>;
    assert.equal("summary" in singleProps, false);
    assert.ok("o" in singleProps);

    const batchProps = COMPACT_BATCH_VISION_SCHEMA.properties as Record<string, unknown>;
    assert.equal("summary" in batchProps, false);
    assert.ok("r" in batchProps);

    const objSchema = COMPACT_SINGLE_VISION_SCHEMA.properties.o.items;
    const objProps = objSchema.properties as Record<string, unknown>;
    assert.equal("is_background_surface" in objProps, false);
    assert.equal("disposal_instructions" in objProps, false);
    assert.deepEqual(objSchema.required, ["l", "c", "m", "p", "b"]);
    // Optional fields exist in properties but are NOT required
    assert.ok("u" in objProps);
    assert.ok("n" in objProps);
    assert.ok("h" in objProps);
  });

  it("maps out-of-order grouped responses strictly to each image_id with zero cross-image contamination", () => {
    const expectedIds = ["img_1", "img_2", "img_3", "img_4", "img_5", "img_6"];
    const parsed = {
      r: [
        { id: "img_6", o: [{ l: "USB Cable", c: "Other", m: "Copper PVC cable", p: 0.91, b: [100, 120, 420, 480] }] },
        { id: "img_4", o: [{ l: "Soda Can", c: "Metal", m: "Aluminium can", p: 0.96, b: [200, 210, 760, 610] }] },
        { id: "img_2", o: [{ l: "Water Bottle", c: "Plastic", m: "PET bottle", p: 0.97, b: [110, 310, 880, 690] }] },
        { id: "img_5", o: [{ l: "Banana Peel", c: "Organic", m: "Fruit peel", p: 0.94, b: [260, 190, 770, 820] }] },
        { id: "img_3", o: [{ l: "Shipping Box", c: "Cardboard", m: "Corrugated board", p: 0.95, b: [90, 100, 900, 890] }] },
        {
          id: "img_1",
          o: [
            { l: "Glass Jar", c: "Glass", m: "Clear glass", p: 0.92, b: [50, 60, 410, 320] },
            { l: "Paper Bag", c: "Paper", m: "Kraft paper", p: 0.89, b: [420, 500, 890, 910] },
            { l: "Cotton Rag", c: "Textile", m: "Cotton cloth", p: 0.86, b: [520, 80, 860, 420] },
          ],
        },
      ],
    };

    const adapted = adaptCompactVisionBatchResponse({ parsed, expectedImageIds: expectedIds });
    assert.equal(adapted.length, 6);
    assert.deepEqual(
      adapted.map((e) => e.image_id),
      expectedIds
    );
    assert.equal(adapted[0].objects.length, 3);
    assert.equal(adapted[0].objects[0].category, "Glass");
    assert.equal(adapted[1].objects[0].category, "Plastic");
    assert.equal(adapted[2].objects[0].category, "Cardboard");
    assert.equal(adapted[3].objects[0].category, "Metal");
    assert.equal(adapted[4].objects[0].category, "Organic");
    assert.equal(adapted[5].objects[0].category, "Other");
    // E-waste hazard safety net hydrated server-side
    assert.ok(adapted[5].objects[0].hazardous_warning);
    assert.ok(adapted[5].objects[0].disposal_instructions.toLowerCase().includes("e-waste"));

    // Verify independent per-image fusion preserves distinct sourceImageId and zero cross-image mixing
    const fusedImg2 = fuseYoloProposalsWithGemini({
      proposals: [],
      geminiObjects: normalizeGeminiVisionScan({ objects: adapted[1].objects }).objects,
      imageWidth: 1024,
      imageHeight: 1024,
      sourceImageId: "img_2",
    });
    assert.equal(fusedImg2.objects.length, 1);
    assert.equal(fusedImg2.objects[0].sourceImageId, "img_2");
    assert.equal(fusedImg2.objects[0].category, "Plastic");
  });

  it("throws explicitly if Gemini omits any expected image_id so results never misalign", () => {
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
  });

  it("preserves all 8 canonical waste categories, hydrates server-side disposal guidance, and filters backgrounds", () => {
    const rawObjects = [
      ...ALLOWED_WASTE_CATEGORIES.map((cat, idx) => ({
        l: `${cat} Test Item`,
        c: cat,
        m: `${cat} material`,
        p: 0.9,
        b: [50 + idx * 10, 50 + idx * 10, 220 + idx * 10, 220 + idx * 10],
      })),
      // Background surface should be dropped
      { l: "Wooden Desk", c: "Other", m: "Wood", p: 0.88, b: [0, 0, 999, 999] },
      { l: "Table", c: "Other", m: "Wood", p: 0.85, b: [10, 10, 990, 990] },
    ];

    const { objects, category_counts } = adaptAndHydrateVisionObjects(rawObjects);
    assert.equal(objects.length, 8);
    for (const cat of ALLOWED_WASTE_CATEGORIES) {
      assert.equal(category_counts[cat], 1);
      const found = objects.find((o) => o.category === cat);
      assert.ok(found, `Missing category ${cat}`);
      assert.ok(found.disposal_instructions.length > 10);
      assert.ok(found.preparation_steps.length >= 2);
      assert.equal(found.condition_notes, undefined);
      assert.equal(found.is_uncertain, false);
    }
  });

  it("omits generated sceneSummary on new scans while preserving sceneSummary on legacy saved records", () => {
    const newCompact = normalizeGeminiVisionScan({
      objects: [
        {
          label: "PET Bottle",
          category: "Plastic",
          confidence: 0.94,
          box_2d: [100, 200, 700, 500],
          material_type: "Clear PET",
          disposal_instructions: "Rinse and recycle.",
        },
      ],
    });
    assert.equal(newCompact.summary, undefined);
    assert.equal(newCompact.objects[0].condition_notes, undefined);

    const legacySaved = normalizeGeminiVisionScan({
      summary: "One clear plastic bottle on a countertop.",
      objects: [],
    });
    assert.equal(legacySaved.summary, "One clear plastic bottle on a countertop.");
  });
});

describe("Zero-generation startup key selection, single-attempt batch execution & mocked failure handling", () => {
  it("selects and locks an active Gemini key with ZERO upstream generateContent calls", () => {
    let generateCalls = 0;
    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: "AIzaSyTestPrimaryKeySlotOne1234567890",
        GEMINI_API_KEY_2: "AIzaSyTestSecondaryKeySlotTwo12345678",
      },
      clientFactory: () =>
        ({
          models: {
            generateContent: async () => {
              generateCalls += 1;
              return { text: "ok" };
            },
          },
        }) as unknown as GeminiClientLike,
    });

    const selection = manager.selectActiveKeyWithoutGeneration({
      sessionId: "sess_test_01",
      preferredModels: [INTERACTIVE_MODEL],
    });

    assert.equal(selection.ok, true);
    assert.equal(selection.status, "ready");
    assert.equal(selection.slot, 1);
    assert.equal(generateCalls, 0);

    // Repeating on same session stays on slot 1 with 0 generation calls
    const repeat = manager.selectActiveKeyWithoutGeneration({
      sessionId: "sess_test_01",
      preferredModels: [INTERACTIVE_MODEL],
    });
    assert.equal(repeat.slot, 1);
    assert.equal(repeat.switched, false);
    assert.equal(generateCalls, 0);
  });

  it("executes a 6-image grouped scan with strictly 1 attempt (no auto-retry, no silent fallback) and consistent locked slot", async () => {
    let upstreamCalls = 0;
    const seenModels: string[] = [];
    const seenSlots: number[] = [];

    const manager = new GeminiKeyManager({
      env: {
        GEMINI_API_KEY: "AIzaSyTestPrimaryKeySlotOne1234567890",
        GEMINI_API_KEY_2: "AIzaSyTestSecondaryKeySlotTwo12345678",
      },
      clientFactory: () =>
        ({
          models: {
            generateContent: async () => {
              upstreamCalls += 1;
              throw new Error("503 Service Unavailable: transient overload");
            },
          },
        }) as unknown as GeminiClientLike,
    });

    const lock = manager.acquireBatchLock({
      sessionId: "sess_batch_1",
      batchId: "batch_abc123",
    });

    await assert.rejects(async () => {
      await manager.executeWithModelFallback({
        feature: "scanner",
        requestType: "vision_scan",
        preferredModels: [INTERACTIVE_MODEL],
        maxTransientAttempts: 1,
        sessionId: "sess_batch_1",
        batchId: lock.batchId,
        getTimeoutMs: () => 10_000,
        runner: async ({ ai, model, slot }) => {
          seenModels.push(model);
          seenSlots.push(slot);
          return ai.models.generateContent({ model, contents: "test" });
        },
        hasContent: () => true,
      });
    });

    // Exactly 1 upstream attempt on INTERACTIVE_MODEL on the locked slot (no auto-retry, no fallback model)
    assert.equal(upstreamCalls, 1);
    assert.deepEqual(seenModels, [INTERACTIVE_MODEL]);
    assert.deepEqual(seenSlots, [lock.slot]);
  });

  it("mocked runGeminiVisionScanBatch sends 1 HTTP POST for 6 images, never silently falls back to 6 calls on failure, and supports explicit retry", async () => {
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    let attemptNumber = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      attemptNumber += 1;
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.push({ url: String(input), body });

      if (attemptNumber === 1) {
        return new Response(
          JSON.stringify({ code: "UPSTREAM_UNAVAILABLE", error: "Temporary overload" }),
          { status: 503, headers: { "Content-Type": "application/json" } }
        );
      }

      const imgs = (body.images as Array<{ image_id: string }>) ?? [];
      return new Response(
        JSON.stringify({
          success: true,
          modelUsed: INTERACTIVE_MODEL,
          image_results: imgs.map((img, i) => ({
            image_id: img.image_id,
            objects: [
              {
                label: `Item ${i + 1}`,
                category: ALLOWED_WASTE_CATEGORIES[i % ALLOWED_WASTE_CATEGORIES.length],
                confidence: 0.92,
                box_2d: [100, 100, 600, 600],
                material_type: "Test material",
                disposal_instructions: "Recycle properly.",
              },
            ],
            category_counts: {},
          })),
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    try {
      const sixImages = makeDummyImages(6);

      // First attempt fails -> must fail cleanly after strictly ONE fetch (NO fallback to 6 requests!)
      await assert.rejects(
        () =>
          runGeminiVisionScanBatch({
            images: sixImages,
            language: "en",
            batchId: "batch_mock_01",
          }),
        (err: unknown) => {
          assert.ok(err instanceof GeminiAnalysisError);
          assert.equal(err.httpStatus, 503);
          return true;
        }
      );
      assert.equal(calls.length, 1);
      assert.equal((calls[0].body.images as unknown[]).length, 6);

      // Explicit user-initiated whole-batch retry -> 1 more fetch succeeds cleanly for all 6 images
      const retried = await runGeminiVisionScanBatch({
        images: sixImages,
        language: "en",
        batchId: "batch_mock_02",
      });
      assert.equal(calls.length, 2);
      assert.equal(retried.image_results.length, 6);
      for (const img of sixImages) {
        assert.ok(retried.imageResultsById[img.image_id]);
        assert.equal(retried.imageResultsById[img.image_id].objects.length, 1);
        assert.equal(retried.imageResultsById[img.image_id].summary, undefined);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("normalizeGeminiVisionBatchScan rejects missing image_results or missing expected IDs", () => {
    assert.throws(() => normalizeGeminiVisionBatchScan({ objects: [] }), /image_results/i);
    assert.throws(
      () =>
        normalizeGeminiVisionBatchScan(
          { image_results: [{ image_id: "img_1", objects: [] }] },
          ["img_1", "img_2"]
        ),
      /missing image result/i
    );
  });
});
