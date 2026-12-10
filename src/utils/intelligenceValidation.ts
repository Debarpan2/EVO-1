import {
  EVO_ANNOTATION_FORMAT,
  TRAINING_CONSENT_VERSION,
  type AdminReviewDecision,
  type AdminReviewRpcInput,
  type AiEvaluationRunRecord,
  type AiModelVersionRecord,
  type AiTrainingExampleRecord,
  type EvoYoloClassEntry,
  type FeedbackSourceComponent,
  type NormalizedXywhBox,
  type PromotionEligibilityResult,
  type ScanFeedbackInsertPayload,
  type ScanFeedbackType,
  type TrainingDatasetSplit,
  type UltralyticsExportBundle,
  type UltralyticsExportFile,
  type VerifiedDatasetSummary,
  type YoloTrainingAnnotation,
} from "../types/intelligence";
import type { NormalizedBox, WasteCategory } from "../types/eco";

/**
 * Actual active YOLO ONNX class table from public/waste_yolo_v2_best.onnx
 * (verified against src/utils/dualYoloEnsemble.ts: WASTE_YOLO_V2_CLASS_MAP).
 * Never invent class IDs — keep 1:1 parity with the active model weights.
 */
export const EVO_YOLO_CLASS_CATALOG: readonly EvoYoloClassEntry[] = [
  { class_id: 0, class_name: "Cardboard", dashboardCategory: "Cardboard" },
  { class_id: 1, class_name: "Food Organics", dashboardCategory: "Organic" },
  { class_id: 2, class_name: "Glass", dashboardCategory: "Glass" },
  { class_id: 3, class_name: "Metal", dashboardCategory: "Metal" },
  { class_id: 4, class_name: "Miscellaneous Waste", dashboardCategory: "Other" },
  { class_id: 5, class_name: "Paper", dashboardCategory: "Paper" },
  { class_id: 6, class_name: "Plastic", dashboardCategory: "Plastic" },
  { class_id: 7, class_name: "Textile", dashboardCategory: "Textile" },
  { class_id: 8, class_name: "Vegetation", dashboardCategory: "Organic" },
] as const;

export const ALLOWED_FEEDBACK_TYPES: readonly ScanFeedbackType[] = [
  "wrong_category",
  "wrong_bbox",
  "missed_object",
  "false_positive",
  "wrong_disposal_guidance",
] as const;

export const ALLOWED_SOURCE_COMPONENTS: readonly FeedbackSourceComponent[] = [
  "yolo_detector",
  "gemini_analysis",
  "disposal_guide",
  "other",
] as const;

export const ACTIVE_YOLO_MODEL_VERSION = "waste_yolo_v2_onnx_256" as const;

/**
 * Minimum normalized dimension (0.5% of image width/height) to reject degenerate boxes.
 */
const MIN_NORM_DIM = 0.005;

function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/**
 * Clamps and validates a confidence score into [0, 1].
 * Accepts either [0, 1] or percentage [0, 100] and normalizes to [0, 1].
 */
export function normalizeConfidenceScore(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < 0) return null;
  if (value <= 1) return round6(value);
  if (value <= 100) return round6(value / 100);
  return null;
}

/**
 * Converts EVO's internal [ymin, xmin, ymax, xmax] (0..1000 scale) into
 * evo-normalized-xywh-v1 ({ x_center, y_center, width, height } in [0, 1]).
 */
export function box2dToNormalizedXywh(box2d: NormalizedBox): NormalizedXywhBox | null {
  if (!Array.isArray(box2d) || box2d.length !== 4) return null;
  const [rawYmin, rawXmin, rawYmax, rawXmax] = box2d;
  if (
    !Number.isFinite(rawYmin) ||
    !Number.isFinite(rawXmin) ||
    !Number.isFinite(rawYmax) ||
    !Number.isFinite(rawXmax)
  ) {
    return null;
  }

  // Handle both 0..1000 and 0..1 inputs cleanly
  const scale =
    Math.max(Math.abs(rawYmin), Math.abs(rawXmin), Math.abs(rawYmax), Math.abs(rawXmax)) <= 1.001
      ? 1
      : 1000;

  const ymin = Math.max(0, Math.min(1, Math.min(rawYmin, rawYmax) / scale));
  const ymax = Math.max(0, Math.min(1, Math.max(rawYmin, rawYmax) / scale));
  const xmin = Math.max(0, Math.min(1, Math.min(rawXmin, rawXmax) / scale));
  const xmax = Math.max(0, Math.min(1, Math.max(rawXmin, rawXmax) / scale));

  const width = round6(xmax - xmin);
  const height = round6(ymax - ymin);
  if (width < MIN_NORM_DIM || height < MIN_NORM_DIM) return null;

  return {
    x_center: round6(xmin + width / 2),
    y_center: round6(ymin + height / 2),
    width,
    height,
  };
}

/**
 * Converts evo-normalized-xywh-v1 ({ x_center, y_center, width, height } in [0, 1])
 * back to EVO's [ymin, xmin, ymax, xmax] (0..1000 scale) for canvas rendering.
 */
