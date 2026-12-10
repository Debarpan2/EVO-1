import type { NormalizedBox, WasteCategory } from "../types/eco";
import type { YoloDetectedObject } from "../types/yolo";
import { computeBoxIoU } from "./yoloPipeline";

/**
 * Multi-signal background rejection utilities for EcoSort AI.
 *
 * CRITICAL DESIGN PRINCIPLE:
 * Never reject detections solely based on large bounding-box size — genuine large
 * foreground waste items (large plastic bags, cardboard shipping boxes, textiles,
 * buckets) must remain detectable. Instead, combine label semantics, mask solidity
 * (fill ratio), border-frame hugging, confidence, and containment overlap against
 * confirmed foreground detections.
 */

/**
 * Explicit background, architectural surface, furniture, and living-subject terms
 * that must never be classified as household waste objects (or dumped into "Others").
 */
const BACKGROUND_LABEL_PATTERNS: readonly RegExp[] = [
  /\b(floor|flooring|carpet|rug|mat|tile|tiles|ground|pavement|asphalt|concrete|sidewalk|road)\b/i,
  /\b(wall|walls|ceiling|drywall|plaster|brick wall|wallpaper|molding|baseboard)\b/i,
  /\b(table|tabletop|dining table|desk|desktop|counter|countertop|bench|worktop|workbench|slate|marble|granite|wood surface|wooden surface|stone surface|table surface)\b/i,
  /\b(background|backdrop|empty space|empty region|empty area|surface|scenery|surroundings|shadow|shadows|reflection|glare|light patch)\b/i,
  /\b(sky|cloud|clouds|grass|lawn|dirt|soil|mud|sand|water surface|ocean|river|lake|horizon)\b/i,
  /\b(furniture|couch|sofa|chair|stool|cabinet|shelf|bookshelf|wardrobe|bed|mattress|curtain|window|door|sink|toilet|refrigerator|oven|microwave|stove)\b/i,
  /\b(person|human|man|woman|child|hand|hands|arm|finger|fingers|face|body|foot|feet)\b/i,
  /\b(cat|dog|pet|animal|bird)\b/i,
];

/**
 * Explicit waste-item nouns that override overly broad surface words when part of
 * a real waste compound phrase (e.g., "Cardboard Box on Table" is a waste item,
 * whereas "Wooden Table Surface" is background).
 */
const EXPLICIT_WASTE_NOUN_PATTERN =
  /\b(bottle|can|tin|jar|box|carton|cup|mug|bowl|plate|tray|bag|pouch|wrapper|packet|sachet|container|tub|jug|bucket|bin|paper|newspaper|magazine|cardboard|peel|scrap|fruit|vegetable|banana|apple|orange|coffee|tea|leaf|leaves|fabric|cloth|shirt|jeans|sock|towel|shoe|glass|plastic|metal|foil|straw|lid|cap|battery|cable|wire|bulb|foam|styrofoam|sponge|mask|glove|utensil|fork|spoon|knife|napkin|tissue|receipt|envelope|flyer|packaging|carton)\b/i;

