import test from "node:test";
import assert from "node:assert/strict";
import { analyzeImageQualityFromRgba } from "./imageQuality";

function createRgbaBuffer(
  width: number,
  height: number,
  pixelFn: (x: number, y: number) => [number, number, number]
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixelFn(x, y);
      const off = (y * width + x) * 4;
      buf[off] = r;
      buf[off + 1] = g;
      buf[off + 2] = b;
      buf[off + 3] = 255;
    }
  }
  return buf;
}

test("analyzeImageQualityFromRgba classifies crisp well-lit scene as good", () => {
  // Bright studio tabletop with sharp high-contrast waste object edges
  const rgba = createRgbaBuffer(128, 128, (x, y) => {
    const inBottle = x >= 40 && x <= 88 && y >= 24 && y <= 104;
    if (inBottle) {
      const stripe = ((x + y) % 8 < 4) ? 55 : 210;
      return [stripe, Math.min(255, stripe + 20), 235];
    }
    return [225, 228, 232];
  });

  const result = analyzeImageQualityFromRgba(rgba, 128, 128);
  assert.equal(result.status, "good");
  assert.equal(result.needsUserDecision, false);
  assert.equal(result.isHazy, false);
  assert.equal(result.isLowLight, false);
  assert.equal(result.warningHeadline, null);
});

test("analyzeImageQualityFromRgba detects hazy / blurry washed-out image", () => {
  // Very smooth fog-like gradient with low dynamic range and soft edges
  const rgba = createRgbaBuffer(128, 128, (x, y) => {
    const smooth = Math.round(140 + 12 * Math.sin(x / 20) + 10 * Math.cos(y / 20));
    return [smooth, smooth, smooth];
  });

  const result = analyzeImageQualityFromRgba(rgba, 128, 128);
  assert.equal(result.status, "hazy");
  assert.equal(result.isHazy, true);
  assert.equal(result.isLowLight, false);
  assert.equal(result.needsUserDecision, true);
  assert.ok(result.warningHeadline?.includes("HAZY OR BLURRY"));
});

test("analyzeImageQualityFromRgba detects uniformly dark low-light image with crisp noise/edges", () => {
  // Dimly lit dark scene where edges still exist (not smooth fog) so it triggers low_light specifically
  const rgba = createRgbaBuffer(128, 128, (x, y) => {
    const inItem = x >= 24 && x <= 104 && y >= 24 && y <= 104;
    if (inItem) {
      const pattern = (x % 4 === 0 || y % 4 === 0) ? 52 : 22;
      return [pattern, pattern, pattern];
    }
    return [14, 15, 16];
  });

  const result = analyzeImageQualityFromRgba(rgba, 128, 128);
  assert.equal(result.status, "low_light");
  assert.equal(result.isLowLight, true);
  assert.equal(result.needsUserDecision, true);
  assert.ok(result.warningHeadline?.includes("LOW LIGHTING"));
});

test("analyzeImageQualityFromRgba detects combined hazy AND low-light image", () => {
  // Uniformly dark and smooth/blurry
  const rgba = createRgbaBuffer(128, 128, (x, y) => {
    const dim = Math.round(18 + 6 * Math.sin(x / 24) + 5 * Math.cos(y / 24));
    return [dim, dim, dim];
  });

  const result = analyzeImageQualityFromRgba(rgba, 128, 128);
  assert.equal(result.status, "hazy_and_low_light");
  assert.equal(result.isHazy, true);
  assert.equal(result.isLowLight, true);
  assert.equal(result.needsUserDecision, true);
  assert.ok(result.warningHeadline?.includes("HAZY AND HAS LOW LIGHTING"));
});

test("analyzeImageQualityFromRgba does NOT falsely flag bright foreground object on a dark backdrop", () => {
  // Studio shot on dark slate table (75% dark background, 25% sharp well-lit white/blue bottle in center)
  const rgba = createRgbaBuffer(128, 128, (x, y) => {
    const inForeground = x >= 38 && x <= 90 && y >= 32 && y <= 96;
    if (inForeground) {
      const detail = (x % 6 < 3) ? 195 : 145;
      return [detail, detail + 10, 220];
    }
    return [24, 26, 30];
  });

  const result = analyzeImageQualityFromRgba(rgba, 128, 128);
  assert.equal(result.isLowLight, false, `Expected dark-backdrop studio scene not to flag low_light, metrics=${JSON.stringify(result.metrics)}`);
  assert.equal(result.status, "good");
});
