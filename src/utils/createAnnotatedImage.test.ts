import test from "node:test";
import assert from "node:assert/strict";
import { MATERIAL_DATABASE } from "../data/wasteDatabase";
import type { YoloDetectedObject } from "../types/yolo";
import {
  buildCanvasExportAttempts,
  computePixelBadgeLayouts,
  formatAnnotationLabelParts,
  normalizeAnnotatedBox2d,
  normalizeMimeToExtension,
  normalizedBoxToCanvasRect,
  normalizedPolygonToCanvasPoints,
  renderAnnotationsOntoCanvas,
  resolveAnnotatedFilename,
} from "./createAnnotatedImage";

function makeSampleObject(
  overrides: Partial<YoloDetectedObject> = {}
): YoloDetectedObject {
  return {
    objectId: "OBJ-01",
    yoloId: 1,
    index: 1,
    detectedClass: "bottle",
    displayLabel: "PET Water Bottle",
    category: "Plastic",
    confidence: 0.94,
    pixelBox: [100, 50, 400, 350],
    box2d: [100, 120, 620, 460],
    polygon: [
      [120, 100],
      [460, 100],
      [460, 620],
      [120, 620],
    ],
    hasSegmentation: false,
    accentColor: "#38BDF8",
    analysisStatus: "ready",
    analysis: {
      objectId: "OBJ-01",
      detectedObjectName: "PET Water Bottle",
      refinedTitle: "Clear PET Bottle",
      materialType: "PET (#1 Plastic)",
      materialDetails: "Clear polyethylene terephthalate bottle",
      uncertaintyNote: "",
      wasteClassification: "Recyclable Plastic",
      dashboardCategory: "Plastic",
      isUncertain: false,
      disposalInstructions: "Empty and place in plastics bin.",
      preparationSteps: [],
      canBeRecycled: "Yes",
      howToRecycle: "Recycle clean bottle.",
      specialCollectionRequired: false,
      specialCollectionNote: "",
      canBeReused: false,
      reuseGuidance: "",
      environmentalImpact: "",
      whyDisposalMatters: "",
      howRecyclingHelps: "",
      practicalRecommendations: [],
      hazardousWarning: "",
    },
    ...overrides,
  };
}

test("normalizeAnnotatedBox2d handles 0..1000, 0..1 unit coords, swapped corners, and pixelBox fallback", () => {
  assert.deepEqual(
    normalizeAnnotatedBox2d({
      box2d: [120, 240, 580, 660],
      pixelBox: [0, 0, 10, 10],
    }),
    [120, 240, 580, 660]
  );

  // Supports swapped coordinates + clamps into [0..1000]
  assert.deepEqual(
    normalizeAnnotatedBox2d({
      box2d: [800, 900, 200, 100],
      pixelBox: [0, 0, 10, 10],
    }),
    [200, 100, 800, 900]
  );

  // Supports 0..1 normalized boxes
  const unitBox = normalizeAnnotatedBox2d({
    box2d: [0.1, 0.25, 0.75, 0.85],
    pixelBox: [0, 0, 10, 10],
  });
  assert.deepEqual(unitBox, [100, 250, 750, 850]);

  // Falls back cleanly to pixelBox when box2d is missing/invalid
  const fromPixels = normalizeAnnotatedBox2d(
    {
      box2d: [0, 0, 0, 0],
      pixelBox: [200, 150, 600, 450],
    },
    1000,
    500
  );
  assert.deepEqual(fromPixels, [300, 200, 900, 600]);
});

test("normalizedBoxToCanvasRect and normalizedPolygonToCanvasPoints preserve exact aspect-ratio geometry", () => {
  const rect = normalizedBoxToCanvasRect([250, 100, 750, 600], 2000, 1000);
  assert.deepEqual(rect, {
    x: 200,
    y: 250,
    width: 1000,
    height: 500,
  });

  const poly = normalizedPolygonToCanvasPoints(
    [
      [0.1, 0.2],
      [0.5, 0.2],
      [0.5, 0.8],
    ],
    1000,
    500
  );
  assert.deepEqual(poly, [
    { x: 100, y: 100 },
    { x: 500, y: 100 },
    { x: 500, y: 400 },
  ]);
});

