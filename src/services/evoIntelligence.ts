import type { SupabaseClient } from "@supabase/supabase-js";
import {
  diagnoseSupabaseConfig,
  ensureSupabaseSession,
  getSupabaseClient,
  hydrateSupabaseRuntimeConfig,
  type SupabaseErrorDetails,
} from "../lib/supabase";
import {
  SUPABASE_SCANS_BUCKET,
  SUPABASE_SCAN_RECORDS_TABLE,
} from "./supabaseScans";
import type { NormalizedBox, WasteCategory } from "../types/eco";
import {
  EVO_ANNOTATION_FORMAT,
  type AdminFeedbackQueueItem,
  type AdminReviewDecision,
  type AdminReviewScanContext,
  type AiEvaluationRunRecord,
  type AiModelVersionRecord,
  type AiTrainingExampleRecord,
  type AiTrainingRunRecord,
  type FeedbackReviewStatus,
  type FeedbackSourceComponent,
  type ModelVersionStatus,
  type NormalizedXywhBox,
  type PerClassEvaluationMetric,
  type PromotionEligibilityResult,
  type ScanFeedbackRecord,
  type ScanFeedbackType,
  type TrainingDatasetSplit,
  type TrainingRunStatus,
  type UltralyticsExportBundle,
  type YoloTrainingAnnotation,
} from "../types/intelligence";
import {
  ACTIVE_YOLO_MODEL_VERSION,
  validateAndBuildAdminReviewRpcInput,
  validateAndBuildFeedbackPayload,
  validateNormalizedXywhBox,
  type FeedbackValidationInput,
} from "../utils/intelligenceValidation";
import { buildZipArchive, type ZipEntryInput } from "../utils/zipBuilder";

export const SUPABASE_SCAN_FEEDBACK_TABLE = "scan_feedback";
export const SUPABASE_AI_TRAINING_EXAMPLES_TABLE = "ai_training_examples";
export const SUPABASE_AI_TRAINING_RUNS_TABLE = "ai_training_runs";
export const SUPABASE_AI_MODEL_VERSIONS_TABLE = "ai_model_versions";
export const SUPABASE_AI_EVALUATION_RUNS_TABLE = "ai_evaluation_runs";

const ADMIN_SIGNED_URL_TTL_SECONDS = 900; // 15-minute temporary signed URLs for admin review & export

export interface ServiceResult<T> {
  ok: boolean;
  data?: T;
  message?: string;
  errorDetails?: SupabaseErrorDetails;
}

function extractErrorDetails(err: unknown, status?: number): SupabaseErrorDetails {
  const obj = (err ?? {}) as Record<string, unknown>;
  return {
    code: typeof obj.code === "string" ? obj.code : undefined,
    status: typeof status === "number" ? status : typeof obj.status === "number" ? obj.status : undefined,
    details: typeof obj.details === "string" ? obj.details : undefined,
    hint: typeof obj.hint === "string" ? obj.hint : undefined,
    rawMessage:
      typeof obj.message === "string"
        ? obj.message
        : err instanceof Error
          ? err.message
          : String(err),
  };
}

function asNullableNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function parseNormalizedBoxJson(raw: unknown): NormalizedXywhBox | null {
  if (!raw || typeof raw !== "object") return null;
  const check = validateNormalizedXywhBox(raw);
  return check.ok ? check.box : null;
}

function mapWasteCategory(raw: unknown): WasteCategory {
  const allowed: WasteCategory[] = [
    "Cardboard",
    "Metal",
    "Plastic",
    "Paper",
    "Organic",
    "Glass",
    "Textile",
    "Other",
  ];
  const str = typeof raw === "string" ? raw : "";
  if ((allowed as string[]).includes(str)) return str as WasteCategory;
  return "Other";
}

function normalizeScanFeedbackRow(raw: Record<string, unknown>): ScanFeedbackRecord {
  const validTypes: ScanFeedbackType[] = [
    "wrong_category",
    "wrong_bbox",
    "missed_object",
    "false_positive",
    "wrong_disposal_guidance",
  ];
  const validSources: FeedbackSourceComponent[] = [
    "yolo_detector",
    "gemini_analysis",
    "disposal_guide",
    "other",
  ];
  const validStatuses: FeedbackReviewStatus[] = [
    "pending",
    "approved",
    "rejected",
    "needs_review",
    "withdrawn",
  ];

  const feedbackType = validTypes.includes(raw.feedback_type as ScanFeedbackType)
    ? (raw.feedback_type as ScanFeedbackType)
    : "wrong_category";
  const sourceComponent = validSources.includes(raw.source_component as FeedbackSourceComponent)
    ? (raw.source_component as FeedbackSourceComponent)
    : "yolo_detector";
  const status = validStatuses.includes(raw.status as FeedbackReviewStatus)
    ? (raw.status as FeedbackReviewStatus)
    : "pending";

  return {
    id: String(raw.id ?? ""),
    scan_record_id: String(raw.scan_record_id ?? ""),
    user_id: String(raw.user_id ?? ""),
    detection_index:
      typeof raw.detection_index === "number" && Number.isInteger(raw.detection_index)
        ? raw.detection_index
        : null,
    feedback_type: feedbackType,
    source_component: sourceComponent,
    model_version: typeof raw.model_version === "string" ? raw.model_version : null,
    predicted_category: typeof raw.predicted_category === "string" ? raw.predicted_category : null,
    suggested_category: typeof raw.suggested_category === "string" ? raw.suggested_category : null,
    predicted_confidence: asNullableNumber(raw.predicted_confidence),
    predicted_bbox: parseNormalizedBoxJson(raw.predicted_bbox),
    suggested_bbox: parseNormalizedBoxJson(raw.suggested_bbox),
    notes: typeof raw.notes === "string" ? raw.notes : null,
    training_consent: raw.training_consent === true,
    training_consent_at:
      typeof raw.training_consent_at === "string" ? raw.training_consent_at : null,
    training_consent_version:
      typeof raw.training_consent_version === "string" ? raw.training_consent_version : null,
    status,
    reviewer_note: typeof raw.reviewer_note === "string" ? raw.reviewer_note : null,
    reviewed_by:
      typeof raw.reviewed_by === "string"
        ? raw.reviewed_by
        : typeof raw.reviewer_id === "string"
          ? raw.reviewer_id
          : null,
    reviewed_at: typeof raw.reviewed_at === "string" ? raw.reviewed_at : null,
    created_at: typeof raw.created_at === "string" ? raw.created_at : new Date().toISOString(),
    updated_at: typeof raw.updated_at === "string" ? raw.updated_at : null,
  };
}

