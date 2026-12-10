import { MATERIAL_DATABASE, WASTE_CATEGORIES } from "../data/wasteDatabase";
import type { NormalizedBox, WasteCategory } from "../types/eco";
import type {
  GeminiObjectAnalysis,
  YoloDetectedObject,
  YoloLocalizationProposal,
} from "../types/yolo";
import { clamp01, coerceCategory } from "./ecoLogic";
import { CATEGORY_TO_GRID_INDEX } from "./dswdSegmentation";
import {
  releaseCanvas,
  resolveDecodedImageSource,
  type DecodedImageSource,
} from "./imageLoader";
import { computeBoxIoU } from "./yoloPipeline";
import {
  filterBackgroundAndDuplicateDetections,
  isBackgroundLabel,
} from "./backgroundRejection";
import {
  coerceEWasteSubcategory,
  coerceEWasteUsabilityStatus,
  type EWasteDetectionMetadata,
} from "./ewaste";
import {
  extractItemsArrayFromParsed,
  inferSceneBoxSpace,
  normalizeBox2dFlexible,
  normalizeEvoCategory,
} from "./geminiResponseParser";

export interface GeminiVisionObjectRaw {
  matched_proposal_id?: string;
  label: string;
  category: WasteCategory;
  confidence: number;
  hasConfidence?: boolean;
  is_uncertain?: boolean;
  is_background_surface?: boolean;
  box_2d: NormalizedBox;
  condition_notes?: string;
  material_type?: string;
  disposal_instructions?: string;
  preparation_steps?: string[];
  can_be_recycled?: string;
  how_to_recycle?: string;
  can_be_reused?: boolean;
  reuse_guidance?: string;
  environmental_impact?: string;
  why_disposal_matters?: string;
  how_recycling_helps?: string;
  practical_recommendations?: string[];
  hazardous_warning?: string;
  is_ewaste?: boolean;
  ewaste_status?: string;
  ewaste_subcategory?: string;
  ewaste_materials?: string;
  contains_battery?: boolean;
}

export interface GeminiVisionScanPayload {
  summary?: string;
  objects: GeminiVisionObjectRaw[];
  category_counts: Record<WasteCategory, number>;
  modelUsed?: string;
  serverPerf?: import("./scanTelemetry").GeminiServerPerfMetadata;
}

export interface GeminiVisionBatchImageResult {
  image_id: string;
  payload: GeminiVisionScanPayload;
}

export interface GeminiVisionBatchScanPayload {
  image_results: GeminiVisionBatchImageResult[];
  imageResultsById: Record<string, GeminiVisionScanPayload>;
  missingImageIds?: string[];
  partialBatch?: boolean;
  modelUsed?: string;
  serverPerf?: import("./scanTelemetry").GeminiServerPerfMetadata;
}

/** Minimum local ONNX confidence required before emitting a locally detected fallback category. */
export const LOCAL_FALLBACK_RELIABLE_CONFIDENCE = 0.45;

/** Exact user-facing notice when Flash-Lite is unavailable and local CV detections are displayed. */
export const FLASH_LITE_UNAVAILABLE_NOTICE =
  "AI classification temporarily unavailable. Showing locally detected results.";

/** Exact user-facing notice when optional Hydrogen reasoning is unavailable. */
export const HYDROGEN_UNAVAILABLE_NOTICE =
  "Advanced reasoning temporarily unavailable. Your waste scan results are still available.";

