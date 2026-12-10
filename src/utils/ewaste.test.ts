import test from "node:test";
import assert from "node:assert/strict";
import type { YoloDetectedObject, YoloScanSession } from "../types/yolo";
import {
  EWASTE_STORAGE_KEY,
  EWASTE_SUBCATEGORIES,
  buildSafeEWasteGuidance,
  classifyEWasteFromObject,
  computeEWasteStats,
  extractValidatedEWasteRecordsFromSession,
  filterEWasteRecords,
  loadEWasteRecords,
  mergeEWasteRecords,
  saveEWasteRecords,
  updateEWasteRecordStatus,
} from "./ewaste";

function makeObject(
  overrides: Partial<YoloDetectedObject> & {
    objectId?: string;
    detectedClass: string;
    displayLabel: string;
  }
): YoloDetectedObject {
  return {
    objectId: overrides.objectId ?? "OBJ-01",
    yoloId: 1,
    index: 1,
    detectedClass: overrides.detectedClass,
    displayLabel: overrides.displayLabel,
    category: overrides.category ?? "Other",
    confidence: overrides.confidence ?? 0.91,
    pixelBox: [10, 10, 120, 140],
    box2d: overrides.box2d ?? [100, 120, 480, 520],
    polygon: [
      [120, 100],
      [520, 100],
      [520, 480],
      [120, 480],
    ],
    hasSegmentation: true,
    accentColor: "#38BDF8",
    analysisStatus: "ready",
    analysis: overrides.analysis ?? null,
  };
}

function makeSession(objects: YoloDetectedObject[], id = "scan-ewaste-1"): YoloScanSession {
  return {
    id,
    scannedAtIso: "2026-12-01T12:00:00.000Z",
    scannedAtLabel: "Dec 1, 12:00 PM",
    imageLabel: "Electronics Desk Cleanup",
    imageThumbnailDataUrl: "data:image/jpeg;base64,thumb",
    imageWidth: 800,
    imageHeight: 600,
    totalObjects: objects.length,
    geminiStatus: "complete",
    objects,
  };
}

test("classifyEWasteFromObject identifies genuine E-Waste across all 7 subcategories accurately", () => {
  assert.equal(EWASTE_SUBCATEGORIES.length, 7);

  const phone = classifyEWasteFromObject(
    makeObject({
      detectedClass: "cell phone",
      displayLabel: "Cracked Smartphone",
      analysis: {
        objectId: "OBJ-01",
        detectedObjectName: "cell phone",
        refinedTitle: "Cracked Android Smartphone",
        materialType: "Mixed electronics & lithium-ion battery",
        materialDetails: "Shattered display, aluminium frame, PCB, discarded",
        uncertaintyNote: "",
        wasteClassification: "Electronic waste",
        dashboardCategory: "Other",
        isUncertain: false,
        disposalInstructions: "",
        preparationSteps: [],
        canBeRecycled: "Yes, via authorised e-waste centres",
        howToRecycle: "",
        specialCollectionRequired: true,
        specialCollectionNote: "Authorised e-waste drop-off required",
        canBeReused: false,
        reuseGuidance: "",
        environmentalImpact: "",
        whyDisposalMatters: "",
        howRecyclingHelps: "",
        practicalRecommendations: [],
        hazardousWarning: "Contains lithium-ion battery",
      },
    })
  );
  assert.ok(phone);
  assert.equal(phone.subcategory, "mobile_devices");
  assert.equal(phone.containsBatteryLikely, true);
  assert.equal(phone.usabilityState, "discarded_ewaste");

  const keyboard = classifyEWasteFromObject(
    makeObject({
      detectedClass: "keyboard",
      displayLabel: "Computer Keyboard",
    })
  );
  assert.ok(keyboard);
  assert.equal(keyboard.subcategory, "computers_peripherals");
  assert.equal(keyboard.usabilityState, "uncertain_usability");

  const headphones = classifyEWasteFromObject(
    makeObject({
      detectedClass: "headphones",
      displayLabel: "Bluetooth Headphones",
    })
  );
  assert.ok(headphones);
  assert.equal(headphones.subcategory, "audio_equipment");

  const charger = classifyEWasteFromObject(
    makeObject({
      detectedClass: "charger",
      displayLabel: "USB Power Adapter & Charging Cable",
    })
  );
  assert.ok(charger);
  assert.equal(charger.subcategory, "electronic_accessories");

  const pcb = classifyEWasteFromObject(
    makeObject({
      detectedClass: "circuit board",
      displayLabel: "Printed Circuit Board (PCB)",
    })
  );
  assert.ok(pcb);
  assert.equal(pcb.subcategory, "circuit_boards");
  assert.equal(pcb.usabilityState, "discarded_ewaste");

  const kettle = classifyEWasteFromObject(
    makeObject({
      detectedClass: "appliance",
      displayLabel: "Broken Electric Kettle",
    })
  );
  assert.ok(kettle);
  assert.equal(kettle.subcategory, "small_appliances");
  assert.equal(kettle.usabilityState, "discarded_ewaste");

  const consoleItem = classifyEWasteFromObject(
    makeObject({
      detectedClass: "electronics",
      displayLabel: "Old Digital Camera",
    })
  );
  assert.ok(consoleItem);
  assert.equal(consoleItem.subcategory, "other_electronics");
});

