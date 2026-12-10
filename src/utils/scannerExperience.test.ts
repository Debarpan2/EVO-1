import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { WasteCategory } from "../types/eco";
import type { YoloDetectedObject, YoloScanSession } from "../types/yolo";
import {
  applyCorrectionToSession,
  buildDetectionSummaryData,
  buildScanReportPayload,
  classifyAiPipelineStatus,
  compareScanSessions,
  computeContainedImageRect,
  deleteFeedbackReport,
  filterSavedSessions,
  formatConfidencePercent,
  formatDetectionSourceLabel,
  formatScanReportText,
  hasProvidedConfidence,
  hasValidBoundingBox,
  loadFeedbackReports,
  loadScannerExperienceMode,
  saveFeedbackReport,
  saveScannerExperienceMode,
  type PredictionFeedbackReport,
} from "./scannerExperience";

function makeMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, val: string) => {
      store.set(key, val);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
}

function makeObject(
  id: string,
  index: number,
  category: WasteCategory,
  label: string,
  confidence: number,
  hasConfidence = true,
  box2d: [number, number, number, number] = [100, 100, 400, 400]
): YoloDetectedObject {
  return {
    objectId: id,
    yoloId: index,
    index,
    detectedClass: category,
    displayLabel: label,
    category,
    detectionSource: "gemini",
    confidence,
    hasConfidence,
    isLowConfidence: hasConfidence ? confidence < 0.45 : false,
    pixelBox: [0, 0, 100, 100],
    box2d,
    polygon: [],
    hasSegmentation: false,
    accentColor: "#10B981",
    analysisStatus: "ready",
    analysis: {
      objectId: id,
      detectedObjectName: label,
      refinedTitle: label,
      materialType: category,
      materialDetails: "Test details",
      uncertaintyNote: "",
      wasteClassification: "Recyclable",
      dashboardCategory: category,
      isUncertain: false,
      disposalInstructions: "Place in bin",
      preparationSteps: ["Rinse clean"],
      canBeRecycled: "Recyclable",
      howToRecycle: "Curbside",
      specialCollectionRequired: false,
      specialCollectionNote: "",
      canBeReused: false,
      reuseGuidance: "",
      environmentalImpact: "Saves resources",
      whyDisposalMatters: "Reduces landfill",
      howRecyclingHelps: "Cuts emissions",
      practicalRecommendations: ["Clean before sorting"],
      hazardousWarning: "",
    },
  };
}

function makeSession(
  id: string,
  imageLabel: string,
  objects: YoloDetectedObject[],
  scannedAtLabel = "Nov 28, 10:15 AM"
): YoloScanSession {
  const summary = buildDetectionSummaryData(objects);
  return {
    id,
    scannedAtIso: "2026-11-28T10:15:00.000Z",
    scannedAtLabel,
    imageLabel,
    imageThumbnailDataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
    sceneSummary: `Scene with ${objects.length} items.`,
    categoryCounts: summary.allCategoryCounts,
    imageWidth: 1000,
    imageHeight: 800,
    totalObjects: objects.length,
    objects,
    geminiStatus: "complete",
    modelUsed: "gemini-2.5-flash",
  };
}

describe("confidence honesty helpers", () => {
  it("reports confidence only when provided by the AI response", () => {
    assert.equal(hasProvidedConfidence({ confidence: 0.91, hasConfidence: true }), true);
    assert.equal(formatConfidencePercent({ confidence: 0.91, hasConfidence: true }), "91%");

    assert.equal(hasProvidedConfidence({ confidence: 0, hasConfidence: false }), false);
    assert.equal(formatConfidencePercent({ confidence: 0, hasConfidence: false }), null);

    // Even if numeric confidence is non-zero, explicit hasConfidence: false must suppress it
    assert.equal(hasProvidedConfidence({ confidence: 0.78, hasConfidence: false }), false);
    assert.equal(formatConfidencePercent({ confidence: 0.78, hasConfidence: false }), null);
  });
});

