import { MATERIAL_DATABASE, WASTE_CATEGORIES } from "../data/wasteDatabase";
import type { NormalizedBox, WasteCategory } from "../types/eco";
import type {
  SessionGeminiStatus,
  YoloDetectedObject,
  YoloScanSession,
} from "../types/yolo";
import { coerceCategory } from "./ecoLogic";
import { isConfirmedClassifiedObject } from "./hybridFusion";

export const FEEDBACK_REPORTS_STORAGE_KEY = "ecosort_prediction_feedback_v1";
export const SCANNER_EXPERIENCE_MODE_STORAGE_KEY = "ecosort_scanner_mode_v1";
export const MAX_FEEDBACK_REPORTS = 40;

export type ScannerExperienceMode = "beginner" | "advanced";

export type PredictionIssueType =
  | "wrong_category"
  | "wrong_label"
  | "false_positive"
  | "missed_object";

export interface PredictionFeedbackReport {
  id: string;
  createdAtIso: string;
  sessionId: string;
  imageLabel: string;
  objectId: string;
  originalLabel: string;
  predictedCategory: WasteCategory;
  issueType: PredictionIssueType;
  correctedCategory: WasteCategory | null;
  note: string;
  appliedToSession: boolean;
}

export interface ContainedImageRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DetectionCategorySummary {
  category: WasteCategory;
  name: string;
  color: string;
  count: number;
  sharePct: number;
}

export interface DetectionSummaryData {
  totalObjects: number;
  unclassifiedCount: number;
  categories: DetectionCategorySummary[];
  allCategoryCounts: Record<WasteCategory, number>;
  avgConfidencePct: number | null;
  providedConfidenceCount: number;
  uncertainCount: number;
  sourceCounts: {
    fused: number;
    gemini: number;
    onnxLocal: number;
  };
}

export interface SessionCategoryDiffRow {
  category: WasteCategory;
  name: string;
  color: string;
  countA: number;
  countB: number;
  delta: number;
}

export interface ScanComparisonResult {
  totalA: number;
  totalB: number;
  totalDelta: number;
  avgConfidenceA: number | null;
  avgConfidenceB: number | null;
  categoriesDiff: SessionCategoryDiffRow[];
  activeCategoriesDiff: SessionCategoryDiffRow[];
  sharedCategories: WasteCategory[];
  onlyInA: WasteCategory[];
  onlyInB: WasteCategory[];
}

export interface PipelineStatusPresentation {
  state: "idle" | "processing" | "completed" | "local-only" | "unavailable" | "failed";
  headline: string;
  detail: string;
  canRetryGemini: boolean;
  canRetryLocalCv: boolean;
}

/**
 * Resolves the effective canonical category for an object, honoring any applied user correction.
 */
export function getEffectiveObjectCategory(obj: YoloDetectedObject): WasteCategory {
  if (obj.userCorrectedCategory) {
    return obj.userCorrectedCategory;
  }
  return (
    obj.category ??
    obj.analysis?.dashboardCategory ??
    coerceCategory(obj.detectedClass)
  );
}

/**
 * Loads the persisted beginner/advanced scanner UI preference safely.
 */
export function loadScannerExperienceMode(
  storage: Pick<Storage, "getItem"> | null
): ScannerExperienceMode {
  if (!storage) return "beginner";
  try {
    const raw = storage.getItem(SCANNER_EXPERIENCE_MODE_STORAGE_KEY);
    return raw === "advanced" ? "advanced" : "beginner";
  } catch {
    return "beginner";
  }
}

/**
 * Persists the beginner/advanced scanner UI preference safely.
 */
export function saveScannerExperienceMode(
  storage: Pick<Storage, "setItem"> | null,
  mode: ScannerExperienceMode
): ScannerExperienceMode {
  const safeMode: ScannerExperienceMode = mode === "advanced" ? "advanced" : "beginner";
  if (storage) {
    try {
      storage.setItem(SCANNER_EXPERIENCE_MODE_STORAGE_KEY, safeMode);
    } catch {
      // Ignore storage write issues
    }
  }
  return safeMode;
}

/**
 * Formats detection provenance honestly for UI badges and object rows.
 */