function normalizeTrainingExampleRow(raw: Record<string, unknown>): AiTrainingExampleRecord {
  const splitRaw = String(raw.dataset_split ?? "train");
  const dataset_split: TrainingDatasetSplit =
    splitRaw === "val" || splitRaw === "test" ? splitRaw : "train";

  const rawAnns = Array.isArray(raw.annotations) ? raw.annotations : [];
  const annotations: AiTrainingExampleRecord["annotations"] = [];
  for (const item of rawAnns) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const bbox = parseNormalizedBoxJson(rec.bbox);
    if (!bbox) continue;
    const classId = Number(rec.class_id);
    if (!Number.isInteger(classId) || classId < 0) continue;
    annotations.push({
      class_id: classId,
      class_name: typeof rec.class_name === "string" ? rec.class_name : `class_${classId}`,
      bbox,
    });
  }

  return {
    id: String(raw.id ?? ""),
    scan_record_id: String(raw.scan_record_id ?? ""),
    feedback_id:
      typeof raw.source_feedback_id === "string"
        ? raw.source_feedback_id
        : typeof raw.feedback_id === "string"
          ? raw.feedback_id
          : null,
    storage_path: String(raw.image_storage_path ?? raw.storage_path ?? ""),
    image_width: Number(raw.image_width ?? 0) || 0,
    image_height: Number(raw.image_height ?? 0) || 0,
    annotations,
    annotation_format:
      typeof raw.annotation_format === "string"
        ? raw.annotation_format
        : EVO_ANNOTATION_FORMAT,
    dataset_split,
    dataset_version:
      typeof raw.dataset_version === "string" ? raw.dataset_version : "evo-verified-v1",
    is_active: raw.is_active !== false,
    created_at: typeof raw.created_at === "string" ? raw.created_at : new Date().toISOString(),
    updated_at: typeof raw.updated_at === "string" ? raw.updated_at : null,
  };
}

function normalizeTrainingRunRow(raw: Record<string, unknown>): AiTrainingRunRecord {
  const validStatuses: TrainingRunStatus[] = [
    "prepared",
    "queued",
    "running",
    "completed",
    "failed",
    "cancelled",
  ];
  const status = validStatuses.includes(raw.status as TrainingRunStatus)
    ? (raw.status as TrainingRunStatus)
    : "queued";

  const cfg =
    raw.training_config && typeof raw.training_config === "object"
      ? (raw.training_config as Record<string, unknown>)
      : raw.hyperparameters && typeof raw.hyperparameters === "object"
        ? (raw.hyperparameters as Record<string, unknown>)
        : raw.config && typeof raw.config === "object"
          ? (raw.config as Record<string, unknown>)
          : null;

  const nestedHyperparams =
    cfg?.hyperparameters && typeof cfg.hyperparameters === "object"
      ? (cfg.hyperparameters as Record<string, unknown>)
      : cfg;

  const metricsObj =
    raw.metrics && typeof raw.metrics === "object"
      ? (raw.metrics as Record<string, unknown>)
      : null;

  return {
    id: String(raw.id ?? ""),
    dataset_version:
      typeof raw.dataset_version === "string" ? raw.dataset_version : "evo-verified-v1",
    base_model_version:
      typeof raw.base_model_version === "string" ? raw.base_model_version : null,
    target_model_version:
      typeof raw.target_model_version === "string"
        ? raw.target_model_version
        : typeof cfg?.target_model_version === "string"
          ? cfg.target_model_version
          : null,
    status,
    train_example_count:
      Number(raw.train_example_count ?? raw.train_count ?? cfg?.train_example_count ?? 0) || 0,
    val_example_count:
      Number(raw.val_example_count ?? raw.val_count ?? cfg?.val_example_count ?? 0) || 0,
    hyperparameters: nestedHyperparams,
    metrics: metricsObj,
    logs:
      typeof raw.logs === "string"
        ? raw.logs
        : typeof cfg?.logs === "string"
          ? cfg.logs
          : typeof metricsObj?.logs === "string"
            ? metricsObj.logs
            : null,
    error_message:
      typeof raw.error_message === "string"
        ? raw.error_message
        : typeof metricsObj?.error_message === "string"
          ? metricsObj.error_message
          : null,
    started_at: typeof raw.started_at === "string" ? raw.started_at : null,
    completed_at: typeof raw.completed_at === "string" ? raw.completed_at : null,
    created_at: typeof raw.created_at === "string" ? raw.created_at : new Date().toISOString(),
  };
}

function normalizeModelVersionRow(raw: Record<string, unknown>): AiModelVersionRecord {
  const validStatuses: ModelVersionStatus[] = [
    "candidate",
    "production",
    "archived",
    "rejected",
  ];
  const status = validStatuses.includes(raw.status as ModelVersionStatus)
    ? (raw.status as ModelVersionStatus)
    : "candidate";
  const metricsObj =
    raw.metrics && typeof raw.metrics === "object"
      ? (raw.metrics as Record<string, unknown>)
      : null;

  return {
    id: String(raw.id ?? ""),
    version_tag: String(
      raw.version ?? raw.version_tag ?? raw.model_version ?? raw.id ?? "unknown"
    ),
    model_name: String(raw.model_name ?? raw.name ?? raw.model_family ?? "EVO Waste Detector"),
    architecture: String(raw.model_family ?? raw.architecture ?? "YOLOv8-ONNX"),
    status,
    artifact_storage_path:
      typeof raw.artifact_uri === "string"
        ? raw.artifact_uri
        : typeof raw.artifact_storage_path === "string"
          ? raw.artifact_storage_path
          : typeof raw.artifact_path === "string"
            ? raw.artifact_path
            : null,
    training_run_id:
      typeof raw.training_run_id === "string" ? raw.training_run_id : null,
    dataset_version:
      typeof raw.dataset_version === "string"
        ? raw.dataset_version
        : typeof metricsObj?.dataset_version === "string"
          ? metricsObj.dataset_version
          : null,
    notes: typeof raw.notes === "string" ? raw.notes : null,
    metrics: metricsObj,
    promoted_at: typeof raw.promoted_at === "string" ? raw.promoted_at : null,
    promoted_by:
      typeof raw.promoted_by === "string"
        ? raw.promoted_by
        : typeof raw.created_by === "string"
          ? raw.created_by
          : null,
    created_at: typeof raw.created_at === "string" ? raw.created_at : new Date().toISOString(),
  };
}

