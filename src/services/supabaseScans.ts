import { MATERIAL_DATABASE, WASTE_CATEGORIES } from "../data/wasteDatabase";
import {
  ensureSupabaseSession,
  formatSupabaseErrorSummary,
  type SupabaseAuthResolution,
  type SupabaseErrorCategory,
  type SupabaseErrorDetails,
} from "../lib/supabase";
import type { NormalizedBox, Point2D, WasteCategory } from "../types/eco";
import type {
  DetectionSource,
  YoloDetectedObject,
  YoloScanSession,
} from "../types/yolo";
import { coerceCategory } from "../utils/ecoLogic";
import { createEmptyCategoryCounts } from "../utils/hybridFusion";
import { getEffectiveObjectCategory } from "../utils/scannerExperience";
import {
  assignObjectColor,
  box2dToPolygon,
  isSuccessfulScanSession,
  LOW_CONFIDENCE_THRESHOLD,
} from "../utils/yoloPipeline";
import {
  createAnnotatedImageBlob,
  resolveAnnotatedFilename,
} from "../utils/createAnnotatedImage";
import { stripImageMetadataBlob } from "../utils/stripImageMetadata";

export const SUPABASE_SCANS_BUCKET = "EVO-Scans";
export const SUPABASE_SCAN_RECORDS_TABLE = "scan_records";
export const RESUMABLE_UPLOAD_THRESHOLD_BYTES = 6 * 1024 * 1024;
export const MAX_SCAN_UPLOAD_BYTES = 10 * 1024 * 1024;
export const SIGNED_URL_TTL_SECONDS = 3600;
export const CLOUD_SCANS_CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * Validates that a Supabase storage path is strictly confined to the authenticated
 * user's folder (`${userId}/...`) with zero path traversal segments, backslashes,
 * empty segments, or control characters.
 */
export function isSafeUserScopedStoragePath(storagePath: string, userId: string): boolean {
  if (!storagePath || !userId) return false;
  if (
    storagePath.includes("\\") ||
    storagePath.includes("\0") ||
    /[\r\n]/.test(storagePath) ||
    storagePath.startsWith("/") ||
    storagePath.includes("//")
  ) {
    return false;
  }
  const segments = storagePath.split("/");
  if (segments.length < 2) return false;
  if (segments[0] !== userId) return false;
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") return false;
  }
  return true;
}

export interface UserScopedCacheEntry<T> {
  userId: string;
  cachedAtMs: number;
  value: T;
}

export interface UserScopedRequestCache<T extends { ok: boolean; userId?: string }> {
  getOrFetch: (options: {
    forceRefresh?: boolean;
    resolveUser: () => Promise<{ ok: true; userId: string } | { ok: false; result: T }>;
    fetcher: (userId: string) => Promise<T>;
  }) => Promise<T>;
  invalidate: () => void;
  getSnapshot: () => {
    hasEntry: boolean;
    userId: string | null;
    cachedAtMs: number | null;
    generation: number;
    hasInflight: boolean;
  };
}

/**
 * Per-user TTL request cache with:
 * - Strict userId isolation (switching accounts immediately discards previous user's cache)
 * - Monotonic generation counter (in-flight requests started before save/delete/sign-out
 *   never write stale results back into the cache after invalidation)
 * - In-flight request deduplication for both standard reads and simultaneous force refreshes
 */
export function createUserScopedRequestCache<
  T extends { ok: boolean; userId?: string },
>(ttlMs: number, nowFn: () => number = () => Date.now()): UserScopedRequestCache<T> {
  let entry: UserScopedCacheEntry<T> | null = null;
  let generation = 0;
  let inflightStandard: { generation: number; promise: Promise<T> } | null = null;
  let inflightForced: { generation: number; promise: Promise<T> } | null = null;

  const invalidate = () => {
    generation += 1;
    entry = null;
    inflightStandard = null;
    inflightForced = null;
  };

  const getOrFetch: UserScopedRequestCache<T>["getOrFetch"] = async ({
    forceRefresh = false,
    resolveUser,
    fetcher,
  }) => {
    const startGen = generation;

    if (forceRefresh) {
      if (inflightForced && inflightForced.generation === startGen) {
        return inflightForced.promise;
      }
    } else if (inflightStandard && inflightStandard.generation === startGen) {
      return inflightStandard.promise;
    }

    const execute = async (): Promise<T> => {
      const resolved = await resolveUser();
      if (!resolved.ok) {
        return resolved.result;
      }

      const activeUserId = resolved.userId;

      // Never allow another user's cached records to remain in memory
      if (entry && entry.userId !== activeUserId) {
        entry = null;
      }

      if (
        !forceRefresh &&
        generation === startGen &&
        entry &&
        entry.userId === activeUserId &&
        nowFn() - entry.cachedAtMs < ttlMs
      ) {
        return entry.value;
      }

      const result = await fetcher(activeUserId);

      // Only cache successful responses if no invalidation/sign-out/mutation occurred mid-flight
      if (result.ok && generation === startGen) {
        entry = {
          userId: activeUserId,
          cachedAtMs: nowFn(),
          value: result,
        };
      }

      return result;
    };

    const promise = execute().finally(() => {
      if (forceRefresh) {
        if (inflightForced?.promise === promise) {
          inflightForced = null;
        }
      } else if (inflightStandard?.promise === promise) {
        inflightStandard = null;
      }
    });

    if (forceRefresh) {
      inflightForced = { generation: startGen, promise };
    } else {
      inflightStandard = { generation: startGen, promise };
    }

    return promise;
  };

  return {
    getOrFetch,
    invalidate,
    getSnapshot: () => ({
      hasEntry: entry !== null,
      userId: entry?.userId ?? null,
      cachedAtMs: entry?.cachedAtMs ?? null,
      generation,
      hasInflight: inflightStandard !== null || inflightForced !== null,
    }),
  };
}

const savedCloudScansRequestCache = createUserScopedRequestCache<FetchSavedScansResult>(
  CLOUD_SCANS_CACHE_TTL_MS
);

export function invalidateSavedCloudScansCache(): void {
  savedCloudScansRequestCache.invalidate();
}

export function getSavedCloudScansCacheSnapshot(): {
  hasEntry: boolean;
  userId: string | null;
  recordCount: number;
  cachedAtMs: number | null;
  generation: number;
  hasInflight: boolean;
} {
  const snap = savedCloudScansRequestCache.getSnapshot();
  return {
    hasEntry: snap.hasEntry,
    userId: snap.userId,
    recordCount: 0,
    cachedAtMs: snap.cachedAtMs,
    generation: snap.generation,
    hasInflight: snap.hasInflight,
  };
}

export const ALLOWED_SCAN_MIME_TYPES: ReadonlySet<string> = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

const ALLOWED_EXT_RE = /\.(jpe?g|png|webp)$/i;

export interface SupabaseDetectedObjectRecord {
  objectId: string;
  index: number;
  detectedClass: string;
  displayLabel: string;
  refinedTitle: string;
  category: WasteCategory;
  confidence: number;
  isLowConfidence: boolean;
  box2d: NormalizedBox;
  polygon?: Point2D[];
  detectionSource?: string;
  materialType: string;
  wasteClassification: string;
  canBeRecycled: string;
  disposalInstructions: string;
  preparationSteps: string[];
  howToRecycle: string;
  hazardousWarning?: string;
  userCorrectedCategory?: WasteCategory;
  userCorrectionNote?: string;
}

