import { MATERIAL_DATABASE, WASTE_CATEGORIES } from "../data/wasteDatabase";
import type { WasteCategory } from "../types/eco";
import type { YoloScanSession } from "../types/yolo";
import type { YoloLocalizationResult } from "../services/yolo";
import type { SobelGradientMap } from "./sobelEdgeDetector";
import {
  createEmptyCategoryCounts,
  isConfirmedClassifiedObject,
} from "./hybridFusion";
import { getEffectiveObjectCategory } from "./scannerExperience";

export const MAX_BATCH_IMAGES = 6;
export const BATCH_SCAN_CONCURRENCY = MAX_BATCH_IMAGES;
export const MAX_BATCH_FILE_BYTES = 10 * 1024 * 1024;
export const ALLOWED_BATCH_MIME_TYPES: ReadonlySet<string> = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

const ALLOWED_EXTENSION_PATTERN = /\.(jpe?g|png|webp)$/i;

export type BatchItemStatus =
  | "waiting"
  | "scanning"
  | "retrying"
  | "completed"
  | "partial"
  | "failed";

export interface BatchImageItem {
  id: string;
  file?: File;
  blob?: Blob;
  filename: string;
  label: string;
  previewUrl: string;
  isObjectUrl: boolean;
  status: BatchItemStatus;
  stageLabel?: string;
  error?: string | null;
  errorCode?: string | null;
  provisionalCount?: number;
  session: YoloScanSession | null;
  yoloResult: YoloLocalizationResult | null;
  sobelMap: SobelGradientMap | null;
  startedAt?: number;
  completedAt?: number;
}

export interface FileLike {
  name: string;
  type: string;
  size: number;
}

export interface RejectedFileEntry {
  filename: string;
  reason: string;
}

export interface BatchValidationOutcome<T extends FileLike = FileLike> {
  accepted: T[];
  rejected: RejectedFileEntry[];
  limitExceeded: boolean;
  limitMessage: string | null;
}

export interface BatchProgressSummary {
  total: number;
  waiting: number;
  scanning: number;
  retrying: number;
  completed: number;
  partial: number;
  failed: number;
  finished: number;
  isRunning: boolean;
  percentComplete: number;
}

export interface PerImageBatchSummary {
  id: string;
  index: number;
  label: string;
  status: BatchItemStatus;
  objectCount: number;
  provisionalCount: number;
  categories: WasteCategory[];
  error?: string | null;
}

export interface CombinedBatchSummaryReport {
  generatedAtIso: string;
  totalImagesSubmitted: number;
  successfulScans: number;
  partialScans: number;
  failedScans: number;
  pendingScans: number;
  totalDetectedObjects: number;
  categoryCounts: Record<WasteCategory, number>;
  categoryPercentages: Record<WasteCategory, number>;
  perImageCounts: PerImageBatchSummary[];
  overallSummaryText: string;
}

/**
 * Returns true if the batch item is actively running (initial scan or retry).
 */
export function isBatchItemActive(status: BatchItemStatus): boolean {
  return status === "scanning" || status === "retrying";
}

/**
 * Returns true if the batch item can be retried individually by the user.
 */
export function isBatchItemRetryable(status: BatchItemStatus): boolean {
  return status === "failed" || status === "partial";
}

/**
 * Validates a single file for supported image formats (JPG, JPEG, PNG, WEBP) and size limit.
 */
export function validateSingleBatchFile(file: FileLike): {
  valid: boolean;
  reason: string | null;
} {
  if (!file || typeof file.size !== "number") {
    return { valid: false, reason: "Invalid file object." };
  }
  if (file.size <= 0) {
    return {
      valid: false,
      reason: `"${file.name || "File"}" is empty (0 bytes).`,
    };
  }
  if (file.size > MAX_BATCH_FILE_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      reason: `"${file.name || "File"}" is ${mb} MB (maximum allowed is 10 MB).`,
    };
  }
  const mime = (file.type || "").toLowerCase().trim();
  const hasAllowedMime = mime ? ALLOWED_BATCH_MIME_TYPES.has(mime) : false;
  const hasAllowedExt = ALLOWED_EXTENSION_PATTERN.test(file.name || "");

  if (!hasAllowedMime && !hasAllowedExt) {
    return {
      valid: false,
      reason: `"${file.name || "File"}" is not a supported image format. Please use JPG, JPEG, PNG, or WEBP.`,
    };
  }
  // If browser provided an explicit non-image MIME type (e.g. text/plain renamed to .jpg), reject it
  if (mime && !hasAllowedMime) {
    return {
      valid: false,
      reason: `"${file.name || "File"}" has unsupported type (${mime}). Use JPG, JPEG, PNG, or WEBP.`,
    };
  }
  return { valid: true, reason: null };
}

