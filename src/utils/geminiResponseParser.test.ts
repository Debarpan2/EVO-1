import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CANONICAL_EVO_CATEGORIES,
  extractGeminiResponseText,
  extractItemsArrayFromParsed,
  extractJsonPayload,
  inferSceneBoxSpace,
  isTruncatedFinishReason,
  modelSupportsTemperature,
  normalizeBox2dFlexible,
  normalizeEvoCategory,
  normalizeServerAnalyzeObjectEntry,
} from "./geminiResponseParser.ts";
import { adaptCompactVisionBatchResponse } from "./visionBatchProtocol.ts";
import { normalizeGeminiVisionScan } from "./hybridFusion.ts";
import { normalizeGeminiObjectAnalysis } from "./yoloPipeline.ts";
import { runGeminiVisionScan } from "../services/yoloApi.ts";
import type { YoloDetectedObject } from "../types/yolo.ts";

describe("geminiResponseParser — thought-safe extraction & resilient JSON parsing", () => {
  it("extracts non-thought text parts even when response.text is empty and ignores thought parts", () => {
    const fakeResponse = {
      text: "",
      candidates: [
        {
          finishReason: "STOP",
          content: {
            parts: [
              { thought: true, text: "Let me analyze these 5 waste objects carefully..." },
              { text: '{"o":[' },
              { text: '{"l":"PET Water Bottle","c":"Plastic","m":"PET","p":0.95,"b":[100,100,600,300]}]}' },
            ],
          },
        },
      ],
    };

    const extracted = extractGeminiResponseText(fakeResponse);
    assert.equal(extracted.finishReason, "STOP");
    assert.equal(extracted.partCount, 3);
    assert.equal(extracted.thoughtPartCount, 1);
    assert.equal(extracted.textPartCount, 2);
    assert.equal(extracted.usedFallbackTextGetter, false);

    const parsed = extractJsonPayload(extracted.text);
    assert.equal(parsed.ok, true);
    assert.ok(!Array.isArray(parsed.value));
    assert.equal((parsed.value.o as unknown[]).length, 1);
  });

  it("detects MAX_TOKENS / LENGTH truncation finish reasons cleanly", () => {
    assert.equal(isTruncatedFinishReason("MAX_TOKENS"), true);
    assert.equal(isTruncatedFinishReason("max_tokens"), true);
    assert.equal(isTruncatedFinishReason("LENGTH"), true);
    assert.equal(isTruncatedFinishReason("STOP"), false);
    assert.equal(isTruncatedFinishReason(null), false);
  });

  it("strips markdown code fences and extracts outermost valid JSON object or array", () => {
    const fencedWithProse =
      'Sure, here is the classification result:\n```json\n{"items":[{"label":"Glass Jar {clear}","category":"glass","box_2d":[10,20,70,80]}]}\n```\nHope this helps!';
    const objRes = extractJsonPayload(fencedWithProse);
    assert.equal(objRes.ok, true);
    assert.ok(!Array.isArray(objRes.value));
    assert.equal((objRes.value.items as unknown[]).length, 1);

    const proseWrappedArray =
      'Detected objects: [{"label":"Banana Peel","category":"ORGANIC","box_2d":[0.2,0.3,0.6,0.7]}] — done.';
    const arrRes = extractJsonPayload(proseWrappedArray);
    assert.equal(arrRes.ok, true);
    assert.equal(Array.isArray(arrRes.value), true);
    assert.equal((arrRes.value as unknown[]).length, 1);

    const truncated = '{"objects":[{"label":"Bottle","category":"Plastic","box_2d":[100,200';
    const failRes = extractJsonPayload(truncated);
    assert.equal(failRes.ok, false);
    assert.ok(failRes.reason.includes("JSON.parse failed"));
    assert.equal(failRes.rawLength, truncated.length);
  });

  it("enforces temperature capability guard so Gemini 4 models never receive deprecated sampling params", () => {
    assert.equal(modelSupportsTemperature("gemini-3.1-flash-lite"), true);
    assert.equal(modelSupportsTemperature("gemini-3.5-flash-lite"), true);
    assert.equal(modelSupportsTemperature("gemini-4-hydrogen"), false);
    assert.equal(modelSupportsTemperature("gemini-4-neon"), false);
    assert.equal(modelSupportsTemperature("gemini-4-carbon"), false);
  });
});

