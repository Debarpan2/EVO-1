import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MATERIAL_DATABASE, WASTE_CATEGORIES } from "../data/wasteDatabase";
import {
  CATEGORY_RGB_PALETTE,
  CATEGORY_TO_GRID_INDEX,
  DSWD_CHANNEL_TO_CLASS_ID,
  DSWD_CLASS_ID_TO_CATEGORY,
  DSWD_INPUT_SIZE,
  DSWD_NUM_CHANNELS,
  buildLocalDetectedObjects,
  decodeLogitsToMask,
  extractLocalConnectedComponents,
  formatCoveragePct,
  mapDswdClassIdToCategory,
  rgbaToChwFloat32,
} from "./dswdSegmentation";

describe("rgbaToChwFloat32", () => {
  it("packs RGBA bytes into normalized [1, 3, H, W] CHW channel-first float tensor", () => {
    // 2x2 image: (R,G,B,A)
    const rgba = new Uint8ClampedArray([
      255, 0, 128, 255, // pixel 0
      0, 255, 64, 255,  // pixel 1
      51, 102, 153, 255,// pixel 2
      0, 0, 0, 255,     // pixel 3
    ]);

    const chw = rgbaToChwFloat32(rgba, 2, 2);
    assert.equal(chw.length, 3 * 4);
    // Red channel
    assert.ok(Math.abs(chw[0] - 1.0) < 1e-6);
    assert.ok(Math.abs(chw[1] - 0.0) < 1e-6);
    assert.ok(Math.abs(chw[2] - 51 / 255) < 1e-6);
    assert.ok(Math.abs(chw[3] - 0.0) < 1e-6);
    // Green channel
    assert.ok(Math.abs(chw[4] - 0.0) < 1e-6);
    assert.ok(Math.abs(chw[5] - 1.0) < 1e-6);
    assert.ok(Math.abs(chw[6] - 102 / 255) < 1e-6);
    // Blue channel
    assert.ok(Math.abs(chw[8] - 128 / 255) < 1e-6);
    assert.ok(Math.abs(chw[9] - 64 / 255) < 1e-6);
    assert.ok(Math.abs(chw[10] - 153 / 255) < 1e-6);
  });

  it("produces 1*3*128*128 elements for default DSWD input size", () => {
    const rgba = new Uint8ClampedArray(DSWD_INPUT_SIZE * DSWD_INPUT_SIZE * 4);
    const chw = rgbaToChwFloat32(rgba);
    assert.equal(chw.length, 3 * 128 * 128);
  });
});

describe("Strict 8-Category Taxonomy Mapping", () => {
  it("maps every non-background DSWD output channel deterministically to one of the exact 8 WasteCategories", () => {
    assert.equal(DSWD_CHANNEL_TO_CLASS_ID.length, DSWD_NUM_CHANNELS);
    assert.equal(mapDswdClassIdToCategory(0), null);

    const allowedSet = new Set(WASTE_CATEGORIES);
    const coveredCategories = new Set<string>();

    for (const classId of DSWD_CHANNEL_TO_CLASS_ID) {
      if (classId === 0) continue;
      const cat = DSWD_CLASS_ID_TO_CATEGORY[classId];
      assert.ok(cat, `Missing category mapping for DSWD class ID ${classId}`);
      assert.ok(allowedSet.has(cat), `Unmapped category "${cat}" for class ID ${classId}`);
      assert.equal(mapDswdClassIdToCategory(classId), cat);
      coveredCategories.add(cat);
    }

    // All 8 canonical categories should be reachable from the DSWD taxonomy
    for (const cat of WASTE_CATEGORIES) {
      assert.ok(coveredCategories.has(cat), `Category ${cat} is unreachable from DSWD mapping`);
    }
  });
});

