import type { NormalizedBox, WasteCategory } from "./eco";

/**
 * Supported feedback_type values in public.scan_feedback.
 */
export type ScanFeedbackType =
  | "wrong_category"
  | "wrong_bbox"
  | "missed_object"
  | "false_positive"
  | "wrong_disposal_guidance";

/**
 * Supported source_component values in public.scan_feedback.
 */
export type FeedbackSourceComponent =
  | "yolo_detector"
  | "gemini_analysis"
  | "disposal_guide"
  | "other";

/**
 * Supported review statuses in public.scan_feedback.
 */
export type FeedbackReviewStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "needs_review"
  | "withdrawn";

/**
 * Decisions accepted by public.admin_review_scan_feedback().
 */
export type AdminReviewDecision = "approved" | "rejected" | "needs_review";

/**
 * Dataset splits used by public.ai_training_examples.
 * NOTE: "test" is locked as an independent frozen benchmark and must never be auto-assigned.
 */
export type TrainingDatasetSplit = "train" | "val" | "test";

/**
 * Annotation coordinate format required for EVO verified datasets.
 */
export const EVO_ANNOTATION_FORMAT = "evo-normalized-xywh-v1" as const;

/**
 * Current explicit training-data consent policy version.
 */
export const TRAINING_CONSENT_VERSION = "evo-training-consent-v1" as const;

/**
 * Exact user-facing optional consent text shown when submitting corrections.
 */
export const TRAINING_CONSENT_TEXT =
  "Allow EVO to use this scan image and my correction, after admin review, to improve EVO's waste detection model. This is optional." as const;

/**
 * Canonical normalized bounding box in YOLO / evo-normalized-xywh-v1 format.
 * All values are normalized to [0, 1] relative to the original image dimensions.
 */
export interface NormalizedXywhBox {
  x_center: number;
  y_center: number;
  width: number;
  height: number;
}

/**
 * Canonical class entry matching EVO's active Waste YOLO v2 ONNX model (9 classes, IDs 0..8).
 */
export interface EvoYoloClassEntry {
  class_id: number;
  class_name: string;
  dashboardCategory: WasteCategory;
}

/**
 * Single verified object annotation stored inside ai_training_examples.annotations
 * in `evo-normalized-xywh-v1` format.
 */
export interface YoloTrainingAnnotation {
  class_id: number;
  class_name: string;
  bbox: NormalizedXywhBox;
  /** Optional UI-only metadata preserved during editing; stripped before DB RPC submission. */
  sourceObjectId?: string;
}

/**
 * Payload sent to public.scan_feedback on user submission.
 */
export interface ScanFeedbackInsertPayload {
  scan_record_id: string;
  user_id: string;
  detection_index: number | null;
  feedback_type: ScanFeedbackType;
  source_component: FeedbackSourceComponent;
  model_version: string;
  predicted_category: string | null;
  suggested_category: string | null;
  predicted_confidence: number | null;
  predicted_bbox: NormalizedXywhBox | null;
  suggested_bbox: NormalizedXywhBox | null;
  notes: string | null;
  training_consent: boolean;
  training_consent_at: string | null;
  training_consent_version: string | null;
}

/**
 * Hydrated feedback record read from public.scan_feedback (optionally joined with scan_records).
 */
export interface ScanFeedbackRecord {
  id: string;
  scan_record_id: string;
  user_id: string;
  detection_index: number | null;
  feedback_type: ScanFeedbackType;
  source_component: FeedbackSourceComponent;
  model_version: string | null;
  predicted_category: string | null;
  suggested_category: string | null;
  predicted_confidence: number | null;
  predicted_bbox: NormalizedXywhBox | null;
  suggested_bbox: NormalizedXywhBox | null;
  notes: string | null;
  training_consent: boolean;
  training_consent_at: string | null;
  training_consent_version: string | null;
  status: FeedbackReviewStatus;
  reviewer_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string | null;
}

/**
 * Scan record metadata attached to an admin feedback review item.
 */
export interface AdminReviewScanContext {
  id: string;
  user_id: string;
  batch_id: string | null;
  storage_path: string;
  annotated_storage_path: string | null;
  original_file_name: string;
  mime_type: string;
  file_size_bytes: number;
  scanner_mode: string;
  image_width: number;
  image_height: number;
  model_used: string | null;
  detections: Array<{
    detectionIndex: number;
    objectId: string;
    detectedClass: string;
    displayLabel: string;
    refinedTitle?: string;
    category: WasteCategory;
    confidence: number;
    box2d: NormalizedBox;
    detectionSource?: string;
    disposalInstructions?: string;
  }>;
  created_at: string;
  originalSignedUrl: string | null;
  annotatedSignedUrl: string | null;
}

export interface AdminFeedbackQueueItem {
  feedback: ScanFeedbackRecord;
  scan: AdminReviewScanContext | null;
}