export function formatDetectionSourceLabel(
  source: YoloDetectedObject["detectionSource"] | undefined
): string {
  if (source === "fused") return "ONNX + Gemini";
  if (source === "gemini") return "Gemini Vision";
  if (source === "yolo-proposal") return "YOLO Proposal (Unclassified)";
  return "Local ONNX";
}

/**
 * Returns true ONLY when the object carries an actual numeric confidence provided
 * by the AI/CV response (never fabricated).
 */
export function hasProvidedConfidence(
  obj: Pick<YoloDetectedObject, "confidence" | "hasConfidence"> | null | undefined
): boolean {
  if (!obj) return false;
  if (obj.hasConfidence === false) return false;
  if (typeof obj.confidence !== "number" || !Number.isFinite(obj.confidence)) {
    return false;
  }
  if (obj.hasConfidence === true) {
    return obj.confidence >= 0 && obj.confidence <= 1;
  }
  return obj.confidence > 0 && obj.confidence <= 1;
}

/**
 * Formats confidence as a whole percentage string (e.g. "92%"), or null when unavailable.
 */
export function formatConfidencePercent(
  obj: Pick<YoloDetectedObject, "confidence" | "hasConfidence"> | null | undefined
): string | null {
  if (!hasProvidedConfidence(obj) || !obj) return null;
  return `${Math.round(obj.confidence * 100)}%`;
}

/**
 * Validates that a normalized [ymin, xmin, ymax, xmax] coordinate box in 0..1000 space
 * is finite and covers a non-degenerate area.
 */
export function hasValidBoundingBox(box2d: unknown): box2d is NormalizedBox {
  if (!Array.isArray(box2d) || box2d.length !== 4) return false;
  const nums = box2d.map(Number);
  if (nums.some((n) => !Number.isFinite(n))) return false;
  const [ymin, xmin, ymax, xmax] = nums;
  if (ymin < 0 || xmin < 0 || ymax > 1000 || xmax > 1000) return false;
  return xmax - xmin >= 4 && ymax - ymin >= 4;
}

/**
 * Computes exact rendered pixel box {left, top, width, height} of an `object-contain`
 * image inside a container box so bounding-box overlays align across aspect ratios and resizes.
 */
export function computeContainedImageRect(
  containerWidth: number,
  containerHeight: number,
  naturalWidth: number,
  naturalHeight: number
): ContainedImageRect {
  const cw = Math.max(0, Number(containerWidth) || 0);
  const ch = Math.max(0, Number(containerHeight) || 0);
  const nw = Math.max(0, Number(naturalWidth) || 0);
  const nh = Math.max(0, Number(naturalHeight) || 0);

  if (cw <= 0 || ch <= 0) {
    return { left: 0, top: 0, width: 0, height: 0 };
  }
  if (nw <= 0 || nh <= 0) {
    return { left: 0, top: 0, width: cw, height: ch };
  }

  const scale = Math.min(cw / nw, ch / nh);
  const width = nw * scale;
  const height = nh * scale;
  const left = (cw - width) / 2;
  const top = (ch - height) / 2;

  return { left, top, width, height };
}

function emptyCounts(): Record<WasteCategory, number> {
  return {
    Cardboard: 0,
    Metal: 0,
    Plastic: 0,
    Paper: 0,
    Organic: 0,
    Glass: 0,
    Textile: 0,
    Other: 0,
  };
}

/**
 * Computes honest multi-object detection summary metrics from active detections.
 */