/**
 * Validates a batch of incoming files against format/size rules and the strict
 * maximum of 6 images per batch (`MAX_BATCH_IMAGES`).
 */
export function validateBatchFileSelection<T extends FileLike>(
  incomingFiles: readonly T[],
  currentCount: number,
  maxImages = MAX_BATCH_IMAGES
): BatchValidationOutcome<T> {
  const safeCurrent = Math.max(0, Math.floor(currentCount));
  const remainingSlots = Math.max(0, maxImages - safeCurrent);
  const accepted: T[] = [];
  const rejected: RejectedFileEntry[] = [];
  let overflowCount = 0;

  for (const file of incomingFiles) {
    const check = validateSingleBatchFile(file);
    if (!check.valid) {
      rejected.push({
        filename: file.name || "Unnamed file",
        reason: check.reason || "Unsupported image file.",
      });
      continue;
    }

    if (accepted.length >= remainingSlots) {
      overflowCount += 1;
      rejected.push({
        filename: file.name || "Unnamed file",
        reason: `Batch limit of ${maxImages} images reached.`,
      });
      continue;
    }

    accepted.push(file);
  }

  const limitExceeded = overflowCount > 0;
  const limitMessage = limitExceeded
    ? remainingSlots === 0
      ? `Maximum of ${maxImages} images per batch already selected. Remove or replace an image to add another.`
      : `Maximum of ${maxImages} images per batch allowed. Added ${accepted.length} image${
          accepted.length === 1 ? "" : "s"
        } and skipped ${overflowCount} extra file${overflowCount === 1 ? "" : "s"}.`
    : null;

  return {
    accepted,
    rejected,
    limitExceeded,
    limitMessage,
  };
}

/**
 * Computes real-time overall batch progress strictly from actual per-image statuses.
 */
export function computeBatchProgress(
  items: ReadonlyArray<Pick<BatchImageItem, "status">>
): BatchProgressSummary {
  const total = items.length;
  let waiting = 0;
  let scanning = 0;
  let retrying = 0;
  let completed = 0;
  let partial = 0;
  let failed = 0;

  for (const item of items) {
    if (item.status === "waiting") waiting += 1;
    else if (item.status === "scanning") scanning += 1;
    else if (item.status === "retrying") {
      retrying += 1;
      scanning += 1;
    } else if (item.status === "completed") completed += 1;
    else if (item.status === "partial") partial += 1;
    else if (item.status === "failed") failed += 1;
  }

  const finished = completed + partial + failed;
  const percentComplete = total > 0 ? Math.round((finished / total) * 100) : 0;

  return {
    total,
    waiting,
    scanning,
    retrying,
    completed,
    partial,
    failed,
    finished,
    isRunning: scanning > 0,
    percentComplete,
  };
}

/**
 * Dynamically aggregates ONLY confirmed, fully completed batch image results into
 * one Combined Batch Summary Report with zero double-counting:
 * - Failed, waiting, scanning, retrying, and partially-completed (unclassified)
 *   images NEVER contribute provisional detections to confirmed category totals
 *   or `successfulScans`.
 */
