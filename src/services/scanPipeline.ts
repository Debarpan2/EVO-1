import {
  runYoloLocalization,
  type YoloLocalizationResult,
} from "./yolo";
import {
  GeminiAnalysisError,
  runGeminiVisionScan,
  runGeminiVisionScanBatch,
} from "./yoloApi";
import type { Language, WasteCategory } from "../types/eco";
import type { YoloDetectedObject, YoloScanSession } from "../types/yolo";
import { coerceCategory } from "../utils/ecoLogic";
import {
  buildProvisionalUnclassifiedObjects,
  compressImageForGemini,
  createEmptyCategoryCounts,
  fuseYoloProposalsWithGemini,
  isConfirmedClassifiedObject,
} from "../utils/hybridFusion";
import type { ImageQualityAssessment } from "../utils/imageQuality";
import { decodeImageOnce, type DecodedImageSource } from "../utils/imageLoader";
import {
  extractSobelMapFromImage,
  type SobelGradientMap,
} from "../utils/sobelEdgeDetector";

const EMPTY_AREA_PCT: Record<WasteCategory, number> = {
  Cardboard: 0,
  Metal: 0,
  Plastic: 0,
  Paper: 0,
  Organic: 0,
  Glass: 0,
  Textile: 0,
  Other: 0,
};