function normalizeEvaluationRunRow(raw: Record<string, unknown>): AiEvaluationRunRecord {
  const metricsObj =
    raw.metrics && typeof raw.metrics === "object"
      ? (raw.metrics as Record<string, unknown>)
      : null;

  const statusRaw = String(raw.status ?? metricsObj?.status ?? "completed");
  const status =
    statusRaw === "running" || statusRaw === "failed" ? statusRaw : "completed";

  const perClassRaw = Array.isArray(raw.per_class_metrics) ? raw.per_class_metrics : [];
  const per_class_metrics: PerClassEvaluationMetric[] = perClassRaw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      class_id: asNullableNumber(item.class_id) ?? undefined,
      class_name: String(item.class_name ?? item.category ?? "Unknown"),
      precision: asNullableNumber(item.precision) ?? 0,
      recall: asNullableNumber(item.recall) ?? 0,
      map50: asNullableNumber(item.map50 ?? item.mAP50) ?? 0,
      map50_95: asNullableNumber(item.map50_95 ?? item.mAP50_95) ?? undefined,
      support: asNullableNumber(item.support) ?? undefined,
    }));

  let confusion_matrix: AiEvaluationRunRecord["confusion_matrix"] = null;
  if (raw.confusion_matrix && typeof raw.confusion_matrix === "object") {
    const cm = raw.confusion_matrix as Record<string, unknown>;
    if (Array.isArray(cm.labels) && Array.isArray(cm.matrix)) {
      confusion_matrix = {
        labels: cm.labels.map((l) => String(l)),
        matrix: cm.matrix.map((row) =>
          Array.isArray(row) ? row.map((v) => Number(v) || 0) : []
        ),
      };
    }
  }

  return {
    id: String(raw.id ?? ""),
    model_version_id: String(raw.model_version_id ?? ""),
    baseline_model_version_id:
      typeof raw.baseline_model_version_id === "string"
        ? raw.baseline_model_version_id
        : typeof metricsObj?.baseline_model_version_id === "string"
          ? metricsObj.baseline_model_version_id
          : null,
    dataset_split: String(raw.dataset_split ?? metricsObj?.dataset_split ?? "test"),
    dataset_version:
      typeof raw.dataset_version === "string" ? raw.dataset_version : null,
    benchmark_name:
      typeof raw.benchmark_name === "string"
        ? raw.benchmark_name
        : typeof metricsObj?.benchmark_name === "string"
          ? metricsObj.benchmark_name
          : null,
    status,
    passed: raw.passed === true,
    precision: asNullableNumber(raw.precision ?? metricsObj?.precision),
    recall: asNullableNumber(raw.recall ?? metricsObj?.recall),
    map50: asNullableNumber(raw.map50 ?? raw.mAP50 ?? metricsObj?.map50 ?? metricsObj?.mAP50),
    map50_95: asNullableNumber(
      raw.map50_95 ?? raw.mAP50_95 ?? metricsObj?.map50_95 ?? metricsObj?.mAP50_95
    ),
    per_class_metrics,
    confusion_matrix,
    inference_latency_ms: asNullableNumber(
      raw.inference_latency_ms ??
        raw.latency_ms ??
        metricsObj?.inference_latency_ms ??
        metricsObj?.latency_ms
    ),
    model_size_mb: asNullableNumber(raw.model_size_mb ?? metricsObj?.model_size_mb),
    sample_count: asNullableNumber(raw.sample_count ?? metricsObj?.sample_count),
    notes:
      typeof raw.notes === "string"
        ? raw.notes
        : typeof metricsObj?.notes === "string"
          ? metricsObj.notes
          : null,
    evaluated_at:
      typeof raw.evaluated_at === "string"
        ? raw.evaluated_at
        : typeof raw.created_at === "string"
          ? raw.created_at
          : null,
    created_at: typeof raw.created_at === "string" ? raw.created_at : new Date().toISOString(),
  };
}

/**
 * Checks whether the currently authenticated Supabase user is a verified EVO admin.
 * Strictly relies on `public.is_evo_admin()` RPC — NEVER checks frontend email/userId lists.
 */
export async function checkIsEvoAdmin(
  injectedClient?: SupabaseClient | null
): Promise<{
  configured: boolean;
  authenticated: boolean;
  isAdmin: boolean;
  userId: string | null;
  email: string | null;
  error?: string;
}> {
  if (!injectedClient) {
    await hydrateSupabaseRuntimeConfig();
    const diag = diagnoseSupabaseConfig();
    if (!diag.ok) {
      return {
        configured: false,
        authenticated: false,
        isAdmin: false,
        userId: null,
        email: null,
        error: diag.message,
      };
    }
  }

  const client = injectedClient ?? getSupabaseClient();
  if (!client) {
    return {
      configured: false,
      authenticated: false,
      isAdmin: false,
      userId: null,
      email: null,
      error: "Supabase client is not configured.",
    };
  }

  try {
    const { data: sessionData, error: sessionError } = await client.auth.getSession();
    if (sessionError || !sessionData.session?.user) {
      return {
        configured: true,
        authenticated: false,
        isAdmin: false,
        userId: null,
        email: null,
      };
    }

    const user = sessionData.session.user;
    const { data, error } = await client.rpc("is_evo_admin");
    if (error) {
      return {
        configured: true,
        authenticated: true,
        isAdmin: false,
        userId: user.id,
        email: user.email ?? null,
        error: `Admin verification RPC failed: ${error.message}`,
      };
    }

    return {
      configured: true,
      authenticated: true,
      isAdmin: data === true,
      userId: user.id,
      email: user.email ?? null,
    };
  } catch (err) {
    return {
      configured: true,
      authenticated: false,
      isAdmin: false,
      userId: null,
      email: null,
      error: err instanceof Error ? err.message : "Failed to verify EVO administrator access.",
    };
  }
}

/**
 * Inserts a validated user AI correction into public.scan_feedback.
 * Only authenticated users may submit corrections for their own scan records.
 */
