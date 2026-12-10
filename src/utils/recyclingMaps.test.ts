import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WASTE_CATEGORIES } from "../data/wasteDatabase";
import type { YoloScanSession } from "../types/yolo";
import {
  CATEGORY_DROP_OFF_HINTS,
  buildGoogleMapsRecyclingUrl,
  formatRecyclingCentreButtonLabel,
  getDetectedCategoriesFromSession,
} from "./recyclingMaps";

describe("buildGoogleMapsRecyclingUrl", () => {
  it("uses custom city/PIN code when locationInput is provided", () => {
    const url = buildGoogleMapsRecyclingUrl({
      category: "Plastic",
      locationInput: "Bengaluru 560001",
      coords: { latitude: 12.9716, longitude: 77.5946 },
    });

    assert.equal(
      url,
      "https://www.google.com/maps/search/?api=1&query=Plastic%20recycling%20center%20near%20Bengaluru%20560001"
    );
  });

  it("uses GPS center coordinates when locationInput is empty and coords are available", () => {
    const url = buildGoogleMapsRecyclingUrl({
      category: "Cardboard",
      locationInput: "   ",
      coords: { latitude: 22.572646, longitude: 88.363895 },
    });

    assert.equal(
      url,
      "https://www.google.com/maps/search/?api=1&query=Cardboard%20recycling%20center&center=22.572646,88.363895"
    );
  });

  it("falls back to automatic 'near me' universal Google Maps URL when neither location nor GPS is set", () => {
    const url = buildGoogleMapsRecyclingUrl({
      category: "Glass",
      locationInput: "",
      coords: null,
    });

    assert.equal(
      url,
      "https://www.google.com/maps/search/?api=1&query=Glass%20recycling%20center%20near%20me"
    );
  });

  it("supports all 8 canonical waste categories with concise 1-line prep hints", () => {
    for (const cat of WASTE_CATEGORIES) {
      const hint = CATEGORY_DROP_OFF_HINTS[cat];
      assert.ok(hint && hint.length > 12, `Missing prep hint for ${cat}`);
      const label = formatRecyclingCentreButtonLabel(cat);
      assert.match(label, /^Find Nearest .+ Recycling Centre$/);
      const url = buildGoogleMapsRecyclingUrl({ category: cat });
      assert.ok(url.startsWith("https://www.google.com/maps/search/?api=1&query="));
    }
  });
});

describe("getDetectedCategoriesFromSession", () => {
  it("returns empty array when no session exists", () => {
    assert.deepEqual(getDetectedCategoriesFromSession(null), []);
  });

  it("returns detected categories sorted by object count descending", () => {
    const session: YoloScanSession = {
      id: "scan-1",
      scannedAtIso: new Date().toISOString(),
      scannedAtLabel: "Now",
      imageLabel: "test.jpg",
      imageThumbnailDataUrl: "",
      imageWidth: 800,
      imageHeight: 600,
      totalObjects: 4,
      objects: [],
      geminiStatus: "complete",
      categoryCounts: {
        Cardboard: 1,
        Metal: 0,
        Plastic: 2,
        Paper: 0,
        Organic: 1,
        Glass: 0,
        Textile: 0,
        Other: 0,
      },
    };

    assert.deepEqual(getDetectedCategoriesFromSession(session), [
      "Plastic",
      "Cardboard",
      "Organic",
    ]);
  });
});