test("classifyEWasteFromObject strictly rejects ordinary non-electronic waste categories", () => {
  const nonEWasteCases = [
    makeObject({ detectedClass: "bottle", displayLabel: "PET Plastic Water Bottle", category: "Plastic" }),
    makeObject({ detectedClass: "can", displayLabel: "Aluminium Soda Can", category: "Metal" }),
    makeObject({ detectedClass: "jar", displayLabel: "Clear Glass Jam Jar", category: "Glass" }),
    makeObject({ detectedClass: "box", displayLabel: "Corrugated Cardboard Box", category: "Cardboard" }),
    makeObject({ detectedClass: "paper", displayLabel: "Folded Newspaper Stack", category: "Paper" }),
    makeObject({ detectedClass: "organic", displayLabel: "Banana Peel & Coffee Grounds", category: "Organic" }),
    makeObject({ detectedClass: "clothing", displayLabel: "Cotton T-Shirt", category: "Textile" }),
  ];

  for (const item of nonEWasteCases) {
    assert.equal(
      classifyEWasteFromObject(item),
      null,
      `Expected ${item.displayLabel} NOT to be classified as E-Waste`
    );
  }
});

test("extractValidatedEWasteRecordsFromSession preserves metadata and prevents duplicates on merge", () => {
  const session = makeSession(
    [
      makeObject({
        objectId: "OBJ-01",
        detectedClass: "bottle",
        displayLabel: "Plastic Water Bottle",
        category: "Plastic",
      }),
      makeObject({
        objectId: "OBJ-02",
        detectedClass: "laptop",
        displayLabel: "Old Laptop Computer",
        category: "Other",
        confidence: 0.94,
        box2d: [120, 180, 620, 740],
      }),
      makeObject({
        objectId: "OBJ-03",
        detectedClass: "cable",
        displayLabel: "Frayed USB Charging Cable",
        category: "Other",
        confidence: 0.87,
        box2d: [640, 100, 810, 420],
      }),
    ],
    "scan-batch-42"
  );

  const extracted = extractValidatedEWasteRecordsFromSession(session, "batch-run-7");
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0].objectName, "Old Laptop Computer");
  assert.equal(extracted[0].scanSessionId, "scan-batch-42");
  assert.equal(extracted[0].batchId, "batch-run-7");
  assert.deepEqual(extracted[0].box2d, [120, 180, 620, 740]);
  assert.equal(extracted[0].status, "newly_detected");
  assert.equal(extracted[0].userConfirmedRecycled, false);

  // First merge inserts both records
  const firstMerge = mergeEWasteRecords([], extracted);
  assert.equal(firstMerge.addedCount, 2);
  assert.equal(firstMerge.records.length, 2);

  // Re-merging the same session (e.g., report reopen / refresh) produces zero duplicates
  const secondMerge = mergeEWasteRecords(firstMerge.records, extracted);
  assert.equal(secondMerge.addedCount, 0);
  assert.equal(secondMerge.records.length, 2);
});