/**
 * Parameters passed to public.admin_review_scan_feedback().
 */
export interface AdminReviewRpcInput {
  p_feedback_id: string;
  p_decision: AdminReviewDecision;
  p_reviewer_note: string | null;
  p_annotations: Array<{
    class_id: number;
    class_name: string;
    bbox: NormalizedXywhBox;
  }> | null;
  p_dataset_split: Exclude<TrainingDatasetSplit, "test"> | null;
  p_dataset_version: string | null;
  p_image_width: number | null;
  p_image_height: number | null;
}

/**
 * Record read from public.ai_training_examples.
 */
export interface AiTrainingExampleRecord {
  id: string;
  scan_record_id: string;
  feedback_id: string | null;
  storage_path: string;
  image_width: number;
  image_height: number;
  annotations: Array<{
    class_id: number;
    class_name: string;
    bbox: NormalizedXywhBox;
  }>;
  annotation_format: string;
  dataset_split: TrainingDatasetSplit;
  dataset_version: string;
  is_active: boolean;
  created_at: string;
  updated_at: string | null;
}

export type TrainingRunStatus =
  | "prepared"
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

/**
 * Record read from public.ai_training_runs.
 */
export interface AiTrainingRunRecord {
  id: string;
  dataset_version: string;
  base_model_version: string | null;
  target_model_version: string | null;
  status: TrainingRunStatus;
  train_example_count: number;
  val_example_count: number;
  hyperparameters: Record<string, unknown> | null;
  metrics: Record<string, unknown> | null;
  logs: string | null;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export type ModelVersionStatus =
  | "candidate"
  | "production"
  | "archived"
  | "rejected";

/**
 * Record read from public.ai_model_versions.
 */
export interface AiModelVersionRecord {
  id: string;
  version_tag: string;
  model_name: string;
  architecture: string;
  status: ModelVersionStatus;
  artifact_storage_path: string | null;
  training_run_id: string | null;
  dataset_version: string | null;
  notes: string | null;
  metrics: Record<string, unknown> | null;
  promoted_at: string | null;
  promoted_by: string | null;
  created_at: string;
}

export interface PerClassEvaluationMetric {
  class_id?: number;
  class_name: string;
  precision: number;
  recall: number;
  map50: number;
  map50_95?: number;
  support?: number;
}

/**
 * Record read from public.ai_evaluation_runs.
 */
export interface AiEvaluationRunRecord {
  id: string;
  model_version_id: string;
  baseline_model_version_id: string | null;
  dataset_split: string;
  dataset_version: string | null;
  benchmark_name: string | null;
  status: "running" | "completed" | "failed";
  passed: boolean;
  precision: number | null;
  recall: number | null;
  map50: number | null;
  map50_95: number | null;
  per_class_metrics: PerClassEvaluationMetric[];
  confusion_matrix: {
    labels: string[];
    matrix: number[][];
  } | null;
  inference_latency_ms: number | null;
  model_size_mb: number | null;
  sample_count: number | null;
  notes: string | null;
  evaluated_at: string | null;
  created_at: string;
}

/**
 * Dataset health and distribution metrics for VERIFIED DATASET panel.
 */
export interface VerifiedDatasetSummary {
  totalActiveExamples: number;
  uniqueScanRecords: number;
  duplicateScanRecordIds: string[];
  splitCounts: {
    train: number;
    val: number;
    test: number;
  };
  awaitingAnnotationCount: number;
  totalAnnotations: number;
  latestDatasetVersion: string | null;
  latestUpdatedAt: string | null;
  categoryCounts: Record<string, number>;
  imbalanceRatio: number | null;
  underrepresentedClasses: string[];
  splitLeakageDetected: boolean;
  leakedScanRecordIds: string[];
}

/**
 * Generated Ultralytics YOLO export bundle (text files + image source references).
 */
export interface UltralyticsExportFile {
  relativePath: string;
  content: string;
}

export interface UltralyticsExportBundle {
  datasetVersion: string;
  generatedAtIso: string;
  exportedExampleCount: number;
  skippedDuplicateCount: number;
  skippedTestSplitCount: number;
  skippedInvalidCount: number;
  trainCount: number;
  valCount: number;
  dataYaml: string;
  classMappingJson: string;
  trainManifest: string;
  valManifest: string;
  metadataJson: string;
  labelFiles: UltralyticsExportFile[];
  imageFetchList: Array<{
    exampleId: string;
    scanRecordId: string;
    split: "train" | "val";
    storagePath: string;
    targetRelativePath: string;
    labelRelativePath: string;
  }>;
}

export interface PromotionEligibilityResult {
  eligible: boolean;
  reasons: string[];
  warnings: string[];
  deltas: {
    map50: number | null;
    map50_95: number | null;
    precision: number | null;
    recall: number | null;
    latencyMs: number | null;
  };
  regressionDetected: boolean;
}