export async function submitScanFeedbackToSupabase(
  input: Omit<FeedbackValidationInput, "userId"> & { userId?: string }
): Promise<ServiceResult<ScanFeedbackRecord>> {
  const auth = await ensureSupabaseSession();
  if (!auth.ok) {
    return {
      ok: false,
      message: auth.message,
      errorDetails: auth.errorDetails,
    };
  }

  const validated = validateAndBuildFeedbackPayload({
    ...input,
    userId: auth.userId,
    modelVersion: input.modelVersion || ACTIVE_YOLO_MODEL_VERSION,
  });

  if (!validated.ok) {
    return { ok: false, message: validated.error };
  }

  try {
    const { data, error, status } = await auth.client
      .from(SUPABASE_SCAN_FEEDBACK_TABLE)
      .insert(validated.payload)
      .select("*")
      .single();

    if (error || !data) {
      const details = extractErrorDetails(error, status);
      const isRls = details.code === "42501" || status === 401 || status === 403;
      return {
        ok: false,
        message: isRls
          ? "Permission denied while saving feedback. Ensure this scan belongs to your active signed-in account."
          : `Failed to save AI correction feedback: ${details.rawMessage}`,
        errorDetails: details,
      };
    }

    return {
      ok: true,
      data: normalizeScanFeedbackRow(data as Record<string, unknown>),
    };
  } catch (err) {
    const details = extractErrorDetails(err);
    return {
      ok: false,
      message: `Failed to submit feedback: ${details.rawMessage}`,
      errorDetails: details,
    };
  }
}

/**
 * Fetches the current authenticated user's own scan feedback rows (optionally filtered by scanRecordId).
 */
export async function fetchUserScanFeedback(
  scanRecordId?: string
): Promise<ServiceResult<ScanFeedbackRecord[]>> {
  const auth = await ensureSupabaseSession();
  if (!auth.ok) {
    return { ok: false, message: auth.message, errorDetails: auth.errorDetails };
  }

  try {
    let query = auth.client
      .from(SUPABASE_SCAN_FEEDBACK_TABLE)
      .select("*")
      .eq("user_id", auth.userId)
      .order("created_at", { ascending: false })
      .limit(100);

    if (scanRecordId) {
      query = query.eq("scan_record_id", scanRecordId);
    }

    const { data, error, status } = await query;
    if (error) {
      const details = extractErrorDetails(error, status);
      return {
        ok: false,
        message: `Could not load your submitted feedback: ${details.rawMessage}`,
        errorDetails: details,
      };
    }

    const rows = Array.isArray(data)
      ? data.map((row) => normalizeScanFeedbackRow(row as Record<string, unknown>))
      : [];
    return { ok: true, data: rows };
  } catch (err) {
    const details = extractErrorDetails(err);
    return {
      ok: false,
      message: `Could not load your submitted feedback: ${details.rawMessage}`,
      errorDetails: details,
    };
  }
}

/**
 * Withdraws a user's feedback submission and revokes training-data consent.
 * Attempts to revoke consent / delete the user's own row via RLS-scoped operations.
 */
export async function withdrawUserScanFeedback(
  feedbackId: string
): Promise<ServiceResult<{ withdrawn: boolean; deleted: boolean }>> {
  const auth = await ensureSupabaseSession();
  if (!auth.ok) {
    return { ok: false, message: auth.message, errorDetails: auth.errorDetails };
  }

  try {
    // First attempt to explicitly revoke training consent & mark withdrawn on user's own row
    const { data: updated, error: updateErr } = await auth.client
      .from(SUPABASE_SCAN_FEEDBACK_TABLE)
      .update({
        training_consent: false,
        training_consent_at: null,
        status: "withdrawn",
      })
      .eq("id", feedbackId)
      .eq("user_id", auth.userId)
      .select("id");

    if (!updateErr && Array.isArray(updated) && updated.length > 0) {
      return { ok: true, data: { withdrawn: true, deleted: false } };
    }

    // Fallback: if RLS permits DELETE on pending/own feedback instead of status update
    const { data: deleted, error: deleteErr, status } = await auth.client
      .from(SUPABASE_SCAN_FEEDBACK_TABLE)
      .delete()
      .eq("id", feedbackId)
      .eq("user_id", auth.userId)
      .select("id");

    if (deleteErr) {
      const details = extractErrorDetails(deleteErr, status);
      return {
        ok: false,
        message: `Unable to withdraw feedback: ${details.rawMessage}`,
        errorDetails: details,
      };
    }

    if (Array.isArray(deleted) && deleted.length > 0) {
      return { ok: true, data: { withdrawn: true, deleted: true } };
    }

    return {
      ok: false,
      message:
        "Feedback could not be modified (it may already be finalized or protected by policy).",
    };
  } catch (err) {
    const details = extractErrorDetails(err);
    return {
      ok: false,
      message: `Unable to withdraw feedback: ${details.rawMessage}`,
      errorDetails: details,
    };
  }
}

async function requireAdminClient(): Promise<
  | { ok: true; client: SupabaseClient; userId: string }
  | { ok: false; message: string }
> {
  const check = await checkIsEvoAdmin();
  if (!check.configured) {
    return { ok: false, message: check.error || "Supabase is not configured." };
  }
  if (!check.authenticated) {
    return { ok: false, message: "Sign in with an administrator account to access EVO Intelligence." };
  }
  if (!check.isAdmin) {
    return {
      ok: false,
      message: check.error || "Administrator access denied by public.is_evo_admin().",
    };
  }
  const client = getSupabaseClient();
  if (!client || !check.userId) {
    return { ok: false, message: "Supabase client unavailable." };
  }
  return { ok: true, client, userId: check.userId };
}