test("updateEWasteRecordStatus requires explicit user confirmation before marking Recycled or Completed", () => {
  const session = makeSession([
    makeObject({
      objectId: "OBJ-01",
      detectedClass: "cell phone",
      displayLabel: "Smartphone",
    }),
  ]);
  const [record] = extractValidatedEWasteRecordsFromSession(session);

  // Attempt without confirmation -> ignored
  const unconfirmed = updateEWasteRecordStatus([record], record.id, "recycled", false);
  assert.equal(unconfirmed[0].status, "newly_detected");
  assert.equal(unconfirmed[0].userConfirmedRecycled, false);

  // Confirmed update -> applied
  const confirmed = updateEWasteRecordStatus([record], record.id, "recycled", true);
  assert.equal(confirmed[0].status, "recycled");
  assert.equal(confirmed[0].userConfirmedRecycled, true);
  assert.ok(confirmed[0].statusUpdatedAtIso);

  // Non-recycled status works without recycled flag
  const repaired = updateEWasteRecordStatus(confirmed, record.id, "sent_for_repair", false);
  assert.equal(repaired[0].status, "sent_for_repair");
  assert.equal(repaired[0].userConfirmedRecycled, false);
});

test("buildSafeEWasteGuidance provides tailored safe advice and never recommends hazardous DIY disposal", () => {
  const pcbGuidance = buildSafeEWasteGuidance({
    subcategory: "circuit_boards",
    objectName: "Motherboard PCB",
    containsBatteryLikely: false,
    usabilityState: "discarded_ewaste",
  });
  assert.ok(pcbGuidance.primaryRecommendation.toLowerCase().includes("authorised"));
  assert.ok(pcbGuidance.safetyNotice.toLowerCase().includes("never"));
  assert.equal(
    /burn\s+it|crush\s+the\s+battery|use\s+acid\s+to\s+extract|open\s+the\s+battery\s+cell/i.test(
      `${pcbGuidance.primaryRecommendation} ${pcbGuidance.options.join(" ")}`
    ),
    false
  );

  const phoneGuidance = buildSafeEWasteGuidance({
    subcategory: "mobile_devices",
    objectName: "Smartphone",
    containsBatteryLikely: true,
    usabilityState: "uncertain_usability",
  });
  assert.ok(phoneGuidance.dataPrivacyNote && phoneGuidance.dataPrivacyNote.includes("factory"));
  assert.ok(phoneGuidance.primaryRecommendation.includes("works"));
});

test("computeEWasteStats, filterEWasteRecords, and storage persistence work reliably", () => {
  const nowMs = Date.parse("2026-12-02T12:00:00.000Z");
  const session = makeSession([
    makeObject({ objectId: "OBJ-01", detectedClass: "laptop", displayLabel: "Broken Laptop" }),
    makeObject({ objectId: "OBJ-02", detectedClass: "headphones", displayLabel: "Wired Headphones" }),
  ]);
  let records = extractValidatedEWasteRecordsFromSession(session);
  records = updateEWasteRecordStatus(records, records[0].id, "recycled", true);

  const stats = computeEWasteStats(records, nowMs);
  assert.equal(stats.totalDetected, 2);
  assert.equal(stats.recycledOrCompleted, 1);
  assert.equal(stats.awaitingManagement, 1);
  assert.equal(stats.recentLast7Days, 2);
  assert.equal(stats.bySubcategory.computers_peripherals, 1);
  assert.equal(stats.bySubcategory.audio_equipment, 1);

  const filtered = filterEWasteRecords(
    records,
    {
      query: "headphones",
      subcategory: "audio_equipment",
      status: "newly_detected",
      recyclingFilter: "not_recycled",
      dateFilter: "7d",
    },
    nowMs
  );
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].objectName, "Wired Headphones");

  // LocalStorage round-trip
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
  assert.equal(saveEWasteRecords(mockStorage, records), true);
  assert.ok(store.has(EWASTE_STORAGE_KEY));
  const loaded = loadEWasteRecords(mockStorage);
  assert.equal(loaded.length, 2);
  assert.equal(loaded[0].status, "recycled");
});