export interface SupabaseDetectionsPayload {
  version: 1;
  sessionId: string;
  imageLabel: string;
  filename: string;
  fileSizeBytes: number;
  mimeType: string;
  imageWidth: number;
  imageHeight: number;
  scannedAtIso: string;
  sceneSummary?: string;
  modelUsed?: string;
  totalObjects: number;
  categories: WasteCategory[];
  categoryCounts: Record<WasteCategory, number>;
  objects: SupabaseDetectedObjectRecord[];
}

export interface SavedCloudScanRecord {
  id: string;
  userId: string;
  batchId: string;
  storagePath: string;
  signedUrl: string | null;
  mimeType: string;
  annotatedStoragePath: string | null;
  annotatedSignedUrl: string | null;
  annotatedMimeType: string | null;
  annotatedFileSizeBytes: number | null;
  scannerMode?: "single" | "batch";
  createdAtIso: string;
  scannedAtIso: string;
  imageLabel: string;
  filename: string;
  fileSizeBytes: number;
  imageWidth: number;
  imageHeight: number;
  sceneSummary?: string;
  modelUsed?: string;
  totalObjects: number;
  categories: WasteCategory[];
  categoryCounts: Record<WasteCategory, number>;
  detections: SupabaseDetectedObjectRecord[];
}

export type PersistScanResult =
  | {
      ok: true;
      record: SavedCloudScanRecord;
      storagePath: string;
      annotatedStoragePath: string;
      annotatedMimeType: string;
      annotatedFileSizeBytes: number;
      usedResumableUpload: boolean;
    }
  | {
      ok: false;
      skipped?: boolean;
      reason: Exclude<SupabaseErrorCategory, "consent_disabled" | "query_failed">;
      cleanedUpStorage?: boolean;
      cleanupError?: string;
      message: string;
      errorDetails?: SupabaseErrorDetails;
    };

export type FetchSavedScansResult =
  | {
      ok: true;
      records: SavedCloudScanRecord[];
      userId: string;
      isAnonymous: boolean;
      signedUrlWarning?: string;
    }
  | {
      ok: false;
      reason:
        | "missing_env"
        | "invalid_url"
        | "forbidden_key"
        | "auth_failed"
        | "unavailable"
        | "db_permission_denied"
        | "db_schema_mismatch"
        | "query_failed";
      message: string;
      errorDetails?: SupabaseErrorDetails;
    };

export interface DeleteCloudScanResult {
  ok: boolean;
  partialSuccess?: boolean;
  dbDeleted: boolean;
  storageDeleted: boolean;
  originalStorageDeleted: boolean;
  annotatedStorageDeleted: boolean;
  remainingStoragePaths?: string[];
  message?: string;
  errorDetails?: SupabaseErrorDetails;
}

