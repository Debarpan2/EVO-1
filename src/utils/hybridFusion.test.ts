import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MATERIAL_DATABASE, WASTE_CATEGORIES } from "../data/wasteDatabase";
import type { YoloDetectedObject } from "../types/yolo";
import {
  fuseDetectionsWithNms,
  normalizeGeminiVisionScan,
  sanitizeBox2d,
} from "./hybridFusion";

function makeLocalObj(
  id: string,
  category: "Cardboard" | "Metal" | "Plastic" | "Paper" | "Organic" | "Glass" | "Textile" | "Other",
  box2d: [number, number, number, number],
  confidence = 0.82
): YoloDetectedObject {
  const guide = MATERIAL_DATABASE[category];
  return {
    objectId: id,
    yoloId: 1,
    index: 1,
    detectedClass: guide.name,
    displayLabel: `${guide.name} Region`,
    category,
    detectionSource: "onnx-local",
    confidence,
    isLowConfidence: false,
    pixelBox: [0, 0, 100, 100],
    box2d,
    polygon: [],
    hasSegmentation: true,
    accentColor: guide.color,
    analysisStatus: "pending",
    analysis: null,
  };
}

describe("sanitizeBox2d", () => {
  it("normalizes 0..1000 boxes and 0..1 fractional boxes while rejecting degenerate boxes", () => {
    assert.deepEqual(sanitizeBox2d([100, 200, 400, 500]), [100, 200, 400, 500]);
    assert.deepEqual(sanitizeBox2d([0.1, 0.2, 0.4, 0.5]), [100, 200, 400, 500]);
    assert.deepEqual(sanitizeBox2d([400, 500, 100, 200]), [100, 200, 400, 500]);
    assert.equal(sanitizeBox2d([100, 100, 104, 104]), null);
  });
});

describe("normalizeGeminiVisionScan", () => {
  it("strictly coerces every object category into the exact 8 canonical categories and computes category_counts", () => {
    const normalized = normalizeGeminiVisionScan({
      summary: "Found a PET water bottle and an aluminium soda can.",
      objects: [
        {
          label: "Clear PET Water Bottle",
          category: "Plastic",
          confidence: 0.94,
          box_2d: [120, 80, 680, 320],
          condition_notes: "Empty bottle with cap attached.",
        },
        {
          label: "Crushed Soda Can",
          category: "Aluminum", // synonym should coerce to Metal
          confidence: 0.91,
          box_2d: [200, 520, 580, 740],
          condition_notes: "Clean metal beverage can.",
        },
        {
          label: "Unknown Composite Wrapper",
          category: "Class 15", // invalid raw class should coerce strictly to Other
          confidence: 0.62,
          box_2d: [700, 600, 900, 880],
          condition_notes: "Multi-layer foil snack pouch.",
        },
      ],
    });

    assert.equal(normalized.objects.length, 3);
    assert.equal(normalized.objects[0].category, "Plastic");
    assert.equal(normalized.objects[1].category, "Metal");
    assert.equal(normalized.objects[2].category, "Other");

    assert.equal(normalized.category_counts.Plastic, 1);
    assert.equal(normalized.category_counts.Metal, 1);
    assert.equal(normalized.category_counts.Other, 1);
    assert.equal(normalized.category_counts.Cardboard, 0);
    assert.equal(Object.keys(normalized.category_counts).length, WASTE_CATEGORIES.length);
  });

  it("does not fabricate confidence scores when omitted from AI response", () => {
    const normalized = normalizeGeminiVisionScan({
      summary: "Single item detected without confidence.",
      objects: [
        {
          label: "Corrugated Shipping Box",
          category: "Cardboard",
          box_2d: [100, 120, 600, 720],
          condition_notes: "Flatten before recycling.",
        },
      ],
    });

    assert.equal(normalized.objects.length, 1);
    assert.equal(normalized.objects[0].hasConfidence, false);
    assert.equal(normalized.objects[0].confidence, 0);

    const fused = fuseDetectionsWithNms([], normalized.objects, 800, 600, 0.45);
    assert.equal(fused.objects.length, 1);
    assert.equal(fused.objects[0].hasConfidence, false);
    assert.equal(fused.objects[0].confidence, 0);
  });
});

describe("fuseDetectionsWithNms (Layer C Pass 2)", () => {
  it("fuses overlapping ONNX + Gemini boxes at IoU >= 0.45 while preserving non-overlapping detections from both pipelines", () => {
    const onnxObjects: YoloDetectedObject[] = [
      // Strongly overlaps Gemini Plastic Bottle (IoU > 0.7) -> should fuse into "fused"
      makeLocalObj("OBJ-01", "Plastic", [110, 90, 670, 310], 0.85),
      // Non-overlapping local Cardboard box that Gemini missed -> must be preserved as "onnx-local"
      makeLocalObj("OBJ-02", "Cardboard", [600, 650, 920, 950], 0.79),
    ];

    const geminiScan = normalizeGeminiVisionScan({
      summary: "Plastic bottle, banana peel, and glass jar detected.",
      objects: [
        {
          label: "PET Water Bottle",
          category: "Plastic",
          confidence: 0.93,
          box_2d: [100, 80, 680, 320],
          condition_notes: "Rinse and flatten before recycling.",
        },
        // Duplicate overlapping Gemini box on same bottle -> suppressed by NMS
        {
          label: "Plastic Bottle Duplicate",
          category: "Plastic",
          confidence: 0.75,
          box_2d: [115, 95, 665, 305],
          condition_notes: "Duplicate box.",
        },
        // Non-overlapping Gemini Banana Peel missed by ONNX -> preserved as "gemini"
        {
          label: "Banana Peel",
          category: "Organic",
          confidence: 0.91,
          box_2d: [180, 420, 460, 640],
          condition_notes: "Compost in green organic waste bin.",
        },
      ],
    });

    const fused = fuseDetectionsWithNms(onnxObjects, geminiScan.objects, 1000, 800, 0.45);

    assert.equal(fused.objects.length, 3);

    const bySource = new Map(fused.objects.map((o) => [o.detectionSource, o]));
    assert.ok(bySource.has("fused"), "Expected overlapping ONNX + Gemini box to become 'fused'");
    assert.ok(bySource.has("gemini"), "Expected Gemini-only object to be preserved");
    assert.ok(bySource.has("onnx-local"), "Expected ONNX-only object to be preserved");

    const fusedBottle = bySource.get("fused")!;
    assert.equal(fusedBottle.displayLabel, "PET Water Bottle");
    assert.equal(fusedBottle.category, "Plastic");
    assert.equal(fusedBottle.accentColor, MATERIAL_DATABASE.Plastic.color);

    const banana = bySource.get("gemini")!;
    assert.equal(banana.displayLabel, "Banana Peel");
    assert.equal(banana.category, "Organic");

    const localBox = bySource.get("onnx-local")!;
    assert.equal(localBox.category, "Cardboard");
    assert.equal(localBox.displayLabel, "Cardboard Region");

    // Verify category counts across all 8 canonical streams
    assert.equal(fused.categoryCounts.Plastic, 1);
    assert.equal(fused.categoryCounts.Organic, 1);
    assert.equal(fused.categoryCounts.Cardboard, 1);
    assert.equal(fused.categoryCounts.Glass, 0);
  });
});
