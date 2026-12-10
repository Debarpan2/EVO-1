import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assignObjectColor,
  computeBoxIoU,
  computeYoloLabelPlacements,
  filterYoloDetections,
  formatYoloClassName,
  isSuccessfulScanSession,
  loadScanSessions,
  mapToDashboardCategory,
  normalizeGeminiObjectAnalysis,
  parseYoloDetectResponse,
  saveScanSession,
  simplifyPolygonRdp,
} from "./yoloPipeline";
import type { Point2D } from "../types/eco";
import type { YoloScanSession } from "../types/yolo";

type MemoryStorage = Pick<Storage, "getItem" | "setItem" | "removeItem"> & {
  store: Map<string, string>;
};

function createMemoryStorage(quotaBytes = 200_000): MemoryStorage {
  const store = new Map<string, string>();
  return {
    store,
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      if (value.length > quotaBytes) {
        throw new Error("QuotaExceededError");
      }
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
  };
}

describe("yoloPipeline — YOLO response parsing & coordinate conversion", () => {
  it("parses real pixel bounding boxes and segmentation polygons into normalized 0..1000 space", () => {
    const raw = {
      status: "success",
      total_objects: 2,
      image_width: 1200,
      image_height: 800,
      objects: [
        {
          id: 1,
          detected_object: "banana",
          confidence: 0.911,
          box: [120, 160, 480, 560],
          polygon: [
            [120, 160],
            [300, 160],
            [480, 160],
            [480, 560],
            [120, 560],
          ],
        },
        {
          id: 2,
          detected_object: "plastic_bottle",
          confidence: 0.674,
          box: [600, 80, 900, 720],
          polygon: [],
        },
      ],
    };

    const parsed = parseYoloDetectResponse(raw);
    assert.equal(parsed.imageWidth, 1200);
    assert.equal(parsed.imageHeight, 800);
    assert.equal(parsed.totalObjects, 2);
    assert.equal(parsed.objects.length, 2);

    const first = parsed.objects[0];
    assert.equal(first.objectId, "OBJ-01");
    assert.equal(first.detectedClass, "banana");
    assert.equal(first.displayLabel, "Banana");
    assert.equal(first.confidence, 0.911);
    // [ymin, xmin, ymax, xmax] normalized 0..1000
    assert.deepEqual(first.box2d, [200, 100, 700, 400]);
    assert.equal(first.hasSegmentation, true);
    assert.ok(first.polygon.length >= 3);

    const second = parsed.objects[1];
    assert.equal(second.objectId, "OBJ-02");
    assert.equal(second.displayLabel, "Plastic Bottle");
    assert.equal(second.hasSegmentation, false);
    assert.deepEqual(second.box2d, [100, 500, 900, 750]);
    assert.notEqual(first.accentColor, second.accentColor);
  });

  it("handles zero detections honestly without fabricating objects", () => {
    const parsed = parseYoloDetectResponse({
      status: "success",
      total_objects: 0,
      image_width: 1024,
      image_height: 768,
      objects: [],
    });
    assert.equal(parsed.totalObjects, 0);
    assert.deepEqual(parsed.objects, []);
  });

  it("throws on malformed or non-success YOLO responses", () => {
    assert.throws(() => parseYoloDetectResponse(null), /unexpected payload/i);
    assert.throws(
      () => parseYoloDetectResponse({ status: "error", objects: [] }),
      /error/i
    );
    assert.throws(
      () => parseYoloDetectResponse({ status: "success", objects: "invalid" }),
      /objects/i
    );
  });
});