export function createEmptyCategoryCounts(): Record<WasteCategory, number> {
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
 * Strictly normalizes a bounding box [ymin, xmin, ymax, xmax] into 0..1000 space,
 * supporting [0..1], [0..100], and [0..1000] coordinates safely.
 */
export function sanitizeBox2d(
  raw: unknown,
  sceneSpaceHint?: ReturnType<typeof inferSceneBoxSpace>
): NormalizedBox | null {
  return normalizeBox2dFlexible(raw, sceneSpaceHint);
}

/**
 * Strictly maps a raw category string (exact canonical name or common material synonym)
 * into EcoSort AI's exact 8 WasteCategory values, defaulting unrecognized values to "Other".
 */
export function strictMapWasteCategory(raw: unknown): WasteCategory {
  return normalizeEvoCategory(raw);
}

/**
 * Normalizes raw server response from POST /api/vision-scan (or /api/analyze) into strict
 * 8-category objects, accepting `{ objects }`, `{ items }`, `{ detections }`, `{ o }`,
 * or bare top-level arrays `[...]` and normalizing minor field mismatches safely.
 */
export function normalizeGeminiVisionScan(raw: unknown): GeminiVisionScanPayload {
  const root = typeof raw === "object" && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
  const rawObjects =
    extractItemsArrayFromParsed(raw, ["objects", "items", "detections", "results", "o", "analyses"]) ?? [];

  const sceneSpace = inferSceneBoxSpace(
    rawObjects.map((item) => {
      if (typeof item !== "object" || item === null) return null;
      const rec = item as Record<string, unknown>;
      return rec.box_2d ?? rec.box2d ?? rec.b ?? rec.bbox ?? rec.box;
    })
  );

  const objects: GeminiVisionObjectRaw[] = [];
  for (const item of rawObjects) {
    if (typeof item !== "object" || item === null) continue;
    const rec = item as Record<string, unknown>;
    if (rec.is_background_surface === true) continue;
    const box2d = sanitizeBox2d(
      rec.box_2d ?? rec.box2d ?? rec.b ?? rec.bbox ?? rec.box,
      sceneSpace
    );
    if (!box2d) continue;

    const category = strictMapWasteCategory(
      rec.category ?? rec.dashboardCategory ?? rec.dashboard_category ?? rec.c
    );
    const guide = MATERIAL_DATABASE[category];
    const rawLabel =
      rec.label ?? rec.itemName ?? rec.item_name ?? rec.refinedTitle ?? rec.refined_title ?? rec.name ?? rec.l;
    const label =
      typeof rawLabel === "string" && rawLabel.trim()
        ? rawLabel.trim().slice(0, 80)
        : `${guide.name} Item`;

    // Reject background surfaces / furniture / empty space if returned despite prompt rules
    if (isBackgroundLabel(label)) continue;

    const rawConf = rec.confidence ?? rec.p ?? rec.score;
    const hasConfidence =
      typeof rawConf === "number" && Number.isFinite(rawConf);
    const normalizedConf = hasConfidence
      ? (rawConf as number) > 1 && (rawConf as number) <= 100
        ? (rawConf as number) / 100
        : (rawConf as number)
      : 0;
    const confidence = hasConfidence ? clamp01(normalizedConf) : 0;
    const is_uncertain =
      rec.is_uncertain === true ||
      rec.isUncertain === true ||
      rec.u === true ||
      (hasConfidence && confidence < 0.45);

    const strOpt = (...keys: string[]): string | undefined => {
      for (const key of keys) {
        const v = rec[key];
        if (typeof v === "string" && v.trim()) return v.trim();
      }
      return undefined;
    };
    const arrOpt = (...keys: string[]): string[] | undefined => {
      for (const key of keys) {
        const v = rec[key];
        if (!Array.isArray(v)) continue;
        const cleaned = v
          .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
          .map((s) => s.trim())
          .slice(0, 4);
        if (cleaned.length > 0) return cleaned;
      }
      return undefined;
    };

    const condition_notes = strOpt("condition_notes", "conditionNotes", "materialDetails", "material_details", "n");
    const matchedProposalRaw = strOpt("matched_proposal_id", "matchedProposalId", "proposal_id", "proposalId");
    const canBeReusedRaw = rec.can_be_reused ?? rec.canBeReused;
    const isEwasteRaw = rec.is_ewaste ?? rec.isEWaste;
    const containsBatteryRaw = rec.contains_battery ?? rec.containsBattery;

    objects.push({
      matched_proposal_id: matchedProposalRaw ? matchedProposalRaw.toUpperCase() : undefined,
      label,
      category,
      confidence,
      hasConfidence,
      is_uncertain,
      is_background_surface: false,
      box_2d: box2d,
      condition_notes,
      material_type: strOpt("material_type", "materialType", "material", "m"),
      disposal_instructions: strOpt("disposal_instructions", "disposalInstructions", "disposalMethod", "disposal_method"),
      preparation_steps: arrOpt("preparation_steps", "preparationSteps"),
      can_be_recycled: strOpt("can_be_recycled", "canBeRecycled", "recyclability"),
      how_to_recycle: strOpt("how_to_recycle", "howToRecycle"),
      can_be_reused: typeof canBeReusedRaw === "boolean" ? canBeReusedRaw : undefined,
      reuse_guidance: strOpt("reuse_guidance", "reuseGuidance", "reuseIdea", "reuse_idea"),
      environmental_impact: strOpt("environmental_impact", "environmentalImpact"),
      why_disposal_matters: strOpt("why_disposal_matters", "whyDisposalMatters"),
      how_recycling_helps: strOpt("how_recycling_helps", "howRecyclingHelps"),
      practical_recommendations: arrOpt("practical_recommendations", "practicalRecommendations"),
      hazardous_warning: strOpt("hazardous_warning", "hazardousWarning", "h"),
      is_ewaste: typeof isEwasteRaw === "boolean" ? isEwasteRaw : undefined,
      ewaste_status: strOpt("ewaste_status", "ewasteStatus"),
      ewaste_subcategory: strOpt("ewaste_subcategory", "ewasteSubcategory"),
      ewaste_materials: strOpt("ewaste_materials", "ewasteMaterials"),
      contains_battery:
        typeof containsBatteryRaw === "boolean" ? containsBatteryRaw : undefined,
    });
  }

  const category_counts = createEmptyCategoryCounts();
  for (const obj of objects) {
    category_counts[obj.category] += 1;
  }

  const summary =
    typeof root.summary === "string" && root.summary.trim()
      ? root.summary.trim()
      : typeof root.sceneSummary === "string" && root.sceneSummary.trim()
        ? root.sceneSummary.trim()
        : undefined;

  return {
    summary,
    objects,
    category_counts,
    modelUsed: typeof root.modelUsed === "string" ? root.modelUsed : undefined,
  };
}

/**
 * Normalizes a grouped batch response from POST /api/vision-scan (`image_results`)
 * and verifies that every expected image_id is present with zero cross-image mixing.
 */
export function normalizeGeminiVisionBatchScan(
  raw: unknown,
  expectedImageIds?: readonly string[],
  options?: { allowPartial?: boolean }
): GeminiVisionBatchScanPayload {
  const root = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const rawResults = Array.isArray(root.image_results) ? root.image_results : null;
  if (!rawResults) {
    throw new Error("Grouped vision response omitted image_results array.");
  }

  const modelUsed = typeof root.modelUsed === "string" ? root.modelUsed : undefined;
  const image_results: GeminiVisionBatchImageResult[] = [];
  const imageResultsById: Record<string, GeminiVisionScanPayload> = {};

  for (const entry of rawResults) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const imageId = typeof rec.image_id === "string" ? rec.image_id.trim() : "";
    if (!imageId) continue;
    if (imageResultsById[imageId]) {
      throw new Error(
        `Grouped vision response contained duplicate image_id "${imageId}".`
      );
    }

    const payload = normalizeGeminiVisionScan({
      objects: rec.objects,
      category_counts: rec.category_counts,
      summary: rec.summary,
      modelUsed,
    });
    image_results.push({ image_id: imageId, payload });
    imageResultsById[imageId] = payload;
  }

  let missingImageIds: string[] = [];
  if (expectedImageIds && expectedImageIds.length > 0) {
    missingImageIds = expectedImageIds.filter((id) => !imageResultsById[id]);
    if (missingImageIds.length > 0) {
      const canAllowPartial =
        options?.allowPartial === true && image_results.length > 0;
      if (!canAllowPartial) {
        throw new Error(
          `Grouped vision response missing image result(s) for: ${missingImageIds.join(", ")}.`
        );
      }
    }
  }

  return {
    image_results,
    imageResultsById,
    ...(missingImageIds.length > 0
      ? { missingImageIds, partialBatch: true }
      : {}),
    modelUsed,
  };
}