export function normalizedXywhToBox2d(box: NormalizedXywhBox): NormalizedBox {
  const xmin = Math.max(0, Math.min(1, box.x_center - box.width / 2));
  const xmax = Math.max(0, Math.min(1, box.x_center + box.width / 2));
  const ymin = Math.max(0, Math.min(1, box.y_center - box.height / 2));
  const ymax = Math.max(0, Math.min(1, box.y_center + box.height / 2));
  return [
    Math.round(ymin * 1000),
    Math.round(xmin * 1000),
    Math.round(ymax * 1000),
    Math.round(xmax * 1000),
  ];
}

/**
 * Converts pixel corners [x1, y1, x2, y2] with original image dimensions into
 * evo-normalized-xywh-v1.
 */
export function pixelCornersToNormalizedXywh(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  imageWidth: number,
  imageHeight: number
): NormalizedXywhBox | null {
  if (!Number.isFinite(imageWidth) || !Number.isFinite(imageHeight) || imageWidth <= 0 || imageHeight <= 0) {
    return null;
  }
  const xmin = Math.max(0, Math.min(1, Math.min(x1, x2) / imageWidth));
  const xmax = Math.max(0, Math.min(1, Math.max(x1, x2) / imageWidth));
  const ymin = Math.max(0, Math.min(1, Math.min(y1, y2) / imageHeight));
  const ymax = Math.max(0, Math.min(1, Math.max(y1, y2) / imageHeight));
  const width = round6(xmax - xmin);
  const height = round6(ymax - ymin);
  if (width < MIN_NORM_DIM || height < MIN_NORM_DIM) return null;
  return {
    x_center: round6(xmin + width / 2),
    y_center: round6(ymin + height / 2),
    width,
    height,
  };
}

/**
 * Strictly validates an evo-normalized-xywh-v1 bounding box.
 */
export function validateNormalizedXywhBox(
  box: unknown
): { ok: true; box: NormalizedXywhBox } | { ok: false; error: string } {
  if (!box || typeof box !== "object") {
    return { ok: false, error: "Bounding box must be an object with x_center, y_center, width, height." };
  }
  const rec = box as Record<string, unknown>;
  const x_center = Number(rec.x_center);
  const y_center = Number(rec.y_center);
  const width = Number(rec.width);
  const height = Number(rec.height);

  if (![x_center, y_center, width, height].every(Number.isFinite)) {
    return { ok: false, error: "Bounding box coordinates must be finite numbers." };
  }
  if (width < MIN_NORM_DIM || height < MIN_NORM_DIM || width > 1 || height > 1) {
    return { ok: false, error: "Bounding box width and height must be between 0.005 and 1.0." };
  }
  if (x_center < 0 || x_center > 1 || y_center < 0 || y_center > 1) {
    return { ok: false, error: "Bounding box center must lie within [0, 1]." };
  }

  const xmin = x_center - width / 2;
  const xmax = x_center + width / 2;
  const ymin = y_center - height / 2;
  const ymax = y_center + height / 2;

  if (xmin < -0.001 || xmax > 1.001 || ymin < -0.001 || ymax > 1.001) {
    return { ok: false, error: "Bounding box extends outside normalized [0, 1] image boundaries." };
  }

  // Clamp tiny floating-point overshoot cleanly
  const clampedXmin = Math.max(0, xmin);
  const clampedXmax = Math.min(1, xmax);
  const clampedYmin = Math.max(0, ymin);
  const clampedYmax = Math.min(1, ymax);
  const clampedW = round6(clampedXmax - clampedXmin);
  const clampedH = round6(clampedYmax - clampedYmin);
  if (clampedW < MIN_NORM_DIM || clampedH < MIN_NORM_DIM) {
    return { ok: false, error: "Bounding box is too small after boundary clamping." };
  }

  return {
    ok: true,
    box: {
      x_center: round6(clampedXmin + clampedW / 2),
      y_center: round6(clampedYmin + clampedH / 2),
      width: clampedW,
      height: clampedH,
    },
  };
}

/**
 * Resolves any EVO WasteCategory or raw model class name to the active YOLO class catalog entry.
 */
