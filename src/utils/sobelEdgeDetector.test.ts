import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeSobelGradientMap, renderSobelEdgesToRgba } from "./sobelEdgeDetector";

describe("Sobel Edge Detection (Layer B)", () => {
  it("produces zero gradient magnitudes on a uniform solid-color image", () => {
    const w = 16;
    const h = 16;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = 80;
      rgba[i * 4 + 1] = 120;
      rgba[i * 4 + 2] = 95;
      rgba[i * 4 + 3] = 255;
    }

    const map = computeSobelGradientMap(rgba, w, h);
    assert.equal(map.width, w);
    assert.equal(map.height, h);
    assert.equal(map.maxRawMagnitude, 0);

    const rendered = renderSobelEdgesToRgba(map, 40);
    assert.equal(rendered.edgePixelCount, 0);
  });

  it("detects crisp edges around a bright square and responds dynamically to threshold changes", () => {
    const w = 24;
    const h = 24;
    const rgba = new Uint8ClampedArray(w * h * 4);

    // Dark background (10,10,10) with bright white square in center [8..15, 8..15]
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const isInside = x >= 8 && x <= 15 && y >= 8 && y <= 15;
        const val = isInside ? 245 : 10;
        rgba[idx] = val;
        rgba[idx + 1] = val;
        rgba[idx + 2] = val;
        rgba[idx + 3] = 255;
      }
    }

    const map = computeSobelGradientMap(rgba, w, h);
    assert.ok(map.maxRawMagnitude > 200, "Expected strong Sobel gradient on square border");

    // Center of square (11,11) should have near-zero gradient; edge pixel (8,11) should be strong
    assert.equal(map.magnitudes[11 * w + 11], 0);
    assert.ok(map.magnitudes[11 * w + 8] > 120);

    const sensitive = renderSobelEdgesToRgba(map, 25);
    const strict = renderSobelEdgesToRgba(map, 160);

    assert.ok(sensitive.edgePixelCount > 0);
    assert.ok(sensitive.edgePixelCount >= strict.edgePixelCount);

    // Check rendered edge pixel uses cyan/neon-green alpha > 0 while flat interior stays transparent
    const edgeIdx = (11 * w + 8) * 4;
    assert.ok(sensitive.rgba[edgeIdx + 3] >= 145);
    assert.ok(sensitive.rgba[edgeIdx + 1] >= 211); // high green channel (cyan/neon-green)
    const interiorIdx = (11 * w + 11) * 4;
    assert.equal(sensitive.rgba[interiorIdx + 3], 0);
  });

  it("computes symmetric Euclidean diagonal gradient peaks via Math.sqrt", () => {
    const w = 12;
    const h = 12;
    const diagRgba = new Uint8ClampedArray(w * h * 4);
    const vertRgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const dVal = x + y >= 11 ? 200 : 20;
        const vVal = x >= 6 ? 200 : 20;
        diagRgba[idx] = diagRgba[idx + 1] = diagRgba[idx + 2] = dVal;
        diagRgba[idx + 3] = 255;
        vertRgba[idx] = vertRgba[idx + 1] = vertRgba[idx + 2] = vVal;
        vertRgba[idx + 3] = 255;
      }
    }

    const diagMap = computeSobelGradientMap(diagRgba, w, h);
    const vertMap = computeSobelGradientMap(vertRgba, w, h);

    // Pure vertical step has Gaussian-blurred interior gradient 540 (and slightly higher near unblurred y=0 border)
    assert.ok(vertMap.maxRawMagnitude >= 540 && vertMap.maxRawMagnitude <= 640);
    // 45-degree boundary combines orthogonal Sobel components via sqrt(gx^2 + gy^2)
    assert.ok(diagMap.maxRawMagnitude > 400);
    // Symmetric points across the diagonal (x + y = 11) must match identically
    assert.equal(diagMap.magnitudes[5 * w + 6], diagMap.magnitudes[6 * w + 5]);
    assert.ok(diagMap.magnitudes[5 * w + 6] >= 160);
  });
});