describe("yoloPipeline — geometry, labels, and color helpers", () => {
  it("simplifies dense polygons while preserving curved shape geometry", () => {
    const dense: Point2D[] = Array.from({ length: 120 }, (_, i) => {
      const angle = (i / 120) * Math.PI * 2;
      return [
        Math.round(500 + Math.cos(angle) * 200),
        Math.round(500 + Math.sin(angle) * 200),
      ];
    });
    const simplified = simplifyPolygonRdp(dense, 4);
    assert.ok(simplified.length < dense.length);
    assert.ok(simplified.length >= 8);
  });

  it("formats arbitrary dynamic YOLO class names cleanly", () => {
    assert.equal(formatYoloClassName("dining table"), "Dining Table");
    assert.equal(formatYoloClassName("aluminum_can"), "Aluminum Can");
    assert.equal(formatYoloClassName("pet-bottle"), "Pet Bottle");
    assert.equal(formatYoloClassName(""), "Detected Object");
  });

  it("assigns distinct colors for consecutive objects", () => {
    const colors = new Set([0, 1, 2, 3, 4, 5].map((i) => assignObjectColor(i)));
    assert.equal(colors.size, 6);
  });

  it("de-conflicts overlapping YOLO label placements", () => {
    const parsed = parseYoloDetectResponse({
      status: "success",
      total_objects: 2,
      image_width: 1000,
      image_height: 1000,
      objects: [
        { id: 1, detected_object: "bottle", confidence: 0.9, box: [100, 100, 300, 400] },
        { id: 2, detected_object: "bottle", confidence: 0.85, box: [210, 105, 410, 405] },
      ],
    });
    const placements = computeYoloLabelPlacements(parsed.objects);
    assert.equal(Object.keys(placements).length, 2);
    assert.notDeepEqual(placements["OBJ-01"], placements["OBJ-02"]);
  });
});

describe("yoloPipeline — robust background rejection & duplicate suppression", () => {
  it("filters out room/surface COCO detections like dining table, floor, wall, and <0.22 noise", () => {
    const parsed = parseYoloDetectResponse({
      status: "success",
      total_objects: 6,
      image_width: 1000,
      image_height: 1000,
      objects: [
        { id: 1, detected_object: "banana", confidence: 0.911, box: [100, 120, 380, 420] },
        { id: 2, detected_object: "bottle", confidence: 0.674, box: [450, 100, 620, 560] },
        { id: 3, detected_object: "bottle", confidence: 0.549, box: [680, 150, 860, 620] },
        { id: 4, detected_object: "dining table", confidence: 0.184, box: [10, 10, 990, 990] },
        { id: 5, detected_object: "dining table", confidence: 0.78, box: [20, 20, 980, 980] },
        { id: 6, detected_object: "cup", confidence: 0.19, box: [50, 600, 180, 750] },
      ],
    });

    assert.equal(parsed.rawTotalObjects, 6);
    assert.equal(parsed.totalObjects, 3);
    assert.equal(parsed.filteredBackgroundCount, 3);
    assert.ok(parsed.filteredBackgroundClasses.includes("dining table"));
    assert.deepEqual(
      parsed.objects.map((o) => o.objectId),
      ["OBJ-01", "OBJ-02", "OBJ-03"]
    );
    assert.deepEqual(
      parsed.objects.map((o) => o.detectedClass),
      ["banana", "bottle", "bottle"]
    );
  });

  it("rejects giant enclosing backdrop containers while preserving standalone large waste objects", () => {
    // Case A: Giant 90%-frame backdrop enclosing two smaller higher-confidence items -> rejected
    const withBackdrop = parseYoloDetectResponse({
      status: "success",
      total_objects: 3,
      image_width: 1000,
      image_height: 1000,
      objects: [
        { id: 1, detected_object: "suitcase", confidence: 0.52, box: [20, 20, 970, 970] },
        { id: 2, detected_object: "bottle", confidence: 0.88, box: [200, 200, 420, 700] },
        { id: 3, detected_object: "banana", confidence: 0.84, box: [520, 300, 800, 640] },
      ],
    });
    assert.equal(withBackdrop.totalObjects, 2);
    assert.equal(withBackdrop.filteredBackgroundCount, 1);
    assert.ok(withBackdrop.filteredBackgroundClasses.includes("suitcase"));

    // Case B: Genuine standalone large waste object (85%-frame cardboard box / bucket) -> PRESERVED
    const standaloneLarge = parseYoloDetectResponse({
      status: "success",
      total_objects: 1,
      image_width: 1000,
      image_height: 1000,
      objects: [
        { id: 1, detected_object: "cup", confidence: 0.78, box: [40, 40, 960, 960] },
      ],
    });
    assert.equal(standaloneLarge.totalObjects, 1);
    assert.equal(standaloneLarge.filteredBackgroundCount, 0);
    assert.equal(standaloneLarge.objects[0].objectId, "OBJ-01");
  });

  it("suppresses near-identical duplicate boxes (IoU >= 0.85) and flags low-confidence items", () => {
    const iou = computeBoxIoU([100, 100, 400, 300], [105, 105, 405, 305]);
    assert.ok(iou >= 0.85);

    const parsed = parseYoloDetectResponse({
      status: "success",
      total_objects: 3,
      image_width: 1000,
      image_height: 1000,
      objects: [
        { id: 1, detected_object: "bottle", confidence: 0.91, box: [100, 100, 300, 400] },
        { id: 2, detected_object: "bottle", confidence: 0.62, box: [105, 105, 305, 405] },
        { id: 3, detected_object: "vase", confidence: 0.34, box: [550, 200, 780, 560] },
      ],
    });
    assert.equal(parsed.totalObjects, 2);
    assert.equal(parsed.objects[0].confidence, 0.91);
    assert.equal(parsed.objects[0].isLowConfidence, false);
    assert.equal(parsed.objects[1].detectedClass, "vase");
    assert.equal(parsed.objects[1].isLowConfidence, true);

    // Direct filterYoloDetections check ensures empty input stays empty
    const empty = filterYoloDetections([]);
    assert.equal(empty.kept.length, 0);
    assert.equal(empty.filteredBackgroundCount, 0);
  });
});