export function resolveEvoYoloClass(
  categoryOrClassName: string | null | undefined
): EvoYoloClassEntry {
  const normalized = (categoryOrClassName || "").trim().toLowerCase();

  // Exact match on model class_name first
  const byExactName = EVO_YOLO_CLASS_CATALOG.find(
    (entry) => entry.class_name.toLowerCase() === normalized
  );
  if (byExactName) return byExactName;

  // Match on dashboardCategory
  if (normalized === "organic") {
    return EVO_YOLO_CLASS_CATALOG[1]; // Food Organics (id 1)
  }
  if (normalized === "other" || normalized === "e-waste" || normalized === "ewaste") {
    return EVO_YOLO_CLASS_CATALOG[4]; // Miscellaneous Waste (id 4)
  }
  const byDashboard = EVO_YOLO_CLASS_CATALOG.find(
    (entry) => entry.dashboardCategory.toLowerCase() === normalized
  );
  if (byDashboard) return byDashboard;

  // Fuzzy match for organic vegetation vs food organics
  if (normalized.includes("leaf") || normalized.includes("plant") || normalized.includes("vegetation") || normalized.includes("garden")) {
    return EVO_YOLO_CLASS_CATALOG[8]; // Vegetation
  }
  if (normalized.includes("food") || normalized.includes("fruit") || normalized.includes("peel") || normalized.includes("compost")) {
    return EVO_YOLO_CLASS_CATALOG[1]; // Food Organics
  }
  if (normalized.includes("cardboard") || normalized.includes("box")) return EVO_YOLO_CLASS_CATALOG[0];
  if (normalized.includes("glass") || normalized.includes("jar")) return EVO_YOLO_CLASS_CATALOG[2];
  if (normalized.includes("metal") || normalized.includes("aluminum") || normalized.includes("tin") || normalized.includes("can")) return EVO_YOLO_CLASS_CATALOG[3];
  if (normalized.includes("paper") || normalized.includes("newspaper")) return EVO_YOLO_CLASS_CATALOG[5];
  if (normalized.includes("plastic") || normalized.includes("pet") || normalized.includes("bottle")) return EVO_YOLO_CLASS_CATALOG[6];
  if (normalized.includes("textile") || normalized.includes("cloth") || normalized.includes("fabric")) return EVO_YOLO_CLASS_CATALOG[7];

  return EVO_YOLO_CLASS_CATALOG[4]; // Miscellaneous Waste fallback
}

export function getEvoYoloClassById(classId: number): EvoYoloClassEntry | null {
  return EVO_YOLO_CLASS_CATALOG.find((entry) => entry.class_id === classId) ?? null;
}

/**
 * Determines the default source_component for a feedback submission based on
 * the feedback type and detection source.
 */
export function resolveFeedbackSourceComponent(
  feedbackType: ScanFeedbackType,
  detectionSource?: string | null
): FeedbackSourceComponent {
  if (feedbackType === "wrong_disposal_guidance") {
    return "disposal_guide";
  }
  if (
    feedbackType === "wrong_bbox" ||
    feedbackType === "missed_object" ||
    feedbackType === "false_positive"
  ) {
    return "yolo_detector";
  }
  // wrong_category: attribute to yolo_detector unless purely Gemini-sourced
  if (detectionSource === "gemini") {
    return "gemini_analysis";
  }
  return "yolo_detector";
}

export interface FeedbackValidationInput {
  scanRecordId: string;
  userId: string;
  detectionIndex: number | null;
  feedbackType: ScanFeedbackType;
  sourceComponent: FeedbackSourceComponent;
  modelVersion: string;
  predictedCategory: string | null;
  suggestedCategory: string | null;
  predictedConfidence: number | null;
  predictedBbox: NormalizedXywhBox | null;
  suggestedBbox: NormalizedXywhBox | null;
  notes: string;
  trainingConsent: boolean;
  nowIso?: string;
}

/**
 * Validates and constructs a clean public.scan_feedback insert payload.
 * Enforces:
 * - explicit consent timestamp & version ONLY when trainingConsent === true
 * - normalized confidence in [0, 1]
 * - normalized bounding boxes in evo-normalized-xywh-v1
 * - type-specific required fields (e.g. suggested_bbox for missed_object / wrong_bbox, suggested_category for wrong_category / missed_object)
 */
