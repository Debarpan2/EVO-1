import test from "node:test";
import assert from "node:assert/strict";
import type { YoloDetectedObject } from "../types/yolo";
import {
  evaluateSegmentationComponentQuality,
  filterBackgroundAndDuplicateDetections,
  isBackgroundLabel,
} from "./backgroundRejection";

function makeObj(overrides: Partial<YoloDetectedObject>): YoloDetectedObject {
  return {
    objectId: "OBJ-01",
    yoloId: 1,
    index: 1,
    detectedClass: "Plastic",
    displayLabel: "Plastic Bottle",
    category: "Plastic",
    detectionSource: "gemini",
    confidence: 0.9,
    isLowConfidence: false,
    pixelBox: [100, 100, 300, 400],
    box2d: [100, 100, 400, 300],
    polygon: [],
    hasSegmentation: false,
    accentColor: "#38BDF8",
    analysisStatus: "ready",
    analysis: null,
    ...overrides,
  };
}

test("isBackgroundLabel rejects walls, floors, tables, slates, shadows, and furniture", () => {
  assert.equal(isBackgroundLabel("Floor"), true);
  assert.equal(isBackgroundLabel("Dark Slate Table Surface"), true);
  assert.equal(isBackgroundLabel("Wall Background"), true);
  assert.equal(isBackgroundLabel("Shadow"), true);
  assert.equal(isBackgroundLabel("Dining Table"), true);
  // Must NOT reject genuine waste items even if they mention contextual surfaces
  assert.equal(isBackgroundLabel("Clear Plastic Water Bottle"), false);
  assert.equal(isBackgroundLabel("Cardboard Box on Table"), false);
  assert.equal(isBackgroundLabel("Large Plastic Bag"), false);
  assert.equal(isBackgroundLabel("Cotton T-Shirt"), false);
});

test("evaluateSegmentationComponentQuality rejects tiny speckles & weak border washes but preserves large genuine objects", () => {
  // Tiny 10px speckle -> rejected
  const speckle = evaluateSegmentationComponentQuality({
    category: "Glass",
    pixelCount: 10,
    meanConfidence: 0.72,
    box2d: [200, 200, 225, 225],
  });
  assert.equal(speckle.keep, false);

  // Weak 30% Glass Region -> rejected
  const ghostGlass = evaluateSegmentationComponentQuality({
    category: "Glass",
    pixelCount: 180,
    meanConfidence: 0.3,
    box2d: [100, 100, 300, 300],
  });
  assert.equal(ghostGlass.keep, false);

  // Border-hugging sparse wall/floor wash -> rejected
  const wallWash = evaluateSegmentationComponentQuality({
    category: "Organic",
    pixelCount: 3800,
    meanConfidence: 0.52,
    box2d: [0, 0, 995, 995],
  });
  assert.equal(wallWash.keep, false);

  // Genuine large cardboard box filling ~65% of image (solid fill, high confidence) -> PRESERVED!
  const largeCardboardBox = evaluateSegmentationComponentQuality({
    category: "Cardboard",
    pixelCount: 9200,
    meanConfidence: 0.84,
    box2d: [90, 90, 890, 910],
  });
  assert.equal(largeCardboardBox.keep, true);
});

test("filterBackgroundAndDuplicateDetections removes spurious Glass/Organic Region ghosts and keeps large genuine waste objects", () => {
  const bottle = makeObj({
    objectId: "OBJ-01",
    displayLabel: "Clear PET Water Bottle",
    category: "Plastic",
    detectionSource: "gemini",
    confidence: 0.94,
    box2d: [200, 100, 820, 340],
  });
  const largePlasticBag = makeObj({
    objectId: "OBJ-02",
    displayLabel: "Large Plastic Shopping Bag",
    category: "Plastic",
    detectionSource: "gemini",
    confidence: 0.88,
    box2d: [60, 60, 900, 880], // ~70% of image! Must be preserved!
  });
  const ghostGlassRegion = makeObj({
    objectId: "OBJ-03",
    displayLabel: "Glass Region",
    detectedClass: "Glass",
    category: "Glass",
    detectionSource: "onnx-local",
    confidence: 0.3,
    box2d: [250, 120, 500, 300],
  });
  const ghostTable = makeObj({
    objectId: "OBJ-04",
    displayLabel: "Slate Surface",
    detectedClass: "table",
    category: "Other",
    detectionSource: "gemini",
    confidence: 0.72,
    box2d: [0, 0, 990, 990],
  });

  const result = filterBackgroundAndDuplicateDetections(
    [bottle, largePlasticBag, ghostGlassRegion, ghostTable],
    {
      hasConfirmedDetections: true,
      confirmedBoxes: [bottle.box2d, largePlasticBag.box2d],
    }
  );

  assert.equal(result.kept.length, 2);
  assert.deepEqual(
    result.kept.map((o) => o.displayLabel),
    ["Clear PET Water Bottle", "Large Plastic Shopping Bag"]
  );
  assert.equal(result.rejectedCount, 2);
});