function parseScanContext(
  row: Record<string, unknown>,
  signedMap: Map<string, string>
): AdminReviewScanContext {
  const detectionsPayload = (row.detections ?? {}) as Record<string, unknown>;
  const rawObjects = Array.isArray(detectionsPayload.objects)
    ? detectionsPayload.objects
    : Array.isArray(row.detections)
      ? row.detections
      : [];

  const detections: AdminReviewScanContext["detections"] = [];
  rawObjects.forEach((item, idx) => {
    if (!item || typeof item !== "object") return;
    const obj = item as Record<string, unknown>;
    const rawBox = Array.isArray(obj.box2d) && obj.box2d.length === 4
      ? (obj.box2d.map((v) => Number(v) || 0) as NormalizedBox)
      : ([100, 100, 900, 900] as NormalizedBox);

    detections.push({
      detectionIndex: idx,
      objectId: typeof obj.objectId === "string" ? obj.objectId : `OBJ-${String(idx + 1).padStart(2, "0")}`,
      detectedClass:
        typeof obj.detectedClass === "string"
          ? obj.detectedClass
          : typeof obj.category === "string"
            ? obj.category
            : "Other",
      displayLabel:
        typeof obj.displayLabel === "string"
          ? obj.displayLabel
          : typeof obj.detectedClass === "string"
            ? obj.detectedClass
            : `Object ${idx + 1}`,
      refinedTitle: typeof obj.refinedTitle === "string" ? obj.refinedTitle : undefined,
      category: mapWasteCategory(obj.category),
      confidence: asNullableNumber(obj.confidence) ?? 0.5,
      box2d: rawBox,
      detectionSource:
        typeof obj.detectionSource === "string" ? obj.detectionSource : undefined,
      disposalInstructions:
        typeof obj.disposalInstructions === "string" ? obj.disposalInstructions : undefined,
    });
  });

  const storagePath = String(row.storage_path ?? "");
  const annotatedPath =
    typeof row.annotated_storage_path === "string" && row.annotated_storage_path.trim()
      ? row.annotated_storage_path.trim()
      : null;

  return {
    id: String(row.id ?? ""),
    user_id: String(row.user_id ?? ""),
    batch_id: typeof row.batch_id === "string" ? row.batch_id : null,
    storage_path: storagePath,
    annotated_storage_path: annotatedPath,
    original_file_name: String(row.original_file_name ?? "scan.jpg"),
    mime_type: String(row.mime_type ?? "image/jpeg"),
    file_size_bytes: Number(row.file_size_bytes ?? 0) || 0,
    scanner_mode: String(row.scanner_mode ?? "single"),
    image_width: Number(detectionsPayload.imageWidth ?? 0) || 0,
    image_height: Number(detectionsPayload.imageHeight ?? 0) || 0,
    model_used:
      typeof detectionsPayload.modelUsed === "string" ? detectionsPayload.modelUsed : null,
    detections,
    created_at: typeof row.created_at === "string" ? row.created_at : new Date().toISOString(),
    originalSignedUrl: storagePath ? signedMap.get(storagePath) ?? null : null,
    annotatedSignedUrl: annotatedPath ? signedMap.get(annotatedPath) ?? null : null,
  };
}

/**
 * Admin-only: fetches feedback submissions joined with their scan records and
 * separate temporary signed URLs for both untouched original and AI-annotated images.
 */
export async function fetchAdminFeedbackQueue(options?: {
  status?: FeedbackReviewStatus | "all";
  limit?: number;
}): Promise<ServiceResult<AdminFeedbackQueueItem[]>> {
  const admin = await requireAdminClient();
  if (!admin.ok) return { ok: false, message: admin.message };

  try {
    let query = admin.client
      .from(SUPABASE_SCAN_FEEDBACK_TABLE)
      .select("*")
      .order("created_at", { ascending: false })
      .limit(options?.limit ?? 120);

    if (options?.status && options.status !== "all") {
      query = query.eq("status", options.status);
    }

    const { data: feedbackRows, error: fbErr, status } = await query;
    if (fbErr) {
      const details = extractErrorDetails(fbErr, status);
      return {
        ok: false,
        message: `Failed to load feedback queue: ${details.rawMessage}`,
        errorDetails: details,
      };
    }

    const feedbacks = (Array.isArray(feedbackRows) ? feedbackRows : []).map((row) =>
      normalizeScanFeedbackRow(row as Record<string, unknown>)
    );

    const uniqueScanIds = Array.from(
      new Set(feedbacks.map((f) => f.scan_record_id).filter(Boolean))
    );

    const scanRowsMap = new Map<string, Record<string, unknown>>();
    const storagePathsToSign: string[] = [];

    if (uniqueScanIds.length > 0) {
      const { data: scansData } = await admin.client
        .from(SUPABASE_SCAN_RECORDS_TABLE)
        .select("*")
        .in("id", uniqueScanIds);

      if (Array.isArray(scansData)) {
        for (const s of scansData) {
          const rec = s as Record<string, unknown>;
          const id = String(rec.id ?? "");
          if (!id) continue;
          scanRowsMap.set(id, rec);
          if (typeof rec.storage_path === "string" && rec.storage_path.trim()) {
            storagePathsToSign.push(rec.storage_path.trim());
          }
          if (
            typeof rec.annotated_storage_path === "string" &&
            rec.annotated_storage_path.trim()
          ) {
            storagePathsToSign.push(rec.annotated_storage_path.trim());
          }
        }
      }
    }

    const signedUrlMap = new Map<string, string>();
    const uniquePaths = Array.from(new Set(storagePathsToSign));
    if (uniquePaths.length > 0) {
      const { data: signedList } = await admin.client.storage
        .from(SUPABASE_SCANS_BUCKET)
        .createSignedUrls(uniquePaths, ADMIN_SIGNED_URL_TTL_SECONDS);

      if (Array.isArray(signedList)) {
        for (const item of signedList) {
          if (item?.path && item?.signedUrl && !item.error) {
            signedUrlMap.set(item.path, item.signedUrl);
          }
        }
      }
    }

    const queue: AdminFeedbackQueueItem[] = feedbacks.map((feedback) => {
      const rawScan = scanRowsMap.get(feedback.scan_record_id);
      return {
        feedback,
        scan: rawScan ? parseScanContext(rawScan, signedUrlMap) : null,
      };
    });

    return { ok: true, data: queue };
  } catch (err) {
    const details = extractErrorDetails(err);
    return {
      ok: false,
      message: `Failed to load admin feedback queue: ${details.rawMessage}`,
      errorDetails: details,
    };
  }
}

/**
 * Admin-only: approves, rejects, or requests further review for a feedback submission
 * strictly through `public.admin_review_scan_feedback()`.
 * Never inserts directly into `public.ai_training_examples` from the browser.
 */