export function validateAndBuildFeedbackPayload(
  input: FeedbackValidationInput
):
  | { ok: true; payload: ScanFeedbackInsertPayload }
  | { ok: false; error: string } {
  const scanRecordId = input.scanRecordId.trim();
  const userId = input.userId.trim();

  if (!scanRecordId) {
    return {
      ok: false,
      error: "This scan must be archived to your cloud history before submitting AI correction feedback.",
    };
  }
  if (!userId) {
    return { ok: false, error: "An authenticated Supabase session is required to submit feedback." };
  }
  if (!ALLOWED_FEEDBACK_TYPES.includes(input.feedbackType)) {
    return { ok: false, error: `Unsupported feedback_type: ${String(input.feedbackType)}.` };
  }
  if (!ALLOWED_SOURCE_COMPONENTS.includes(input.sourceComponent)) {
    return { ok: false, error: `Unsupported source_component: ${String(input.sourceComponent)}.` };
  }

  // Object-level feedback requires a valid non-negative detection index
  const requiresDetectionIndex =
    input.feedbackType === "wrong_category" ||
    input.feedbackType === "wrong_bbox" ||
    input.feedbackType === "false_positive";

  let normalizedDetectionIndex: number | null = null;
  if (input.detectionIndex !== null && input.detectionIndex !== undefined) {
    if (!Number.isInteger(input.detectionIndex) || input.detectionIndex < 0) {
      return { ok: false, error: "detection_index must be a non-negative integer." };
    }
    normalizedDetectionIndex = input.detectionIndex;
  } else if (requiresDetectionIndex) {
    return { ok: false, error: "Please select the specific detected object you are reporting." };
  }

  // Confidence validation
  let normalizedConf: number | null = null;
  if (input.predictedConfidence !== null && input.predictedConfidence !== undefined) {
    normalizedConf = normalizeConfidenceScore(input.predictedConfidence);
    if (normalizedConf === null) {
      return { ok: false, error: "predicted_confidence must be between 0 and 1." };
    }
  }

  // Bounding-box validation
  let predictedBbox: NormalizedXywhBox | null = null;
  if (input.predictedBbox) {
    const check = validateNormalizedXywhBox(input.predictedBbox);
    if (!check.ok) return { ok: false, error: `Invalid predicted_bbox: ${check.error}` };
    predictedBbox = check.box;
  }

  let suggestedBbox: NormalizedXywhBox | null = null;
  if (input.suggestedBbox) {
    const check = validateNormalizedXywhBox(input.suggestedBbox);
    if (!check.ok) return { ok: false, error: `Invalid suggested_bbox: ${check.error}` };
    suggestedBbox = check.box;
  }

  const trimmedNotes = input.notes.trim();
  const suggestedCategory = input.suggestedCategory?.trim() || null;
  const predictedCategory = input.predictedCategory?.trim() || null;

  if (input.feedbackType === "wrong_category") {
    if (!suggestedCategory) {
      return { ok: false, error: "Please select the correct waste category." };
    }
    if (
      predictedCategory &&
      suggestedCategory.toLowerCase() === predictedCategory.toLowerCase()
    ) {
      return {
        ok: false,
        error: "Suggested category matches the original prediction. Pick a different category or feedback type.",
      };
    }
  }

  if (input.feedbackType === "wrong_bbox" && !suggestedBbox) {
    return { ok: false, error: "Please draw or adjust the corrected bounding box on the image." };
  }

  if (input.feedbackType === "missed_object") {
    if (!suggestedCategory) {
      return { ok: false, error: "Please select the waste category of the missed object." };
    }
    if (!suggestedBbox) {
      return { ok: false, error: "Please draw a bounding box around the missed object." };
    }
  }

  if (input.feedbackType === "wrong_disposal_guidance" && trimmedNotes.length < 6) {
    return {
      ok: false,
      error: "Please describe what was incorrect in the disposal guidance (at least 6 characters).",
    };
  }

  const trainingConsent = input.trainingConsent === true;
  const nowIso = input.nowIso ?? new Date().toISOString();

  return {
    ok: true,
    payload: {
      scan_record_id: scanRecordId,
      user_id: userId,
      detection_index: normalizedDetectionIndex,
      feedback_type: input.feedbackType,
      source_component: input.sourceComponent,
      model_version: input.modelVersion.trim() || ACTIVE_YOLO_MODEL_VERSION,
      predicted_category: predictedCategory,
      suggested_category: suggestedCategory,
      predicted_confidence: normalizedConf,
      predicted_bbox: predictedBbox,
      suggested_bbox: suggestedBbox,
      notes: trimmedNotes.length > 0 ? trimmedNotes.slice(0, 1500) : null,
      training_consent: trainingConsent,
      training_consent_at: trainingConsent ? nowIso : null,
      training_consent_version: trainingConsent ? TRAINING_CONSENT_VERSION : null,
    },
  };
}

/**
 * Builds an initial full-image annotation list from an existing scan's detections
 * and applies the user's suggested correction as a starting draft for the admin editor
 * (without mutating the original scan detections).
 */
export function buildInitialAdminAnnotations(params: {
  scanDetections: Array<{
    detectionIndex: number;
    objectId: string;
    detectedClass: string;
    category: WasteCategory;
    box2d: NormalizedBox;
  }>;
  feedback: {
    feedback_type: ScanFeedbackType;
    detection_index: number | null;
    suggested_category: string | null;
    suggested_bbox: NormalizedXywhBox | null;
  };
}): YoloTrainingAnnotation[] {
  const annotations: YoloTrainingAnnotation[] = [];

  for (const det of params.scanDetections) {
    const xywh = box2dToNormalizedXywh(det.box2d);
    if (!xywh) continue;

    // If user reported this specific detection as a false positive, omit from draft
    if (
      params.feedback.feedback_type === "false_positive" &&
      params.feedback.detection_index === det.detectionIndex
    ) {
      continue;
    }

    let cls = resolveEvoYoloClass(det.detectedClass || det.category);
    let bbox = xywh;

    if (params.feedback.detection_index === det.detectionIndex) {
      if (params.feedback.feedback_type === "wrong_category" && params.feedback.suggested_category) {
        cls = resolveEvoYoloClass(params.feedback.suggested_category);
      }
      if (params.feedback.feedback_type === "wrong_bbox" && params.feedback.suggested_bbox) {
        const checked = validateNormalizedXywhBox(params.feedback.suggested_bbox);
        if (checked.ok) bbox = checked.box;
      }
      if (params.feedback.suggested_bbox && params.feedback.feedback_type === "wrong_category") {
        const checked = validateNormalizedXywhBox(params.feedback.suggested_bbox);
        if (checked.ok) bbox = checked.box;
      }
    }

    annotations.push({
      class_id: cls.class_id,
      class_name: cls.class_name,
      bbox,
      sourceObjectId: det.objectId,
    });
  }

  // If user reported a missed object, append their suggested box to the draft
  if (
    params.feedback.feedback_type === "missed_object" &&
    params.feedback.suggested_bbox
  ) {
    const checked = validateNormalizedXywhBox(params.feedback.suggested_bbox);
    if (checked.ok) {
      const cls = resolveEvoYoloClass(params.feedback.suggested_category || "Miscellaneous Waste");
      annotations.push({
        class_id: cls.class_id,
        class_name: cls.class_name,
        bbox: checked.box,
        sourceObjectId: "MISSED-SUGGESTION",
      });
    }
  }

  return annotations;
}