export function buildCombinedBatchReport(
  items: ReadonlyArray<
    Pick<BatchImageItem, "id" | "label" | "status" | "session" | "error"> & {
      provisionalCount?: number;
    }
  >
): CombinedBatchSummaryReport {
  const categoryCounts = createEmptyCategoryCounts();
  let successfulScans = 0;
  let partialScans = 0;
  let failedScans = 0;
  let pendingScans = 0;
  let totalDetectedObjects = 0;

  const perImageCounts: PerImageBatchSummary[] = items.map((item, idx) => {
    if (item.status === "failed") {
      failedScans += 1;
      return {
        id: item.id,
        index: idx + 1,
        label: item.label,
        status: item.status,
        objectCount: 0,
        provisionalCount: 0,
        categories: [],
        error: item.error ?? "Scan failed.",
      };
    }

    if (item.status === "partial") {
      partialScans += 1;
      const provisionalCount =
        typeof item.provisionalCount === "number"
          ? item.provisionalCount
          : (item.session?.objects ?? []).filter((o) => !isConfirmedClassifiedObject(o))
              .length;
      return {
        id: item.id,
        index: idx + 1,
        label: item.label,
        status: item.status,
        objectCount: 0,
        provisionalCount,
        categories: [],
        error: item.error ?? "AI classification did not complete.",
      };
    }

    if (item.status !== "completed" || !item.session) {
      pendingScans += 1;
      return {
        id: item.id,
        index: idx + 1,
        label: item.label,
        status: item.status,
        objectCount: 0,
        provisionalCount: 0,
        categories: [],
        error: null,
      };
    }

    successfulScans += 1;
    const confirmedObjects = (item.session.objects ?? []).filter((obj) =>
      isConfirmedClassifiedObject(obj)
    );
    const imageCategories = new Set<WasteCategory>();

    for (const obj of confirmedObjects) {
      const cat = getEffectiveObjectCategory(obj);
      categoryCounts[cat] += 1;
      totalDetectedObjects += 1;
      imageCategories.add(cat);
    }

    return {
      id: item.id,
      index: idx + 1,
      label: item.label,
      status: item.status,
      objectCount: confirmedObjects.length,
      provisionalCount: 0,
      categories: Array.from(imageCategories),
      error: null,
    };
  });

  const categoryPercentages = createEmptyCategoryCounts();
  for (const cat of WASTE_CATEGORIES) {
    categoryPercentages[cat] =
      totalDetectedObjects > 0
        ? Math.round((categoryCounts[cat] / totalDetectedObjects) * 100)
        : 0;
  }

  const activeCategories = WASTE_CATEGORIES.filter((cat) => categoryCounts[cat] > 0)
    .sort((a, b) => categoryCounts[b] - categoryCounts[a]);

  const topSummary =
    activeCategories.length > 0
      ? activeCategories
          .slice(0, 3)
          .map((cat) => `${MATERIAL_DATABASE[cat].name} (${categoryCounts[cat]})`)
          .join(", ")
      : "none";

  const incompleteParts: string[] = [];
  if (partialScans > 0) {
    incompleteParts.push(`${partialScans} partially completed`);
  }
  if (failedScans > 0) {
    incompleteParts.push(`${failedScans} failed`);
  }
  const incompleteSuffix =
    incompleteParts.length > 0 ? ` (${incompleteParts.join(", ")})` : "";

  const overallSummaryText =
    successfulScans === 0
      ? partialScans > 0 || failedScans > 0
        ? `0 of ${items.length} batch images completed classification${incompleteSuffix}. Retry incomplete images to generate confirmed totals.`
        : `Waiting for batch scans to finish (${items.length} image${items.length === 1 ? "" : "s"} queued).`
      : totalDetectedObjects === 0
        ? `Scanned ${successfulScans} of ${items.length} images successfully${incompleteSuffix} with 0 waste items detected.`
        : `Scanned ${successfulScans} of ${items.length} images${incompleteSuffix}: detected ${totalDetectedObjects} confirmed waste ${
            totalDetectedObjects === 1 ? "object" : "objects"
          } across ${activeCategories.length} waste ${
            activeCategories.length === 1 ? "category" : "categories"
          } — top streams: ${topSummary}.`;

  return {
    generatedAtIso: new Date().toISOString(),
    totalImagesSubmitted: items.length,
    successfulScans,
    partialScans,
    failedScans,
    pendingScans,
    totalDetectedObjects,
    categoryCounts,
    categoryPercentages,
    perImageCounts,
    overallSummaryText,
  };
}

/**
 * Formats a Combined Batch Summary Report into a clean, readable plain-text audit file.
 */
