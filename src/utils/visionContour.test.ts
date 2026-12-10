import test from "node:test";
import assert from "node:assert/strict";
import {
  computeBoxIoU,
  computeLabelPlacements,
  extractObjectContourFromEdges,
  normalizeBox2d,
  normalizeMultiObjectResult,
  runCannyEdgeDetector,
} from "./visionContour.ts";
import { getDefaultEcoData, recordMultiObjectScan } from "./ecoLogic.ts";

test("normalizeBox2d handles 0..1000 and 0..1 coordinates and rejects degenerate boxes", () => {
  assert.deepEqual(normalizeBox2d([100, 200, 500, 600]), [100, 200, 500, 600]);
  assert.deepEqual(normalizeBox2d([0.1, 0.2, 0.5, 0.6]), [100, 200, 500, 600]);
  // Reversed coordinates should auto-swap cleanly
  assert.deepEqual(normalizeBox2d([600, 700, 200, 300]), [200, 300, 600, 700]);
  // Tiny degenerate box rejected
  assert.equal(normalizeBox2d([100, 100, 104, 105]), null);
});

test("normalizeMultiObjectResult preserves multiple distinct items, maps Others, and removes IoU duplicates", () => {
  const raw = {
    sceneSummary: "Five household waste items detected.",
    noWasteDetected: false,
    objects: [
      {
        itemName: "Clear PET Bottle",
        category: "Plastic",
        material: "PET #1",
        confidence: 0.96,
        box_2d: [250, 50, 820, 310],
        contourPoints: [
          [120, 260],
          [220, 260],
          [280, 500],
          [260, 810],
          [110, 810],
          [80, 520],
        ],
      },
      {
        // Duplicate detection of the exact same bottle (high IoU) -> must be suppressed
        itemName: "Plastic Water Bottle Duplicate",
        category: "Plastic",
        material: "PET",
        confidence: 0.81,
        box_2d: [255, 55, 815, 305],
        contourPoints: [],
      },
      {
        itemName: "Shoe Box",
        category: "Cardboard",
        material: "Corrugated Cardboard",
        confidence: 0.94,
        box_2d: [120, 320, 510, 620],
        contourPoints: [],
      },
      {
        itemName: "Broken Ceramic Mug",
        category: "Others",
        material: "Glazed Ceramic",
        confidence: 0.48, // below 0.55 -> flagged uncertain
        box_2d: [560, 700, 860, 940],
        contourPoints: [],
      },
    ],
  };

  const result = normalizeMultiObjectResult(raw);
  assert.equal(result.noWasteDetected, false);
  assert.equal(result.objects.length, 3);

  // Ordered deterministically and sequentially numbered OBJ-01..OBJ-03
  assert.equal(result.objects[0].objectId, "OBJ-01");
  assert.equal(result.objects[1].objectId, "OBJ-02");
  assert.equal(result.objects[2].objectId, "OBJ-03");

  const ceramic = result.objects.find((o) => o.itemName === "Broken Ceramic Mug");
  assert.ok(ceramic);
  assert.equal(ceramic.category, "Other");
  assert.equal(ceramic.isUncertain, true);

  // IoU sanity check
  assert.equal(computeBoxIoU([0, 0, 100, 100], [0, 0, 100, 100]), 1);
  assert.equal(computeBoxIoU([0, 0, 100, 100], [200, 200, 300, 300]), 0);
});

test("runCannyEdgeDetector and extractObjectContourFromEdges trace a real object boundary on pixels", () => {
  // Synthetic 100x100 image: dark slate background (#181C1A) with a bright circular object in center
  const width = 100;
  const height = 100;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const dist = Math.hypot(x - 50, y - 50);
      if (dist <= 24) {
        rgba[idx] = 240;
        rgba[idx + 1] = 215;
        rgba[idx + 2] = 60;
        rgba[idx + 3] = 255;
      } else {
        rgba[idx] = 24;
        rgba[idx + 1] = 28;
        rgba[idx + 2] = 26;
        rgba[idx + 3] = 255;
      }
    }
  }

  const edges = runCannyEdgeDetector(rgba, width, height);
  let edgePixels = 0;
  for (let i = 0; i < edges.length; i++) {
    if (edges[i] === 255) edgePixels++;
  }
  assert.ok(edgePixels > 80, `Expected strong circular Canny edges, got ${edgePixels}`);

  const contour = extractObjectContourFromEdges(edges, rgba, width, height, [200, 200, 800, 800]);
  assert.equal(contour.contourSource, "edge-contour");
  assert.ok(contour.polygon.length >= 16);
});

test("computeLabelPlacements separates colliding nearby labels and recordMultiObjectScan logs all items", () => {
  const res = normalizeMultiObjectResult({
    objects: [
      { itemName: "Bottle A", category: "Plastic", confidence: 0.95, box_2d: [100, 100, 400, 300] },
      { itemName: "Bottle B", category: "Plastic", confidence: 0.92, box_2d: [105, 110, 420, 360] },
      { itemName: "Banana Peel", category: "Organic", confidence: 0.94, box_2d: [500, 400, 800, 750] },
    ],
  });

  const placements = computeLabelPlacements(res.objects);
  assert.ok(placements["OBJ-01"]);
  assert.ok(placements["OBJ-02"]);
  assert.notEqual(placements["OBJ-01"].y, placements["OBJ-02"].y);

  const logged = recordMultiObjectScan(getDefaultEcoData(), res.objects, new Date(2026, 10, 25, 12, 0));
  assert.equal(logged.nextData.history.length, 3);
  assert.equal(logged.nextData.counts.Plastic, 2);
  assert.equal(logged.nextData.counts.Organic, 1);
  // 3 confident sortable items * 10 pts + 5 daily bonus once = 35 pts
  assert.equal(logged.pointsEarned, 35);
  assert.equal(logged.dailyBonusAwarded, true);
});