export function buildDetectionSummaryData(
  objects: YoloDetectedObject[]
): DetectionSummaryData {
  const counts = emptyCounts();
  let confSum = 0;
  let confCount = 0;
  let uncertainCount = 0;
  let unclassifiedCount = 0;
  let confirmedTotal = 0;
  let fused = 0;
  let gemini = 0;
  let onnxLocal = 0;

  for (const obj of objects) {
    if (!isConfirmedClassifiedObject(obj)) {
      unclassifiedCount += 1;
      onnxLocal += 1;
      continue;
    }

    confirmedTotal += 1;
    const cat = getEffectiveObjectCategory(obj);
    counts[cat] += 1;

    if (hasProvidedConfidence(obj)) {
      confSum += obj.confidence;
      confCount += 1;
    }

    if (obj.isLowConfidence || obj.analysis?.isUncertain) {
      uncertainCount += 1;
    }

    if (obj.detectionSource === "fused") fused += 1;
    else if (obj.detectionSource === "gemini") gemini += 1;
    else onnxLocal += 1;
  }

  const totalObjects = confirmedTotal;
  const categories: DetectionCategorySummary[] = WASTE_CATEGORIES
    .map((category) => {
      const count = counts[category];
      const guide = MATERIAL_DATABASE[category];
      return {
        category,
        name: guide.name,
        color: guide.color,
        count,
        sharePct: totalObjects > 0 ? Math.round((count / totalObjects) * 100) : 0,
      };
    })
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count);

  return {
    totalObjects,
    unclassifiedCount,
    categories,
    allCategoryCounts: counts,
    avgConfidencePct: confCount > 0 ? Math.round((confSum / confCount) * 100) : null,
    providedConfidenceCount: confCount,
    uncertainCount,
    sourceCounts: { fused, gemini, onnxLocal },
  };
}

/**
 * Resolves per-category counts for a saved session even if categoryCounts was absent.
 */
export function getSessionCategoryCounts(
  session: YoloScanSession
): Record<WasteCategory, number> {
  if (session.categoryCounts) {
    const normalized = emptyCounts();
    for (const cat of WASTE_CATEGORIES) {
      normalized[cat] = Number(session.categoryCounts[cat] ?? 0);
    }
    return normalized;
  }
  return buildDetectionSummaryData(session.objects).allCategoryCounts;
}

/**
 * Filters saved scan history by free-text query and optional WasteCategory filter.
 */
export function filterSavedSessions(
  sessions: YoloScanSession[],
  filter: { query?: string; category?: WasteCategory | "All" }
): YoloScanSession[] {
  const q = (filter.query ?? "").trim().toLowerCase();
  const targetCat = filter.category && filter.category !== "All" ? filter.category : null;

  return sessions.filter((session) => {
    if (targetCat) {
      const counts = getSessionCategoryCounts(session);
      const hasCategory =
        counts[targetCat] > 0 ||
        session.objects.some((obj) => getEffectiveObjectCategory(obj) === targetCat);
      if (!hasCategory) return false;
    }

    if (!q) return true;

    if (session.imageLabel.toLowerCase().includes(q)) return true;
    if (session.scannedAtLabel.toLowerCase().includes(q)) return true;
    if (session.sceneSummary?.toLowerCase().includes(q)) return true;

    return session.objects.some((obj) => {
      const effectiveCat = getEffectiveObjectCategory(obj);
      return (
        obj.displayLabel.toLowerCase().includes(q) ||
        obj.detectedClass.toLowerCase().includes(q) ||
        effectiveCat.toLowerCase().includes(q) ||
        Boolean(obj.analysis?.refinedTitle?.toLowerCase().includes(q)) ||
        Boolean(obj.analysis?.materialType?.toLowerCase().includes(q))
      );
    });
  });
}

/**
 * Produces an analytical side-by-side comparison of two saved scan sessions.
 */
export function compareScanSessions(
  sessionA: YoloScanSession,
  sessionB: YoloScanSession
): ScanComparisonResult {
  const countsA = getSessionCategoryCounts(sessionA);
  const countsB = getSessionCategoryCounts(sessionB);
  const summaryA = buildDetectionSummaryData(sessionA.objects);
  const summaryB = buildDetectionSummaryData(sessionB.objects);

  const categoriesDiff: SessionCategoryDiffRow[] = WASTE_CATEGORIES.map((category) => {
    const guide = MATERIAL_DATABASE[category];
    const countA = countsA[category];
    const countB = countsB[category];
    return {
      category,
      name: guide.name,
      color: guide.color,
      countA,
      countB,
      delta: countB - countA,
    };
  });

  const activeCategoriesDiff = categoriesDiff.filter(
    (row) => row.countA > 0 || row.countB > 0
  );

  const sharedCategories: WasteCategory[] = [];
  const onlyInA: WasteCategory[] = [];
  const onlyInB: WasteCategory[] = [];

  for (const row of activeCategoriesDiff) {
    if (row.countA > 0 && row.countB > 0) {
      sharedCategories.push(row.category);
    } else if (row.countA > 0) {
      onlyInA.push(row.category);
    } else if (row.countB > 0) {
      onlyInB.push(row.category);
    }
  }

  return {
    totalA: sessionA.totalObjects,
    totalB: sessionB.totalObjects,
    totalDelta: sessionB.totalObjects - sessionA.totalObjects,
    avgConfidenceA: summaryA.avgConfidencePct,
    avgConfidenceB: summaryB.avgConfidencePct,
    categoriesDiff,
    activeCategoriesDiff,
    sharedCategories,
    onlyInA,
    onlyInB,
  };
}