export function formatCombinedBatchReportText(
  report: CombinedBatchSummaryReport
): string {
  const lines: string[] = [
    "EVO — COMBINED BATCH WASTE REPORT",
    `Generated: ${report.generatedAtIso}`,
    "============================================================",
    `Images Submitted    : ${report.totalImagesSubmitted}`,
    `Successful Scans    : ${report.successfulScans}`,
    `Partially Completed : ${report.partialScans}`,
    `Failed Scans        : ${report.failedScans}`,
    `Confirmed Objects   : ${report.totalDetectedObjects}`,
    "",
    "OVERALL SUMMARY",
    report.overallSummaryText,
    "",
    "COMBINED 8-CATEGORY DISTRIBUTION",
  ];

  for (const cat of WASTE_CATEGORIES) {
    const label = MATERIAL_DATABASE[cat].name.padEnd(11, " ");
    const count = report.categoryCounts[cat];
    const pct = report.categoryPercentages[cat];
    lines.push(`- ${label}: ${count} (${pct}%)`);
  }

  lines.push("", "PER-IMAGE BREAKDOWN");
  for (const entry of report.perImageCounts) {
    const cats =
      entry.categories.length > 0
        ? entry.categories.map((c) => MATERIAL_DATABASE[c].name).join(", ")
        : "None";
    if (entry.status === "failed") {
      lines.push(
        `[${entry.index}] ${entry.label} — FAILED (${entry.error || "Error"})`
      );
    } else if (entry.status === "partial") {
      lines.push(
        `[${entry.index}] ${entry.label} — PARTIALLY COMPLETED (${entry.provisionalCount} unclassified region${
          entry.provisionalCount === 1 ? "" : "s"
        }; ${entry.error || "AI classification did not complete"})`
      );
    } else if (entry.status === "completed") {
      lines.push(
        `[${entry.index}] ${entry.label} — ${entry.objectCount} object${
          entry.objectCount === 1 ? "" : "s"
        } (${cats})`
      );
    } else {
      lines.push(`[${entry.index}] ${entry.label} — ${entry.status.toUpperCase()}`);
    }
  }

  return lines.join("\n");
}

/**
 * Controlled concurrent worker pool using PromiseSettledResult semantics:
 * - Launches up to `concurrency` workers simultaneously.
 * - A failure in one item NEVER interrupts or aborts any other item.
 * - Preserves deterministic input-order results.
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<PromiseSettledResult<R>[]> {
  const count = items.length;
  if (count === 0) return [];
  const limit = Math.max(1, Math.min(count, Math.floor(concurrency)));
  const results: PromiseSettledResult<R>[] = new Array(count);
  let nextIndex = 0;

  const runWorker = async () => {
    while (nextIndex < count) {
      const currentIdx = nextIndex;
      nextIndex += 1;
      try {
        const value = await worker(items[currentIdx], currentIdx);
        results[currentIdx] = { status: "fulfilled", value };
      } catch (reason) {
        results[currentIdx] = { status: "rejected", reason };
      }
    }
  };

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}

export interface BatchDispatchBarrier {
  markDispatched: () => void;
  wait: Promise<void>;
  release: () => void;
}

/**
 * Legacy helper retained for unit-test compatibility only.
 * Phase 3 active scanning runs independent per-image pipelines without any dispatch barrier.
 */
export function createBatchDispatchBarrier(
  expectedCount: number,
  timeoutMs = 1500
): BatchDispatchBarrier {
  const target = Math.max(0, Math.floor(expectedCount));
  if (target <= 1) {
    return {
      markDispatched: () => {},
      wait: Promise.resolve(),
      release: () => {},
    };
  }

  let dispatched = 0;
  let settled = false;
  let resolveWait!: () => void;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const finish = () => {
    if (settled) return;
    settled = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    resolveWait();
  };

  const wait = new Promise<void>((resolve) => {
    resolveWait = resolve;
  });

  if (timeoutMs > 0) {
    timer = setTimeout(finish, timeoutMs);
  }

  return {
    markDispatched: () => {
      if (settled) return;
      dispatched += 1;
      if (dispatched >= target) {
        finish();
      }
    },
    wait,
    release: finish,
  };
}