export function isBackgroundLabel(rawLabel: string | undefined | null): boolean {
  if (!rawLabel || typeof rawLabel !== "string") return false;
  const trimmed = rawLabel.trim();
  if (!trimmed) return false;

  // If the label explicitly names a real waste item (e.g., "Plastic Bottle on Table"),
  // do not mistake the contextual preposition for a pure background label.
  if (EXPLICIT_WASTE_NOUN_PATTERN.test(trimmed)) {
    // Still reject explicit "<Category> Region" only via mask/confidence signals, not label alone
    return false;
  }

  return BACKGROUND_LABEL_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export function isLocalSegmentationRegionLabel(label: string | undefined | null): boolean {
  if (!label) return false;
  return /\bregion$/i.test(label.trim());
}

/**
 * Returns the fraction of the 1000x1000 normalized image area covered by `box`.
 */
export function computeNormalizedBoxArea(box: NormalizedBox): number {
  const [ymin, xmin, ymax, xmax] = box;
  const w = Math.max(0, xmax - xmin);
  const h = Math.max(0, ymax - ymin);
  return (w * h) / 1_000_000;
}

/**
 * Counts how many of the 4 image frame borders a normalized box touches within `margin` (0..1000).
 */
export function computeBoxBorderContactCount(box: NormalizedBox, margin = 12): number {
  const [ymin, xmin, ymax, xmax] = box;
  let edges = 0;
  if (ymin <= margin) edges += 1;
  if (xmin <= margin) edges += 1;
  if (ymax >= 1000 - margin) edges += 1;
  if (xmax >= 1000 - margin) edges += 1;
  return edges;
}

/**
 * Returns the fraction of `inner`'s area that lies inside `outer` (0..1).
 */
export function computeBoxContainmentRatio(
  inner: NormalizedBox,
  outer: NormalizedBox
): number {
  const [iy1, ix1, iy2, ix2] = inner;
  const [oy1, ox1, oy2, ox2] = outer;
  const interW = Math.max(0, Math.min(ix2, ox2) - Math.max(ix1, ox1));
  const interH = Math.max(0, Math.min(iy2, oy2) - Math.max(iy1, oy1));
  const innerArea = Math.max(1, (ix2 - ix1) * (iy2 - iy1));
  return (interW * interH) / innerArea;
}

export interface SegmentationComponentCandidate {
  category: WasteCategory;
  pixelCount: number;
  meanConfidence: number;
  box2d: NormalizedBox;
}

export interface ComponentQualityDecision {
  keep: boolean;
  reason?: string;
  fillRatio: number;
  frameAreaRatio: number;
  borderEdges: number;
}

/**
 * Evaluates a local ONNX semantic segmentation connected component using
 * multi-signal mask quality (pixel support, solidity/fill ratio, border contact,
 * and mean confidence) rather than a naive size cap.
 */
export function evaluateSegmentationComponentQuality(
  comp: SegmentationComponentCandidate,
  gridSize = 128
): ComponentQualityDecision {
  const totalGridPixels = Math.max(1, gridSize * gridSize);
  const frameAreaRatio = comp.pixelCount / totalGridPixels;
  const boxAreaFraction = Math.max(1e-6, computeNormalizedBoxArea(comp.box2d));
  const bboxGridArea = Math.max(1, boxAreaFraction * totalGridPixels);
  const fillRatio = Math.min(1, comp.pixelCount / bboxGridArea);
  const borderEdges = computeBoxBorderContactCount(comp.box2d, 16);

  // 1. Reject tiny noise speckles (< 24 pixels on 128x128 = <0.15% of frame)
  if (comp.pixelCount < 24) {
    return {
      keep: false,
      reason: "tiny_noise_speckle",
      fillRatio,
      frameAreaRatio,
      borderEdges,
    };
  }

  // 2. Reject low-confidence segmentation bleed (major cause of "Glass Region" / "Organic Region" 30% ghosts)
  if (comp.meanConfidence < 0.42) {
    return {
      keep: false,
      reason: "low_confidence_segmentation",
      fillRatio,
      frameAreaRatio,
      borderEdges,
    };
  }

  // 3. Reject sparse/hollow backdrop washes touching 3+ frame borders (walls, floors, tables)
  // Genuine large objects (plastic bags, boxes, textiles) have compact fillRatio and higher confidence.
  if (borderEdges >= 3 && (fillRatio < 0.46 || comp.meanConfidence < 0.65)) {
    return {
      keep: false,
      reason: "border_hugging_background_wash",
      fillRatio,
      frameAreaRatio,
      borderEdges,
    };
  }

  // 4. Reject full-frame background flood (> 78% of pixels AND touching all 4 borders AND not very confident)
  if (frameAreaRatio > 0.78 && borderEdges === 4 && comp.meanConfidence < 0.8) {
    return {
      keep: false,
      reason: "full_frame_backdrop_flood",
      fillRatio,
      frameAreaRatio,
      borderEdges,
    };
  }

  // 5. Reject thin edge-frame strips (extremely elongated border artifacts)
  const [ymin, xmin, ymax, xmax] = comp.box2d;
  const w = Math.max(1, xmax - xmin);
  const h = Math.max(1, ymax - ymin);
  const aspect = Math.max(w / h, h / w);
  if (aspect > 12 && borderEdges >= 2 && comp.meanConfidence < 0.72) {
    return {
      keep: false,
      reason: "thin_border_artifact",
      fillRatio,
      frameAreaRatio,
      borderEdges,
    };
  }

  // 6. Never allow weak unverified "Other" segmentation washes to become fake "Others" objects
  if (comp.category === "Other" && (comp.meanConfidence < 0.65 || fillRatio < 0.42 || borderEdges >= 3)) {
    return {
      keep: false,
      reason: "unverified_other_background",
      fillRatio,
      frameAreaRatio,
      borderEdges,
    };
  }

  return {
    keep: true,
    fillRatio,
    frameAreaRatio,
    borderEdges,
  };
}

export interface BackgroundFilterOptions {
  /** True when Gemini Vision or a dedicated waste detector already confirmed foreground objects */
  hasConfirmedDetections?: boolean;
  /** Already-confirmed objects in this image (used for containment & duplicate suppression) */
  confirmedBoxes?: NormalizedBox[];
}

export interface FilteredDetectionsResult {
  kept: YoloDetectedObject[];
  rejectedCount: number;
  rejectedReasons: string[];
}

/**
 * Filters out spurious background/surface detections, weak local segmentation
 * ghosts ("Glass Region", "Organic Region", "Other"), and nested duplicate
 * fragments while preserving genuine foreground items of ALL sizes (including
 * large plastic bags, cardboard boxes, and textiles).
 */
export function filterBackgroundAndDuplicateDetections(
  candidates: YoloDetectedObject[],
  options: BackgroundFilterOptions = {}
): FilteredDetectionsResult {
  const confirmedBoxes = options.confirmedBoxes ?? [];
  const hasConfirmed = Boolean(options.hasConfirmedDetections || confirmedBoxes.length > 0);
  const kept: YoloDetectedObject[] = [];
  const rejectedReasons: string[] = [];

  for (const obj of candidates) {
    const label = obj.analysis?.refinedTitle || obj.displayLabel || obj.detectedClass;
    const isLocalSeg =
      obj.detectionSource === "onnx-local" && isLocalSegmentationRegionLabel(obj.displayLabel);
    const boxArea = computeNormalizedBoxArea(obj.box2d);
    const borderEdges = computeBoxBorderContactCount(obj.box2d, 12);

    // 1. Reject explicit background/surface/furniture labels regardless of source
    if (isBackgroundLabel(label) || isBackgroundLabel(obj.detectedClass)) {
      rejectedReasons.push(`background_label:${label}`);
      continue;
    }

    // 2. Reject tiny micro-speckles (< 0.15% of image area) with low confidence
    if (boxArea < 0.0015 && obj.confidence < 0.55) {
      rejectedReasons.push(`micro_speckle:${label}`);
      continue;
    }

    // 3. Reject full-frame low-confidence surface wraps (> 88% area touching 3-4 borders)
    // ONLY when confidence is weak OR when it encloses distinct higher-confidence foreground objects.
    // A genuine large cardboard box/plastic bag filling 70-85% of the frame is preserved!
    if (boxArea >= 0.88 && borderEdges >= 3) {
      const enclosesConfirmed = confirmedBoxes.some(
        (cBox) =>
          computeNormalizedBoxArea(cBox) < boxArea * 0.65 &&
          computeBoxContainmentRatio(cBox, obj.box2d) >= 0.8
      );
      if (enclosesConfirmed || obj.confidence < 0.62) {
        rejectedReasons.push(`backdrop_enclosure:${label}`);
        continue;
      }
    }

    // 4. Strict suppression for unmerged local 128x128 ONNX segmentation regions
    // (the root cause of spurious "Glass Region 30%" and "Organic Region" ghosts on surfaces)
    if (isLocalSeg) {
      // Never emit "Others Region" from unverified 128x128 segmentation
      if (obj.category === "Other" && obj.confidence < 0.72) {
        rejectedReasons.push(`unverified_local_other:${label}`);
        continue;
      }

      // When Gemini Vision has already analysed the scene, only keep an unmerged local
      // segmentation region if it is genuinely high-confidence, compact, non-border-wash,
      // and does NOT heavily overlap or sit inside a confirmed object.
      if (hasConfirmed) {
        if (obj.confidence < 0.62) {
          rejectedReasons.push(`weak_local_region_with_gemini:${label}`);
          continue;
        }
        if (boxArea < 0.008 || (borderEdges >= 3 && obj.confidence < 0.75)) {
          rejectedReasons.push(`local_border_or_tiny_with_gemini:${label}`);
          continue;
        }
        const overlapsOrNested = confirmedBoxes.some(
          (cBox) =>
            computeBoxIoU(obj.box2d, cBox) >= 0.25 ||
            computeBoxContainmentRatio(obj.box2d, cBox) >= 0.45 ||
            computeBoxContainmentRatio(cBox, obj.box2d) >= 0.65
        );
        if (overlapsOrNested) {
          rejectedReasons.push(`local_fragment_overlap:${label}`);
          continue;
        }
      } else {
        // Offline / local-only fallback: still drop obvious weak background noise
        if (obj.confidence < 0.45) {
          rejectedReasons.push(`weak_local_region:${label}`);
          continue;
        }
      }
    }

    // 5. Reject background/surface items explicitly flagged by Gemini as uncertain non-waste
    if (obj.category === "Other" && obj.confidence < 0.35 && borderEdges >= 3) {
      rejectedReasons.push(`weak_border_other:${label}`);
      continue;
    }

    kept.push(obj);
  }

  return {
    kept,
    rejectedCount: rejectedReasons.length,
    rejectedReasons,
  };
}