describe("yoloPipeline — Gemini analysis normalization & category mapping", () => {
  it("maps arbitrary waste descriptions to the 8 EcoSort dashboard categories", () => {
    assert.equal(
      mapToDashboardCategory("Plastic", "Recyclable", "Clear PET plastic", "bottle"),
      "Plastic"
    );
    assert.equal(
      mapToDashboardCategory("", "Recyclable", "Corrugated cardboard box", "box"),
      "Cardboard"
    );
    assert.equal(
      mapToDashboardCategory("", "Recyclable", "Aluminium beverage can", "can"),
      "Metal"
    );
    assert.equal(
      mapToDashboardCategory("", "Biodegradable / Organic", "Fruit peel", "banana"),
      "Organic"
    );
    assert.equal(
      mapToDashboardCategory("", "Recyclable", "Clear glass jar", "bottle"),
      "Glass"
    );
    assert.equal(
      mapToDashboardCategory("", "Reusable / Textile", "Cotton shirt", "shirt"),
      "Textile"
    );
    assert.equal(
      mapToDashboardCategory("", "Recyclable", "Office notebook paper", "book"),
      "Paper"
    );
    assert.equal(
      mapToDashboardCategory("Others", "Non-waste background", "Painted surface", "dining table"),
      "Other"
    );
  });

  it("normalizes Gemini analysis records safely with defaults", () => {
    const parsed = parseYoloDetectResponse({
      status: "success",
      total_objects: 1,
      image_width: 800,
      image_height: 600,
      objects: [{ id: 1, detected_object: "banana", confidence: 0.92, box: [100, 100, 300, 300] }],
    });
    const normalized = normalizeGeminiObjectAnalysis(
      {
        objectId: "OBJ-01",
        refinedTitle: "Ripe Banana Peel",
        materialType: "Organic fruit peel",
        wasteClassification: "Biodegradable / Organic",
        dashboardCategory: "Organic",
        canBeRecycled: "Compostable in organics bin",
        disposalInstructions: "Place directly in the green organics or home compost bin.",
        preparationSteps: ["Remove any small plastic produce sticker first."],
        canBeReused: true,
        reuseGuidance: "Compost in a garden bin to enrich soil.",
        environmentalImpact: "Diverting food scraps from landfill reduces methane generation.",
        practicalRecommendations: ["Collect peel scraps in a countertop caddy."],
        isUncertain: false,
      },
      parsed.objects[0]
    );
    assert.equal(normalized.dashboardCategory, "Organic");
    assert.equal(normalized.refinedTitle, "Ripe Banana Peel");
    assert.equal(normalized.preparationSteps.length, 1);
    assert.equal(normalized.canBeReused, true);
    assert.equal(normalized.practicalRecommendations.length, 1);
  });

  it("normalizes uncertain material identification transparently", () => {
    const parsed = parseYoloDetectResponse({
      status: "success",
      total_objects: 1,
      image_width: 800,
      image_height: 600,
      objects: [{ id: 1, detected_object: "cup", confidence: 0.78, box: [100, 100, 500, 500] }],
    });
    const uncertain = normalizeGeminiObjectAnalysis(
      {
        objectId: "OBJ-01",
        refinedTitle: "Household Container",
        materialType: "",
        wasteClassification: "Uncertain",
        dashboardCategory: "Other",
        isUncertain: true,
      },
      parsed.objects[0]
    );
    assert.equal(uncertain.isUncertain, true);
    assert.equal(uncertain.materialType, "Material identification uncertain.");
    assert.ok(uncertain.uncertaintyNote.includes("Material identification uncertain."));
  });
});