describe("bounding box and contained-image alignment math", () => {
  it("validates 0..1000 boxes strictly", () => {
    assert.equal(hasValidBoundingBox([100, 120, 480, 560]), true);
    assert.equal(hasValidBoundingBox([100, 120, 102, 122]), false);
    assert.equal(hasValidBoundingBox([-10, 0, 500, 500]), false);
    assert.equal(hasValidBoundingBox([0, 0, 1050, 500]), false);
    assert.equal(hasValidBoundingBox(null), false);
  });

  it("computes exact object-contain offsets for portrait, landscape, and resized containers", () => {
    // 16:9 image inside square 400x400 container -> width fills 400, height = 225, top = 87.5
    const landscapeInSquare = computeContainedImageRect(400, 400, 1600, 900);
    assert.equal(landscapeInSquare.left, 0);
    assert.equal(landscapeInSquare.width, 400);
    assert.equal(landscapeInSquare.height, 225);
    assert.equal(landscapeInSquare.top, 87.5);

    // Portrait 3:4 image inside wide 800x400 container -> height fills 400, width = 300, left = 250
    const portraitInWide = computeContainedImageRect(800, 400, 900, 1200);
    assert.equal(portraitInWide.top, 0);
    assert.equal(portraitInWide.height, 400);
    assert.equal(portraitInWide.width, 300);
    assert.equal(portraitInWide.left, 250);
  });
});

describe("buildDetectionSummaryData", () => {
  it("computes total counts, sorted active category breakdown, and optional avg confidence", () => {
    const objects = [
      makeObject("OBJ-01", 1, "Plastic", "PET Bottle", 0.92, true),
      makeObject("OBJ-02", 2, "Plastic", "HDPE Jug", 0, false),
      makeObject("OBJ-03", 3, "Metal", "Aluminium Can", 0.88, true),
    ];

    const summary = buildDetectionSummaryData(objects);
    assert.equal(summary.totalObjects, 3);
    assert.equal(summary.categories.length, 2);
    assert.equal(summary.categories[0].category, "Plastic");
    assert.equal(summary.categories[0].count, 2);
    assert.equal(summary.categories[0].sharePct, 67);
    assert.equal(summary.categories[1].category, "Metal");
    assert.equal(summary.categories[1].count, 1);

    // Average confidence only over the 2 objects that actually had confidence scores
    assert.equal(summary.providedConfidenceCount, 2);
    assert.equal(summary.avgConfidencePct, 90);
  });

  it("returns null avgConfidencePct when no objects carry confidence", () => {
    const objects = [
      makeObject("OBJ-01", 1, "Cardboard", "Shipping Carton", 0, false),
    ];
    const summary = buildDetectionSummaryData(objects);
    assert.equal(summary.avgConfidencePct, null);
    assert.equal(summary.providedConfidenceCount, 0);
  });
});

describe("filterSavedSessions & compareScanSessions", () => {
  const sessionA = makeSession("scan-1", "kitchen-bin.jpg", [
    makeObject("OBJ-01", 1, "Plastic", "PET Bottle", 0.9, true),
    makeObject("OBJ-02", 2, "Cardboard", "Cereal Box", 0.84, true),
  ]);
  const sessionB = makeSession("scan-2", "garage-sort.jpg", [
    makeObject("OBJ-01", 1, "Plastic", "Detergent Jug", 0.95, true),
    makeObject("OBJ-02", 2, "Plastic", "Water Bottle", 0.91, true),
    makeObject("OBJ-03", 3, "Metal", "Steel Tin", 0.87, true),
  ]);

  it("filters sessions by search query and waste category", () => {
    const byQuery = filterSavedSessions([sessionA, sessionB], { query: "detergent" });
    assert.deepEqual(
      byQuery.map((s) => s.id),
      ["scan-2"]
    );

    const byCat = filterSavedSessions([sessionA, sessionB], { category: "Cardboard" });
    assert.deepEqual(
      byCat.map((s) => s.id),
      ["scan-1"]
    );

    const allPlastic = filterSavedSessions([sessionA, sessionB], { category: "Plastic" });
    assert.equal(allPlastic.length, 2);
  });

  it("compares two scan sessions accurately with per-category deltas", () => {
    const diff = compareScanSessions(sessionA, sessionB);
    assert.equal(diff.totalA, 2);
    assert.equal(diff.totalB, 3);
    assert.equal(diff.totalDelta, 1);
    assert.deepEqual(diff.sharedCategories, ["Plastic"]);
    assert.deepEqual(diff.onlyInA, ["Cardboard"]);
    assert.deepEqual(diff.onlyInB, ["Metal"]);

    const plasticRow = diff.activeCategoriesDiff.find((r) => r.category === "Plastic");
    assert.equal(plasticRow?.delta, 1);
    const cardboardRow = diff.activeCategoriesDiff.find((r) => r.category === "Cardboard");
    assert.equal(cardboardRow?.delta, -1);
  });
});