/**
 * Applies a user correction to a specific object within a scan session immutably
 * and recalculates canonical categoryCounts.
 */
export function applyCorrectionToSession(
  session: YoloScanSession,
  params: {
    objectId: string;
    correctedCategory: WasteCategory;
    note?: string;
  }
): YoloScanSession {
  const guide = MATERIAL_DATABASE[params.correctedCategory];
  let modified = false;

  const nextObjects = session.objects.map((obj) => {
    if (obj.objectId !== params.objectId) return obj;
    modified = true;
    return {
      ...obj,
      category: params.correctedCategory,
      detectedClass: guide.name,
      accentColor: guide.color,
      userCorrectedCategory: params.correctedCategory,
      userCorrectionNote: params.note?.trim() || undefined,
      analysis: obj.analysis
        ? {
            ...obj.analysis,
            dashboardCategory: params.correctedCategory,
          }
        : obj.analysis,
    };
  });

  if (!modified) return session;

  const summary = buildDetectionSummaryData(nextObjects);
  const correctionsCount = nextObjects.filter((o) => Boolean(o.userCorrectedCategory)).length;

  return {
    ...session,
    objects: nextObjects,
    categoryCounts: summary.allCategoryCounts,
    userCorrectionsCount: correctionsCount,
  };
}

/**
 * Loads persisted prediction feedback reports safely from localStorage.
 */
export function loadFeedbackReports(
  storage: Pick<Storage, "getItem"> | null
): PredictionFeedbackReport[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(FEEDBACK_REPORTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is PredictionFeedbackReport =>
          Boolean(
            item &&
              typeof item === "object" &&
              typeof item.id === "string" &&
              typeof item.sessionId === "string" &&
              typeof item.objectId === "string"
          )
      )
      .slice(0, MAX_FEEDBACK_REPORTS);
  } catch {
    return [];
  }
}