/**
 * Determines whether approving a feedback item should produce a YOLO training example.
 * Rules (Phase 4 & Phase 6):
 * - MUST have explicit training_consent === true
 * - MUST originate from yolo_detector (Gemini / disposal_guide corrections NEVER enter YOLO training examples)
 * - MUST be an "approved" decision
 */
export function isEligibleForYoloTrainingExample(params: {
  decision: AdminReviewDecision;
  trainingConsent: boolean;
  sourceComponent: FeedbackSourceComponent;
}): boolean {
  return (
    params.decision === "approved" &&
    params.trainingConsent === true &&
    params.sourceComponent === "yolo_detector"
  );
}

/**
 * Validates and constructs the exact RPC payload for public.admin_review_scan_feedback().
 * Enforces:
 * - Non-consented or non-YOLO feedback NEVER submits training annotations/split
 * - Dataset split cannot be "test" (frozen benchmark protection); defaults to "train"
 * - Complete image-level annotations validated against active model class catalog & [0,1] bounds
 * - Positive original image dimensions required when creating a training example
 */
export function validateAndBuildAdminReviewRpcInput(params: {
  feedbackId: string;
  decision: AdminReviewDecision;
  reviewerNote: string;
  trainingConsent: boolean;
  sourceComponent: FeedbackSourceComponent;
  annotations: YoloTrainingAnnotation[];
  datasetSplit: TrainingDatasetSplit;
  datasetVersion: string;
  imageWidth: number | null;
  imageHeight: number | null;
}):
  | { ok: true; rpcInput: AdminReviewRpcInput; createsTrainingExample: boolean }
  | { ok: false; error: string } {
  const feedbackId = params.feedbackId.trim();
  if (!feedbackId) {
    return { ok: false, error: "Missing feedback ID." };
  }

  const trimmedNote = params.reviewerNote.trim();
  const createsTrainingExample = isEligibleForYoloTrainingExample({
    decision: params.decision,
    trainingConsent: params.trainingConsent,
    sourceComponent: params.sourceComponent,
  });

  if (!createsTrainingExample) {
    return {
      ok: true,
      createsTrainingExample: false,
      rpcInput: {
        p_feedback_id: feedbackId,
        p_decision: params.decision,
        p_reviewer_note: trimmedNote || null,
        p_annotations: null,
        p_dataset_split: null,
        p_dataset_version: null,
        p_image_width: null,
        p_image_height: null,
      },
    };
  }

  if (params.datasetSplit === "test") {
    return {
      ok: false,
      error:
        "The independent test benchmark split is locked and cannot be assigned from feedback review. Choose 'train' or 'val'.",
    };
  }

  const safeSplit: "train" | "val" = params.datasetSplit === "val" ? "val" : "train";
  const datasetVersion = params.datasetVersion.trim() || "evo-verified-v1";

  if (
    !params.imageWidth ||
    !params.imageHeight ||
    !Number.isFinite(params.imageWidth) ||
    !Number.isFinite(params.imageHeight) ||
    params.imageWidth < 16 ||
    params.imageHeight < 16
  ) {
    return {
      ok: false,
      error: "Valid original image width and height (>= 16px) are required before approving a YOLO training example.",
    };
  }

  const sanitizedAnnotations: Array<{
    class_id: number;
    class_name: string;
    bbox: NormalizedXywhBox;
  }> = [];

  for (let i = 0; i < params.annotations.length; i += 1) {
    const ann = params.annotations[i];
    const catalogEntry = getEvoYoloClassById(ann.class_id);
    if (!catalogEntry) {
      return {
        ok: false,
        error: `Annotation #${i + 1} has invalid class_id ${ann.class_id}. Allowed range is 0..${EVO_YOLO_CLASS_CATALOG.length - 1}.`,
      };
    }
    const bboxCheck = validateNormalizedXywhBox(ann.bbox);
    if (!bboxCheck.ok) {
      return {
        ok: false,
        error: `Annotation #${i + 1} (${catalogEntry.class_name}) has an invalid bounding box: ${bboxCheck.error}`,
      };
    }
    sanitizedAnnotations.push({
      class_id: catalogEntry.class_id,
      class_name: catalogEntry.class_name,
      bbox: bboxCheck.box,
    });
  }

  return {
    ok: true,
    createsTrainingExample: true,
    rpcInput: {
      p_feedback_id: feedbackId,
      p_decision: params.decision,
      p_reviewer_note: trimmedNote || null,
      p_annotations: sanitizedAnnotations,
      p_dataset_split: safeSplit,
      p_dataset_version: datasetVersion,
      p_image_width: Math.round(params.imageWidth),
      p_image_height: Math.round(params.imageHeight),
    },
  };
}

/**
 * Deduplicates verified training examples by scan_record_id (keeping the latest updated record)
 * and detects cross-split data leakage (same scan_record_id or storage_path appearing in >1 split).
 */