test("formatAnnotationLabelParts includes index, category, display label, color, and confidence percent", () => {
  const obj1 = makeSampleObject();
  const parts1 = formatAnnotationLabelParts(obj1, 1);
  assert.equal(parts1.indexLabel, "01");
  assert.equal(parts1.category, "Plastic");
  assert.equal(parts1.primaryText, "Plastic · PET Water Bottle");
  assert.equal(parts1.confidenceLabel, "94%");
  assert.equal(parts1.color, "#38BDF8");

  // Avoids duplicate category text when displayLabel already names category
  const obj2 = makeSampleObject({
    objectId: "OBJ-02",
    index: 2,
    category: "Other",
    displayLabel: "Other E-Waste Board",
    confidence: 0.816,
    accentColor: "",
    userCorrectedCategory: "Other",
  });
  const parts2 = formatAnnotationLabelParts(obj2, 2);
  assert.equal(parts2.indexLabel, "02");
  assert.equal(parts2.primaryText, "Other E-Waste Board");
  assert.equal(parts2.confidenceLabel, "82%");
  assert.equal(parts2.color, MATERIAL_DATABASE.Other.color);
});

test("computePixelBadgeLayouts resolves overlapping multi-object boxes without colliding badges", () => {
  const objA = makeSampleObject({
    objectId: "OBJ-01",
    index: 1,
    box2d: [150, 100, 600, 420],
  });
  const objB = makeSampleObject({
    objectId: "OBJ-02",
    index: 2,
    category: "Metal",
    displayLabel: "Aluminium Can",
    box2d: [155, 110, 610, 440],
  });
  const objC = makeSampleObject({
    objectId: "OBJ-03",
    index: 3,
    category: "Glass",
    displayLabel: "Glass Jar",
    box2d: [200, 540, 780, 880],
  });

  const layouts = computePixelBadgeLayouts(
    [objA, objB, objC],
    1200,
    900,
    () => ({ width: 210, height: 34 })
  );

  assert.equal(layouts.length, 3);
  for (const layout of layouts) {
    assert.ok(layout.rect.x >= 0);
    assert.ok(layout.rect.y >= 0);
    assert.ok(layout.rect.x + layout.rect.width <= 1200);
    assert.ok(layout.rect.y + layout.rect.height <= 900);
  }

  // Verify badge 1 and badge 2 do not intersect horizontally+vertically
  const r1 = layouts[0].rect;
  const r2 = layouts[1].rect;
  const overlaps =
    r1.x < r2.x + r2.width &&
    r1.x + r1.width > r2.x &&
    r1.y < r2.y + r2.height &&
    r1.y + r1.height > r2.y;
  assert.equal(overlaps, false);
});

test("resolveAnnotatedFilename and buildCanvasExportAttempts preserve MIME/extension integrity", () => {
  assert.equal(normalizeMimeToExtension("image/webp"), "webp");
  assert.equal(normalizeMimeToExtension("image/png"), "png");
  assert.equal(normalizeMimeToExtension("image/jpeg"), "jpg");

  assert.equal(
    resolveAnnotatedFilename("../Folder/My Mixed Bin Photo.JPEG", "image/webp"),
    "my-mixed-bin-photo-annotated.webp"
  );
  assert.equal(
    resolveAnnotatedFilename("sample.jpg", "image/png"),
    "sample-annotated.png"
  );

  const attempts = buildCanvasExportAttempts(true);
  assert.equal(attempts[0].mimeType, "image/webp");
  assert.ok(attempts.some((a) => a.mimeType === "image/png"));
  assert.ok(attempts.some((a) => a.mimeType === "image/jpeg"));
});