function buildGeminiObjectAnalysis(
  objectId: string,
  gem: GeminiVisionObjectRaw
): GeminiObjectAnalysis {
  const guide = MATERIAL_DATABASE[gem.category];
  const isUncertain = gem.is_uncertain === true || gem.confidence < 0.45;
  const wasteClassification =
    gem.category === "Organic"
      ? "Biodegradable"
      : gem.category === "Textile"
        ? "Reusable"
        : gem.category === "Other"
          ? "Non-recyclable"
          : "Recyclable";

  return {
    objectId,
    detectedObjectName: gem.label,
    refinedTitle: gem.label,
    materialType: gem.material_type || guide.resinOrSpec,
    materialDetails: gem.condition_notes || "",
    uncertaintyNote: isUncertain
      ? "Confidence is modest—verify physical material markings or retake in brighter lighting."
      : "",
    wasteClassification,
    dashboardCategory: gem.category,
    isUncertain,
    disposalInstructions:
      gem.disposal_instructions ||
      (gem.condition_notes
        ? `${gem.condition_notes} Place into ${guide.binLabel}.`
        : guide.instructions[0] || `Place into ${guide.binLabel}.`),
    preparationSteps:
      gem.preparation_steps && gem.preparation_steps.length > 0
        ? gem.preparation_steps
        : guide.instructions.slice(0, 3),
    canBeRecycled:
      gem.can_be_recycled ||
      (gem.category === "Organic"
        ? "Compostable (Organic Stream)"
        : gem.category === "Textile"
          ? "Donate / Textile Recycling"
          : gem.category === "Other"
            ? "Check Local Special Drop-Off"
            : "Recyclable (Check Local Rules)"),
    howToRecycle: gem.how_to_recycle || guide.description,
    specialCollectionRequired: gem.category === "Other" || gem.category === "Textile",
    specialCollectionNote:
      gem.category === "Other"
        ? "Check municipal e-waste, battery, or hazardous collection rules."
        : gem.category === "Textile"
          ? "Use clothing donation banks or municipal textile take-back."
          : "",
    canBeReused: gem.can_be_reused ?? gem.category !== "Organic",
    reuseGuidance: gem.reuse_guidance || guide.reuseIdea,
    environmentalImpact:
      gem.environmental_impact ||
      `Improper disposal of ${guide.name.toLowerCase()} waste adds landfill volume and risks contaminating clean recovery streams.`,
    whyDisposalMatters:
      gem.why_disposal_matters ||
      `Source-segregating ${guide.name.toLowerCase()} keeps material recovery facilities efficient and contamination-free.`,
    howRecyclingHelps:
      gem.how_recycling_helps ||
      `Proper sorting preserves recoverable resources and lowers raw-material extraction demand.`,
    practicalRecommendations:
      gem.practical_recommendations && gem.practical_recommendations.length > 0
        ? gem.practical_recommendations
        : guide.instructions.slice(0, 3),
    hazardousWarning: gem.hazardous_warning || "",
  };
}

export interface HybridFusionResult {
  objects: YoloDetectedObject[];
  categoryCounts: Record<WasteCategory, number>;
}

/**
 * Layer C — Pass 2 (Hybrid Mask Clustering + Gemini Spatial Box Fusion):
 * Merges Gemini's spatial bounding boxes with local ONNX connected-component boxes
 * using Non-Maximum Suppression (IoU threshold = 0.45):
 * - Overlapping Gemini + ONNX detections fuse into one unified "fused" detection
 *   with Gemini's crisp label, condition notes, and exact 8-category classification.
 * - Non-overlapping Gemini boxes are preserved ("gemini") so ONNX misses are recovered.
 * - Non-overlapping ONNX boxes are preserved ("onnx-local") so local detections are never dropped.
 */