describe("geminiResponseParser — coordinate, wrapper, category & A-F normalization", () => {
  it("normalizes [0..1], [0..100], and [0..1000] boxes safely while rejecting degenerate boxes", () => {
    // [0..1]
    assert.deepEqual(normalizeBox2dFlexible([0.1, 0.2, 0.6, 0.8]), [100, 200, 600, 800]);
    // [0..100]
    assert.deepEqual(normalizeBox2dFlexible([12, 20, 65, 80]), [120, 200, 650, 800]);
    // [0..1000]
    assert.deepEqual(normalizeBox2dFlexible([120, 200, 650, 800]), [120, 200, 650, 800]);
    // Object coordinate format
    assert.deepEqual(normalizeBox2dFlexible({ ymin: 15, xmin: 25, ymax: 75, xmax: 85 }), [150, 250, 750, 850]);
    // Degenerate tiny boxes rejected
    assert.equal(normalizeBox2dFlexible([10, 10, 12, 12]), null);
    assert.equal(normalizeBox2dFlexible([100, 100, 104, 104]), null);

    // Scene-level disambiguation: a small top-left box in a 0..1000 scene stays in 0..1000
    const sceneSpace = inferSceneBoxSpace([
      [15, 20, 90, 85],
      [250, 400, 780, 910],
    ]);
    assert.equal(sceneSpace, "thousand");
    assert.deepEqual(normalizeBox2dFlexible([15, 20, 90, 85], sceneSpace), [15, 20, 90, 85]);
  });

  it("normalizes categories case-insensitively into the exact 8 EVO categories, defaulting unknowns to Other", () => {
    assert.equal(normalizeEvoCategory("cardboard"), "Cardboard");
    assert.equal(normalizeEvoCategory("METAL"), "Metal");
    assert.equal(normalizeEvoCategory("Aluminum Can"), "Metal");
    assert.equal(normalizeEvoCategory("plastic"), "Plastic");
    assert.equal(normalizeEvoCategory("Paper"), "Paper");
    assert.equal(normalizeEvoCategory("ORGANIC"), "Organic");
    assert.equal(normalizeEvoCategory("glass"), "Glass");
    assert.equal(normalizeEvoCategory("Textile"), "Textile");
    assert.equal(normalizeEvoCategory("Others"), "Other");
    assert.equal(normalizeEvoCategory("mystery_unrecognized_class"), "Other");
    assert.equal(normalizeEvoCategory(null), "Other");
    assert.equal(CANONICAL_EVO_CATEGORIES.length, 8);
  });

  it("accepts { items }, { objects }, { detections }, and bare arrays across server and client adapters", () => {
    const sampleItem = {
      label: "Crushed Soda Can",
      category: "metal",
      confidence: 92,
      box_2d: [20, 30, 70, 80],
    };

    for (const wrapper of [
      { items: [sampleItem] },
      { objects: [sampleItem] },
      { detections: [sampleItem] },
      [sampleItem],
    ]) {
      const unwrapped = extractItemsArrayFromParsed(wrapper);
      assert.ok(Array.isArray(unwrapped));
      assert.equal(unwrapped.length, 1);

      const adapted = adaptCompactVisionBatchResponse({
        parsed: wrapper,
        expectedImageIds: ["img_1"],
      });
      assert.equal(adapted.length, 1);
      assert.equal(adapted[0].objects.length, 1);
      assert.equal(adapted[0].objects[0].category, "Metal");
      assert.deepEqual(adapted[0].objects[0].box_2d, [200, 300, 700, 800]);
      assert.equal(adapted[0].objects[0].confidence, 0.92);

      const clientNormalized = normalizeGeminiVisionScan(wrapper);
      assert.equal(clientNormalized.objects.length, 1);
      assert.equal(clientNormalized.objects[0].category, "Metal");
      assert.deepEqual(clientNormalized.objects[0].box_2d, [200, 300, 700, 800]);
    }
  });

  it("normalizes missing, null, or snake_case A-F fields safely without throwing Invalid AI response", () => {
    const serverEntry = normalizeServerAnalyzeObjectEntry(
      {
        object_id: "OBJ-03",
        refined_title: "Empty Glass Jam Jar",
        material_type: null,
        dashboard_category: "GLASS",
        disposal_instructions: "Rinse and place intact in glass recycling.",
        preparation_steps: "Empty jar; Rinse with water; Remove lid",
        practical_recommendations: null,
        hazardous_warning: null,
      },
      "OBJ-03",
      "Glass Jar"
    );

    assert.equal(serverEntry.objectId, "OBJ-03");
    assert.equal(serverEntry.refinedTitle, "Empty Glass Jam Jar");
    assert.equal(serverEntry.dashboardCategory, "Glass");
    assert.equal(serverEntry.materialType, "Glass");
    assert.deepEqual(serverEntry.preparationSteps, ["Empty jar", "Rinse with water", "Remove lid"]);
    assert.deepEqual(serverEntry.practicalRecommendations, []);
    assert.equal(serverEntry.hazardousWarning, "");

    const dummyYoloObj: YoloDetectedObject = {
      objectId: "OBJ-03",
      yoloId: 5,
      index: 3,
      detectedClass: "bottle",
      displayLabel: "Bottle",
      confidence: 0.88,
      isLowConfidence: false,
      pixelBox: [10, 10, 200, 200],
      box2d: [100, 100, 500, 500],
      polygon: [],
      hasSegmentation: false,
      accentColor: "#34D399",
      analysisStatus: "pending",
      analysis: null,
    };

    const clientEntry = normalizeGeminiObjectAnalysis(
      {
        refined_title: "Empty Glass Jam Jar",
        dashboard_category: "glass",
        disposal_instructions: "Rinse and recycle.",
        preparation_steps: null,
        practical_recommendations: undefined,
      },
      dummyYoloObj
    );
    assert.equal(clientEntry.refinedTitle, "Empty Glass Jam Jar");
    assert.equal(clientEntry.dashboardCategory, "Glass");
    assert.deepEqual(clientEntry.preparationSteps, []);
    assert.deepEqual(clientEntry.practicalRecommendations, []);
  });

  it("client runGeminiVisionScan accepts { items } / { detections } wrapper responses without throwing Invalid AI response", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          success: true,
          detections: [
            {
              label: "Plastic Water Bottle",
              category: "PLASTIC",
              confidence: 0.94,
              box_2d: [10, 15, 80, 45],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )) as typeof fetch;

    try {
      const res = await runGeminiVisionScan({
        imageBase64: "QUJDREVGRw==",
        mimeType: "image/jpeg",
        language: "en",
      });
      assert.equal(res.objects.length, 1);
      assert.equal(res.objects[0].category, "Plastic");
      assert.deepEqual(res.objects[0].box_2d, [100, 150, 800, 450]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
