import test from "node:test";
import assert from "node:assert/strict";
import type { YoloDetectedObject, YoloScanSession } from "../types/yolo";
import {
  MAX_BATCH_IMAGES,
  buildCombinedBatchReport,
  computeBatchProgress,
  createBatchDispatchBarrier,
  formatCombinedBatchReportText,
  runWithConcurrency,
  validateBatchFileSelection,
  validateSingleBatchFile,
} from "./batchScanner";

function makeObject(id: string, category: YoloDetectedObject["category"]): YoloDetectedObject {
  return {
    objectId: id,
    yoloId: 1,
    index: 1,
    detectedClass: category || "Plastic",
    displayLabel: `${category} Item`,
    category,
    detectionSource: "gemini",
    confidence: 0.9,
    isLowConfidence: false,
    pixelBox: [10, 10, 100, 100],
    box2d: [100, 100, 400, 400],
    polygon: [],
    hasSegmentation: false,
    accentColor: "#38BDF8",
    analysisStatus: "ready",
    analysis: null,
  };
}

function makeSession(id: string, objects: YoloDetectedObject[]): YoloScanSession {
  return {
    id,
    scannedAtIso: new Date().toISOString(),
    scannedAtLabel: "Just now",
    imageLabel: id,
    imageThumbnailDataUrl: "",
    imageWidth: 640,
    imageHeight: 480,
    totalObjects: objects.length,
    objects,
    geminiStatus: "complete",
  };
}

test("validateBatchFileSelection enforces max 6 images and rejects invalid formats/sizes", () => {
  const files = [
    { name: "1.jpg", type: "image/jpeg", size: 5000 },
    { name: "2.png", type: "image/png", size: 5000 },
    { name: "bad.pdf", type: "application/pdf", size: 5000 },
    { name: "3.webp", type: "image/webp", size: 5000 },
    { name: "4.jpeg", type: "image/jpeg", size: 5000 },
    { name: "5.jpg", type: "image/jpeg", size: 5000 },
    { name: "6.jpg", type: "image/jpeg", size: 5000 },
    { name: "7-over-limit.jpg", type: "image/jpeg", size: 5000 },
  ];

  assert.equal(MAX_BATCH_IMAGES, 6);
  const outcome = validateBatchFileSelection(files, 0, MAX_BATCH_IMAGES);
  assert.equal(outcome.accepted.length, 6);
  assert.equal(outcome.limitExceeded, true);
  assert.ok(outcome.limitMessage?.includes("6"));
  assert.equal(outcome.rejected.length, 2); // bad.pdf + 7-over-limit.jpg

  // Adding a 7th image when 6 are already selected rejects it cleanly
  const seventhAttempt = validateBatchFileSelection(
    [{ name: "extra.jpg", type: "image/jpeg", size: 5000 }],
    6,
    MAX_BATCH_IMAGES
  );
  assert.equal(seventhAttempt.accepted.length, 0);
  assert.equal(seventhAttempt.limitExceeded, true);
  assert.ok(seventhAttempt.limitMessage?.includes("6"));

  // Empty file & oversized file rejected
  assert.equal(validateSingleBatchFile({ name: "empty.jpg", type: "image/jpeg", size: 0 }).valid, false);
  assert.equal(
    validateSingleBatchFile({ name: "huge.png", type: "image/png", size: 12 * 1024 * 1024 }).valid,
    false
  );
});

test("computeBatchProgress tracks waiting, scanning, completed, failed accurately across 6 images", () => {
  const progress = computeBatchProgress([
    { status: "completed" },
    { status: "completed" },
    { status: "completed" },
    { status: "scanning" },
    { status: "failed" },
    { status: "waiting" },
  ]);
  assert.equal(progress.total, 6);
  assert.equal(progress.completed, 3);
  assert.equal(progress.scanning, 1);
  assert.equal(progress.failed, 1);
  assert.equal(progress.waiting, 1);
  assert.equal(progress.finished, 4);
  assert.equal(progress.isRunning, true);
  assert.equal(progress.percentComplete, 67);
});