export function fuseDetectionsWithNms(
  onnxObjects: YoloDetectedObject[],
  geminiObjects: GeminiVisionObjectRaw[],
  imageWidth: number,
  imageHeight: number,
  iouThreshold = 0.45
): HybridFusionResult {
  const safeW = Math.max(1, Math.round(imageWidth));
  const safeH = Math.max(1, Math.round(imageHeight));

  // Step 1: Deduplicate Gemini boxes among themselves via NMS (IoU >= iouThreshold)
  const sortedGemini = [...geminiObjects].sort((a, b) => b.confidence - a.confidence);
  const keptGemini: GeminiVisionObjectRaw[] = [];
  for (const cand of sortedGemini) {
    const overlapsExisting = keptGemini.some(
      (existing) => computeBoxIoU(existing.box_2d, cand.box_2d) >= iouThreshold
    );
    if (!overlapsExisting) {
      keptGemini.push(cand);
    }
  }

  // Step 2: Match local ONNX boxes against kept Gemini boxes using IoU >= iouThreshold
  const matchedGeminiIndices = new Set<number>();
  const remainingOnnx: YoloDetectedObject[] = [];

  for (const localObj of onnxObjects) {
    let bestIdx = -1;
    let bestIoU = 0;
    for (let i = 0; i < keptGemini.length; i++) {
      const iou = computeBoxIoU(localObj.box2d, keptGemini[i].box_2d);
      if (iou >= iouThreshold && iou > bestIoU) {
        bestIoU = iou;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      matchedGeminiIndices.add(bestIdx);
    } else {
      // When Gemini Vision succeeded with high-confidence objects, skip ultra-low-confidence
      // ONNX noise speckles (<0.25) so stray background artifacts do not pollute clean scenes.
      if (keptGemini.length > 0 && localObj.confidence < 0.25) {
        continue;
      }
      // Also avoid adding duplicate overlapping ONNX boxes against already-kept local boxes
      const overlapsLocal = remainingOnnx.some(
        (existing) => computeBoxIoU(existing.box2d, localObj.box2d) >= iouThreshold
      );
      if (!overlapsLocal) {
        remainingOnnx.push(localObj);
      }
    }
  }

  // Step 3: Build unified object list (Gemini + Fused first, then unmerged ONNX detections)
  interface DraftBox {
    box2d: NormalizedBox;
    category: WasteCategory;
    label: string;
    confidence: number;
    hasConfidence: boolean;
    source: "fused" | "gemini" | "onnx-local";
    conditionNotes?: string;
    geminiRaw?: GeminiVisionObjectRaw;
  }

  const drafts: DraftBox[] = [];

  keptGemini.forEach((gem, idx) => {
    const isFused = matchedGeminiIndices.has(idx);
    const hasConfidence = gem.hasConfidence !== false && Number.isFinite(gem.confidence);
    drafts.push({
      box2d: gem.box_2d,
      category: gem.category,
      label: gem.label,
      confidence: hasConfidence
        ? isFused
          ? Math.min(0.99, Number((gem.confidence + 0.03).toFixed(2)))
          : gem.confidence
        : 0,
      hasConfidence,
      source: isFused ? "fused" : "gemini",
      conditionNotes: gem.condition_notes,
      geminiRaw: gem,
    });
  });

  for (const localObj of remainingOnnx) {
    const cat: WasteCategory = localObj.category ?? coerceCategory(localObj.detectedClass);
    const guide = MATERIAL_DATABASE[cat];
    const hasConfidence =
      localObj.hasConfidence !== false && Number.isFinite(localObj.confidence);
    drafts.push({
      box2d: localObj.box2d,
      category: cat,
      label: `${guide.name} Region`,
      confidence: hasConfidence ? localObj.confidence : 0,
      hasConfidence,
      source: "onnx-local",
      conditionNotes: `Segmented locally by ONNX as ${guide.name}. ${guide.instructions[0] || ""}`.trim(),
    });
  }

  // Sort deterministically in natural reading order (top-to-bottom bands, then left-to-right)
  drafts.sort((a, b) => {
    const rowA = Math.floor(((a.box2d[0] + a.box2d[2]) / 2) / 180);
    const rowB = Math.floor(((b.box2d[0] + b.box2d[2]) / 2) / 180);
    if (rowA !== rowB) return rowA - rowB;
    return a.box2d[1] - b.box2d[1];
  });

  const builtObjects: YoloDetectedObject[] = drafts.slice(0, 16).map((draft, idx) => {
    const seq = idx + 1;
    const objectId = `OBJ-${String(seq).padStart(2, "0")}`;
    const guide = MATERIAL_DATABASE[draft.category];
    const [ymin, xmin, ymax, xmax] = draft.box2d;
    const pixelBox: [number, number, number, number] = [
      Math.round((xmin / 1000) * safeW),
      Math.round((ymin / 1000) * safeH),
      Math.max(1, Math.round((xmax / 1000) * safeW)),
      Math.max(1, Math.round((ymax / 1000) * safeH)),
    ];

    const analysis: GeminiObjectAnalysis | null = draft.geminiRaw
      ? buildGeminiObjectAnalysis(objectId, draft.geminiRaw)
      : {
          objectId,
          detectedObjectName: draft.label,
          refinedTitle: draft.label,
          materialType: guide.resinOrSpec,
          materialDetails:
            draft.conditionNotes || `Local ONNX segmentation mapped this region to ${guide.name}.`,
          uncertaintyNote:
            draft.confidence < 0.45
              ? "Detected locally with modest confidence; verify material markings before binning."
              : "",
          wasteClassification:
            draft.category === "Organic"
              ? "Biodegradable"
              : draft.category === "Textile"
                ? "Reusable"
                : draft.category === "Other"
                  ? "Non-recyclable"
                  : "Recyclable",
          dashboardCategory: draft.category,
          isUncertain: draft.confidence < 0.45,
          disposalInstructions: guide.instructions[0] || `Sort into ${guide.binLabel}.`,
          preparationSteps: guide.instructions.slice(0, 3),
          canBeRecycled:
            draft.category === "Organic"
              ? "Compostable"
              : draft.category === "Textile"
                ? "Donate or Textile Take-Back"
                : draft.category === "Other"
                  ? "Check Local Special Drop-Off"
                  : "Recyclable (Check Local Rules)",
          howToRecycle: guide.description,
          specialCollectionRequired: draft.category === "Other" || draft.category === "Textile",
          specialCollectionNote:
            draft.category === "Other"
              ? "Use authorised municipal drop-off for e-waste, batteries, or composite items."
              : "",
          canBeReused: draft.category !== "Organic",
          reuseGuidance: guide.reuseIdea,
          environmentalImpact: `Separating ${guide.name.toLowerCase()} correctly prevents landfill buildup and keeps recycling streams clean.`,
          whyDisposalMatters: `Clean source segregation maximises real recovery rates for ${guide.name.toLowerCase()} waste.`,
          howRecyclingHelps: `Recycling and reusing ${guide.name.toLowerCase()} saves energy and raw materials.`,
          practicalRecommendations: guide.instructions.slice(0, 3),
          hazardousWarning: "",
        };

    const ewasteMeta: EWasteDetectionMetadata | undefined =
      draft.geminiRaw && typeof draft.geminiRaw.is_ewaste === "boolean"
        ? {
            isEWaste: draft.geminiRaw.is_ewaste,
            usabilityStatus: draft.geminiRaw.is_ewaste
              ? coerceEWasteUsabilityStatus(
                  draft.geminiRaw.ewaste_status || "discarded_ewaste"
                )
              : coerceEWasteUsabilityStatus(
                  draft.geminiRaw.ewaste_status || "not_ewaste"
                ),
            subcategory: coerceEWasteSubcategory(draft.geminiRaw.ewaste_subcategory),
            materialSummary:
              draft.geminiRaw.ewaste_materials ||
              draft.geminiRaw.material_type ||
              "",
            containsBattery: draft.geminiRaw.contains_battery === true,
          }
        : undefined;

    return {
      objectId,
      yoloId: CATEGORY_TO_GRID_INDEX[draft.category],
      index: seq,
      detectedClass: guide.name,
      displayLabel: draft.label,
      category: draft.category,
      detectionSource: draft.source,
      conditionNotes: draft.conditionNotes,
      confidence: draft.confidence,
      hasConfidence: draft.hasConfidence,
      isLowConfidence: draft.hasConfidence
        ? draft.confidence < 0.45 || draft.geminiRaw?.is_uncertain === true
        : false,
      pixelBox,
      box2d: draft.box2d,
      polygon: [],
      hasSegmentation: draft.source !== "gemini",
      accentColor: guide.color,
      analysisStatus: "ready",
      analysis,
      ewaste: ewasteMeta,
    };
  });

  // Step 4: Multi-signal background & duplicate rejection (never rejects solely by box size)
  const confirmedBoxes = keptGemini.map((g) => g.box_2d);
  const { kept: filteredObjects } = filterBackgroundAndDuplicateDetections(builtObjects, {
    hasConfirmedDetections: keptGemini.length > 0,
    confirmedBoxes,
  });

  // Re-index cleanly so objectIds stay contiguous (OBJ-01, OBJ-02, ...) and categoryCounts match 100%
  const categoryCounts = createEmptyCategoryCounts();
  const objects: YoloDetectedObject[] = filteredObjects.map((obj, idx) => {
    const seq = idx + 1;
    const objectId = `OBJ-${String(seq).padStart(2, "0")}`;
    const cat = obj.category ?? coerceCategory(obj.detectedClass);
    categoryCounts[cat] += 1;
    return {
      ...obj,
      objectId,
      index: seq,
      analysis: obj.analysis ? { ...obj.analysis, objectId } : null,
    };
  });

  // Ensure every canonical category key exists in counts
  for (const cat of WASTE_CATEGORIES) {
    if (typeof categoryCounts[cat] !== "number") {
      categoryCounts[cat] = 0;
    }
  }

  return { objects, categoryCounts };
}

// =============================================================================
// PHASE 3: GEMINI-AUTHORITATIVE FUSION & UNCLASSIFIED PROVISIONAL FALLBACK
// =============================================================================

/**
 * Returns true strictly for objects that have a confirmed waste classification.
 * Unclassified provisional YOLO localization regions return false so they are NEVER
 * counted in confirmed category totals, confirmed successful scans, or disposal stats.
 */
export function isConfirmedClassifiedObject(
  obj: Pick<YoloDetectedObject, "classificationStatus" | "detectionSource" | "category"> | null | undefined
): boolean {
  if (!obj) return false;
  if (obj.classificationStatus === "unclassified") return false;
  if (obj.detectionSource === "yolo-proposal" && !obj.category) return false;
  return true;
}

/** Returns true strictly when classified by Gemini Flash-Lite AI (fused or gemini). */
export function isAiClassifiedObject(
  obj: Pick<YoloDetectedObject, "classificationStatus" | "detectionSource"> | null | undefined
): boolean {
  if (!obj) return false;
  if (obj.classificationStatus === "local_fallback" || obj.classificationStatus === "unclassified") {
    return false;
  }
  return obj.detectionSource === "fused" || obj.detectionSource === "gemini" || obj.classificationStatus === "confirmed";
}

/** Returns true when classified via local CV fallback (reliable local YOLO class prediction). */
export function isLocalFallbackObject(
  obj: Pick<YoloDetectedObject, "classificationStatus"> | null | undefined
): boolean {
  return Boolean(obj && obj.classificationStatus === "local_fallback");
}

function computeBoxContainment(a: NormalizedBox, b: NormalizedBox): number {
  const [ay1, ax1, ay2, ax2] = a;
  const [by1, bx1, by2, bx2] = b;
  const interW = Math.max(0, Math.min(ax2, bx2) - Math.max(ax1, bx1));
  const interH = Math.max(0, Math.min(ay2, by2) - Math.max(ay1, by1));
  const interArea = interW * interH;
  if (interArea <= 0) return 0;
  const areaA = Math.max(1, (ax2 - ax1) * (ay2 - ay1));
  const areaB = Math.max(1, (bx2 - bx1) * (by2 - by1));
  return interArea / Math.min(areaA, areaB);
}

/**
 * Phase 3 Authoritative Fusion:
 * - Gemini Vision is the SOLE authority for final waste categories, labels, and disposal guidance.
 * - Matches confirmed Gemini detections against YOLO localization proposals using explicit
 *   `matched_proposal_id` (verified by spatial overlap) OR highest-IoU / containment match
 *   without ever double-counting or leaking YOLO's raw class into final categories.
 * - Unmatched YOLO proposals are NOT promoted into confirmed waste categories because
 *   Gemini already inspected the full image edge-to-edge.
 */
export function fuseYoloProposalsWithGemini(params: {
  proposals: readonly YoloLocalizationProposal[];
  geminiObjects: readonly GeminiVisionObjectRaw[];
  imageWidth: number;
  imageHeight: number;
  sourceImageId?: string;
  iouThreshold?: number;
}): HybridFusionResult {
  const {
    proposals,
    geminiObjects,
    imageWidth,
    imageHeight,
    sourceImageId,
    iouThreshold = 0.45,
  } = params;

  const safeW = Math.max(1, Math.round(imageWidth));
  const safeH = Math.max(1, Math.round(imageHeight));

  // Step 1: Deduplicate Gemini objects via NMS (IoU >= iouThreshold) to prevent double-counting
  const sortedGemini = [...geminiObjects].sort((a, b) => b.confidence - a.confidence);
  const keptGemini: GeminiVisionObjectRaw[] = [];
  for (const cand of sortedGemini) {
    const overlapsExisting = keptGemini.some(
      (existing) => computeBoxIoU(existing.box_2d, cand.box_2d) >= iouThreshold
    );
    if (!overlapsExisting) {
      keptGemini.push(cand);
    }
  }

  // Step 2: Match each Gemini detection to at most ONE YOLO proposal for corroboration metadata
  const proposalById = new Map<string, YoloLocalizationProposal>();
  for (const p of proposals) {
    proposalById.set(p.proposalId.toUpperCase(), p);
  }
  const claimedProposalIds = new Set<string>();

  const matchedPairs = keptGemini.map((gem) => {
    let matchedProposal: YoloLocalizationProposal | null = null;

    if (gem.matched_proposal_id) {
      const explicit = proposalById.get(gem.matched_proposal_id.toUpperCase());
      if (explicit && !claimedProposalIds.has(explicit.proposalId)) {
        const iou = computeBoxIoU(gem.box_2d, explicit.box2d);
        const containment = computeBoxContainment(gem.box_2d, explicit.box2d);
        if (iou >= 0.25 || containment >= 0.55) {
          matchedProposal = explicit;
          claimedProposalIds.add(explicit.proposalId);
        }
      }
    }

    if (!matchedProposal && proposals.length > 0) {
      let bestProp: YoloLocalizationProposal | null = null;
      let bestScore = 0;
      for (const prop of proposals) {
        if (claimedProposalIds.has(prop.proposalId)) continue;
        const iou = computeBoxIoU(gem.box_2d, prop.box2d);
        const containment = computeBoxContainment(gem.box_2d, prop.box2d);
        const spatialMatch = iou >= Math.min(0.3, iouThreshold) || containment >= 0.55;
        if (spatialMatch) {
          const score = Math.max(iou, containment * 0.85);
          if (score > bestScore) {
            bestScore = score;
            bestProp = prop;
          }
        }
      }
      if (bestProp) {
        matchedProposal = bestProp;
        claimedProposalIds.add(bestProp.proposalId);
      }
    }

    return { gem, matchedProposal };
  });

  // Sort deterministically in natural reading order (top-to-bottom bands, then left-to-right)
  matchedPairs.sort((a, b) => {
    const rowA = Math.floor(((a.gem.box_2d[0] + a.gem.box_2d[2]) / 2) / 180);
    const rowB = Math.floor(((b.gem.box_2d[0] + b.gem.box_2d[2]) / 2) / 180);
    if (rowA !== rowB) return rowA - rowB;
    return a.gem.box_2d[1] - b.gem.box_2d[1];
  });

  const builtObjects: YoloDetectedObject[] = matchedPairs.slice(0, 16).map(({ gem, matchedProposal }, idx) => {
    const seq = idx + 1;
    const objectId = `OBJ-${String(seq).padStart(2, "0")}`;
    const guide = MATERIAL_DATABASE[gem.category];
    const [ymin, xmin, ymax, xmax] = gem.box_2d;
    const pixelBox: [number, number, number, number] = [
      Math.round((xmin / 1000) * safeW),
      Math.round((ymin / 1000) * safeH),
      Math.max(1, Math.round((xmax / 1000) * safeW)),
      Math.max(1, Math.round((ymax / 1000) * safeH)),
    ];

    const hasConfidence = gem.hasConfidence !== false && Number.isFinite(gem.confidence);
    const confidence = hasConfidence ? clamp01(gem.confidence) : 0;

    const ewasteMeta: EWasteDetectionMetadata | undefined =
      typeof gem.is_ewaste === "boolean"
        ? {
            isEWaste: gem.is_ewaste,
            usabilityStatus: gem.is_ewaste
              ? coerceEWasteUsabilityStatus(gem.ewaste_status || "discarded_ewaste")
              : coerceEWasteUsabilityStatus(gem.ewaste_status || "not_ewaste"),
            subcategory: coerceEWasteSubcategory(gem.ewaste_subcategory),
            materialSummary: gem.ewaste_materials || gem.material_type || "",
            containsBattery: gem.contains_battery === true,
          }
        : undefined;

    return {
      objectId,
      yoloId: CATEGORY_TO_GRID_INDEX[gem.category],
      index: seq,
      detectedClass: guide.name,
      displayLabel: gem.label,
      category: gem.category,
      classificationStatus: "confirmed",
      yoloProposalId: matchedProposal?.proposalId,
      sourceImageId,
      detectionSource: matchedProposal ? "fused" : "gemini",
      conditionNotes: gem.condition_notes,
      confidence,
      hasConfidence,
      isLowConfidence: hasConfidence
        ? confidence < 0.45 || gem.is_uncertain === true
        : gem.is_uncertain === true,
      pixelBox,
      box2d: gem.box_2d,
      polygon: [],
      hasSegmentation: false,
      accentColor: guide.color,
      analysisStatus: "ready",
      analysis: buildGeminiObjectAnalysis(objectId, gem),
      ewaste: ewasteMeta,
    };
  });

  // Final background & duplicate safety filter
  const confirmedBoxes = builtObjects.map((o) => o.box2d);
  const { kept: filteredObjects } = filterBackgroundAndDuplicateDetections(builtObjects, {
    hasConfirmedDetections: builtObjects.length > 0,
    confirmedBoxes,
  });

  const categoryCounts = createEmptyCategoryCounts();
  const objects: YoloDetectedObject[] = filteredObjects.map((obj, idx) => {
    const seq = idx + 1;
    const objectId = `OBJ-${String(seq).padStart(2, "0")}`;
    const cat = obj.category ?? coerceCategory(obj.detectedClass);
    categoryCounts[cat] += 1;
    return {
      ...obj,
      objectId,
      index: seq,
      analysis: obj.analysis ? { ...obj.analysis, objectId } : null,
    };
  });

  for (const cat of WASTE_CATEGORIES) {
    if (typeof categoryCounts[cat] !== "number") {
      categoryCounts[cat] = 0;
    }
  }

  return { objects, categoryCounts };
}

/**
 * Builds strictly UNCLASSIFIED provisional detection objects from YOLO localization
 * proposals when Gemini Vision fails, times out, or is offline.
 *
 * Guarantee:
 * - Never assigns a final waste category (`category: undefined`).
 * - Always sets `classificationStatus: "unclassified"` and `analysisStatus: "error"`.
 * - Returns all-zero `categoryCounts` so provisional regions are NEVER counted in
 *   confirmed category totals, confirmed successful scans, or disposal statistics.
 */
export function buildProvisionalUnclassifiedObjects(
  proposals: readonly YoloLocalizationProposal[],
  imageWidth: number,
  imageHeight: number,
  sourceImageId?: string,
  failureReason?: string
): HybridFusionResult {
  const safeW = Math.max(1, Math.round(imageWidth));
  const safeH = Math.max(1, Math.round(imageHeight));

  const sorted = [...proposals].sort((a, b) => {
    const rowA = Math.floor(((a.box2d[0] + a.box2d[2]) / 2) / 180);
    const rowB = Math.floor(((b.box2d[0] + b.box2d[2]) / 2) / 180);
    if (rowA !== rowB) return rowA - rowB;
    return a.box2d[1] - b.box2d[1];
  });

  const objects: YoloDetectedObject[] = sorted.slice(0, 16).map((prop, idx) => {
    const seq = idx + 1;
    const objectId = `OBJ-${String(seq).padStart(2, "0")}`;
    const [ymin, xmin, ymax, xmax] = prop.box2d;
    const pixelBox: [number, number, number, number] = [
      Math.round((xmin / 1000) * safeW),
      Math.round((ymin / 1000) * safeH),
      Math.max(1, Math.round((xmax / 1000) * safeW)),
      Math.max(1, Math.round((ymax / 1000) * safeH)),
    ];

    return {
      objectId,
      yoloId: 0,
      index: seq,
      detectedClass: "Unclassified Region",
      displayLabel: "Unclassified Object (Pending AI)",
      category: undefined,
      classificationStatus: "unclassified",
      yoloProposalId: prop.proposalId,
      sourceImageId,
      detectionSource: "yolo-proposal",
      conditionNotes:
        failureReason ||
        "Localized locally without AI material classification. Retry scan to classify.",
      confidence: prop.confidence,
      hasConfidence: true,
      isLowConfidence: true,
      pixelBox,
      box2d: prop.box2d,
      polygon: [],
      hasSegmentation: false,
      accentColor: "#F59E0B",
      analysisStatus: "error",
      analysisError: failureReason || "AI classification did not complete.",
      analysis: null,
    };
  });

  return {
    objects,
    categoryCounts: createEmptyCategoryCounts(),
  };
}

export interface LocalCvFallbackResult extends HybridFusionResult {
  locallyClassifiedCount: number;
  unclassifiedCount: number;
}

/**
 * Guaranteed Category Display fallback when Gemini Flash-Lite fails, times out,
 * hits quota exhaustion (429), returns malformed JSON, or is offline:
 *
 * - Proposals with a reliable local ONNX waste category (`localCategory` present AND
 *   `confidence >= minReliableConfidence`) are emitted as `classificationStatus: "local_fallback"`
 *   with their mapped canonical waste category, local disposal guidance from MATERIAL_DATABASE,
 *   and honest "Locally Detected" provenance.
 * - Uncertain / low-confidence proposals (or proposals lacking a reliable local category)
 *   NEVER fabricate a waste category: they are emitted as `classificationStatus: "unclassified"`
 *   ("Unclassified · Needs Review") with `category: undefined`.
 */
export function buildLocalCvFallbackObjects(
  proposals: readonly YoloLocalizationProposal[],
  imageWidth: number,
  imageHeight: number,
  sourceImageId?: string,
  failureReason?: string,
  minReliableConfidence = LOCAL_FALLBACK_RELIABLE_CONFIDENCE
): LocalCvFallbackResult {
  const safeW = Math.max(1, Math.round(imageWidth));
  const safeH = Math.max(1, Math.round(imageHeight));
  const categoryCounts = createEmptyCategoryCounts();
  let locallyClassifiedCount = 0;
  let unclassifiedCount = 0;

  const sorted = [...proposals].sort((a, b) => {
    const rowA = Math.floor(((a.box2d[0] + a.box2d[2]) / 2) / 180);
    const rowB = Math.floor(((b.box2d[0] + b.box2d[2]) / 2) / 180);
    if (rowA !== rowB) return rowA - rowB;
    return a.box2d[1] - b.box2d[1];
  });

  const objects: YoloDetectedObject[] = sorted.slice(0, 16).map((prop, idx) => {
    const seq = idx + 1;
    const objectId = `OBJ-${String(seq).padStart(2, "0")}`;
    const [ymin, xmin, ymax, xmax] = prop.box2d;
    const pixelBox: [number, number, number, number] = [
      Math.round((xmin / 1000) * safeW),
      Math.round((ymin / 1000) * safeH),
      Math.max(1, Math.round((xmax / 1000) * safeW)),
      Math.max(1, Math.round((ymax / 1000) * safeH)),
    ];

    const hasReliableLocalClass =
      Boolean(prop.localCategory) && prop.confidence >= minReliableConfidence;

    if (hasReliableLocalClass && prop.localCategory) {
      const cat = prop.localCategory;
      const guide = MATERIAL_DATABASE[cat];
      const displayLabel = prop.localLabel || guide.name;
      locallyClassifiedCount += 1;
      categoryCounts[cat] += 1;

      const wasteClassification =
        cat === "Organic"
          ? "Biodegradable"
          : cat === "Textile"
            ? "Reusable"
            : cat === "Other"
              ? "Non-recyclable"
              : "Recyclable";

      return {
        objectId,
        yoloId: prop.localClassIndex ?? 0,
        index: seq,
        detectedClass: guide.name,
        displayLabel,
        category: cat,
        classificationStatus: "local_fallback",
        yoloProposalId: prop.proposalId,
        sourceImageId,
        detectionSource: prop.origin === "v2" ? "yolo-v2" : "onnx-local",
        conditionNotes:
          "Locally detected by on-device YOLO while cloud AI classification was unavailable.",
        confidence: prop.confidence,
        hasConfidence: true,
        isLowConfidence: prop.confidence < 0.6,
        pixelBox,
        box2d: prop.box2d,
        polygon: [],
        hasSegmentation: false,
        accentColor: guide.color,
        analysisStatus: "ready",
        analysis: {
          objectId,
          detectedObjectName: displayLabel,
          refinedTitle: displayLabel,
          materialType: guide.resinOrSpec,
          materialDetails:
            "Locally detected via on-device YOLO waste classifier (cloud AI unavailable).",
          uncertaintyNote:
            "Classified locally without cloud AI verification — confirm material markings before disposal.",
          wasteClassification,
          dashboardCategory: cat,
          isUncertain: prop.confidence < 0.65,
          disposalInstructions: `Place in ${guide.binLabel}. ${guide.instructions[0] ?? ""}`.trim(),
          preparationSteps: guide.instructions.slice(0, 3),
          canBeRecycled: guide.streamType === "recyclable" ? "Yes" : "No",
          howToRecycle: guide.instructions.join(" "),
          specialCollectionRequired: cat === "Other" || cat === "Glass",
          specialCollectionNote: guide.avoidExamples.length > 0 ? `Avoid mixing with: ${guide.avoidExamples.join(", ")}.` : "",
          canBeReused: cat === "Glass" || cat === "Textile" || cat === "Cardboard",
          reuseGuidance: guide.reuseIdea || (
            cat === "Textile"
              ? "Clean textiles in wearable condition can be donated before recycling."
              : "Reuse clean containers or packaging before placing them into recycling."
          ),
          environmentalImpact: guide.description,
          whyDisposalMatters: guide.summary,
          howRecyclingHelps: guide.description,
          practicalRecommendations: guide.instructions.slice(0, 3),
          hazardousWarning: "",
        },
      };
    }

    // Uncertain or classless local region: NEVER fabricate a category!
    unclassifiedCount += 1;
    return {
      objectId,
      yoloId: 0,
      index: seq,
      detectedClass: "Unclassified",
      displayLabel: "Unclassified Object (Needs Review)",
      category: undefined,
      classificationStatus: "unclassified",
      yoloProposalId: prop.proposalId,
      sourceImageId,
      detectionSource: "yolo-proposal",
      conditionNotes:
        failureReason ||
        "Low-confidence local detection — needs review or AI classification retry.",
      confidence: prop.confidence,
      hasConfidence: true,
      isLowConfidence: true,
      pixelBox,
      box2d: prop.box2d,
      polygon: [],
      hasSegmentation: false,
      accentColor: "#F59E0B",
      analysisStatus: "error",
      analysisError:
        failureReason || "Needs review — local confidence below reliable category threshold.",
      analysis: null,
    };
  });

  return {
    objects,
    categoryCounts,
    locallyClassifiedCount,
    unclassifiedCount,
  };
}

/**
 * Browser helper: resizes & compresses any uploaded, captured, or pre-decoded image to max 1024px JPEG
 * (quality: 0.85) before sending to the server-side Gemini Vision API so large photos
 * never trigger 413 Payload Too Large or slow upload timeouts.
 */
export async function compressImageForGemini(
  imageSource: string | DecodedImageSource,
  maxDimension = 1024,
  quality = 0.85
): Promise<{
  base64: string;
  mimeType: "image/jpeg";
  thumbnailDataUrl: string;
  naturalWidth: number;
  naturalHeight: number;
  compressedWidth: number;
  compressedHeight: number;
}> {
  const { resolved, ownsDecoded } = await resolveDecodedImageSource(imageSource);
  let canvas: HTMLCanvasElement | null = null;
  let thumbCanvas: HTMLCanvasElement | null = null;

  try {
    const natW = resolved.naturalWidth || 512;
    const natH = resolved.naturalHeight || 512;

    // Resize to max 1024px JPEG (quality 0.85) for Gemini Vision API
    const scale = Math.min(1, maxDimension / Math.max(natW, natH));
    const targetW = Math.max(32, Math.round(natW * scale));
    const targetH = Math.max(32, Math.round(natH * scale));

    canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("Canvas 2D context unavailable for image compression.");
    }
    ctx.drawImage(resolved.image, 0, 0, targetW, targetH);
    const fullDataUrl = canvas.toDataURL("image/jpeg", quality);
    const commaIdx = fullDataUrl.indexOf(",");
    const base64 = commaIdx >= 0 ? fullDataUrl.slice(commaIdx + 1) : fullDataUrl;

    // Compact thumbnail (max 480px) for localStorage history
    const thumbScale = Math.min(1, 480 / Math.max(natW, natH));
    thumbCanvas = document.createElement("canvas");
    thumbCanvas.width = Math.max(32, Math.round(natW * thumbScale));
    thumbCanvas.height = Math.max(32, Math.round(natH * thumbScale));
    const thumbCtx = thumbCanvas.getContext("2d", { willReadFrequently: true });
    let thumbnailDataUrl = fullDataUrl;
    if (thumbCtx) {
      thumbCtx.drawImage(resolved.image, 0, 0, thumbCanvas.width, thumbCanvas.height);
      thumbnailDataUrl = thumbCanvas.toDataURL("image/jpeg", 0.72);
    }

    return {
      base64,
      mimeType: "image/jpeg",
      thumbnailDataUrl,
      naturalWidth: natW,
      naturalHeight: natH,
      compressedWidth: targetW,
      compressedHeight: targetH,
    };
  } finally {
    releaseCanvas(canvas);
    releaseCanvas(thumbCanvas);
    if (ownsDecoded) {
      resolved.release?.();
    }
  }
}