export function summarizeVerifiedDataset(
  examples: readonly AiTrainingExampleRecord[]
): VerifiedDatasetSummary {
  const active = examples.filter((ex) => ex.is_active !== false);

  const byScanRecord = new Map<string, AiTrainingExampleRecord[]>();
  const splitsByScanKey = new Map<string, Set<TrainingDatasetSplit>>();

  for (const ex of active) {
    const key = ex.scan_record_id || ex.storage_path;
    const list = byScanRecord.get(key) ?? [];
    list.push(ex);
    byScanRecord.set(key, list);

    const splitSet = splitsByScanKey.get(key) ?? new Set<TrainingDatasetSplit>();
    splitSet.add(ex.dataset_split);
    splitsByScanKey.set(key, splitSet);
  }

  const duplicateScanRecordIds: string[] = [];
  const leakedScanRecordIds: string[] = [];
  const deduplicated: AiTrainingExampleRecord[] = [];

  for (const [scanKey, list] of byScanRecord.entries()) {
    if (list.length > 1) {
      duplicateScanRecordIds.push(scanKey);
    }
    const splits = splitsByScanKey.get(scanKey);
    if (splits && splits.size > 1) {
      leakedScanRecordIds.push(scanKey);
    }
    // Keep newest updated/created example per scan record
    const sorted = [...list].sort((a, b) =>
      (b.updated_at || b.created_at).localeCompare(a.updated_at || a.created_at)
    );
    deduplicated.push(sorted[0]);
  }

  const splitCounts = { train: 0, val: 0, test: 0 };
  const categoryCounts: Record<string, number> = {};
  for (const cls of EVO_YOLO_CLASS_CATALOG) {
    categoryCounts[cls.class_name] = 0;
  }

  let totalAnnotations = 0;
  let awaitingAnnotationCount = 0;
  let latestUpdatedAt: string | null = null;
  let latestDatasetVersion: string | null = null;

  for (const ex of deduplicated) {
    if (ex.dataset_split === "train" || ex.dataset_split === "val" || ex.dataset_split === "test") {
      splitCounts[ex.dataset_split] += 1;
    }

    const ts = ex.updated_at || ex.created_at;
    if (!latestUpdatedAt || ts > latestUpdatedAt) {
      latestUpdatedAt = ts;
      latestDatasetVersion = ex.dataset_version;
    }

    const anns = Array.isArray(ex.annotations) ? ex.annotations : [];
    if (anns.length === 0 || ex.image_width < 16 || ex.image_height < 16) {
      awaitingAnnotationCount += 1;
    }

    for (const ann of anns) {
      const cls = getEvoYoloClassById(ann.class_id) ?? resolveEvoYoloClass(ann.class_name);
      categoryCounts[cls.class_name] = (categoryCounts[cls.class_name] ?? 0) + 1;
      totalAnnotations += 1;
    }
  }

  const nonZeroCounts = Object.values(categoryCounts).filter((c) => c > 0);
  const maxCount = nonZeroCounts.length > 0 ? Math.max(...nonZeroCounts) : 0;
  const minNonZero = nonZeroCounts.length > 0 ? Math.min(...nonZeroCounts) : 0;
  const imbalanceRatio =
    nonZeroCounts.length >= 2 && minNonZero > 0
      ? Math.round((maxCount / minNonZero) * 100) / 100
      : null;

  const underrepresentedClasses = EVO_YOLO_CLASS_CATALOG
    .filter((cls) => {
      const c = categoryCounts[cls.class_name] ?? 0;
      return maxCount >= 5 ? c < Math.max(2, Math.ceil(maxCount * 0.2)) : c === 0;
    })
    .map((cls) => cls.class_name);

  return {
    totalActiveExamples: active.length,
    uniqueScanRecords: deduplicated.length,
    duplicateScanRecordIds,
    splitCounts,
    awaitingAnnotationCount,
    totalAnnotations,
    latestDatasetVersion,
    latestUpdatedAt,
    categoryCounts,
    imbalanceRatio,
    underrepresentedClasses,
    splitLeakageDetected: leakedScanRecordIds.length > 0,
    leakedScanRecordIds,
  };
}

/**
 * Formats a single YOLO annotation line:
 * `<class_id> <x_center> <y_center> <width> <height>`
 */
export function formatYoloLabelLine(ann: {
  class_id: number;
  bbox: NormalizedXywhBox;
}): string {
  return [
    String(ann.class_id),
    ann.bbox.x_center.toFixed(6),
    ann.bbox.y_center.toFixed(6),
    ann.bbox.width.toFixed(6),
    ann.bbox.height.toFixed(6),
  ].join(" ");
}

function inferImageExtensionFromStoragePath(storagePath: string): string {
  const clean = storagePath.split("?")[0].toLowerCase();
  if (clean.endsWith(".png")) return ".png";
  if (clean.endsWith(".webp")) return ".webp";
  if (clean.endsWith(".jpeg")) return ".jpeg";
  return ".jpg";
}

/**
 * Generates an Ultralytics-compatible YOLO dataset export bundle from verified
 * `public.ai_training_examples`.
 *
 * Safeguards enforced:
 * 1. References ONLY untouched original images (`storage_path` in `EVO-Scans`), NEVER annotated previews.
 * 2. Deduplicates by `scan_record_id` (and storage_path) so the same image cannot appear twice or leak across splits.
 * 3. Excludes `test` split rows from train/val export to preserve the frozen independent benchmark.
 * 4. Validates every bounding box & class ID before emitting YOLO `.txt` label lines.
 */