test("buildCombinedBatchReport aggregates 8 categories cleanly with zero double-counting and excludes failed scans", () => {
  const report = buildCombinedBatchReport([
    {
      id: "img-1",
      label: "Kitchen.jpg",
      status: "completed",
      session: makeSession("s1", [
        makeObject("OBJ-01", "Plastic"),
        makeObject("OBJ-02", "Metal"),
        makeObject("OBJ-03", "Plastic"),
      ]),
      error: null,
    },
    {
      id: "img-2",
      label: "Corrupt.jpg",
      status: "failed",
      session: makeSession("s2", [makeObject("OBJ-01", "Glass")]), // Must be excluded because status is failed!
      error: "Network timeout",
    },
    {
      id: "img-3",
      label: "Parcel.png",
      status: "completed",
      session: makeSession("s3", [
        makeObject("OBJ-01", "Cardboard"),
        makeObject("OBJ-02", "Other"),
      ]),
      error: null,
    },
  ]);

  assert.equal(report.totalImagesSubmitted, 3);
  assert.equal(report.successfulScans, 2);
  assert.equal(report.failedScans, 1);
  assert.equal(report.totalDetectedObjects, 5);
  assert.equal(report.categoryCounts.Plastic, 2);
  assert.equal(report.categoryCounts.Metal, 1);
  assert.equal(report.categoryCounts.Cardboard, 1);
  assert.equal(report.categoryCounts.Other, 1);
  assert.equal(report.categoryCounts.Glass, 0); // Failed scan excluded!
  assert.equal(report.perImageCounts[0].objectCount, 3);
  assert.equal(report.perImageCounts[1].objectCount, 0);
  assert.equal(report.perImageCounts[2].objectCount, 2);

  const txt = formatCombinedBatchReportText(report);
  assert.ok(txt.includes("COMBINED BATCH WASTE REPORT"));
  assert.ok(txt.includes("Others"));
  assert.ok(txt.includes("FAILED"));
});

test("runWithConcurrency runs workers concurrently and isolates single-item failure", async () => {
  let active = 0;
  let peakActive = 0;
  const items = [1, 2, 3, 4, 5];

  const settled = await runWithConcurrency(items, 3, async (num) => {
    active += 1;
    peakActive = Math.max(peakActive, active);
    await new Promise((r) => setTimeout(r, 15));
    active -= 1;
    if (num === 3) {
      throw new Error("Simulated single image failure");
    }
    return num * 10;
  });

  assert.ok(peakActive >= 2, `Expected concurrent execution, peakActive=${peakActive}`);
  assert.equal(settled.length, 5);
  assert.equal(settled[0].status, "fulfilled");
  assert.equal(settled[2].status, "rejected");
  assert.equal(settled[4].status, "fulfilled");
  if (settled[4].status === "fulfilled") {
    assert.equal(settled[4].value, 50);
  }
});

test("createBatchDispatchBarrier releases once all expected items dispatch, on release(), or on timeout", async () => {
  // Single-item barrier resolves immediately
  const single = createBatchDispatchBarrier(1, 500);
  await single.wait;

  // Multi-item barrier waits until all N items call markDispatched
  const multi = createBatchDispatchBarrier(3, 500);
  let resolved = false;
  const waiter = multi.wait.then(() => {
    resolved = true;
  });
  multi.markDispatched();
  multi.markDispatched();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(resolved, false);
  multi.markDispatched();
  await waiter;
  assert.equal(resolved, true);

  // Timeout fallback guarantees no deadlock if an item stalls
  const timed = createBatchDispatchBarrier(4, 30);
  const start = Date.now();
  await timed.wait;
  assert.ok(Date.now() - start >= 20);

  // Explicit release() unblocks immediately
  const released = createBatchDispatchBarrier(4, 1000);
  let unblocked = false;
  const p = released.wait.then(() => {
    unblocked = true;
  });
  released.release();
  await p;
  assert.equal(unblocked, true);
});

