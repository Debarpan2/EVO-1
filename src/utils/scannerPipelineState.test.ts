import test from "node:test";
import assert from "node:assert/strict";
import {
  SCANNER_ACTIVE_STAGES,
  classifyScannerError,
  getScannerStageCopy,
  isPipelineStageActive,
  isStalePipelineRun,
} from "./scannerPipelineState";

test("scannerPipelineState reports exact non-fabricated execution stages in EN and BN", () => {
  assert.equal(SCANNER_ACTIVE_STAGES.length, 5);
  assert.equal(isPipelineStageActive("idle"), false);
  assert.equal(isPipelineStageActive("completed"), false);
  assert.equal(isPipelineStageActive("error"), false);

  const prepEn = getScannerStageCopy("preparing_image", "en");
  assert.equal(prepEn.isActive, true);
  assert.equal(prepEn.stepIndex, 1);
  assert.equal(prepEn.label, "Preparing image…");

  const localBn = getScannerStageCopy("running_local_cv", "bn");
  assert.equal(localBn.isActive, true);
  assert.equal(localBn.stepIndex, 2);
  assert.match(localBn.label, /স্থানীয় ইমেজ বিশ্লেষণ/);

  const combineEn = getScannerStageCopy("combining_results", "en");
  assert.equal(combineEn.stepIndex, 4);
  assert.equal(combineEn.label, "Combining detection results…");

  const finalEn = getScannerStageCopy("finalizing_results", "en");
  assert.equal(finalEn.stepIndex, 5);
  assert.equal(finalEn.label, "Preparing final results…");
});

test("isStalePipelineRun detects superseded or aborted scans accurately", () => {
  assert.equal(isStalePipelineRun(4, 4, false), false);
  assert.equal(isStalePipelineRun(5, 4, false), true);
  assert.equal(isStalePipelineRun(4, 4, true), true);
});

test("classifyScannerError builds clear what/why/next messages without vague fallback", () => {
  const formatErr = classifyScannerError(
    { code: "UNSUPPORTED_FORMAT", fileName: "notes.pdf" },
    "en"
  );
  assert.equal(formatErr.code, "UNSUPPORTED_FORMAT");
  assert.equal(formatErr.retryable, false);
  assert.match(formatErr.why, /notes\.pdf/);
  assert.match(formatErr.whatToDoNext, /JPG, PNG, or WEBP/);

  const sizeErr = classifyScannerError(
    { code: "FILE_TOO_LARGE", fileSizeBytes: 15 * 1024 * 1024 },
    "en"
  );
  assert.equal(sizeErr.code, "FILE_TOO_LARGE");
  assert.match(sizeErr.whatHappened, /15\.0 MB/);

  const offlineErr = classifyScannerError({ code: "NETWORK_ERROR" }, "en", true);
  assert.equal(offlineErr.code, "OFFLINE");
  assert.equal(offlineErr.retryable, true);
  assert.match(offlineErr.whatHappened, /offline/i);

  const rateLimitErr = classifyScannerError({ httpStatus: 429 }, "bn");
  assert.equal(rateLimitErr.code, "RATE_LIMIT");
  assert.equal(rateLimitErr.retryable, true);
  assert.match(rateLimitErr.whatHappened, /429/);

  const quotaErr = classifyScannerError(
    { code: "QUOTA_EXHAUSTED", httpStatus: 429, rawMessage: "Free-tier daily quota exceeded" },
    "en"
  );
  assert.equal(quotaErr.code, "QUOTA_EXHAUSTED");
  assert.match(quotaErr.whatToDoNext, /Settings > Secrets/);

  const unknownErr = classifyScannerError({}, "en");
  assert.equal(unknownErr.whatHappened.includes("Something went wrong"), false);
  assert.ok(unknownErr.whatToDoNext.length > 10);

  const storageCorrupt = classifyScannerError(
    { code: "DASHBOARD_STORAGE_CORRUPTED", rawMessage: "Unexpected token" },
    "en"
  );
  assert.equal(storageCorrupt.code, "DASHBOARD_STORAGE_CORRUPTED");
  assert.equal(storageCorrupt.retryable, true);
  assert.match(storageCorrupt.whatHappened, /could not be loaded/i);

  const exportErr = classifyScannerError({ code: "EXPORT_FAILED" }, "en");
  assert.equal(exportErr.code, "EXPORT_FAILED");
  assert.equal(exportErr.retryable, true);
  assert.match(exportErr.whatToDoNext, /Copy Report/i);

  const emptyDetectBn = classifyScannerError({ code: "EMPTY_DETECTIONS" }, "bn");
  assert.equal(emptyDetectBn.code, "EMPTY_DETECTIONS");
  assert.match(emptyDetectBn.whatHappened, /বর্জ্য বস্তু/);
});