describe("prediction feedback persistence & session correction", () => {
  it("applies category corrections immutably and persists feedback reports", () => {
    const storage = makeMemoryStorage();
    const base = makeSession("scan-9", "bottle-or-jar.jpg", [
      makeObject("OBJ-01", 1, "Plastic", "Clear Container", 0.65, true),
    ]);

    const corrected = applyCorrectionToSession(base, {
      objectId: "OBJ-01",
      correctedCategory: "Glass",
      note: "Heavy threaded rim indicates clear glass jar.",
    });

    assert.equal(corrected.objects[0].category, "Glass");
    assert.equal(corrected.objects[0].userCorrectedCategory, "Glass");
    assert.equal(corrected.categoryCounts?.Glass, 1);
    assert.equal(corrected.categoryCounts?.Plastic, 0);
    assert.equal(corrected.userCorrectionsCount, 1);
    // Original object remains unmutated
    assert.equal(base.objects[0].category, "Plastic");

    const report: PredictionFeedbackReport = {
      id: "fb-1",
      createdAtIso: "2026-11-28T10:30:00.000Z",
      sessionId: corrected.id,
      imageLabel: corrected.imageLabel,
      objectId: "OBJ-01",
      originalLabel: "Clear Container",
      predictedCategory: "Plastic",
      issueType: "wrong_category",
      correctedCategory: "Glass",
      note: "Heavy threaded rim indicates clear glass jar.",
      appliedToSession: true,
    };

    const savedList = saveFeedbackReport(storage, report);
    assert.equal(savedList.length, 1);
    assert.equal(loadFeedbackReports(storage)[0].correctedCategory, "Glass");

    const reportText = formatScanReportText(corrected, savedList);
    assert.match(reportText, /EVO — MULTI-OBJECT SCAN REPORT/);
    assert.match(reportText, /\[User corrected to Glass\]/);
    assert.match(reportText, /Heavy threaded rim indicates clear glass jar/);

    const payload = buildScanReportPayload(corrected, savedList);
    assert.equal(payload.objects[0].confidencePct, 65);
    assert.equal(payload.predictionFeedback.length, 1);

    const afterDelete = deleteFeedbackReport(storage, "fb-1");
    assert.equal(afterDelete.length, 0);
  });
});

describe("classifyAiPipelineStatus", () => {
  it("distinguishes unconfigured service vs zero-object completion vs processing", () => {
    const unconfigured = classifyAiPipelineStatus({
      onnxStatus: "ready",
      geminiStatus: "error",
      geminiError: "Gemini Vision service is not configured.",
      aiConfigured: false,
      objectCount: 1,
    });
    assert.equal(unconfigured.state, "local-only");
    assert.equal(unconfigured.canRetryGemini, true);

    const emptyCompleted = classifyAiPipelineStatus({
      onnxStatus: "ready",
      geminiStatus: "complete",
      geminiError: null,
      aiConfigured: true,
      objectCount: 0,
      modelUsed: "gemini-2.5-flash",
    });
    assert.equal(emptyCompleted.state, "completed");
    assert.match(emptyCompleted.headline, /No waste objects detected/);
  });
});

describe("scanner experience mode preference & detection source formatting", () => {
  it("defaults safely to beginner and persists valid advanced/beginner preferences", () => {
    const storage = makeMemoryStorage();
    assert.equal(loadScannerExperienceMode(storage), "beginner");

    saveScannerExperienceMode(storage, "advanced");
    assert.equal(loadScannerExperienceMode(storage), "advanced");

    saveScannerExperienceMode(storage, "beginner");
    assert.equal(loadScannerExperienceMode(storage), "beginner");

    storage.setItem("ecosort_scanner_mode_v1", "unexpected");
    assert.equal(loadScannerExperienceMode(storage), "beginner");
  });

  it("formats detection provenance honestly", () => {
    assert.equal(formatDetectionSourceLabel("fused"), "ONNX + Gemini");
    assert.equal(formatDetectionSourceLabel("gemini"), "Gemini Vision");
    assert.equal(formatDetectionSourceLabel("onnx-local"), "Local ONNX");
    assert.equal(formatDetectionSourceLabel(undefined), "Local ONNX");
  });
});