export function saveFeedbackReport(
  storage: Pick<Storage, "getItem" | "setItem"> | null,
  report: PredictionFeedbackReport
): PredictionFeedbackReport[] {
  const existing = loadFeedbackReports(storage).filter((r) => r.id !== report.id);
  const next = [report, ...existing].slice(0, MAX_FEEDBACK_REPORTS);
  if (storage) {
    try {
      storage.setItem(FEEDBACK_REPORTS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota issues on feedback log
    }
  }
  return next;
}

export function deleteFeedbackReport(
  storage: Pick<Storage, "getItem" | "setItem"> | null,
  reportId: string
): PredictionFeedbackReport[] {
  const next = loadFeedbackReports(storage).filter((r) => r.id !== reportId);
  if (storage) {
    try {
      storage.setItem(FEEDBACK_REPORTS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage write errors
    }
  }
  return next;
}

/**
 * Builds a structured exportable JSON scan report omitting any binary data URLs.
 */
export function buildScanReportPayload(
  session: YoloScanSession,
  feedbackReports: PredictionFeedbackReport[] = []
) {
  const summary = buildDetectionSummaryData(session.objects);
  const sessionFeedback = feedbackReports.filter((r) => r.sessionId === session.id);

  return {
    reportVersion: "1.0",
    exportedAtIso: new Date().toISOString(),
    scan: {
      id: session.id,
      imageLabel: session.imageLabel,
      scannedAtIso: session.scannedAtIso,
      scannedAtLabel: session.scannedAtLabel,
      dimensions: {
        width: session.imageWidth,
        height: session.imageHeight,
      },
      aiStatus: session.geminiStatus,
      modelUsed: session.modelUsed ?? null,
      aiError: session.geminiError ?? null,
      sceneSummary: session.sceneSummary ?? null,
      totalObjects: summary.totalObjects,
      averageConfidencePct: summary.avgConfidencePct,
      categoryCounts: summary.allCategoryCounts,
    },
    objects: session.objects.map((obj) => {
      const cat = getEffectiveObjectCategory(obj);
      const confidencePct = hasProvidedConfidence(obj)
        ? Math.round(obj.confidence * 100)
        : null;
      return {
        objectId: obj.objectId,
        index: obj.index,
        label: obj.analysis?.refinedTitle || obj.displayLabel,
        category: cat,
        userCorrectedCategory: obj.userCorrectedCategory ?? null,
        userCorrectionNote: obj.userCorrectionNote ?? null,
        detectionSource: obj.detectionSource ?? "onnx-local",
        confidencePct,
        box2d: obj.box2d,
        conditionNotes: obj.conditionNotes ?? null,
        materialType: obj.analysis?.materialType ?? null,
        disposalInstructions: obj.analysis?.disposalInstructions ?? null,
        preparationSteps: obj.analysis?.preparationSteps ?? [],
        canBeRecycled: obj.analysis?.canBeRecycled ?? null,
        hazardousWarning: obj.analysis?.hazardousWarning || null,
      };
    }),
    predictionFeedback: sessionFeedback,
  };
}

/**
 * Formats a clean human-readable plain-text report for download or clipboard copy.
 */
export function formatScanReportText(
  session: YoloScanSession,
  feedbackReports: PredictionFeedbackReport[] = []
): string {
  const payload = buildScanReportPayload(session, feedbackReports);
  const lines: string[] = [
    "EVO — MULTI-OBJECT SCAN REPORT",
    "==============================",
    `Image: ${payload.scan.imageLabel}`,
    `Scanned: ${payload.scan.scannedAtLabel} (${payload.scan.scannedAtIso})`,
    `Dimensions: ${payload.scan.dimensions.width} × ${payload.scan.dimensions.height}px`,
    `AI Status: ${payload.scan.aiStatus}${payload.scan.modelUsed ? ` (${payload.scan.modelUsed})` : ""}`,
    `Total Objects Detected: ${payload.scan.totalObjects}`,
  ];

  if (payload.scan.averageConfidencePct !== null) {
    lines.push(`Average Confidence: ${payload.scan.averageConfidencePct}%`);
  }

  if (payload.scan.sceneSummary) {
    lines.push("", "Scene Summary:", payload.scan.sceneSummary);
  }

  const activeCategories = WASTE_CATEGORIES.filter(
    (cat) => payload.scan.categoryCounts[cat] > 0
  );
  if (activeCategories.length > 0) {
    lines.push("", "Category Breakdown:");
    for (const cat of activeCategories) {
      lines.push(`- ${MATERIAL_DATABASE[cat].name}: ${payload.scan.categoryCounts[cat]}`);
    }
  }

  lines.push("", "Detected Objects:");
  if (payload.objects.length === 0) {
    lines.push("- No waste objects detected in this image.");
  } else {
    for (const obj of payload.objects) {
      const confPart = obj.confidencePct !== null ? ` · ${obj.confidencePct}% confidence` : "";
      const correctedPart = obj.userCorrectedCategory
        ? ` [User corrected to ${obj.userCorrectedCategory}]`
        : "";
      lines.push(
        `${String(obj.index).padStart(2, "0")}. ${obj.label} (${obj.category}${confPart})${correctedPart}`
      );
      if (obj.materialType) lines.push(`    Material: ${obj.materialType}`);
      if (obj.disposalInstructions) lines.push(`    Disposal: ${obj.disposalInstructions}`);
      if (obj.hazardousWarning) lines.push(`    Warning: ${obj.hazardousWarning}`);
    }
  }

  if (payload.predictionFeedback.length > 0) {
    lines.push("", "User Prediction Feedback:");
    for (const fb of payload.predictionFeedback) {
      lines.push(
        `- ${fb.objectId} (${fb.originalLabel}): ${fb.issueType}${
          fb.correctedCategory ? ` -> ${fb.correctedCategory}` : ""
        }${fb.note ? ` | "${fb.note}"` : ""}`
      );
    }
  }

  return lines.join("\n");
}

/**
 * Classifies the AI pipeline into transparent user-facing states covering
 * processing, completed, local-only fallback, unconfigured/unavailable, and error.
 */
export function classifyAiPipelineStatus(params: {
  onnxStatus: "idle" | "loading" | "ready" | "error";
  geminiStatus: SessionGeminiStatus;
  geminiError: string | null;
  aiConfigured: boolean | null;
  objectCount: number;
  modelUsed?: string;
}): PipelineStatusPresentation {
  const { onnxStatus, geminiStatus, geminiError, aiConfigured, objectCount, modelUsed } = params;

  if (onnxStatus === "loading") {
    return {
      state: "processing",
      headline: "Running local YOLO localization & Sobel edge workers…",
      detail: "Locating candidate regions off-main-thread before Gemini Vision classification.",
      canRetryGemini: false,
      canRetryLocalCv: false,
    };
  }

  if (geminiStatus === "analyzing") {
    return {
      state: "processing",
      headline: "Classifying waste items with Gemini Vision…",
      detail: "Local YOLO proposals are ready while Gemini identifies materials and disposal guidance.",
      canRetryGemini: false,
      canRetryLocalCv: false,
    };
  }

  const errLower = (geminiError ?? "").toLowerCase();
  const isUnavailableError =
    aiConfigured === false ||
    errLower.includes("not configured") ||
    errLower.includes("settings > secrets") ||
    errLower.includes("unavailable") ||
    errLower.includes("rate limit") ||
    errLower.includes("quota");

  if (geminiStatus === "error") {
    if (isUnavailableError) {
      return {
        state: objectCount > 0 ? "local-only" : "unavailable",
        headline:
          aiConfigured === false || errLower.includes("not configured")
            ? "Gemini Vision not configured — Provisional localization only"
            : "Partially completed — AI classification unavailable",
        detail:
          geminiError ||
          "Local YOLO region proposals remain visible as unclassified boxes. Retry to classify.",
        canRetryGemini: true,
        canRetryLocalCv: true,
      };
    }

    return {
      state: "failed",
      headline:
        objectCount > 0
          ? "Partially completed — AI classification failed"
          : "Cloud AI analysis failed",
      detail:
        geminiError ||
        "The server analysis request could not be completed. Retry below to classify this image.",
      canRetryGemini: true,
      canRetryLocalCv: true,
    };
  }

  if (geminiStatus === "complete") {
    return {
      state: "completed",
      headline:
        objectCount === 0
          ? "Scan complete — No waste objects detected"
          : `Scan complete — ${objectCount} waste ${objectCount === 1 ? "object" : "objects"} detected`,
      detail: modelUsed
        ? `YOLO Worker + ${modelUsed} fusion complete.`
        : "YOLO Worker + Gemini Vision multi-object fusion complete.",
      canRetryGemini: true,
      canRetryLocalCv: true,
    };
  }

  return {
    state: "idle",
    headline: "Ready to scan",
    detail: "Upload a waste photo, capture with your camera, or choose a studio sample.",
    canRetryGemini: false,
    canRetryLocalCv: false,
  };
}

/**
 * Verifies in the browser that a blob/object/asset URL decodes into a real image
 * with valid non-zero natural dimensions before mounting into the CV viewport.
 */
export async function verifyImageDecodable(
  imageUrl: string,
  timeoutMs = 5000
): Promise<
  | { ok: true; width: number; height: number }
  | { ok: false; error: string }
> {
  if (typeof Image === "undefined") {
    return { ok: true, width: 1, height: 1 };
  }

  return new Promise((resolve) => {
    let settled = false;
    const img = new Image();

    const finish = (
      result:
        | { ok: true; width: number; height: number }
        | { ok: false; error: string }
    ) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(result);
    };

    const timer = window.setTimeout(() => {
      finish({
        ok: false,
        error: "Image decoding timed out. Please choose a valid JPG, PNG, or WEBP photo.",
      });
    }, timeoutMs);

    img.onload = () => {
      const width = img.naturalWidth || 0;
      const height = img.naturalHeight || 0;
      if (width < 2 || height < 2) {
        finish({
          ok: false,
          error: "This image appears empty or corrupted. Please try a different photo.",
        });
        return;
      }
      finish({ ok: true, width, height });
    };

    img.onerror = () => {
      finish({
        ok: false,
        error:
          "Could not decode this image file. It may be corrupted or an unsupported binary disguised with an image extension.",
      });
    };

    img.src = imageUrl;
  });
}