export function buildUltralyticsYoloExportBundle(
  examples: readonly AiTrainingExampleRecord[],
  datasetVersionOverride?: string
): UltralyticsExportBundle {
  const active = examples.filter((ex) => ex.is_active !== false);

  // Deduplicate by scan_record_id and storage_path (newest wins)
  const seenScanIds = new Set<string>();
  const seenStoragePaths = new Set<string>();
  const sortedNewest = [...active].sort((a, b) =>
    (b.updated_at || b.created_at).localeCompare(a.updated_at || a.created_at)
  );

  let skippedDuplicateCount = 0;
  let skippedTestSplitCount = 0;
  let skippedInvalidCount = 0;

  const trainPaths: string[] = [];
  const valPaths: string[] = [];
  const labelFiles: UltralyticsExportFile[] = [];
  const imageFetchList: UltralyticsExportBundle["imageFetchList"] = [];

  for (const ex of sortedNewest) {
    if (ex.dataset_split === "test") {
      skippedTestSplitCount += 1;
      continue;
    }

    if (!ex.storage_path || ex.storage_path.includes("-annotated.")) {
      // Safety guard: never export AI-annotated preview images into training datasets
      skippedInvalidCount += 1;
      continue;
    }

    if (seenScanIds.has(ex.scan_record_id) || seenStoragePaths.has(ex.storage_path)) {
      skippedDuplicateCount += 1;
      continue;
    }

    // Validate all annotations in this example
    const validLines: string[] = [];
    let hasInvalidAnnotation = false;
    for (const ann of ex.annotations ?? []) {
      const cls = getEvoYoloClassById(ann.class_id);
      const bboxCheck = validateNormalizedXywhBox(ann.bbox);
      if (!cls || !bboxCheck.ok) {
        hasInvalidAnnotation = true;
        break;
      }
      validLines.push(formatYoloLabelLine({ class_id: cls.class_id, bbox: bboxCheck.box }));
    }

    if (hasInvalidAnnotation || ex.image_width < 16 || ex.image_height < 16) {
      skippedInvalidCount += 1;
      continue;
    }

    seenScanIds.add(ex.scan_record_id);
    seenStoragePaths.add(ex.storage_path);

    const split: "train" | "val" = ex.dataset_split === "val" ? "val" : "train";
    const safeStem = `${ex.scan_record_id.replace(/[^a-zA-Z0-9_-]/g, "")}_${ex.id
      .replace(/[^a-zA-Z0-9_-]/g, "")
      .slice(0, 8)}`;
    const ext = inferImageExtensionFromStoragePath(ex.storage_path);
    const imageRelPath = `images/${split}/${safeStem}${ext}`;
    const labelRelPath = `labels/${split}/${safeStem}.txt`;

    if (split === "val") {
      valPaths.push(`./${imageRelPath}`);
    } else {
      trainPaths.push(`./${imageRelPath}`);
    }

    labelFiles.push({
      relativePath: labelRelPath,
      content: validLines.join("\n") + (validLines.length > 0 ? "\n" : ""),
    });

    imageFetchList.push({
      exampleId: ex.id,
      scanRecordId: ex.scan_record_id,
      split,
      storagePath: ex.storage_path,
      targetRelativePath: imageRelPath,
      labelRelativePath: labelRelPath,
    });
  }

  const datasetVersion =
    datasetVersionOverride?.trim() ||
    sortedNewest[0]?.dataset_version ||
    "evo-verified-v1";
  const generatedAtIso = new Date().toISOString();

  const yamlNamesBlock = EVO_YOLO_CLASS_CATALOG.map(
    (entry) => `  ${entry.class_id}: ${entry.class_name}`
  ).join("\n");

  const dataYaml = [
    `# EVO Verified Waste Detection Dataset (${datasetVersion})`,
    `# Generated: ${generatedAtIso}`,
    `# Annotation format: ${EVO_ANNOTATION_FORMAT}`,
    `# Source images: Untouched originals from private EVO-Scans bucket (no annotated previews)`,
    `path: .`,
    `train: train.txt`,
    `val: val.txt`,
    `nc: ${EVO_YOLO_CLASS_CATALOG.length}`,
    `names:`,
    yamlNamesBlock,
    ``,
  ].join("\n");

  const classMappingJson = JSON.stringify(
    {
      format: EVO_ANNOTATION_FORMAT,
      active_model: ACTIVE_YOLO_MODEL_VERSION,
      num_classes: EVO_YOLO_CLASS_CATALOG.length,
      classes: EVO_YOLO_CLASS_CATALOG,
    },
    null,
    2
  );

  const metadataJson = JSON.stringify(
    {
      dataset_version: datasetVersion,
      generated_at: generatedAtIso,
      annotation_format: EVO_ANNOTATION_FORMAT,
      source_bucket: "EVO-Scans",
      original_images_only: true,
      exported_examples: imageFetchList.length,
      train_count: trainPaths.length,
      val_count: valPaths.length,
      skipped_duplicates: skippedDuplicateCount,
      skipped_test_split: skippedTestSplitCount,
      skipped_invalid: skippedInvalidCount,
      samples: imageFetchList,
    },
    null,
    2
  );

  return {
    datasetVersion,
    generatedAtIso,
    exportedExampleCount: imageFetchList.length,
    skippedDuplicateCount,
    skippedTestSplitCount,
    skippedInvalidCount,
    trainCount: trainPaths.length,
    valCount: valPaths.length,
    dataYaml,
    classMappingJson,
    trainManifest: trainPaths.join("\n") + (trainPaths.length > 0 ? "\n" : ""),
    valManifest: valPaths.join("\n") + (valPaths.length > 0 ? "\n" : ""),
    metadataJson,
    labelFiles,
    imageFetchList,
  };
}