export async function submitAdminFeedbackReviewRpc(params: {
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
}): Promise<ServiceResult<{ createsTrainingExample: boolean; rpcResult: unknown }>> {
  const admin = await requireAdminClient();
  if (!admin.ok) return { ok: false, message: admin.message };

  const validated = validateAndBuildAdminReviewRpcInput(params);
  if (!validated.ok) {
    return { ok: false, message: validated.error };
  }

  try {
    const { data, error, status } = await admin.client.rpc(
      "admin_review_scan_feedback",
      validated.rpcInput
    );

    if (error) {
      const details = extractErrorDetails(error, status);
      return {
        ok: false,
        message: `admin_review_scan_feedback RPC failed: ${details.rawMessage}`,
        errorDetails: details,
      };
    }

    return {
      ok: true,
      data: {
        createsTrainingExample: validated.createsTrainingExample,
        rpcResult: data,
      },
    };
  } catch (err) {
    const details = extractErrorDetails(err);
    return {
      ok: false,
      message: `admin_review_scan_feedback RPC error: ${details.rawMessage}`,
      errorDetails: details,
    };
  }
}

/**
 * Admin-only: fetches verified training examples from public.ai_training_examples.
 */
export async function fetchVerifiedTrainingExamples(): Promise<
  ServiceResult<AiTrainingExampleRecord[]>
> {
  const admin = await requireAdminClient();
  if (!admin.ok) return { ok: false, message: admin.message };

  try {
    const { data, error, status } = await admin.client
      .from(SUPABASE_AI_TRAINING_EXAMPLES_TABLE)
      .select("*")
      .order("created_at", { ascending: false })
      .limit(1000);

    if (error) {
      const details = extractErrorDetails(error, status);
      return {
        ok: false,
        message: `Failed to load verified training dataset: ${details.rawMessage}`,
        errorDetails: details,
      };
    }

    const rows = (Array.isArray(data) ? data : []).map((row) =>
      normalizeTrainingExampleRow(row as Record<string, unknown>)
    );
    return { ok: true, data: rows };
  } catch (err) {
    const details = extractErrorDetails(err);
    return {
      ok: false,
      message: `Failed to load verified training dataset: ${details.rawMessage}`,
      errorDetails: details,
    };
  }
}

/**
 * Admin-only: builds a downloadable Ultralytics YOLO `.zip` archive containing:
 * - data.yaml
 * - class_mapping.json
 * - train.txt / val.txt
 * - dataset_metadata.json
 * - labels/train/*.txt & labels/val/*.txt
 * - Optionally downloads untouched original photographs from private EVO-Scans via temporary signed URLs
 *   (NEVER annotated copies).
 */
export async function buildDownloadableYoloZip(
  bundle: UltralyticsExportBundle,
  options?: { includeOriginalImages?: boolean }
): Promise<
  ServiceResult<{
    zipBytes: Uint8Array;
    downloadedImages: number;
    failedImages: number;
    filename: string;
  }>
> {
  const entries: ZipEntryInput[] = [
    { path: "data.yaml", data: bundle.dataYaml },
    { path: "class_mapping.json", data: bundle.classMappingJson },
    { path: "train.txt", data: bundle.trainManifest },
    { path: "val.txt", data: bundle.valManifest },
    { path: "dataset_metadata.json", data: bundle.metadataJson },
    ...bundle.labelFiles.map((f) => ({ path: f.relativePath, data: f.content })),
  ];

  let downloadedImages = 0;
  let failedImages = 0;

  if (options?.includeOriginalImages && bundle.imageFetchList.length > 0) {
    const admin = await requireAdminClient();
    if (!admin.ok) return { ok: false, message: admin.message };

    const paths = bundle.imageFetchList.map((i) => i.storagePath);
    const { data: signedList, error } = await admin.client.storage
      .from(SUPABASE_SCANS_BUCKET)
      .createSignedUrls(paths, ADMIN_SIGNED_URL_TTL_SECONDS);

    if (error) {
      return {
        ok: false,
        message: `Could not create temporary signed URLs for original images: ${error.message}`,
      };
    }

    const urlByPath = new Map<string, string>();
    if (Array.isArray(signedList)) {
      for (const item of signedList) {
        if (item?.path && item?.signedUrl && !item.error) {
          urlByPath.set(item.path, item.signedUrl);
        }
      }
    }

    for (const sample of bundle.imageFetchList) {
      const signedUrl = urlByPath.get(sample.storagePath);
      if (!signedUrl) {
        failedImages += 1;
        continue;
      }
      try {
        const res = await fetch(signedUrl);
        if (!res.ok) {
          failedImages += 1;
          continue;
        }
        const buf = new Uint8Array(await res.arrayBuffer());
        entries.push({ path: sample.targetRelativePath, data: buf });
        downloadedImages += 1;
      } catch {
        failedImages += 1;
      }
    }
  }

  const zipBytes = buildZipArchive(entries);
  const safeVersion = bundle.datasetVersion.replace(/[^a-zA-Z0-9._-]/g, "-");
  const filename = `evo-yolo-dataset-${safeVersion}.zip`;

  return {
    ok: true,
    data: {
      zipBytes,
      downloadedImages,
      failedImages,
      filename,
    },
  };
}

/**
 * Admin-only: fetches training runs from public.ai_training_runs.
 */
export async function fetchAiTrainingRuns(): Promise<ServiceResult<AiTrainingRunRecord[]>> {
  const admin = await requireAdminClient();
  if (!admin.ok) return { ok: false, message: admin.message };

  try {
    const { data, error, status } = await admin.client
      .from(SUPABASE_AI_TRAINING_RUNS_TABLE)
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) {
      const details = extractErrorDetails(error, status);
      return {
        ok: false,
        message: `Failed to load training runs: ${details.rawMessage}`,
        errorDetails: details,
      };
    }

    const rows = (Array.isArray(data) ? data : []).map((row) =>
      normalizeTrainingRunRow(row as Record<string, unknown>)
    );
    return { ok: true, data: rows };
  } catch (err) {
    const details = extractErrorDetails(err);
    return {
      ok: false,
      message: `Failed to load training runs: ${details.rawMessage}`,
      errorDetails: details,
    };
  }
}

/**
 * Admin-only: records a prepared dataset training job in public.ai_training_runs.
 * Does NOT fabricate training completion or fake metrics.
 */
