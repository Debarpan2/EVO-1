import test from "node:test";
import assert from "node:assert/strict";
import type { YoloScanSession } from "../types/yolo";
import {
  MAX_RECENT_VISITS,
  RECENT_VISITS_STORAGE_KEY,
  buildUniversalSearchIndex,
  clearRecentVisits,
  loadRecentVisits,
  pruneMissingSavedScanVisits,
  recordRecentVisit,
  saveRecentVisits,
  searchUniversalIndex,
} from "./commandSearch";

const SAMPLE_SESSION: YoloScanSession = {
  id: "scan-101",
  scannedAtIso: "2026-11-28T10:00:00.000Z",
  scannedAtLabel: "Nov 28, 10:00 AM",
  imageLabel: "Kitchen Sorting Counter",
  imageThumbnailDataUrl: "",
  imageWidth: 800,
  imageHeight: 600,
  totalObjects: 2,
  geminiStatus: "complete",
  objects: [
    {
      objectId: "OBJ-01",
      yoloId: 1,
      index: 1,
      detectedClass: "bottle",
      displayLabel: "PET Water Bottle",
      category: "Plastic",
      confidence: 0.94,
      pixelBox: [10, 10, 100, 200],
      box2d: [16, 12, 166, 250],
      polygon: [
        [12, 16],
        [250, 16],
        [250, 166],
        [12, 166],
      ],
      hasSegmentation: true,
      accentColor: "#38BDF8",
      analysisStatus: "ready",
      analysis: null,
    },
    {
      objectId: "OBJ-02",
      yoloId: 2,
      index: 2,
      detectedClass: "can",
      displayLabel: "Soda Aluminium Can",
      category: "Metal",
      confidence: 0.89,
      pixelBox: [220, 40, 340, 180],
      box2d: [66, 275, 300, 425],
      polygon: [
        [275, 66],
        [425, 66],
        [425, 300],
        [275, 300],
      ],
      hasSegmentation: true,
      accentColor: "#94A3B8",
      analysisStatus: "ready",
      analysis: null,
    },
  ],
};

test("buildUniversalSearchIndex includes actions, all 8 materials, sections, and saved scans", () => {
  const index = buildUniversalSearchIndex({
    language: "en",
    savedSessions: [SAMPLE_SESSION],
  });

  const actions = index.filter((i) => i.kind === "action");
  const materials = index.filter((i) => i.kind === "material");
  const sections = index.filter((i) => i.kind === "section");
  const scans = index.filter((i) => i.kind === "scan");

  assert.equal(actions.length, 4);
  assert.equal(materials.length, 8);
  assert.equal(sections.length, 8);
  assert.equal(scans.length, 1);
  assert.equal(scans[0].title, "Kitchen Sorting Counter");
});

test("searchUniversalIndex finds materials by resin code, keywords, sections, and saved scans", () => {
  const index = buildUniversalSearchIndex({
    language: "en",
    savedSessions: [SAMPLE_SESSION],
  });

  const petResults = searchUniversalIndex(index, "PET");
  assert.ok(petResults.some((r) => r.kind === "material" && r.materialCategory === "Plastic"));

  const ewasteResults = searchUniversalIndex(index, "e-waste");
  assert.ok(ewasteResults.some((r) => r.kind === "section" && r.section === "ewaste"));

  const scanResults = searchUniversalIndex(index, "Kitchen Sorting");
  assert.equal(scanResults[0]?.kind, "scan");
  assert.equal(scanResults[0]?.sessionId, "scan-101");

  const scanByObjResults = searchUniversalIndex(index, "Soda Aluminium");
  assert.ok(scanByObjResults.some((r) => r.kind === "scan" && r.sessionId === "scan-101"));

  const dashResults = searchUniversalIndex(index, "EcoScore");
  assert.ok(dashResults.some((r) => r.kind === "section" && r.section === "dashboard"));
});

test("recent visits store genuine visits, deduplicate by key, cap at MAX_RECENT_VISITS, and prune missing scans", () => {
  let visits = recordRecentVisit([], {
    key: "material:Plastic",
    type: "material",
    title: "Plastic",
    subtitle: "M-03 · Dry Plastic Stream",
    section: "materials",
    materialCategory: "Plastic",
    visitedAtIso: "2026-11-28T10:00:00.000Z",
  });

  visits = recordRecentVisit(visits, {
    key: "scan:scan-101",
    type: "scan",
    title: "Kitchen Sorting Counter",
    subtitle: "2 objects",
    section: "scanner",
    sessionId: "scan-101",
    visitedAtIso: "2026-11-28T10:01:00.000Z",
  });

  // Re-visiting Plastic moves it to top without duplicating
  visits = recordRecentVisit(visits, {
    key: "material:Plastic",
    type: "material",
    title: "Plastic",
    subtitle: "M-03 · Dry Plastic Stream",
    section: "materials",
    materialCategory: "Plastic",
    visitedAtIso: "2026-11-28T10:02:00.000Z",
  });

  assert.equal(visits.length, 2);
  assert.equal(visits[0].key, "material:Plastic");
  assert.equal(visits[1].key, "scan:scan-101");

  // Cap at MAX_RECENT_VISITS
  for (let i = 0; i < 10; i++) {
    visits = recordRecentVisit(visits, {
      key: `section:extra-${i}`,
      type: "section",
      title: `Section ${i}`,
      subtitle: "Workspace",
      section: "home",
    });
  }
  assert.equal(visits.length, MAX_RECENT_VISITS);

  // Prune missing scans
  const withDeletedScan = recordRecentVisit(visits, {
    key: "scan:deleted-99",
    type: "scan",
    title: "Deleted Scan",
    subtitle: "1 object",
    section: "scanner",
    sessionId: "deleted-99",
  });
  const pruned = pruneMissingSavedScanVisits(withDeletedScan, new Set(["scan-101"]));
  assert.equal(pruned.some((v) => v.sessionId === "deleted-99"), false);
});

test("loadRecentVisits, saveRecentVisits, and clearRecentVisits handle storage safely", () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };

  assert.deepEqual(loadRecentVisits(mockStorage), []);
  store.set(RECENT_VISITS_STORAGE_KEY, "{broken-json");
  assert.deepEqual(loadRecentVisits(mockStorage), []);

  const visits = recordRecentVisit([], {
    key: "section:dashboard",
    type: "section",
    title: "Dashboard",
    subtitle: "Impact & Network",
    section: "dashboard",
  });
  saveRecentVisits(mockStorage, visits);
  const loaded = loadRecentVisits(mockStorage);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].key, "section:dashboard");

  clearRecentVisits(mockStorage);
  assert.deepEqual(loadRecentVisits(mockStorage), []);
});