test("renderAnnotationsOntoCanvas draws untouched frame, multi-object bounding boxes, segmentation polygons, and labels", () => {
  const calls: Array<{ type: string; args: unknown[]; strokeStyle?: string; fillStyle?: string }> = [];
  const textsDrawn: string[] = [];

  const mockCtx = {
    font: "",
    strokeStyle: "",
    fillStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    shadowColor: "",
    shadowBlur: 0,
    shadowOffsetY: 0,
    textBaseline: "alphabetic",
    clearRect: (...args: unknown[]) => calls.push({ type: "clearRect", args }),
    drawImage: (...args: unknown[]) => calls.push({ type: "drawImage", args }),
    save: () => calls.push({ type: "save", args: [] }),
    restore: () => calls.push({ type: "restore", args: [] }),
    beginPath: () => calls.push({ type: "beginPath", args: [] }),
    closePath: () => calls.push({ type: "closePath", args: [] }),
    moveTo: (...args: unknown[]) => calls.push({ type: "moveTo", args }),
    lineTo: (...args: unknown[]) => calls.push({ type: "lineTo", args }),
    quadraticCurveTo: (...args: unknown[]) => calls.push({ type: "quadraticCurveTo", args }),
    roundRect: (...args: unknown[]) => calls.push({ type: "roundRect", args }),
    arc: (...args: unknown[]) => calls.push({ type: "arc", args }),
    clip: () => calls.push({ type: "clip", args: [] }),
    stroke: function (this: { strokeStyle: string }) {
      calls.push({ type: "stroke", args: [], strokeStyle: String(this.strokeStyle) });
    },
    fill: function (this: { fillStyle: string }) {
      calls.push({ type: "fill", args: [], fillStyle: String(this.fillStyle) });
    },
    fillText: function (this: { fillStyle: string }, text: string, x: number, y: number) {
      textsDrawn.push(text);
      calls.push({ type: "fillText", args: [text, x, y], fillStyle: String(this.fillStyle) });
    },
    measureText: (text: string) => ({ width: text.length * 9 }),
  } as unknown as CanvasRenderingContext2D;

  const objects = [
    makeSampleObject({
      objectId: "OBJ-01",
      index: 1,
      category: "Plastic",
      displayLabel: "PET Bottle",
      confidence: 0.94,
      box2d: [120, 100, 620, 420],
      hasSegmentation: true,
      polygon: [
        [100, 120],
        [420, 120],
        [420, 620],
        [100, 620],
      ],
    }),
    makeSampleObject({
      objectId: "OBJ-02",
      index: 2,
      category: "Metal",
      displayLabel: "Aluminium Can",
      confidence: 0.87,
      accentColor: "#34D399",
      box2d: [220, 540, 760, 860],
    }),
  ];

  const drawnCount = renderAnnotationsOntoCanvas({
    ctx: mockCtx,
    sourceImage: {} as CanvasImageSource,
    canvasWidth: 1200,
    canvasHeight: 900,
    objects,
    sourceWidth: 1200,
    sourceHeight: 900,
  });

  assert.equal(drawnCount, 2);
  assert.equal(calls[0].type, "clearRect");
  assert.equal(calls[1].type, "drawImage");
  assert.deepEqual(calls[1].args.slice(1), [0, 0, 1200, 900]);

  assert.ok(textsDrawn.includes("01"));
  assert.ok(textsDrawn.includes("Plastic · PET Bottle"));
  assert.ok(textsDrawn.includes("94%"));
  assert.ok(textsDrawn.includes("02"));
  assert.ok(textsDrawn.includes("Metal · Aluminium Can"));
  assert.ok(textsDrawn.includes("87%"));

  const strokeColors = calls
    .filter((c) => c.type === "stroke")
    .map((c) => c.strokeStyle);
  assert.ok(strokeColors.includes("#38BDF8"));
  assert.ok(strokeColors.includes("#34D399"));
});