/**
 * Evaluates whether a candidate model version passes all mandatory promotion safeguards
 * before allowing `public.promote_ai_model_version()` to be invoked.
 *
 * Safeguards (Phase 9 & Phase 10):
 * 1. Candidate must not already be production or rejected.
 * 2. Candidate must have a valid private artifact path OUTSIDE `EVO-Scans` (and not public/empty).
 * 3. Candidate must have a completed, passing evaluation run on the independent `test` split.
 * 4. If a production baseline evaluation exists, flag any mAP50 / mAP50-95 / Precision / Recall regression.
 */
export function evaluateModelPromotionEligibility(params: {
  candidate: AiModelVersionRecord;
  candidateEvaluations: readonly AiEvaluationRunRecord[];
  productionModel: AiModelVersionRecord | null;
  productionEvaluation: AiEvaluationRunRecord | null;
}): PromotionEligibilityResult {
  const { candidate, candidateEvaluations, productionEvaluation } = params;
  const reasons: string[] = [];
  const warnings: string[] = [];

  if (candidate.status === "production") {
    reasons.push("This model version is already the active production model.");
  }
  if (candidate.status === "rejected") {
    reasons.push("Rejected model versions cannot be promoted to production.");
  }

  const artifactPath = (candidate.artifact_storage_path || "").trim();
  if (!artifactPath) {
    reasons.push("Model artifact storage location is missing.");
  } else if (/evo-scans/i.test(artifactPath)) {
    reasons.push("Model artifacts must not be stored in the private user EVO-Scans bucket.");
  } else if (/^https?:\/\//i.test(artifactPath) && /public/i.test(artifactPath)) {
    reasons.push("Model artifact URI appears public; use a private model registry path.");
  }

  const completedTestEvals = candidateEvaluations
    .filter((ev) => ev.status === "completed" && ev.dataset_split === "test")
    .sort((a, b) =>
      (b.evaluated_at || b.created_at).localeCompare(a.evaluated_at || a.created_at)
    );

  const latestTestEval = completedTestEvals[0] ?? null;

  if (!latestTestEval) {
    reasons.push("No completed evaluation exists on the locked independent 'test' benchmark.");
  } else if (!latestTestEval.passed) {
    reasons.push("Latest independent 'test' benchmark evaluation did not pass promotion gates.");
  }

  const delta = (a: number | null | undefined, b: number | null | undefined): number | null =>
    typeof a === "number" && typeof b === "number"
      ? Math.round((a - b) * 10000) / 10000
      : null;

  const deltas = {
    map50: delta(latestTestEval?.map50, productionEvaluation?.map50),
    map50_95: delta(latestTestEval?.map50_95, productionEvaluation?.map50_95),
    precision: delta(latestTestEval?.precision, productionEvaluation?.precision),
    recall: delta(latestTestEval?.recall, productionEvaluation?.recall),
    latencyMs: delta(
      latestTestEval?.inference_latency_ms,
      productionEvaluation?.inference_latency_ms
    ),
  };

  let regressionDetected = false;
  if (latestTestEval && productionEvaluation) {
    if (deltas.map50 !== null && deltas.map50 < -0.005) {
      regressionDetected = true;
      warnings.push(
        `mAP50 regressed by ${(Math.abs(deltas.map50) * 100).toFixed(2)}% compared to production.`
      );
    }
    if (deltas.map50_95 !== null && deltas.map50_95 < -0.005) {
      regressionDetected = true;
      warnings.push(
        `mAP50-95 regressed by ${(Math.abs(deltas.map50_95) * 100).toFixed(2)}% compared to production.`
      );
    }
    if (deltas.recall !== null && deltas.recall < -0.01) {
      regressionDetected = true;
      warnings.push(
        `Recall regressed by ${(Math.abs(deltas.recall) * 100).toFixed(2)}% compared to production.`
      );
    }
    if (deltas.latencyMs !== null && deltas.latencyMs > 25) {
      warnings.push(
        `Inference latency increased by +${deltas.latencyMs.toFixed(1)} ms compared to production.`
      );
    }
  } else if (latestTestEval && !productionEvaluation) {
    warnings.push("No production baseline evaluation recorded yet for side-by-side delta comparison.");
  }

  return {
    eligible: reasons.length === 0,
    reasons,
    warnings,
    deltas,
    regressionDetected,
  };
}