export function createBatchUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(
    16,
    20
  )}-${hex.slice(20, 32)}`;
}

function resolveImageExtension(filename: string, mimeType?: string): string {
  const normalizedMime = (mimeType ?? "").toLowerCase().trim();
  if (normalizedMime === "image/png") return "png";
  if (normalizedMime === "image/webp") return "webp";
  if (normalizedMime === "image/jpeg" || normalizedMime === "image/jpg") return "jpg";

  const extMatch = filename.match(ALLOWED_EXT_RE);
  if (extMatch) {
    const ext = extMatch[1].toLowerCase();
    return ext === "jpeg" ? "jpg" : ext;
  }
  return "jpg";
}

export function resolveUploadMimeType(blob: Blob, filename: string): string {
  const raw = (blob.type || "").toLowerCase().trim();
  if (raw === "image/jpg") return "image/jpeg";
  if (ALLOWED_SCAN_MIME_TYPES.has(raw)) return raw;
  const ext = resolveImageExtension(filename);
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  return "image/jpeg";
}

export function sanitizeUploadFilename(filename: string, mimeType?: string): string {
  const leaf = (filename || "waste-scan").split(/[\\/]/).pop() || "waste-scan";
  const withoutExt = leaf.replace(/\.[^.]+$/, "");
  const cleanedBase = withoutExt
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const safeBase = cleanedBase || "waste-scan";
  const ext = resolveImageExtension(leaf, mimeType);
  return `${safeBase}.${ext}`;
}

export function buildScanStoragePath(
  userId: string,
  batchId: string,
  filename: string,
  mimeType?: string,
  variant?: "original" | "annotated"
): string {
  const safeUser = userId.trim().replace(/[^a-zA-Z0-9_-]/g, "");
  const safeBatch = batchId.trim().replace(/[^a-zA-Z0-9_-]/g, "");
  const uniquePrefix = `${Date.now()}-${createBatchUuid().slice(0, 8)}`;
  const safeFilename = sanitizeUploadFilename(filename, mimeType);
  if (variant === "original") {
    return `${safeUser}/${safeBatch}/${uniquePrefix}-orig-${safeFilename}`;
  }
  if (variant === "annotated") {
    const annotatedName = safeFilename.includes("-annotated.")
      ? safeFilename
      : resolveAnnotatedFilename(safeFilename, mimeType || "image/webp");
    return `${safeUser}/${safeBatch}/${uniquePrefix}-${annotatedName}`;
  }
  return `${safeUser}/${safeBatch}/${uniquePrefix}-${safeFilename}`;
}

export function validateUploadBlob(
  blob: Pick<Blob, "size" | "type"> | null | undefined,
  filename: string
): { valid: boolean; reason: string | null } {
  if (!blob || typeof blob.size !== "number") {
    return { valid: false, reason: "Missing image file payload for upload." };
  }
  if (blob.size <= 0) {
    return { valid: false, reason: "Cannot upload an empty image file." };
  }
  if (blob.size > MAX_SCAN_UPLOAD_BYTES) {
    return {
      valid: false,
      reason: "Image exceeds the 10 MB maximum upload size limit.",
    };
  }
  const mime = (blob.type || "").toLowerCase().trim();
  const hasAllowedMime = mime ? ALLOWED_SCAN_MIME_TYPES.has(mime) : false;
  const hasAllowedExt = ALLOWED_EXT_RE.test(filename || "");
  if (!hasAllowedMime && !hasAllowedExt) {
    return {
      valid: false,
      reason: "Unsupported image format. Only JPG, JPEG, PNG, and WEBP are allowed.",
    };
  }
  if (mime && !hasAllowedMime) {
    return {
      valid: false,
      reason: `Unsupported image MIME type (${mime}).`,
    };
  }
  return { valid: true, reason: null };
}

export function isSafeSignedUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === "https:") return true;
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function buildSupabaseDetectionsPayload(
  session: YoloScanSession,
  meta: {
    filename: string;
    mimeType: string;
    fileSizeBytes: number;
  }
): SupabaseDetectionsPayload {
  const categoryCounts = createEmptyCategoryCounts();
  const activeCategorySet = new Set<WasteCategory>();

  const objects: SupabaseDetectedObjectRecord[] = session.objects.map((obj, idx) => {
    const effectiveCategory = getEffectiveObjectCategory(obj);
    categoryCounts[effectiveCategory] += 1;
    activeCategorySet.add(effectiveCategory);

    return {
      objectId: obj.objectId || `OBJ-${String(idx + 1).padStart(2, "0")}`,
      index: obj.index || idx + 1,
      detectedClass: obj.detectedClass,
      displayLabel: obj.displayLabel,
      refinedTitle: obj.analysis?.refinedTitle || obj.displayLabel,
      category: effectiveCategory,
      confidence: Number(obj.confidence.toFixed(4)),
      isLowConfidence: Boolean(obj.isLowConfidence ?? obj.confidence < LOW_CONFIDENCE_THRESHOLD),
      box2d: obj.box2d,
      polygon: obj.polygon,
      detectionSource: obj.detectionSource,
      materialType:
        obj.analysis?.materialType || MATERIAL_DATABASE[effectiveCategory].name,
      wasteClassification:
        obj.analysis?.wasteClassification ||
        MATERIAL_DATABASE[effectiveCategory].streamType,
      canBeRecycled:
        obj.analysis?.canBeRecycled || "Check local municipal recycling rules",
      disposalInstructions:
        obj.analysis?.disposalInstructions ||
        MATERIAL_DATABASE[effectiveCategory].instructions[0] ||
        "",
      preparationSteps: obj.analysis?.preparationSteps ?? [],
      howToRecycle: obj.analysis?.howToRecycle || "",
      hazardousWarning: obj.analysis?.hazardousWarning || undefined,
      userCorrectedCategory: obj.userCorrectedCategory,
      userCorrectionNote: obj.userCorrectionNote,
    };
  });

  const categories = WASTE_CATEGORIES.filter((cat) => activeCategorySet.has(cat));

  return {
    version: 1,
    sessionId: session.id,
    imageLabel: session.imageLabel || meta.filename,
    filename: meta.filename,
    fileSizeBytes: meta.fileSizeBytes,
    mimeType: meta.mimeType,
    imageWidth: session.imageWidth,
    imageHeight: session.imageHeight,
    scannedAtIso: session.scannedAtIso,
    sceneSummary: session.sceneSummary,
    modelUsed: session.modelUsed,
    totalObjects: objects.length,
    categories,
    categoryCounts,
    objects,
  };
}

function parseNumericStatus(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === "string" && /^\d{3}$/.test(raw.trim())) return Number(raw.trim());
  return undefined;
}

export function classifySupabaseStorageError(
  err: unknown,
  bucketName = SUPABASE_SCANS_BUCKET
): {
  reason: "bucket_not_found" | "storage_permission_denied" | "upload_failed";
  message: string;
  errorDetails: SupabaseErrorDetails;
} {
  const rec = (err && typeof err === "object" ? err : {}) as {
    code?: unknown;
    status?: unknown;
    statusCode?: unknown;
    message?: unknown;
    error?: unknown;
    originalResponse?: { getStatus?: () => number; getBody?: () => string };
  };

  const tusStatus =
    typeof rec.originalResponse?.getStatus === "function"
      ? parseNumericStatus(rec.originalResponse.getStatus())
      : undefined;
  const status =
    parseNumericStatus(rec.status) ??
    parseNumericStatus(rec.statusCode) ??
    tusStatus;
  const code =
    typeof rec.code === "string" && rec.code.trim()
      ? rec.code.trim()
      : typeof rec.statusCode === "string" && rec.statusCode.trim()
        ? rec.statusCode.trim()
        : undefined;
  const rawMessage =
    typeof rec.message === "string" && rec.message.trim()
      ? rec.message.trim()
      : err instanceof Error
        ? err.message
        : "Storage upload failed.";
  const lower = rawMessage.toLowerCase();

  const errorDetails: SupabaseErrorDetails = {
    code,
    status,
    rawMessage,
  };

  if (lower.includes("bucket not found") || status === 404 || code === "404") {
    errorDetails.hint = `Verify storage bucket "${bucketName}" exists (exact case-sensitive name) in Supabase Storage.`;
    return {
      reason: "bucket_not_found",
      message: formatSupabaseErrorSummary(
        `Storage bucket "${bucketName}" was not found: ${rawMessage}`,
        errorDetails
      ),
      errorDetails,
    };
  }

  if (
    status === 401 ||
    status === 403 ||
    code === "42501" ||
    lower.includes("row-level security") ||
    lower.includes("permission denied") ||
    lower.includes("unauthorized") ||
    lower.includes("forbidden")
  ) {
    errorDetails.hint = `Verify storage.objects RLS policies use bucket_id = '${bucketName}' and check the authenticated user UUID folder prefix.`;
    return {
      reason: "storage_permission_denied",
      message: formatSupabaseErrorSummary(
        `Storage permission denied for bucket "${bucketName}": ${rawMessage}`,
        errorDetails
      ),
      errorDetails,
    };
  }

  return {
    reason: "upload_failed",
    message: formatSupabaseErrorSummary(
      `Storage upload to "${bucketName}" failed: ${rawMessage}`,
      errorDetails
    ),
    errorDetails,
  };
}

export function classifySupabasePostgrestError(
  err: unknown,
  httpStatus?: number
): {
  reason: "db_permission_denied" | "db_schema_mismatch" | "db_insert_failed";
  message: string;
  errorDetails: SupabaseErrorDetails;
} {
  const rec = (err && typeof err === "object" ? err : {}) as {
    code?: unknown;
    status?: unknown;
    message?: unknown;
    details?: unknown;
    hint?: unknown;
  };

  const status = parseNumericStatus(httpStatus) ?? parseNumericStatus(rec.status);
  const code = typeof rec.code === "string" && rec.code.trim() ? rec.code.trim() : undefined;
  const rawMessage =
    typeof rec.message === "string" && rec.message.trim()
      ? rec.message.trim()
      : err instanceof Error
        ? err.message
        : "Database operation on scan_records failed.";
  const details =
    typeof rec.details === "string" && rec.details.trim() ? rec.details.trim() : undefined;
  const hint =
    typeof rec.hint === "string" && rec.hint.trim() ? rec.hint.trim() : undefined;
  const lower = rawMessage.toLowerCase();
  const upperCode = (code ?? "").toUpperCase();

  const errorDetails: SupabaseErrorDetails = {
    code,
    status,
    details,
    hint,
    rawMessage,
  };

  if (
    upperCode === "42501" ||
    status === 401 ||
    status === 403 ||
    lower.includes("permission denied") ||
    lower.includes("row-level security")
  ) {
    if (!errorDetails.hint) {
      errorDetails.hint = `Verify GRANT SELECT, INSERT, DELETE ON public.${SUPABASE_SCAN_RECORDS_TABLE} TO authenticated and matching auth.uid() = user_id RLS policies.`;
    }
    return {
      reason: "db_permission_denied",
      message: formatSupabaseErrorSummary(
        `Database permission error on public.${SUPABASE_SCAN_RECORDS_TABLE}: ${rawMessage}`,
        errorDetails
      ),
      errorDetails,
    };
  }

  if (
    upperCode === "PGRST204" ||
    upperCode === "42703" ||
    upperCode === "42P01" ||
    upperCode === "22P02" ||
    upperCode === "23502" ||
    upperCode === "23514" ||
    lower.includes("schema cache") ||
    lower.includes("not-null constraint") ||
    lower.includes("check constraint") ||
    lower.includes("column") ||
    lower.includes("does not exist")
  ) {
    return {
      reason: "db_schema_mismatch",
      message: formatSupabaseErrorSummary(
        `Database schema mismatch on public.${SUPABASE_SCAN_RECORDS_TABLE}: ${rawMessage}`,
        errorDetails
      ),
      errorDetails,
    };
  }

  return {
    reason: "db_insert_failed",
    message: formatSupabaseErrorSummary(
      `Database error on public.${SUPABASE_SCAN_RECORDS_TABLE}: ${rawMessage}`,
      errorDetails
    ),
    errorDetails,
  };
}

async function uploadViaResumableTus(params: {
  endpointUrl: string;
  publishableKey: string;
  accessToken: string;
  bucketName: string;
  objectPath: string;
  blob: Blob;
  contentType: string;
}): Promise<void> {
  const { Upload } = await import("tus-js-client");
  return new Promise((resolve, reject) => {
    const upload = new Upload(params.blob, {
      endpoint: params.endpointUrl,
      retryDelays: [0, 2000, 5000],
      headers: {
        authorization: `Bearer ${params.accessToken}`,
        apikey: params.publishableKey,
        "x-upsert": "false",
      },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      metadata: {
        bucketName: params.bucketName,
        objectName: params.objectPath,
        contentType: params.contentType,
        cacheControl: "3600",
      },
      chunkSize: RESUMABLE_UPLOAD_THRESHOLD_BYTES,
      onError: (err) => {
        reject(err instanceof Error ? err : new Error(String(err)));
      },
      onSuccess: () => {
        resolve();
      },
    });
    upload.start();
  });
}

async function uploadObjectToEvoScans(params: {
  auth: Extract<SupabaseAuthResolution, { ok: true }>;
  objectPath: string;
  blob: Blob;
  contentType: string;
}): Promise<
  | { ok: true; usedResumable: boolean }
  | {
      ok: false;
      reason: "bucket_not_found" | "storage_permission_denied" | "upload_failed";
      message: string;
      errorDetails: SupabaseErrorDetails;
    }
> {
  const { auth, objectPath, blob, contentType } = params;
  const useResumable = blob.size > RESUMABLE_UPLOAD_THRESHOLD_BYTES;

  try {
    if (useResumable) {
      await uploadViaResumableTus({
        endpointUrl: `${auth.config.url}/storage/v1/upload/resumable`,
        publishableKey: auth.config.publishableKey,
        accessToken: auth.accessToken,
        bucketName: SUPABASE_SCANS_BUCKET,
        objectPath,
        blob,
        contentType,
      });
      return { ok: true, usedResumable: true };
    }

    const { error: uploadErr } = await auth.client.storage
      .from(SUPABASE_SCANS_BUCKET)
      .upload(objectPath, blob, {
        contentType,
        cacheControl: "3600",
        upsert: false,
      });

    if (uploadErr) {
      const classified = classifySupabaseStorageError(uploadErr, SUPABASE_SCANS_BUCKET);
      return {
        ok: false,
        reason: classified.reason,
        message: classified.message,
        errorDetails: classified.errorDetails,
      };
    }

    return { ok: true, usedResumable: false };
  } catch (err) {
    const classified = classifySupabaseStorageError(err, SUPABASE_SCANS_BUCKET);
    return {
      ok: false,
      reason: classified.reason,
      message: classified.message,
      errorDetails: classified.errorDetails,
    };
  }
}

async function cleanupUploadedPaths(
  auth: Extract<SupabaseAuthResolution, { ok: true }>,
  paths: string[]
): Promise<{ cleanedUpStorage: boolean; cleanupError?: string }> {
  const validPaths = paths.filter(Boolean);
  if (validPaths.length === 0) return { cleanedUpStorage: true };

  try {
    const { error } = await auth.client.storage
      .from(SUPABASE_SCANS_BUCKET)
      .remove(validPaths);
    if (error) {
      return { cleanedUpStorage: false, cleanupError: error.message };
    }
    return { cleanedUpStorage: true };
  } catch (err) {
    return {
      cleanedUpStorage: false,
      cleanupError: err instanceof Error ? err.message : String(err),
    };
  }
}

export function normalizeScanRecordRow(
  raw: Record<string, unknown>,
  signedUrl: string | null = null,
  annotatedSignedUrl: string | null = null
): SavedCloudScanRecord | null {
  if (!raw || typeof raw !== "object") return null;

  const id = typeof raw.id === "string" || typeof raw.id === "number" ? String(raw.id) : "";
  const userId = typeof raw.user_id === "string" ? raw.user_id : "";
  const storagePath = typeof raw.storage_path === "string" ? raw.storage_path : "";
  if (!id || !storagePath) return null;

  const batchId = typeof raw.batch_id === "string" ? raw.batch_id : "";
  const createdAtIso =
    typeof raw.created_at === "string" ? raw.created_at : new Date().toISOString();

  let parsedDetections: Record<string, unknown> = {};
  if (typeof raw.detections === "string") {
    try {
      const obj = JSON.parse(raw.detections);
      if (obj && typeof obj === "object" && !Array.isArray(obj)) {
        parsedDetections = obj as Record<string, unknown>;
      }
    } catch {
      parsedDetections = {};
    }
  } else if (Array.isArray(raw.detections)) {
    parsedDetections = { objects: raw.detections };
  } else if (raw.detections && typeof raw.detections === "object") {
    parsedDetections = raw.detections as Record<string, unknown>;
  }

  const rawObjects = Array.isArray(parsedDetections.objects)
    ? parsedDetections.objects
    : [];

  const categoryCounts = createEmptyCategoryCounts();
  const categorySet = new Set<WasteCategory>();

  const detections: SupabaseDetectedObjectRecord[] = rawObjects
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item, idx) => {
      const cat = coerceCategory(
        typeof item.userCorrectedCategory === "string"
          ? item.userCorrectedCategory
          : typeof item.category === "string"
            ? item.category
            : typeof item.detectedClass === "string"
              ? item.detectedClass
              : "Other"
      );
      categoryCounts[cat] += 1;
      categorySet.add(cat);

      const rawBox = Array.isArray(item.box2d) && item.box2d.length === 4 ? item.box2d : [100, 100, 900, 900];
      const box2d: NormalizedBox = [
        Number(rawBox[0]) || 0,
        Number(rawBox[1]) || 0,
        Number(rawBox[2]) || 1000,
        Number(rawBox[3]) || 1000,
      ];

      const confidence =
        typeof item.confidence === "number" && Number.isFinite(item.confidence)
          ? item.confidence
          : 0.75;

      return {
        objectId:
          typeof item.objectId === "string"
            ? item.objectId
            : `OBJ-${String(idx + 1).padStart(2, "0")}`,
        index: typeof item.index === "number" ? item.index : idx + 1,
        detectedClass:
          typeof item.detectedClass === "string" ? item.detectedClass : cat.toLowerCase(),
        displayLabel:
          typeof item.displayLabel === "string"
            ? item.displayLabel
            : typeof item.refinedTitle === "string"
              ? item.refinedTitle
              : MATERIAL_DATABASE[cat].name,
        refinedTitle:
          typeof item.refinedTitle === "string"
            ? item.refinedTitle
            : typeof item.displayLabel === "string"
              ? item.displayLabel
              : MATERIAL_DATABASE[cat].name,
        category: cat,
        confidence,
        isLowConfidence: Boolean(item.isLowConfidence ?? confidence < LOW_CONFIDENCE_THRESHOLD),
        box2d,
        polygon: Array.isArray(item.polygon) ? (item.polygon as Point2D[]) : undefined,
        detectionSource:
          typeof item.detectionSource === "string" ? item.detectionSource : undefined,
        materialType:
          typeof item.materialType === "string"
            ? item.materialType
            : MATERIAL_DATABASE[cat].name,
        wasteClassification:
          typeof item.wasteClassification === "string"
            ? item.wasteClassification
            : MATERIAL_DATABASE[cat].streamType,
        canBeRecycled:
          typeof item.canBeRecycled === "string"
            ? item.canBeRecycled
            : "Check local recycling rules",
        disposalInstructions:
          typeof item.disposalInstructions === "string"
            ? item.disposalInstructions
            : MATERIAL_DATABASE[cat].instructions[0] || "",
        preparationSteps: Array.isArray(item.preparationSteps)
          ? item.preparationSteps.filter((s): s is string => typeof s === "string")
          : [],
        howToRecycle:
          typeof item.howToRecycle === "string" ? item.howToRecycle : "",
        hazardousWarning:
          typeof item.hazardousWarning === "string" ? item.hazardousWarning : undefined,
        userCorrectedCategory:
          typeof item.userCorrectedCategory === "string"
            ? coerceCategory(item.userCorrectedCategory)
            : undefined,
        userCorrectionNote:
          typeof item.userCorrectionNote === "string" ? item.userCorrectionNote : undefined,
      };
    });

  if (Array.isArray(parsedDetections.categories)) {
    for (const c of parsedDetections.categories) {
      if (typeof c === "string") {
        categorySet.add(coerceCategory(c));
      }
    }
  }

  const categories = WASTE_CATEGORIES.filter((cat) => categorySet.has(cat));
  const fallbackName = storagePath.split("/").pop() || "Saved Scan";
  const scannedAtIso =
    typeof parsedDetections.scannedAtIso === "string"
      ? parsedDetections.scannedAtIso
      : createdAtIso;

  const colOriginalFilename =
    typeof raw.original_file_name === "string" && raw.original_file_name.trim()
      ? raw.original_file_name.trim()
      : "";
  const colFileSizeBytes =
    typeof raw.file_size_bytes === "number" && Number.isFinite(raw.file_size_bytes)
      ? raw.file_size_bytes
      : 0;

  const colMimeType =
    typeof raw.mime_type === "string" && raw.mime_type.trim()
      ? raw.mime_type.trim()
      : typeof parsedDetections.mimeType === "string" && parsedDetections.mimeType.trim()
        ? parsedDetections.mimeType.trim()
        : "image/jpeg";

  const annotatedStoragePath =
    typeof raw.annotated_storage_path === "string" && raw.annotated_storage_path.trim()
      ? raw.annotated_storage_path.trim()
      : null;
  const annotatedMimeType =
    typeof raw.annotated_mime_type === "string" && raw.annotated_mime_type.trim()
      ? raw.annotated_mime_type.trim()
      : null;
  const annotatedFileSizeBytes =
    typeof raw.annotated_file_size_bytes === "number" &&
    Number.isFinite(raw.annotated_file_size_bytes) &&
    raw.annotated_file_size_bytes > 0
      ? raw.annotated_file_size_bytes
      : null;
  const scannerMode =
    raw.scanner_mode === "batch" || raw.scanner_mode === "single"
      ? raw.scanner_mode
      : undefined;

  return {
    id,
    userId,
    batchId,
    storagePath,
    signedUrl: isSafeSignedUrl(signedUrl) ? signedUrl : null,
    mimeType: colMimeType,
    annotatedStoragePath,
    annotatedSignedUrl:
      annotatedStoragePath && isSafeSignedUrl(annotatedSignedUrl)
        ? annotatedSignedUrl
        : null,
    annotatedMimeType,
    annotatedFileSizeBytes,
    scannerMode,
    createdAtIso,
    scannedAtIso,
    imageLabel:
      typeof parsedDetections.imageLabel === "string" && parsedDetections.imageLabel.trim()
        ? parsedDetections.imageLabel
        : colOriginalFilename || fallbackName,
    filename:
      typeof parsedDetections.filename === "string" && parsedDetections.filename.trim()
        ? parsedDetections.filename
        : colOriginalFilename || fallbackName,
    fileSizeBytes:
      typeof parsedDetections.fileSizeBytes === "number" && parsedDetections.fileSizeBytes > 0
        ? parsedDetections.fileSizeBytes
        : colFileSizeBytes,
    imageWidth:
      typeof parsedDetections.imageWidth === "number" ? parsedDetections.imageWidth : 1024,
    imageHeight:
      typeof parsedDetections.imageHeight === "number" ? parsedDetections.imageHeight : 768,
    sceneSummary:
      typeof parsedDetections.sceneSummary === "string"
        ? parsedDetections.sceneSummary
        : undefined,
    modelUsed:
      typeof parsedDetections.modelUsed === "string"
        ? parsedDetections.modelUsed
        : undefined,
    totalObjects:
      typeof parsedDetections.totalObjects === "number"
        ? parsedDetections.totalObjects
        : detections.length,
    categories,
    categoryCounts,
    detections,
  };
}

export function cloudRecordToYoloSession(record: SavedCloudScanRecord): YoloScanSession {
  const imgW = record.imageWidth > 0 ? record.imageWidth : 1024;
  const imgH = record.imageHeight > 0 ? record.imageHeight : 768;

  const objects: YoloDetectedObject[] = record.detections.map((item, idx) => {
    const [ymin, xmin, ymax, xmax] = item.box2d;
    const pixelBox: [number, number, number, number] = [
      Math.round((xmin / 1000) * imgW),
      Math.round((ymin / 1000) * imgH),
      Math.round((xmax / 1000) * imgW),
      Math.round((ymax / 1000) * imgH),
    ];
    const polygon =
      item.polygon && item.polygon.length >= 3 ? item.polygon : box2dToPolygon(item.box2d);

    return {
      objectId: item.objectId,
      yoloId: idx + 1,
      index: item.index,
      detectedClass: item.detectedClass,
      displayLabel: item.displayLabel,
      category: item.category,
      confidence: item.confidence,
      isLowConfidence: item.isLowConfidence,
      pixelBox,
      box2d: item.box2d,
      polygon,
      hasSegmentation: polygon.length > 4,
      accentColor: assignObjectColor(idx),
      detectionSource:
        item.detectionSource === "onnx-local" ||
        item.detectionSource === "yolo-dwsg" ||
        item.detectionSource === "yolo-v2" ||
        item.detectionSource === "yolo-ensemble" ||
        item.detectionSource === "gemini" ||
        item.detectionSource === "fused"
          ? (item.detectionSource as DetectionSource)
          : "fused",
      userCorrectedCategory: item.userCorrectedCategory,
      userCorrectionNote: item.userCorrectionNote,
      analysisStatus: "ready",
      analysis: {
        objectId: item.objectId,
        detectedObjectName: item.displayLabel,
        refinedTitle: item.refinedTitle,
        materialType: item.materialType,
        materialDetails: item.materialType,
        uncertaintyNote: item.isLowConfidence
          ? "Low-confidence detection — verify material markings before disposal."
          : "",
        wasteClassification: item.wasteClassification,
        dashboardCategory: item.category,
        isUncertain: item.isLowConfidence,
        disposalInstructions: item.disposalInstructions,
        preparationSteps: item.preparationSteps,
        canBeRecycled: item.canBeRecycled,
        howToRecycle: item.howToRecycle,
        specialCollectionRequired: false,
        specialCollectionNote: "",
        canBeReused: false,
        reuseGuidance: "",
        environmentalImpact: "",
        whyDisposalMatters: "",
        howRecyclingHelps: "",
        practicalRecommendations: [],
        hazardousWarning: item.hazardousWarning ?? "",
      },
    };
  });

  const dateObj = new Date(record.scannedAtIso);
  const scannedAtLabel = Number.isNaN(dateObj.getTime())
    ? record.scannedAtIso
    : dateObj.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });

  return {
    id: record.id,
    scannedAtIso: record.scannedAtIso,
    scannedAtLabel,
    imageLabel: record.imageLabel,
    imageThumbnailDataUrl: isSafeSignedUrl(record.signedUrl)
      ? record.signedUrl
      : isSafeSignedUrl(record.annotatedSignedUrl)
        ? record.annotatedSignedUrl
        : "",
    imageWidth: imgW,
    imageHeight: imgH,
    sceneSummary: record.sceneSummary,
    categoryCounts: record.categoryCounts,
    totalObjects: objects.length,
    objects,
    geminiStatus: "complete",
    modelUsed: record.modelUsed,
  };
}

/**
 * Dual-Image Persistence Transaction:
 * 1. Generates an AI-annotated copy preserving original detections & untouched original Blob.
 * 2. Uploads BOTH original and annotated images independently to private `EVO-Scans`.
 * 3. Cleans up orphaned storage uploads automatically if any step fails before or during DB insert.
 * 4. Inserts one record into `public.scan_records` referencing both paths and full detections.
 */
export async function persistScanToSupabase(params: {
  session: YoloScanSession;
  blob: Blob;
  filename: string;
  batchId: string;
  scannerMode?: "single" | "batch";
  annotatedBlob?: Blob;
  annotatedFilename?: string;
  generateAnnotatedImage?: typeof createAnnotatedImageBlob;
  sanitizeOriginalImage?: typeof stripImageMetadataBlob;
}): Promise<PersistScanResult> {
  const {
    session,
    blob,
    filename,
    batchId,
    scannerMode = "single",
    annotatedBlob: providedAnnotatedBlob,
    annotatedFilename: providedAnnotatedFilename,
    generateAnnotatedImage = createAnnotatedImageBlob,
    sanitizeOriginalImage = stripImageMetadataBlob,
  } = params;

  if (!isSuccessfulScanSession(session)) {
    return {
      ok: false,
      skipped: true,
      reason: "unsuccessful_scan",
      message: "Unsuccessful or empty scans are never uploaded to cloud storage.",
    };
  }

  const fileCheck = validateUploadBlob(blob, filename);
  if (!fileCheck.valid) {
    return {
      ok: false,
      reason: "invalid_file",
      message: fileCheck.reason || "Invalid image file for upload.",
    };
  }

  // Step 1: Generate or validate the independent AI-annotated image copy BEFORE any storage/DB mutation
  let annotatedBlob: Blob;
  let annotatedMimeType: string;
  let annotatedFilename: string;

  try {
    if (providedAnnotatedBlob) {
      annotatedBlob = providedAnnotatedBlob;
      annotatedMimeType = resolveUploadMimeType(
        annotatedBlob,
        providedAnnotatedFilename || resolveAnnotatedFilename(filename, annotatedBlob.type)
      );
      annotatedFilename =
        providedAnnotatedFilename || resolveAnnotatedFilename(filename, annotatedMimeType);
    } else {
      const generated = await generateAnnotatedImage({
        originalBlob: blob,
        session,
        originalFilename: filename,
      });
      annotatedBlob = generated.blob;
      annotatedMimeType = generated.mimeType;
      annotatedFilename = generated.filename;
    }
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to render AI annotated copy.";
    return {
      ok: false,
      reason: "annotation_failed",
      message: `Could not create AI annotated image: ${rawMsg}`,
      errorDetails: {
        code: "ANNOTATION_FAILED",
        rawMessage: rawMsg,
      },
    };
  }

  const annotatedCheck = validateUploadBlob(annotatedBlob, annotatedFilename);
  if (!annotatedCheck.valid) {
    const reasonText =
      annotatedCheck.reason || "Generated annotated image failed validation.";
    return {
      ok: false,
      reason: "annotation_failed",
      message: `AI annotated image invalid: ${reasonText}`,
      errorDetails: {
        code: "ANNOTATION_INVALID",
        rawMessage: reasonText,
      },
    };
  }

  // Step 2: Ensure authenticated Supabase session
  const auth: SupabaseAuthResolution = await ensureSupabaseSession();
  if (!auth.ok) {
    return {
      ok: false,
      reason: auth.reason,
      message: auth.message,
      errorDetails: auth.errorDetails,
    };
  }

  const rawMimeType = resolveUploadMimeType(blob, filename);
  // Step 2b: Strip EXIF/GPS/XMP/IPTC metadata from the original photo before cloud storage
  // while leaving the caller's Blob untouched for UI previews.
  let sanitizedOriginalBlob: Blob = blob;
  let mimeType: string = rawMimeType;
  try {
    const stripped = await sanitizeOriginalImage(blob, rawMimeType);
    if (stripped.blob && stripped.blob.size > 0 && stripped.blob.size <= MAX_SCAN_UPLOAD_BYTES) {
      sanitizedOriginalBlob = stripped.blob;
      mimeType = resolveUploadMimeType(stripped.blob, filename);
    }
  } catch {
    // Fall back safely only if sanitization throws unexpectedly; validation already passed above
  }

  const originalStoragePath = buildScanStoragePath(
    auth.userId,
    batchId,
    filename,
    mimeType,
    "original"
  );
  const annotatedStoragePath = buildScanStoragePath(
    auth.userId,
    batchId,
    annotatedFilename,
    annotatedMimeType,
    "annotated"
  );

  // Step 3a: Upload EXIF-stripped original photograph
  const origUpload = await uploadObjectToEvoScans({
    auth,
    objectPath: originalStoragePath,
    blob: sanitizedOriginalBlob,
    contentType: mimeType,
  });
  if (!origUpload.ok) {
    return {
      ok: false,
      reason: origUpload.reason,
      message: origUpload.message,
      errorDetails: origUpload.errorDetails,
    };
  }

  // Step 3b: Upload permanently annotated copy; clean up original if this fails
  const annUpload = await uploadObjectToEvoScans({
    auth,
    objectPath: annotatedStoragePath,
    blob: annotatedBlob,
    contentType: annotatedMimeType,
  });
  if (!annUpload.ok) {
    const cleanup = await cleanupUploadedPaths(auth, [originalStoragePath]);
    return {
      ok: false,
      reason: annUpload.reason,
      cleanedUpStorage: cleanup.cleanedUpStorage,
      cleanupError: cleanup.cleanupError,
      message: `Annotated image upload failed: ${annUpload.message}`,
      errorDetails: annUpload.errorDetails,
    };
  }

  const usedResumableUpload = origUpload.usedResumable || annUpload.usedResumable;

  // Step 4: Insert single record into `public.scan_records` referencing BOTH storage paths
  const detectionsPayload = buildSupabaseDetectionsPayload(session, {
    filename: sanitizeUploadFilename(filename, mimeType),
    mimeType,
    fileSizeBytes: sanitizedOriginalBlob.size,
  });

  try {
    const insertResult = await auth.client
      .from(SUPABASE_SCAN_RECORDS_TABLE)
      .insert({
        user_id: auth.userId,
        batch_id: batchId,
        storage_path: originalStoragePath,
        annotated_storage_path: annotatedStoragePath,
        original_file_name: detectionsPayload.filename,
        mime_type: mimeType,
        annotated_mime_type: annotatedMimeType,
        file_size_bytes: sanitizedOriginalBlob.size,
        annotated_file_size_bytes: annotatedBlob.size,
        scanner_mode: scannerMode,
        detections: detectionsPayload,
      })
      .select(
        "id, user_id, batch_id, storage_path, annotated_storage_path, original_file_name, mime_type, annotated_mime_type, file_size_bytes, annotated_file_size_bytes, scanner_mode, detections, created_at"
      )
      .single();

    if (insertResult.error || !insertResult.data) {
      const cleanup = await cleanupUploadedPaths(auth, [
        originalStoragePath,
        annotatedStoragePath,
      ]);
      const classifiedDb = classifySupabasePostgrestError(
        insertResult.error ?? new Error("Database insert returned no row."),
        insertResult.status
      );
      return {
        ok: false,
        reason: classifiedDb.reason,
        cleanedUpStorage: cleanup.cleanedUpStorage,
        cleanupError: cleanup.cleanupError,
        message: classifiedDb.message,
        errorDetails: classifiedDb.errorDetails,
      };
    }

    const normalized =
      normalizeScanRecordRow(insertResult.data as Record<string, unknown>, null, null) ?? {
        id: String((insertResult.data as Record<string, unknown>).id ?? createBatchUuid()),
        userId: auth.userId,
        batchId,
        storagePath: originalStoragePath,
        signedUrl: null,
        mimeType,
        annotatedStoragePath,
        annotatedSignedUrl: null,
        annotatedMimeType,
        annotatedFileSizeBytes: annotatedBlob.size,
        scannerMode,
        createdAtIso: new Date().toISOString(),
        scannedAtIso: session.scannedAtIso,
        imageLabel: detectionsPayload.imageLabel,
        filename: detectionsPayload.filename,
        fileSizeBytes: blob.size,
        imageWidth: session.imageWidth,
        imageHeight: session.imageHeight,
        sceneSummary: session.sceneSummary,
        modelUsed: session.modelUsed,
        totalObjects: detectionsPayload.totalObjects,
        categories: detectionsPayload.categories,
        categoryCounts: detectionsPayload.categoryCounts,
        detections: detectionsPayload.objects,
      };

    invalidateSavedCloudScansCache();

    return {
      ok: true,
      record: normalized,
      storagePath: originalStoragePath,
      annotatedStoragePath,
      annotatedMimeType,
      annotatedFileSizeBytes: annotatedBlob.size,
      usedResumableUpload,
    };
  } catch (err) {
    const cleanup = await cleanupUploadedPaths(auth, [
      originalStoragePath,
      annotatedStoragePath,
    ]);
    const classifiedDb = classifySupabasePostgrestError(err);
    return {
      ok: false,
      reason: classifiedDb.reason,
      cleanedUpStorage: cleanup.cleanedUpStorage,
      cleanupError: cleanup.cleanupError,
      message: classifiedDb.message,
      errorDetails: classifiedDb.errorDetails,
    };
  }
}

export async function fetchSavedCloudScans(options?: {
  forceRefresh?: boolean;
}): Promise<FetchSavedScansResult> {
  const forceRefresh = Boolean(options?.forceRefresh);
  let resolvedAuth: Extract<SupabaseAuthResolution, { ok: true }> | null = null;

  return savedCloudScansRequestCache.getOrFetch({
    forceRefresh,
    resolveUser: async () => {
      const auth = await ensureSupabaseSession();
      if (!auth.ok) {
        return {
          ok: false,
          result: {
            ok: false,
            reason: auth.reason,
            message: auth.message,
            errorDetails: auth.errorDetails,
          },
        };
      }
      resolvedAuth = auth;
      return { ok: true, userId: auth.userId };
    },
    fetcher: async () => {
      const auth = resolvedAuth;
      if (!auth) {
        return {
          ok: false,
          reason: "auth_failed",
          message: "Supabase authentication session unavailable.",
        };
      }

  try {
    const { data, error, status } = await auth.client
      .from(SUPABASE_SCAN_RECORDS_TABLE)
      .select(
        "id, user_id, batch_id, storage_path, annotated_storage_path, original_file_name, mime_type, annotated_mime_type, file_size_bytes, annotated_file_size_bytes, scanner_mode, detections, created_at"
      )
      .eq("user_id", auth.userId)
      .order("created_at", { ascending: false })
      .limit(60);

    if (error) {
      const classifiedDb = classifySupabasePostgrestError(error, status);
      return {
        ok: false,
        reason:
          classifiedDb.reason === "db_permission_denied" ||
          classifiedDb.reason === "db_schema_mismatch"
            ? classifiedDb.reason
            : "query_failed",
        message: classifiedDb.message,
        errorDetails: classifiedDb.errorDetails,
      };
    }

    const rows = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
    const rawPaths: string[] = [];
    for (const r of rows) {
      if (typeof r.storage_path === "string") {
        const trimmed = r.storage_path.trim();
        if (isSafeUserScopedStoragePath(trimmed, auth.userId)) {
          rawPaths.push(trimmed);
        }
      }
      if (typeof r.annotated_storage_path === "string") {
        const trimmed = r.annotated_storage_path.trim();
        if (isSafeUserScopedStoragePath(trimmed, auth.userId)) {
          rawPaths.push(trimmed);
        }
      }
    }

    const uniquePaths = Array.from(new Set(rawPaths));
    const signedUrlMap = new Map<string, string>();
    let signedUrlWarning: string | undefined;

    if (uniquePaths.length > 0) {
      try {
        const { data: signedList, error: signedErr } = await auth.client.storage
          .from(SUPABASE_SCANS_BUCKET)
          .createSignedUrls(uniquePaths, SIGNED_URL_TTL_SECONDS);

        if (!signedErr && Array.isArray(signedList)) {
          for (const entry of signedList) {
            if (entry.path && isSafeSignedUrl(entry.signedUrl)) {
              signedUrlMap.set(entry.path, entry.signedUrl);
            } else if (entry.error && !signedUrlWarning) {
              signedUrlWarning = classifySupabaseStorageError(
                { message: entry.error },
                SUPABASE_SCANS_BUCKET
              ).message;
            }
          }
        }

        // Individual fallback for any path missed by batch signing
        const missingPaths = uniquePaths.filter((p) => !signedUrlMap.has(p));
        if (signedErr || missingPaths.length > 0) {
          if (signedErr && !signedUrlWarning) {
            signedUrlWarning = classifySupabaseStorageError(
              signedErr,
              SUPABASE_SCANS_BUCKET
            ).message;
          }
          await Promise.all(
            (signedErr ? uniquePaths : missingPaths).map(async (path) => {
              const { data: single, error: singleErr } = await auth.client.storage
                .from(SUPABASE_SCANS_BUCKET)
                .createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
              if (single && isSafeSignedUrl(single.signedUrl)) {
                signedUrlMap.set(path, single.signedUrl);
              } else if (singleErr && !signedUrlWarning) {
                signedUrlWarning = classifySupabaseStorageError(
                  singleErr,
                  SUPABASE_SCANS_BUCKET
                ).message;
              }
            })
          );
        }
      } catch (err) {
        signedUrlWarning = classifySupabaseStorageError(
          err,
          SUPABASE_SCANS_BUCKET
        ).message;
      }
    }

    const records = rows
      .map((row) => {
        const origPath =
          typeof row.storage_path === "string" ? row.storage_path.trim() : "";
        const annPath =
          typeof row.annotated_storage_path === "string"
            ? row.annotated_storage_path.trim()
            : "";
        return normalizeScanRecordRow(
          row,
          origPath ? (signedUrlMap.get(origPath) ?? null) : null,
          annPath ? (signedUrlMap.get(annPath) ?? null) : null
        );
      })
      .filter((r): r is SavedCloudScanRecord => r !== null);

    const successResult: Extract<FetchSavedScansResult, { ok: true }> = {
      ok: true,
      records,
      userId: auth.userId,
      isAnonymous: auth.isAnonymous,
      signedUrlWarning,
    };

    return successResult;
  } catch (err) {
    const rawMessage =
      err instanceof Error ? err.message : "Supabase is temporarily unavailable.";
    return {
      ok: false,
      reason: "unavailable",
      message: rawMessage,
      errorDetails: { rawMessage },
    };
  }
    },
  });
}

export async function refreshCloudScanSignedUrl(
  storagePath: string
): Promise<string | null> {
  if (!storagePath) return null;
  const auth = await ensureSupabaseSession();
  if (!auth.ok) return null;
  if (!isSafeUserScopedStoragePath(storagePath, auth.userId)) return null;

  try {
    const { data, error } = await auth.client.storage
      .from(SUPABASE_SCANS_BUCKET)
      .createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS);
    if (error || !data || !isSafeSignedUrl(data.signedUrl)) {
      return null;
    }
    return data.signedUrl;
  } catch {
    return null;
  }
}

async function verifyAndRemoveStorageObject(
  auth: Extract<SupabaseAuthResolution, { ok: true }>,
  objectPath: string
): Promise<{
  deleted: boolean;
  message?: string;
  errorDetails?: SupabaseErrorDetails;
}> {
  if (!objectPath) return { deleted: true };
  if (!isSafeUserScopedStoragePath(objectPath, auth.userId)) {
    return {
      deleted: false,
      message: "Refused storage deletion outside your authenticated user folder.",
    };
  }

  try {
    const { data: removed, error } = await auth.client.storage
      .from(SUPABASE_SCANS_BUCKET)
      .remove([objectPath]);

    if (error) {
      const classified = classifySupabaseStorageError(error, SUPABASE_SCANS_BUCKET);
      return {
        deleted: false,
        message: classified.message,
        errorDetails: classified.errorDetails,
      };
    }

    if (Array.isArray(removed) && removed.length > 0) {
      return { deleted: true };
    }

    // Empty `removed` array may mean file already deleted OR DELETE RLS silently filtered it.
    // Check folder listing cleanly to disambiguate.
    const lastSlash = objectPath.lastIndexOf("/");
    const folder = lastSlash > 0 ? objectPath.slice(0, lastSlash) : "";
    const filename = lastSlash >= 0 ? objectPath.slice(lastSlash + 1) : objectPath;

    const { data: listed, error: listErr } = await auth.client.storage
      .from(SUPABASE_SCANS_BUCKET)
      .list(folder, { search: filename, limit: 20 });

    if (listErr) {
      const classifiedList = classifySupabaseStorageError(
        listErr,
        SUPABASE_SCANS_BUCKET
      );
      return {
        deleted: false,
        message: `Could not confirm removal of "${filename}": ${classifiedList.message}`,
        errorDetails: classifiedList.errorDetails,
      };
    }

    const stillPresent = Array.isArray(listed) && listed.some((item) => item.name === filename);
    if (stillPresent) {
      return {
        deleted: false,
        message: `Storage DELETE policy blocked removal of "${filename}" in ${SUPABASE_SCANS_BUCKET}.`,
      };
    }

    return { deleted: true };
  } catch (err) {
    const classified = classifySupabaseStorageError(err, SUPABASE_SCANS_BUCKET);
    return {
      deleted: false,
      message: classified.message,
      errorDetails: classified.errorDetails,
    };
  }
}

/**
 * Deletes both original and AI-annotated storage files BEFORE removing the database row.
 * If either storage object fails to delete or remains blocked by RLS, the database record
 * is preserved so the user can retry cleanly without leaving silent orphaned files.
 */
export async function deleteSavedCloudScan(
  recordId: string,
  storagePath: string,
  annotatedStoragePath: string | null = null
): Promise<DeleteCloudScanResult> {
  const auth = await ensureSupabaseSession();
  if (!auth.ok) {
    return {
      ok: false,
      dbDeleted: false,
      storageDeleted: false,
      originalStorageDeleted: false,
      annotatedStorageDeleted: false,
      message: auth.message,
      errorDetails: auth.errorDetails,
    };
  }

  const origOutcome = storagePath
    ? await verifyAndRemoveStorageObject(auth, storagePath)
    : { deleted: true };
  const annOutcome = annotatedStoragePath
    ? await verifyAndRemoveStorageObject(auth, annotatedStoragePath)
    : { deleted: true };

  const remainingStoragePaths: string[] = [];
  if (storagePath && !origOutcome.deleted) remainingStoragePaths.push(storagePath);
  if (annotatedStoragePath && !annOutcome.deleted) {
    remainingStoragePaths.push(annotatedStoragePath);
  }

  const originalStorageDeleted = origOutcome.deleted;
  const annotatedStorageDeleted = annOutcome.deleted;

  if (remainingStoragePaths.length > 0) {
    const partialSuccess =
      Boolean(annotatedStoragePath) && originalStorageDeleted !== annotatedStorageDeleted;
    const firstErrMsg = origOutcome.message || annOutcome.message;
    const firstErrDetails = origOutcome.errorDetails || annOutcome.errorDetails;

    return {
      ok: false,
      partialSuccess,
      dbDeleted: false,
      storageDeleted: false,
      originalStorageDeleted,
      annotatedStorageDeleted,
      remainingStoragePaths,
      message: `Storage cleanup incomplete (${remainingStoragePaths.length} file${
        remainingStoragePaths.length === 1 ? "" : "s"
      } remaining). The database record was preserved so you can retry deletion cleanly.${
        firstErrMsg ? ` ${firstErrMsg}` : ""
      }`,
      errorDetails: firstErrDetails,
    };
  }

  // All storage objects confirmed deleted — now remove database row scoped strictly to auth.userId
  try {
    const { data: deletedRows, error: dbErr, status } = await auth.client
      .from(SUPABASE_SCAN_RECORDS_TABLE)
      .delete()
      .eq("id", recordId)
      .eq("user_id", auth.userId)
      .select("id");

    if (dbErr) {
      const classified = classifySupabasePostgrestError(dbErr, status);
      return {
        ok: false,
        partialSuccess: true,
        dbDeleted: false,
        storageDeleted: true,
        originalStorageDeleted,
        annotatedStorageDeleted,
        message: `Storage files were deleted, but database deletion failed: ${classified.message}`,
        errorDetails: classified.errorDetails,
      };
    }

    const dbDeleted = Array.isArray(deletedRows) && deletedRows.length > 0;
    if (!dbDeleted) {
      return {
        ok: false,
        partialSuccess: true,
        dbDeleted: false,
        storageDeleted: true,
        originalStorageDeleted,
        annotatedStorageDeleted,
        message:
          "Storage files were removed, but no matching database record was deleted (check DELETE RLS policy or record ownership).",
      };
    }

    invalidateSavedCloudScansCache();

    return {
      ok: true,
      dbDeleted: true,
      storageDeleted: true,
      originalStorageDeleted,
      annotatedStorageDeleted,
    };
  } catch (err) {
    const classified = classifySupabasePostgrestError(err);
    return {
      ok: false,
      partialSuccess: true,
      dbDeleted: false,
      storageDeleted: true,
      originalStorageDeleted,
      annotatedStorageDeleted,
      message: `Storage files were deleted, but database deletion failed: ${classified.message}`,
      errorDetails: classified.errorDetails,
    };
  }
}