describe("decodeLogitsToMask", () => {
  it("keeps class 0 transparent and colors non-background pixels with official MATERIAL_DATABASE RGB values", () => {
    const w = 4;
    const h = 4;
    const total = w * h;
    const logits = new Float32Array(DSWD_NUM_CHANNELS * total);

    // Default every pixel to channel 0 (background) with score 5.0
    for (let i = 0; i < total; i++) {
      logits[i] = 5.0;
    }

    // Make a 3x2 block (6 pixels) win channel 2 -> DSWD class ID 3 -> Plastic
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 3; x++) {
        const idx = y * w + x;
        logits[2 * total + idx] = 10.0;
      }
    }

    // Make pixel (3, 3) win channel 14 -> DSWD class ID 15 -> Other
    logits[14 * total + 15] = 10.0;

    const decoded = decodeLogitsToMask(logits, w, h, 160);

    // Pixel (0, 0) should be Plastic RGB with alpha 160
    const plasticRgb = CATEGORY_RGB_PALETTE.Plastic;
    assert.equal(decoded.maskRgba[0], plasticRgb[0]);
    assert.equal(decoded.maskRgba[1], plasticRgb[1]);
    assert.equal(decoded.maskRgba[2], plasticRgb[2]);
    assert.equal(decoded.maskRgba[3], 160);
    assert.equal(decoded.classIdMap[0], 3);
    assert.equal(decoded.categoryGrid[0], CATEGORY_TO_GRID_INDEX.Plastic);

    // Background pixel (3, 0) should be fully transparent
    const bgOffset = 3 * 4;
    assert.equal(decoded.maskRgba[bgOffset + 3], 0);
    assert.equal(decoded.classIdMap[3], 0);
    assert.equal(decoded.categoryGrid[3], 0);

    // Pixel (3, 3) should be Other RGB
    const otherRgb = CATEGORY_RGB_PALETTE.Other;
    const otherOffset = 15 * 4;
    assert.equal(decoded.maskRgba[otherOffset], otherRgb[0]);
    assert.equal(decoded.maskRgba[otherOffset + 1], otherRgb[1]);
    assert.equal(decoded.maskRgba[otherOffset + 2], otherRgb[2]);
    assert.equal(decoded.maskRgba[otherOffset + 3], 160);

    // Coverage percentages should be populated for all 8 categories
    assert.equal(Object.keys(decoded.categoryCoveragePct).length, 8);
    assert.equal(decoded.categoryCoveragePct.Plastic, Number(((6 / 16) * 100).toFixed(1)));
    assert.equal(decoded.categoryCoveragePct.Other, Number(((1 / 16) * 100).toFixed(1)));
    assert.equal(decoded.categoryCoveragePct.Cardboard, 0);

    // No raw numeric class labels in detectedCategories
    for (const det of decoded.detectedCategories) {
      assert.equal(det.label, MATERIAL_DATABASE[det.category].name);
      assert.doesNotMatch(det.label, /Class\s+\d+/i);
    }

    // Connected components: Plastic has 6 pixels (>= 6) so kept; Other has 1 pixel (< 6) so filtered out
    assert.equal(decoded.connectedComponents.length, 1);
    assert.equal(decoded.connectedComponents[0].category, "Plastic");
    assert.equal(decoded.connectedComponents[0].pixelCount, 6);
  });
});

describe("extractLocalConnectedComponents (Layer C Pass 1)", () => {
  it("runs 8-connected BFS >= 6px, drops speckles < 6px, merges same-category fragments within 12px, and separates distant fragments", () => {
    const w = 64;
    const h = 64;
    const grid = new Uint8Array(w * h);
    const conf = new Float32Array(w * h).fill(0.88);

    const paintRect = (x0: number, y0: number, rw: number, rh: number, catIdx: number) => {
      for (let y = y0; y < y0 + rh; y++) {
        for (let x = x0; x < x0 + rw; x++) {
          grid[y * w + x] = catIdx;
        }
      }
    };

    // Two Plastic fragments whose centers are 6px apart (<= 12px) -> MUST merge into 1 component
    paintRect(10, 10, 3, 3, CATEGORY_TO_GRID_INDEX.Plastic); // 9px, center (11.5, 11.5)
    paintRect(16, 10, 3, 3, CATEGORY_TO_GRID_INDEX.Plastic); // 9px, center (17.5, 11.5)

    // Distant Plastic fragment > 30px away -> MUST remain a separate component
    paintRect(50, 50, 4, 3, CATEGORY_TO_GRID_INDEX.Plastic); // 12px, center (52, 51.5)

    // Tiny Glass speckle of 4px (< 6px) -> MUST be filtered out
    paintRect(30, 5, 2, 2, CATEGORY_TO_GRID_INDEX.Glass);

    // Adjacent Metal component near the merged Plastic block -> MUST NOT merge across different categories
    paintRect(10, 16, 3, 3, CATEGORY_TO_GRID_INDEX.Metal); // 9px

    const components = extractLocalConnectedComponents(grid, conf, w, h, 6, 12);

    assert.equal(components.length, 3);
    const plasticComps = components.filter((c) => c.category === "Plastic");
    const metalComps = components.filter((c) => c.category === "Metal");
    const glassComps = components.filter((c) => c.category === "Glass");

    assert.equal(plasticComps.length, 2);
    assert.equal(plasticComps[0].pixelCount, 18); // merged 9 + 9
    assert.equal(plasticComps[1].pixelCount, 12); // distant block
    assert.equal(metalComps.length, 1);
    assert.equal(glassComps.length, 0);

    // Verify buildLocalDetectedObjects maps cleanly to strict 8-category objects
    const objects = buildLocalDetectedObjects(components, 800, 600);
    assert.equal(objects.length, 3);
    assert.equal(objects[0].detectionSource, "onnx-local");
    assert.equal(objects[0].category, "Plastic");
    assert.equal(objects[0].accentColor, MATERIAL_DATABASE.Plastic.color);
    assert.doesNotMatch(objects[0].displayLabel, /Class\s+\d+/i);
  });
});

describe("formatCoveragePct", () => {
  it("formats tiny non-zero regions as <0.1% and normal percentages to 1 decimal", () => {
    assert.equal(formatCoveragePct(0, 0), "0.0%");
    assert.equal(formatCoveragePct(0.04, 3), "<0.1%");
    assert.equal(formatCoveragePct(14.6, 512), "14.6%");
  });
});