function createBatchSessionId(): string {
  return `scan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Counts strictly confirmed (AI-classified or user-corrected) objects across
 * EVO's 8 canonical waste categories. Unclassified YOLO localization proposals
 * are NEVER counted in confirmed category totals or disposal statistics.
 */
function countByCategory(objects: YoloDetectedObject[]): Record<WasteCategory, number> {
  const counts = createEmptyCategoryCounts();
  for (const obj of objects) {
    if (!isConfirmedClassifiedObject(obj)) continue;
    const cat: WasteCategory =
      obj.userCorrectedCategory ??
      obj.category ??
      obj.analysis?.dashboardCategory ??
      coerceCategory(obj.detectedClass);
    counts[cat] += 1;
  }
  return counts;
}

function assertNotCancelled(
  signal?: AbortSignal,
  isCancelled?: () => boolean
): void {
  if (signal?.aborted || isCancelled?.()) {
    throw new DOMException("Scan cancelled by user", "AbortError");
  }
}

export type UnifiedScanOutcome = "completed" | "partial" | "failed";

export interface IndependentScanPipelineParams {
  imageUrl: string;
  label: string;
  sourceImageId?: string;
  language: Language;
  isOnline: boolean;
  signal?: AbortSignal;
  isCancelled?: () => boolean;
  qualityWarning?: ImageQualityAssessment | null;
  onStageChange?: (stageLabel: string) => void;
  telemetry?: import("../utils/scanTelemetry").ImagePipelineTelemetry;
  /** Optional precomputed YOLO result when re-running Gemini only on an active single image. */
  reuseYoloResult?: YoloLocalizationResult | null;
  /** Optional precomputed Sobel map when re-running Gemini only on an active single image. */
  reuseSobelMap?: SobelGradientMap | null;
  /** Optional batch-lock identifier so all concurrent images in a batch use one pinned Gemini key slot. */
  batchId?: string;
}

export interface IndependentScanPipelineResult {
  session: YoloScanSession;
  yoloResult: YoloLocalizationResult | null;
  sobelMap: SobelGradientMap | null;
  scanOutcome: UnifiedScanOutcome;
  geminiSucceeded: boolean;
  geminiError: string | null;
  geminiErrorCode: string | null;
  geminiHttpStatus?: number;
  provisionalCount: number;
}

/**
 * Executes EVO AI's redesigned Phase 3 scanning pipeline for ONE image:
 *
 * 1. Decode image once (`decodeImageOnce`).
 * 2. Launch Sobel edge extraction off-main-thread (`sobelWorker.ts`) non-blocking
 *    so edge computation NEVER delays YOLO or Gemini.
 * 3. Run 1024px JPEG (0.85) compression AND off-main-thread YOLO localization
 *    (`yoloWorker.ts`, `waste_yolo_v2_best.onnx`, conf=0.25, class-agnostic NMS IoU=0.45)
 *    concurrently.
 * 4. Immediately dispatch `/api/vision-scan` with the full compressed image +
 *    class-free YOLO localization proposals (no artificial batch dispatch barrier).
 * 5. Merge results with Gemini Vision as the 100% authoritative detector & classifier:
 *    - Success -> `scanOutcome: "completed"`, confirmed 8-category objects tagged with `sourceImageId`.
 *    - Gemini failure/timeout/offline with YOLO proposals -> `scanOutcome: "partial"`,
 *      provisional `classificationStatus: "unclassified"` regions (zero confirmed category counts).
 *    - Gemini failure/timeout/offline with 0 YOLO proposals -> `scanOutcome: "failed"`,
 *      empty confirmed objects and explicit failure reason.
 */
export async function runIndependentWasteScanPipeline(
  params: IndependentScanPipelineParams
): Promise<IndependentScanPipelineResult> {
  const {
    imageUrl,
    label,
    sourceImageId,
    language,
    isOnline,
    signal,
    isCancelled,
    qualityWarning,
    onStageChange,
    telemetry,
    reuseYoloResult,
    reuseSobelMap,
    batchId,
  } = params;
  const isBn = language === "bn";

  // Checkpoint 1: Before image decode
  assertNotCancelled(signal, isCancelled);
  onStageChange?.(isBn ? "ছবি প্রস্তুত করা হচ্ছে…" : "Preparing image…");

  let decoded: DecodedImageSource | null = null;
  try {
    const decodeStart = performance.now();
    try {
      decoded = await decodeImageOnce(imageUrl);
    } catch (decodeErr) {
      assertNotCancelled(signal, isCancelled);
      const reason =
        decodeErr instanceof Error && decodeErr.message
          ? decodeErr.message
          : isBn
            ? "ছবিটি ডিকোড করা যায়নি। ফাইলটি ক্ষতিগ্রস্ত বা অসমর্থিত হতে পারে।"
            : "Could not decode this image. The file may be corrupted or an unsupported format.";
      throw new Error(reason);
    }

    if (telemetry) {
      telemetry.decodeMs = Number((performance.now() - decodeStart).toFixed(2));
      telemetry.naturalWidth = decoded.naturalWidth;
      telemetry.naturalHeight = decoded.naturalHeight;
    }

    // Checkpoint 2: Before worker CV + JPEG compression
    assertNotCancelled(signal, isCancelled);
    const imageInput: DecodedImageSource = decoded;

    // Launch off-main-thread Sobel (640px) and YOLO localization concurrently so neither blocks
    // dispatching the Gemini Vision HTTP request once 1024px JPEG compression completes.
    const sobelStart = performance.now();
    const sobelPromise: Promise<SobelGradientMap | null> = reuseSobelMap
      ? Promise.resolve(reuseSobelMap)
      : extractSobelMapFromImage(imageInput, 640)
          .then((map) => {
            if (telemetry) {
              telemetry.sobelMs = Number((performance.now() - sobelStart).toFixed(2));
            }
            return map;
          })
          .catch(() => null);

    const yoloPromise: Promise<YoloLocalizationResult | null> = reuseYoloResult
      ? Promise.resolve(reuseYoloResult)
      : runYoloLocalization(imageInput).catch(() => null);

    const compressStart = performance.now();
    const compressed = await compressImageForGemini(imageInput, 1024, 0.85).then((res) => {
      if (telemetry) {
        telemetry.compressMs = Number((performance.now() - compressStart).toFixed(2));
        telemetry.compressPayloadBytes = res.base64.length;
        telemetry.compressWidth = res.compressedWidth;
        telemetry.compressHeight = res.compressedHeight;
      }
      return res;
    });

    // Checkpoint 3: After compression (before network dispatch)
    assertNotCancelled(signal, isCancelled);

    const now = new Date();
    const scannedAtLabel = now.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });

    const natW = compressed.naturalWidth || decoded.naturalWidth || 512;
    const natH = compressed.naturalHeight || decoded.naturalHeight || 512;

    const resolveSobelNonBlocking = async (): Promise<SobelGradientMap | null> => {
      return Promise.race([
        sobelPromise,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 250)),
      ]);
    };

    // Offline guard: wait for local YOLO + Sobel, never fabricate waste categories from YOLO proposals
    if (!isOnline) {
      const offlineMsg = isBn
        ? "ইন্টারনেট সংযোগ বিচ্ছিন্ন। Gemini শ্রেণিবিন্যাসের জন্য সংযোগ প্রয়োজন।"
        : "Connection error.";
      const [yoloResult, sobelMap] = await Promise.all([
        yoloPromise,
        resolveSobelNonBlocking(),
      ]);
      const yoloProposals = yoloResult?.proposals ?? [];
      if (telemetry && yoloResult?.stageTiming) {
        telemetry.dualYolo = yoloResult.stageTiming;
      }
      assertNotCancelled(signal, isCancelled);

      const provisional = buildProvisionalUnclassifiedObjects(
        yoloProposals,
        natW,
        natH,
        sourceImageId,
        offlineMsg
      );
      const scanOutcome: UnifiedScanOutcome =
        provisional.objects.length > 0 ? "partial" : "failed";

      const offlineSession: YoloScanSession = {
        id: createBatchSessionId(),
        scannedAtIso: now.toISOString(),
        scannedAtLabel,
        imageLabel: label,
        imageThumbnailDataUrl: compressed.thumbnailDataUrl,
        sceneSummary: undefined,
        categoryCounts: createEmptyCategoryCounts(),
        categoryAreaPct: EMPTY_AREA_PCT,
        imageWidth: natW,
        imageHeight: natH,
        totalObjects: 0,
        qualityWarning: qualityWarning?.needsUserDecision ? qualityWarning : undefined,
        objects: provisional.objects,
        geminiStatus: "error",
        geminiError: offlineMsg,
      };

      if (telemetry) {
        telemetry.geminiSucceeded = false;
        telemetry.geminiError = offlineMsg;
        telemetry.objectsSummary = [];
      }

      return {
        session: offlineSession,
        yoloResult,
        sobelMap,
        scanOutcome,
        geminiSucceeded: false,
        geminiError: offlineMsg,
        geminiErrorCode: "OFFLINE",
        provisionalCount: provisional.objects.length,
      };
    }

    // Step 4: Dispatch Gemini Vision immediately while local YOLO + Sobel finish concurrently
    onStageChange?.(isBn ? "Gemini Vision বিশ্লেষণ…" : "Classifying with Gemini Vision…");
    let geminiResult: Awaited<ReturnType<typeof runGeminiVisionScan>> | null = null;
    let geminiError: string | null = null;
    let geminiErrorCode: string | null = null;
    let geminiHttpStatus: number | undefined;

    const geminiPromise = runGeminiVisionScan({
      imageBase64: compressed.base64,
      mimeType: compressed.mimeType,
      language,
      batchId,
      signal,
      telemetry,
    }).catch((err: unknown) => {
      if (
        (err instanceof DOMException && err.name === "AbortError") ||
        signal?.aborted ||
        isCancelled?.()
      ) {
        throw new DOMException("Scan cancelled by user", "AbortError");
      }
      if (err instanceof GeminiAnalysisError) {
        geminiError = err.message;
        geminiErrorCode = err.code ?? "UPSTREAM_ERROR";
        geminiHttpStatus = err.httpStatus;
      } else if (err instanceof Error) {
        geminiError = err.message || "AI service temporarily unavailable.";
        geminiErrorCode = "UNKNOWN_ERROR";
      } else {
        geminiError = "AI service temporarily unavailable.";
        geminiErrorCode = "UNKNOWN_ERROR";
      }
      return null;
    });

    const [resolvedGemini, yoloResult] = await Promise.all([geminiPromise, yoloPromise]);
    geminiResult = resolvedGemini;
    const yoloProposals = yoloResult?.proposals ?? [];
    if (telemetry && yoloResult?.stageTiming) {
      telemetry.dualYolo = yoloResult.stageTiming;
    }

    // Checkpoint 4: After Gemini Vision + YOLO localizer settle
    assertNotCancelled(signal, isCancelled);

    const sobelMap = await resolveSobelNonBlocking();
    assertNotCancelled(signal, isCancelled);

    if (geminiResult) {
      onStageChange?.(isBn ? "ফলাফল সমন্বয় করা হচ্ছে…" : "Fusing detections…");
      const fusionStart = performance.now();
      const fused = fuseYoloProposalsWithGemini({
        proposals: yoloProposals,
        geminiObjects: geminiResult.objects,
        imageWidth: natW,
        imageHeight: natH,
        sourceImageId,
        iouThreshold: 0.45,
      });

      if (telemetry) {
        telemetry.fusionMs = Number((performance.now() - fusionStart).toFixed(2));
        telemetry.geminiSucceeded = true;
        telemetry.geminiError = null;
        telemetry.objectsSummary = fused.objects.map((o) => ({
          label: o.displayLabel || o.detectedClass,
          category: o.category || coerceCategory(o.detectedClass),
          confidence: o.confidence,
          source: o.detectionSource,
        }));
      }

      assertNotCancelled(signal, isCancelled);

      const session: YoloScanSession = {
        id: createBatchSessionId(),
        scannedAtIso: now.toISOString(),
        scannedAtLabel,
        imageLabel: label,
        imageThumbnailDataUrl: compressed.thumbnailDataUrl,
        sceneSummary: geminiResult.summary,
        categoryCounts: fused.categoryCounts,
        categoryAreaPct: EMPTY_AREA_PCT,
        imageWidth: natW,
        imageHeight: natH,
        totalObjects: fused.objects.length,
        qualityWarning: qualityWarning?.needsUserDecision ? qualityWarning : undefined,
        objects: fused.objects,
        geminiStatus: "complete",
        geminiError: undefined,
        modelUsed: geminiResult.modelUsed,
      };

      assertNotCancelled(signal, isCancelled);

      return {
        session,
        yoloResult,
        sobelMap,
        scanOutcome: "completed",
        geminiSucceeded: true,
        geminiError: null,
        geminiErrorCode: null,
        provisionalCount: 0,
      };
    }

    // Gemini failed or timed out:
    // - If YOLO localized regions exist -> "partial" with strictly UNCLASSIFIED provisional regions (0 confirmed counts)
    // - If YOLO produced 0 regions -> "failed" with empty object list
    const finalErr = geminiError || "AI service temporarily unavailable.";
    const provisional = buildProvisionalUnclassifiedObjects(
      yoloProposals,
      natW,
      natH,
      sourceImageId,
      finalErr
    );
    const scanOutcome: UnifiedScanOutcome =
      provisional.objects.length > 0 ? "partial" : "failed";

    if (telemetry) {
      telemetry.geminiSucceeded = false;
      telemetry.geminiError = finalErr;
      telemetry.objectsSummary = [];
    }

    const failedOrPartialSession: YoloScanSession = {
      id: createBatchSessionId(),
      scannedAtIso: now.toISOString(),
      scannedAtLabel,
      imageLabel: label,
      imageThumbnailDataUrl: compressed.thumbnailDataUrl,
      sceneSummary: undefined,
      categoryCounts: createEmptyCategoryCounts(),
      categoryAreaPct: EMPTY_AREA_PCT,
      imageWidth: natW,
      imageHeight: natH,
      totalObjects: 0,
      qualityWarning: qualityWarning?.needsUserDecision ? qualityWarning : undefined,
      objects: provisional.objects,
      geminiStatus: "error",
      geminiError: finalErr,
    };

    assertNotCancelled(signal, isCancelled);

    return {
      session: failedOrPartialSession,
      yoloResult,
      sobelMap,
      scanOutcome,
      geminiSucceeded: false,
      geminiError: finalErr,
      geminiErrorCode,
      geminiHttpStatus,
      provisionalCount: provisional.objects.length,
    };
  } finally {
    decoded?.release?.();
  }
}

export interface GroupedBatchImageInput {
  imageId: string;
  imageUrl: string;
  label: string;
  qualityWarning?: ImageQualityAssessment | null;
  telemetry?: import("../utils/scanTelemetry").ImagePipelineTelemetry;
}

export interface GroupedBatchPipelineParams {
  items: readonly GroupedBatchImageInput[];
  language: Language;
  isOnline: boolean;
  batchId?: string;
  signal?: AbortSignal;
  isCancelled?: () => boolean;
  onItemStageChange?: (imageId: string, stageLabel: string) => void;
}

export interface GroupedBatchPipelineOutput {
  resultsById: Map<string, IndependentScanPipelineResult>;
  localErrorsById: Map<string, string>;
  geminiRequestCount: number;
  serverPerf?: import("../utils/scanTelemetry").GeminiServerPerfMetadata;
}

interface PreparedBatchImage {
  item: GroupedBatchImageInput;
  compressed: Awaited<ReturnType<typeof compressImageForGemini>>;
  yoloResult: YoloLocalizationResult | null;
  sobelMap: SobelGradientMap | null;
  natW: number;
  natH: number;
}

/**
 * Executes EVO AI's grouped batch scanning pipeline for 1..6 images:
 *
 * 1. Independently decodes, compresses (<=1024px JPEG 0.85), runs local YOLO worker
 *    localization, and extracts non-blocking Sobel edges for each image concurrently.
 *    Corrupt/unreadable files fail locally without blocking valid images.
 * 2. Sends ALL valid compressed images together in ONE synchronous multimodal
 *    `POST /api/vision-scan` request pinned to ONE active Gemini credential (`batchId`).
 *    NEVER silently falls back to separate per-image Gemini requests on failure.
 * 3. Independently fuses each image's returned `image_results[image_id].objects`
 *    with that image's own YOLO proposals, dimensions, and `sourceImageId`.
 */
export async function runGroupedBatchWasteScanPipeline(
  params: GroupedBatchPipelineParams
): Promise<GroupedBatchPipelineOutput> {
  const { items, language, isOnline, batchId, signal, isCancelled, onItemStageChange } = params;
  const isBn = language === "bn";

  assertNotCancelled(signal, isCancelled);

  const resultsById = new Map<string, IndependentScanPipelineResult>();
  const localErrorsById = new Map<string, string>();
  const preparedValid: PreparedBatchImage[] = [];

  // Phase 1: Bounded-concurrency decode + 1024px JPEG compression so peak mobile decode RAM
  // stays low and the single grouped Gemini request dispatches immediately without waiting on
  // 6 queued local YOLO + Sobel passes.
  interface PendingPreparedBatchImage extends PreparedBatchImage {
    localCvPromise: Promise<void>;
  }

  const pendingValid: PendingPreparedBatchImage[] = [];
  const BATCH_PREP_CONCURRENCY = 3;

  const prepareSingleBatchItem = async (
    item: GroupedBatchImageInput
  ): Promise<PendingPreparedBatchImage | null> => {
    assertNotCancelled(signal, isCancelled);
    onItemStageChange?.(item.imageId, isBn ? "ছবি প্রস্তুত করা হচ্ছে…" : "Preparing image…");

    let decoded: DecodedImageSource | null = null;
    try {
      const decodeStart = performance.now();
      try {
        decoded = await decodeImageOnce(item.imageUrl);
      } catch (decodeErr) {
        assertNotCancelled(signal, isCancelled);
        const reason =
          decodeErr instanceof Error && decodeErr.message
            ? decodeErr.message
            : isBn
              ? "ছবিটি ডিকোড করা যায়নি। ফাইলটি ক্ষতিগ্রস্ত বা অসমর্থিত হতে পারে।"
              : "Could not decode this image. The file may be corrupted or an unsupported format.";
        localErrorsById.set(item.imageId, reason);
        return null;
      }

      if (item.telemetry) {
        item.telemetry.decodeMs = Number((performance.now() - decodeStart).toFixed(2));
        item.telemetry.naturalWidth = decoded.naturalWidth;
        item.telemetry.naturalHeight = decoded.naturalHeight;
      }

      assertNotCancelled(signal, isCancelled);
      const imageInput: DecodedImageSource = decoded;

      const compressStart = performance.now();
      let compressed: Awaited<ReturnType<typeof compressImageForGemini>>;
      try {
        compressed = await compressImageForGemini(imageInput, 1024, 0.85);
      } catch (compressErr) {
        decoded?.release?.();
        decoded = null;
        assertNotCancelled(signal, isCancelled);
        const reason =
          compressErr instanceof Error
            ? compressErr.message
            : "Failed to prepare image for vision analysis.";
        localErrorsById.set(item.imageId, reason);
        return null;
      }

      if (item.telemetry) {
        item.telemetry.compressMs = Number((performance.now() - compressStart).toFixed(2));
        item.telemetry.compressPayloadBytes = compressed.base64.length;
        item.telemetry.compressWidth = compressed.compressedWidth;
        item.telemetry.compressHeight = compressed.compressedHeight;
      }

      assertNotCancelled(signal, isCancelled);

      // Hand off ownership of `decoded` to the background local CV task (YOLO + 640px Sobel)
      // which overlaps with the grouped Gemini HTTP request and ALWAYS releases `decoded` in finally.
      const ownedDecoded = decoded;
      decoded = null;

      const entry: PendingPreparedBatchImage = {
        item,
        compressed,
        yoloResult: null,
        sobelMap: null,
        natW: compressed.naturalWidth || ownedDecoded.naturalWidth || 512,
        natH: compressed.naturalHeight || ownedDecoded.naturalHeight || 512,
        localCvPromise: Promise.resolve(),
      };

      const sobelStart = performance.now();
      entry.localCvPromise = (async () => {
        try {
          const [yoloRes, sobelRes] = await Promise.all([
            runYoloLocalization(ownedDecoded).catch(() => null),
            extractSobelMapFromImage(ownedDecoded, 640)
              .then((map) => {
                if (item.telemetry) {
                  item.telemetry.sobelMs = Number((performance.now() - sobelStart).toFixed(2));
                }
                return map;
              })
              .catch(() => null),
          ]);
          entry.yoloResult = yoloRes;
          entry.sobelMap = sobelRes;
          if (item.telemetry && yoloRes?.stageTiming) {
            item.telemetry.dualYolo = yoloRes.stageTiming;
          }
        } finally {
          ownedDecoded.release?.();
        }
      })();

      return entry;
    } catch (err) {
      decoded?.release?.();
      throw err;
    }
  };

  for (let i = 0; i < items.length; i += BATCH_PREP_CONCURRENCY) {
    assertNotCancelled(signal, isCancelled);
    const slice = items.slice(i, i + BATCH_PREP_CONCURRENCY);
    const settledSlice = await Promise.all(slice.map((item) => prepareSingleBatchItem(item)));
    for (const entry of settledSlice) {
      if (entry) {
        pendingValid.push(entry);
        preparedValid.push(entry);
      }
    }
  }

  const allLocalCvDone = Promise.all(pendingValid.map((p) => p.localCvPromise));

  try {
    assertNotCancelled(signal, isCancelled);
  } catch (cancelErr) {
    void allLocalCvDone;
    throw cancelErr;
  }

  if (preparedValid.length === 0) {
    return {
      resultsById,
      localErrorsById,
      geminiRequestCount: 0,
    };
  }

  const now = new Date();
  const scannedAtLabel = now.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  // Helper to build honest provisional/failed output when offline or grouped Gemini fails
  const buildFailedOrPartialResult = (
    prep: PreparedBatchImage,
    errorMsg: string,
    errorCode: string,
    httpStatus?: number
  ): IndependentScanPipelineResult => {
    const proposals = prep.yoloResult?.proposals ?? [];
    const provisional = buildProvisionalUnclassifiedObjects(
      proposals,
      prep.natW,
      prep.natH,
      prep.item.imageId,
      errorMsg
    );
    const scanOutcome: UnifiedScanOutcome = provisional.objects.length > 0 ? "partial" : "failed";

    if (prep.item.telemetry) {
      prep.item.telemetry.geminiSucceeded = false;
      prep.item.telemetry.geminiError = errorMsg;
      prep.item.telemetry.objectsSummary = [];
    }

    const session: YoloScanSession = {
      id: createBatchSessionId(),
      scannedAtIso: now.toISOString(),
      scannedAtLabel,
      imageLabel: prep.item.label,
      imageThumbnailDataUrl: prep.compressed.thumbnailDataUrl,
      sceneSummary: undefined,
      categoryCounts: createEmptyCategoryCounts(),
      categoryAreaPct: EMPTY_AREA_PCT,
      imageWidth: prep.natW,
      imageHeight: prep.natH,
      totalObjects: 0,
      qualityWarning: prep.item.qualityWarning?.needsUserDecision
        ? prep.item.qualityWarning
        : undefined,
      objects: provisional.objects,
      geminiStatus: "error",
      geminiError: errorMsg,
    };

    return {
      session,
      yoloResult: prep.yoloResult,
      sobelMap: prep.sobelMap,
      scanOutcome,
      geminiSucceeded: false,
      geminiError: errorMsg,
      geminiErrorCode: errorCode,
      geminiHttpStatus: httpStatus,
      provisionalCount: provisional.objects.length,
    };
  };

  if (!isOnline) {
    await allLocalCvDone;
    assertNotCancelled(signal, isCancelled);
    const offlineMsg = isBn
      ? "ইন্টারনেট সংযোগ বিচ্ছিন্ন। Gemini শ্রেণিবিন্যাসের জন্য সংযোগ প্রয়োজন।"
      : "Connection error.";
    for (const prep of preparedValid) {
      resultsById.set(
        prep.item.imageId,
        buildFailedOrPartialResult(prep, offlineMsg, "OFFLINE")
      );
    }
    return {
      resultsById,
      localErrorsById,
      geminiRequestCount: 0,
    };
  }

  // Phase 2: ONE grouped synchronous multimodal Gemini request for all valid images,
  // overlapped concurrently with off-main-thread YOLO localization & 640px Sobel edges.
  for (const prep of preparedValid) {
    onItemStageChange?.(
      prep.item.imageId,
      preparedValid.length > 1
        ? isBn
          ? `একক Gemini অনুরোধে ${preparedValid.length}টি ছবি বিশ্লেষণ চলছে…`
          : `Classifying ${preparedValid.length} images in 1 Gemini request…`
        : isBn
          ? "Gemini Vision বিশ্লেষণ…"
          : "Classifying with Gemini Vision…"
    );
  }

  const telemetryByImageId: Record<
    string,
    import("../utils/scanTelemetry").ImagePipelineTelemetry | undefined
  > = {};
  for (const prep of preparedValid) {
    telemetryByImageId[prep.item.imageId] = prep.item.telemetry;
  }

  let batchGemini: Awaited<ReturnType<typeof runGeminiVisionScanBatch>> | null = null;
  let geminiError: string | null = null;
  let geminiErrorCode = "UPSTREAM_ERROR";
  let geminiHttpStatus: number | undefined;

  const batchGeminiPromise = runGeminiVisionScanBatch({
    images: preparedValid.map((prep) => ({
      image_id: prep.item.imageId,
      imageBase64: prep.compressed.base64,
      mimeType: prep.compressed.mimeType,
    })),
    language,
    batchId,
    signal,
    telemetryByImageId,
  }).catch((err: unknown) => {
    if (
      (err instanceof DOMException && err.name === "AbortError") ||
      signal?.aborted ||
      isCancelled?.()
    ) {
      throw new DOMException("Scan cancelled by user", "AbortError");
    }
    if (err instanceof GeminiAnalysisError) {
      geminiError = err.message;
      geminiErrorCode = err.code ?? "UPSTREAM_ERROR";
      geminiHttpStatus = err.httpStatus;
    } else if (err instanceof Error) {
      geminiError = err.message || "AI service temporarily unavailable.";
      geminiErrorCode = "UNKNOWN_ERROR";
    } else {
      geminiError = "AI service temporarily unavailable.";
      geminiErrorCode = "UNKNOWN_ERROR";
    }
    return null;
  });

  const [resolvedBatchGemini] = await Promise.all([batchGeminiPromise, allLocalCvDone]);
  batchGemini = resolvedBatchGemini;

  assertNotCancelled(signal, isCancelled);

  if (!batchGemini) {
    const finalErr = geminiError || "AI service temporarily unavailable.";
    for (const prep of preparedValid) {
      resultsById.set(
        prep.item.imageId,
        buildFailedOrPartialResult(prep, finalErr, geminiErrorCode, geminiHttpStatus)
      );
    }
    return {
      resultsById,
      localErrorsById,
      geminiRequestCount: 1,
    };
  }

  // Phase 3: Independent per-image fusion using strictly each image's own image_id slice
  for (const prep of preparedValid) {
    onItemStageChange?.(
      prep.item.imageId,
      isBn ? "ফলাফল সমন্বয় করা হচ্ছে…" : "Fusing detections…"
    );
    const imageGemini = batchGemini.imageResultsById[prep.item.imageId];
    if (!imageGemini) {
      resultsById.set(
        prep.item.imageId,
        buildFailedOrPartialResult(
          prep,
          "Grouped AI response did not include results for this image.",
          "MISSING_IMAGE_RESULT",
          502
        )
      );
      continue;
    }

    const fusionStart = performance.now();
    const fused = fuseYoloProposalsWithGemini({
      proposals: prep.yoloResult?.proposals ?? [],
      geminiObjects: imageGemini.objects,
      imageWidth: prep.natW,
      imageHeight: prep.natH,
      sourceImageId: prep.item.imageId,
      iouThreshold: 0.45,
    });

    if (prep.item.telemetry) {
      prep.item.telemetry.fusionMs = Number((performance.now() - fusionStart).toFixed(2));
      prep.item.telemetry.geminiSucceeded = true;
      prep.item.telemetry.geminiError = null;
      prep.item.telemetry.objectsSummary = fused.objects.map((o) => ({
        label: o.displayLabel || o.detectedClass,
        category: o.category || coerceCategory(o.detectedClass),
        confidence: o.confidence,
        source: o.detectionSource,
      }));
    }

    const session: YoloScanSession = {
      id: createBatchSessionId(),
      scannedAtIso: now.toISOString(),
      scannedAtLabel,
      imageLabel: prep.item.label,
      imageThumbnailDataUrl: prep.compressed.thumbnailDataUrl,
      sceneSummary: imageGemini.summary,
      categoryCounts: fused.categoryCounts,
      categoryAreaPct: EMPTY_AREA_PCT,
      imageWidth: prep.natW,
      imageHeight: prep.natH,
      totalObjects: fused.objects.length,
      qualityWarning: prep.item.qualityWarning?.needsUserDecision
        ? prep.item.qualityWarning
        : undefined,
      objects: fused.objects,
      geminiStatus: "complete",
      geminiError: undefined,
      modelUsed: batchGemini.modelUsed,
    };

    resultsById.set(prep.item.imageId, {
      session,
      yoloResult: prep.yoloResult,
      sobelMap: prep.sobelMap,
      scanOutcome: "completed",
      geminiSucceeded: true,
      geminiError: null,
      geminiErrorCode: null,
      provisionalCount: 0,
    });
  }

  return {
    resultsById,
    localErrorsById,
    geminiRequestCount: 1,
    serverPerf: batchGemini.serverPerf,
  };
}

export { countByCategory };