export async function prepareBatchTrainingRun(params: {
  datasetVersion: string;
  baseModelVersion: string;
  targetModelVersion: string;
  trainExampleCount: number;
  valExampleCount: number;
  hyperparameters?: Record<string, unknown>;
}): Promise<ServiceResult<AiTrainingRunRecord>> {
  const admin = await requireAdminClient();
  if (!admin.ok) return { ok: false, message: admin.message };

  if (params.trainExampleCount <= 0) {
    return {
      ok: false,
      message: "At least one verified training example in the 'train' split is required to prepare a dataset batch.",
    };
  }

  try {
    const { data, error, status } = await admin.client
      .from(SUPABASE_AI_TRAINING_RUNS_TABLE)
      .insert({
        dataset_version: params.datasetVersion,
        base_model_version: params.baseModelVersion,
        status: "queued",
        triggered_by: admin.userId,
        training_config: {
          target_model_version: params.targetModelVersion,
          train_example_count: params.trainExampleCount,
          val_example_count: params.valExampleCount,
          hyperparameters: params.hyperparameters ?? {
            imgsz: 256,
            epochs: 30,
            batch: 16,
            freeze: 10,
            lr0: 0.001,
            export_format: "onnx",
          },
          logs: "Dataset manifest prepared. Waiting for external GPU Ultralytics YOLO fine-tuning runner.",
        },
      })
      .select("*")
      .single();

    if (error || !data) {
      const details = extractErrorDetails(error, status);
      return {
        ok: false,
        message: `Could not create prepared training run: ${details.rawMessage}`,
        errorDetails: details,
      };
    }

    return { ok: true, data: normalizeTrainingRunRow(data as Record<string, unknown>) };
  } catch (err) {
    const details = extractErrorDetails(err);
    return {
      ok: false,
      message: `Could not create prepared training run: ${details.rawMessage}`,
      errorDetails: details,
    };
  }
}

/**
 * Admin-only: cancels a prepared or queued training job.
 */
export async function cancelQueuedTrainingRun(
  runId: string
): Promise<ServiceResult<AiTrainingRunRecord>> {
  const admin = await requireAdminClient();
  if (!admin.ok) return { ok: false, message: admin.message };

  try {
    const { data, error, status } = await admin.client
      .from(SUPABASE_AI_TRAINING_RUNS_TABLE)
      .update({
        status: "cancelled",
        completed_at: new Date().toISOString(),
      })
      .eq("id", runId)
      .in("status", ["prepared", "queued"])
      .select("*")
      .single();

    if (error || !data) {
      const details = extractErrorDetails(error, status);
      return {
        ok: false,
        message: `Could not cancel training run: ${details.rawMessage}`,
        errorDetails: details,
      };
    }

    return { ok: true, data: normalizeTrainingRunRow(data as Record<string, unknown>) };
  } catch (err) {
    const details = extractErrorDetails(err);
    return {
      ok: false,
      message: `Could not cancel training run: ${details.rawMessage}`,
      errorDetails: details,
    };
  }
}

export interface ExternalRunnerStatus {
  configured: boolean;
  runnerType: string;
  baseWeightsAvailableInRepo: boolean;
  activeInferenceArtifact: string;
  message: string;
}

/**
 * Checks whether an external fine-tuning runner is configured on the server.
 * Never fabricates training availability.
 */
export async function fetchExternalTrainingRunnerStatus(): Promise<ExternalRunnerStatus> {
  try {
    const res = await fetch("/api/intelligence/training-runner/status");
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as ExternalRunnerStatus;
  } catch {
    return {
      configured: false,
      runnerType: "none",
      baseWeightsAvailableInRepo: false,
      activeInferenceArtifact: "/public/waste_yolo_v2_best.onnx",
      message:
        "External Ultralytics YOLO training runner is not configured. Export the verified dataset and run training/train_evo_yolo.py on a GPU host with trainable .pt weights.",
    };
  }
}

/**
 * Admin-only: fetches model versions from public.ai_model_versions.
 */
export async function fetchAiModelVersions(): Promise<ServiceResult<AiModelVersionRecord[]>> {
  const admin = await requireAdminClient();
  if (!admin.ok) return { ok: false, message: admin.message };

  try {
    const { data, error, status } = await admin.client
      .from(SUPABASE_AI_MODEL_VERSIONS_TABLE)
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) {
      const details = extractErrorDetails(error, status);
      return {
        ok: false,
        message: `Failed to load model versions: ${details.rawMessage}`,
        errorDetails: details,
      };
    }

    const rows = (Array.isArray(data) ? data : []).map((row) =>
      normalizeModelVersionRow(row as Record<string, unknown>)
    );
    return { ok: true, data: rows };
  } catch (err) {
    const details = extractErrorDetails(err);
    return {
      ok: false,
      message: `Failed to load model versions: ${details.rawMessage}`,
      errorDetails: details,
    };
  }
}

/**
 * Admin-only: fetches evaluation runs from public.ai_evaluation_runs.
 */
export async function fetchAiEvaluationRuns(): Promise<ServiceResult<AiEvaluationRunRecord[]>> {
  const admin = await requireAdminClient();
  if (!admin.ok) return { ok: false, message: admin.message };

  try {
    const { data, error, status } = await admin.client
      .from(SUPABASE_AI_EVALUATION_RUNS_TABLE)
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);

    if (error) {
      const details = extractErrorDetails(error, status);
      return {
        ok: false,
        message: `Failed to load evaluation runs: ${details.rawMessage}`,
        errorDetails: details,
      };
    }

    const rows = (Array.isArray(data) ? data : []).map((row) =>
      normalizeEvaluationRunRow(row as Record<string, unknown>)
    );
    return { ok: true, data: rows };
  } catch (err) {
    const details = extractErrorDetails(err);
    return {
      ok: false,
      message: `Failed to load evaluation runs: ${details.rawMessage}`,
      errorDetails: details,
    };
  }
}

/**
 * Admin-only: promotes a validated model version (or rolls back to an archived model version)
 * strictly through `public.promote_ai_model_version()`.
 */