describe("yoloPipeline — localStorage history persistence & remote URL stripping", () => {
  const makeSession = (id: string, thumbnail: string): YoloScanSession => ({
    id,
    scannedAtIso: "2026-11-25T10:00:00.000Z",
    scannedAtLabel: "Nov 25, 10:00 AM",
    imageLabel: `Sample ${id}`,
    imageThumbnailDataUrl: thumbnail,
    imageWidth: 800,
    imageHeight: 600,
    totalObjects: 1,
    objects: [],
    geminiStatus: "complete",
  });

  it("persists and reloads scan sessions while stripping remote HTTP URLs", () => {
    const storage = createMemoryStorage();
    const session = makeSession(
      "s1",
      "https://example.invalid/remote-image.jpg"
    );
    const result = saveScanSession(storage, session);
    assert.equal(result.saved, true);
    const loaded = loadScanSessions(storage);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].imageThumbnailDataUrl, "");
  });

  it("evicts oldest sessions smoothly when storage quota is tight", () => {
    const storage = createMemoryStorage(4000);
    const bigDataUrl = `data:image/jpeg;base64,${"A".repeat(1500)}`;
    saveScanSession(storage, makeSession("s1", bigDataUrl));
    saveScanSession(storage, makeSession("s2", bigDataUrl));
    saveScanSession(storage, makeSession("s3", bigDataUrl));
    const loaded = loadScanSessions(storage);
    assert.ok(loaded.length >= 1);
    assert.equal(loaded[0].id, "s3");
  });

  it("gates Detection History persistence via isSuccessfulScanSession", () => {
    const baseObj = parseYoloDetectResponse({
      status: "success",
      total_objects: 1,
      image_width: 800,
      image_height: 600,
      objects: [{ id: 1, detected_object: "bottle", confidence: 0.92, box: [100, 100, 300, 450] }],
    }).objects[0];

    const emptySession = makeSession("empty", "");
    assert.equal(isSuccessfulScanSession(emptySession), false);

    const analyzingSession: YoloScanSession = {
      ...emptySession,
      geminiStatus: "analyzing",
      objects: [{ ...baseObj, analysisStatus: "loading", analysis: null }],
    };
    assert.equal(isSuccessfulScanSession(analyzingSession), false);

    const failedGeminiSession: YoloScanSession = {
      ...emptySession,
      geminiStatus: "error",
      objects: [{ ...baseObj, analysisStatus: "error", analysis: null, analysisError: "Timeout" }],
    };
    assert.equal(isSuccessfulScanSession(failedGeminiSession), false);

    const readyAnalysis = normalizeGeminiObjectAnalysis(
      {
        objectId: "OBJ-01",
        refinedTitle: "Clear PET Plastic Bottle",
        materialType: "Clear PET Plastic",
        wasteClassification: "Recyclable",
        dashboardCategory: "Plastic",
      },
      baseObj
    );
    const completeSession: YoloScanSession = {
      ...emptySession,
      geminiStatus: "complete",
      objects: [{ ...baseObj, analysisStatus: "ready", analysis: readyAnalysis }],
    };
    assert.equal(isSuccessfulScanSession(completeSession), true);
  });
});