export async function promoteAiModelVersionRpc(
  modelVersionId: string,
  eligibility: PromotionEligibilityResult
): Promise<ServiceResult<unknown>> {
  if (!eligibility.eligible) {
    return {
      ok: false,
      message: `Promotion blocked by safety checks: ${eligibility.reasons.join(" ")}`,
    };
  }

  const admin = await requireAdminClient();
  if (!admin.ok) return { ok: false, message: admin.message };

  try {
    const { data, error, status } = await admin.client.rpc("promote_ai_model_version", {
      p_model_version_id: modelVersionId,
    });

    if (error) {
      const details = extractErrorDetails(error, status);
      return {
        ok: false,
        message: `promote_ai_model_version RPC failed: ${details.rawMessage}`,
        errorDetails: details,
      };
    }

    return { ok: true, data };
  } catch (err) {
    const details = extractErrorDetails(err);
    return {
      ok: false,
      message: `promote_ai_model_version RPC error: ${details.rawMessage}`,
      errorDetails: details,
    };
  }
}

export interface AdminGeminiUsageCounter {
  totalRequests: number;
  succeeded: number;
  failed: number;
  rateLimited429: number;
  transient503: number;
  timeouts: number;
  inFlight: number;
  promptTokens: number;
  candidatesTokens: number;
  totalTokens: number;
  lastRequestAt: string | null;
}

export interface AdminGeminiPoolStatus {
  configuredKeyCount: number;
  availableKeyCount: number;
  maxSlots: number;
  activeSlot: number | null;
  activeFingerprint: string | null;
  activeProjectId: string | null;
  duplicateSlotsSkipped: Array<{ slot: number; envVar: string; duplicateOfSlot: number }>;
  invalidSlotsSkipped: Array<{ slot: number; envVar: string; reason: string }>;
  unavailableCredentials: Array<{
    slot: number;
    envVar: string;
    fingerprint: string;
    projectId: string;
    health: "healthy" | "unavailable" | "project_misconfigured";
    reason: string | null;
    since: string | null;
  }>;
  lastFailure: {
    at: string;
    category: string;
    httpStatus: number;
    feature: "scanner" | "evoguide";
    requestType: string;
    model: string;
    slot: number | null;
    projectId: string;
    reason: string;
  } | null;
  slots: Array<{
    slot: number;
    envVar: string;
    fingerprint: string;
    projectId: string;
    health: "healthy" | "unavailable" | "project_misconfigured";
    isActive: boolean;
    failureCategory: string | null;
    lastFailureReason: string | null;
    unavailableSince: string | null;
    totalRequests: number;
    consecutiveFailures: number;
  }>;
  quotaStatus: Array<{
    projectId: string;
    model: string;
    status: "ok" | "rate_limited" | "daily_quota_exhausted";
    quotaScope: "rpm" | "tpm" | "rpd" | null;
    cooldownUntil: string | null;
    remainingCooldownMs: number;
    lastQuotaMetric: string | null;
    lastErrorReason: string | null;
  }>;
  projectConfigStatus: Array<{
    projectId: string;
    status: "ok" | "misconfigured";
    cooldownUntil: string | null;
    reason: string | null;
  }>;
  capacityProtection: {
    scannerInFlight: number;
    evoguideInFlight: number;
    maxConcurrentScanner: number;
    maxConcurrentEvoGuide: number;
    evoguideDegradedUnderScannerLoad: boolean;
  };
  usage: {
    byProject: Record<string, AdminGeminiUsageCounter>;
    byModel: Record<string, AdminGeminiUsageCounter>;
    byProjectModel: Record<string, AdminGeminiUsageCounter>;
    byFeature: Record<"scanner" | "evoguide", AdminGeminiUsageCounter>;
    byRequestType: Record<string, AdminGeminiUsageCounter>;
  };
}

/**
 * Admin-only: retrieves sanitized server-side Gemini key pool health, quota status,
 * and Scanner/EvoGuide usage counters (verified server-side via public.is_evo_admin()).
 */
export async function fetchAdminGeminiStatus(): Promise<ServiceResult<AdminGeminiPoolStatus>> {
  const admin = await requireAdminClient();
  if (!admin.ok) return { ok: false, message: admin.message };

  try {
    const {
      data: { session },
    } = await admin.client.auth.getSession();
    const token = session?.access_token;
    if (!token) {
      return { ok: false, message: "No active admin session token available." };
    }

    const res = await fetch("/api/admin/gemini-status", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    const payload = (await res.json().catch(() => null)) as {
      ok?: boolean;
      status?: AdminGeminiPoolStatus;
      error?: string;
    } | null;

    if (!res.ok || !payload?.ok || !payload.status) {
      return {
        ok: false,
        message: payload?.error || `Failed to load Gemini pool status (HTTP ${res.status}).`,
      };
    }

    return { ok: true, data: payload.status };
  } catch (err) {
    const details = extractErrorDetails(err);
    return {
      ok: false,
      message: `Failed to fetch Gemini pool status: ${details.rawMessage}`,
      errorDetails: details,
    };
  }
}

/**
 * Admin-only: triggers safe operational recovery on the server-side GeminiKeyManager
 * (re-enabling repaired slots, optionally reloading env secrets or clearing transient cooldowns).
 */
export async function recoverAdminGeminiStatus(options?: {
  slot?: number;
  clearQuotas?: boolean;
  reloadEnv?: boolean;
}): Promise<ServiceResult<AdminGeminiPoolStatus>> {
  const admin = await requireAdminClient();
  if (!admin.ok) return { ok: false, message: admin.message };

  try {
    const {
      data: { session },
    } = await admin.client.auth.getSession();
    const token = session?.access_token;
    if (!token) {
      return { ok: false, message: "No active admin session token available." };
    }

    const res = await fetch("/api/admin/gemini-status/recover", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        ...(options?.slot !== undefined ? { slot: options.slot } : {}),
        clearQuotas: options?.clearQuotas === true,
        reloadEnv: options?.reloadEnv === true,
      }),
    });

    const payload = (await res.json().catch(() => null)) as {
      ok?: boolean;
      status?: AdminGeminiPoolStatus;
      error?: string;
    } | null;

    if (!res.ok || !payload?.ok || !payload.status) {
      return {
        ok: false,
        message: payload?.error || `Failed to recover Gemini pool status (HTTP ${res.status}).`,
      };
    }

    return { ok: true, data: payload.status };
  } catch (err) {
    const details = extractErrorDetails(err);
    return {
      ok: false,
      message: `Failed to recover Gemini pool status: ${details.rawMessage}`,
      errorDetails: details,
    };
  }
}

