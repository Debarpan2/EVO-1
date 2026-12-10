import type { NormalizedBox, Point2D, WasteCategory } from "../types/eco";
import type {
  GeminiObjectAnalysis,
  ObjectCropPayload,
  YoloBoundingBox,
  YoloDetectedObject,
  YoloScanSession,
} from "../types/yolo";
import { clamp01, coerceCategory } from "./ecoLogic";

export const YOLO_HISTORY_STORAGE_KEY = "ecosort_yolo_sessions_v1";
export const MAX_SAVED_SESSIONS = 12;

/**
 * Minimum YOLO confidence accepted as a candidate object.
 * Below this threshold, standard COCO detections are typically background noise
 * or hallucinated surface textures.
 */
export const MIN_YOLO_CONFIDENCE = 0.22;

/**
 * Detections between MIN_YOLO_CONFIDENCE and LOW_CONFIDENCE_THRESHOLD are kept
 * so genuine items are not hidden, but explicitly marked as low-confidence so
 * Gemini and the UI highlight uncertainty transparently.
 */
export const LOW_CONFIDENCE_THRESHOLD = 0.45;

/**
 * Standard COCO / room-surroundings classes that represent floors, walls,
 * furniture, large fixed appliances, vehicles, or living beings rather than
 * hand-sorted household waste objects.
 */
export const BACKGROUND_SURROUNDING_CLASSES: ReadonlySet<string> = new Set([
  "dining table",
  "table",
  "desk",
  "counter",
  "countertop",
  "floor",
  "wall",
  "ceiling",
  "bed",
  "couch",
  "sofa",
  "chair",
  "bench",
  "stool",
  "carpet",
  "rug",
  "curtain",
  "shelf",
  "cabinet",
  "door",
  "window",
  "sink",
  "toilet",
  "refrigerator",
  "oven",
  "microwave",
  "tv",
  "monitor",
  "person",
  "man",
  "woman",
  "hand",
  "cat",
  "dog",
  "bird",
  "horse",
  "sheep",
  "cow",
  "elephant",
  "bear",
  "zebra",
  "giraffe",
  "car",
  "truck",
  "bus",
  "motorcycle",
  "airplane",
  "train",
  "boat",
  "traffic light",
  "fire hydrant",
  "stop sign",
  "parking meter",
  "sky",
  "grass",
  "road",
  "pavement",
  "building",
  "tree",
]);

/**
 * High-contrast, non-blending accent colors tuned for the dark obsidian-forest
 * EcoSort UI (#070B09). Assigned sequentially so multiple objects — even of the
 * same YOLO class (e.g. two "bottle" objects) — remain visually distinct.
 */
export const OBJECT_ACCENT_PALETTE: readonly string[] = [
  "#34D399", // Luminous Emerald
  "#38BDF8", // Sky Cyan
  "#F59E0B", // Warm Amber
  "#F472B6", // Rose Pink
  "#A78BFA", // Soft Violet
  "#84CC16", // Citrus Lime
  "#FB923C", // Tangerine
  "#2DD4BF", // Sea Teal
  "#E879F9", // Orchid
  "#60A5FA", // Cobalt Sky
];

export function assignObjectColor(index: number): string {
  const safeIdx = Math.max(0, Math.floor(index));
  return OBJECT_ACCENT_PALETTE[safeIdx % OBJECT_ACCENT_PALETTE.length];
}

export function formatYoloClassName(rawClass: string): string {
  const cleaned = rawClass.trim().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  if (!cleaned) return "Detected Object";
  return cleaned
    .split(" ")
    .map((word) => (word ? word[0].toUpperCase() + word.slice(1) : ""))
    .join(" ");
}

function clamp1000(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.min(1000, Math.max(0, val));
}

function normalizedBoxAreaFraction(box: NormalizedBox): number {
  const [ymin, xmin, ymax, xmax] = box;
  const w = Math.max(0, xmax - xmin);
  const h = Math.max(0, ymax - ymin);
  return (w * h) / 1_000_000;
}

export function computeBoxIoU(a: NormalizedBox, b: NormalizedBox): number {
  const [ay1, ax1, ay2, ax2] = a;
  const [by1, bx1, by2, bx2] = b;
  const interY1 = Math.max(ay1, by1);
  const interX1 = Math.max(ax1, bx1);
  const interY2 = Math.min(ay2, by2);
  const interX2 = Math.min(ax2, bx2);
  const interW = Math.max(0, interX2 - interX1);
  const interH = Math.max(0, interY2 - interY1);
  const interArea = interW * interH;
  if (interArea <= 0) return 0;
  const areaA = Math.max(0, ax2 - ax1) * Math.max(0, ay2 - ay1);
  const areaB = Math.max(0, bx2 - bx1) * Math.max(0, by2 - by1);
  const union = areaA + areaB - interArea;
  return union > 0 ? interArea / union : 0;
}

/**
 * Returns true if `outer` encloses at least `threshold` (default 85%) of `inner`'s area.
 */
function boxEncloses(outer: NormalizedBox, inner: NormalizedBox, threshold = 0.85): boolean {
  const [oy1, ox1, oy2, ox2] = outer;
  const [iy1, ix1, iy2, ix2] = inner;
  const interW = Math.max(0, Math.min(ox2, ix2) - Math.max(ox1, ix1));
  const interH = Math.max(0, Math.min(oy2, iy2) - Math.max(oy1, iy1));
  const innerArea = Math.max(1, (ix2 - ix1) * (iy2 - iy1));
  return (interW * interH) / innerArea >= threshold;
}

function perpendicularDistance(
  point: Point2D,
  lineStart: Point2D,
  lineEnd: Point2D
): number {
  const dx = lineEnd[0] - lineStart[0];
  const dy = lineEnd[1] - lineStart[1];
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq < 1e-6) {
    return Math.hypot(point[0] - lineStart[0], point[1] - lineStart[1]);
  }
  const area = Math.abs(
    dy * point[0] - dx * point[1] + lineEnd[0] * lineStart[1] - lineEnd[1] * lineStart[0]
  );
  return area / Math.sqrt(lengthSq);
}

/**
 * Ramer-Douglas-Peucker polygon simplification in normalized 0..1000 space.
 * Preserves crisp YOLO instance segmentation silhouettes while keeping SVG
 * rendering and localStorage history lightweight.
 */
export function simplifyPolygonRdp(
  points: Point2D[],
  epsilon = 2.0
): Point2D[] {
  if (points.length <= 4) return points;

  let maxDist = 0;
  let splitIdx = 0;
  const last = points.length - 1;

  for (let i = 1; i < last; i++) {
    const dist = perpendicularDistance(points[i], points[0], points[last]);
    if (dist > maxDist) {
      maxDist = dist;
      splitIdx = i;
    }
  }

  if (maxDist > epsilon) {
    const left = simplifyPolygonRdp(points.slice(0, splitIdx + 1), epsilon);
    const right = simplifyPolygonRdp(points.slice(splitIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }

  return [points[0], points[last]];
}

export function box2dToPolygon(box: NormalizedBox): Point2D[] {
  const [ymin, xmin, ymax, xmax] = box;
  return [
    [xmin, ymin],
    [xmax, ymin],
    [xmax, ymax],
    [xmin, ymax],
  ];
}

export interface BackgroundFilterResult {
  kept: YoloDetectedObject[];
  filteredBackgroundCount: number;
  filteredBackgroundClasses: string[];
}

/**
 * Robust, non-arbitrary background rejection and duplicate suppression for
 * general-purpose COCO YOLO detections:
 * 1. Rejects ultra-low-confidence background noise (< 0.22).
 * 2. Rejects explicit background/surface/furniture/living-subject COCO classes
 *    (e.g. dining table, floor, wall, couch, person).
 * 3. Rejects full-frame backdrop containers (> 82% frame area) ONLY when they
 *    strictly enclose distinct higher-confidence foreground objects — so a
 *    genuine standalone large waste item (e.g. large cardboard box or bucket)
 *    filling 85% of the photo is PRESERVED!
 * 4. Suppresses near-duplicate overlapping YOLO boxes (IoU >= 0.85), keeping
 *    the higher-confidence detection.
 */
export function filterYoloDetections(
  candidates: YoloDetectedObject[]
): BackgroundFilterResult {
  const filteredClasses: string[] = [];

  // Pass 1: Reject ultra-low confidence & explicit surrounding/background COCO classes
  const stage1: YoloDetectedObject[] = [];
  for (const obj of candidates) {
    const normalizedClass = obj.detectedClass.trim().toLowerCase();
    const areaFraction = normalizedBoxAreaFraction(obj.box2d);

    if (obj.confidence < MIN_YOLO_CONFIDENCE) {
      filteredClasses.push(obj.detectedClass);
      continue;
    }

    if (BACKGROUND_SURROUNDING_CLASSES.has(normalizedClass)) {
      filteredClasses.push(obj.detectedClass);
      continue;
    }

    // Reject full-frame edge-to-edge thin border artifacts (> 97% of image AND low confidence)
    if (areaFraction > 0.97 && obj.confidence < 0.55) {
      filteredClasses.push(obj.detectedClass);
      continue;
    }

    stage1.push(obj);
  }

  // Pass 2: Reject giant backdrop/surface detections (> 82% frame area) ONLY if
  // they enclose >= 1 other distinct, higher-confidence foreground object.
  // Genuine single large waste objects (no enclosed foreground items) are preserved!
  const stage2: YoloDetectedObject[] = [];
  for (const obj of stage1) {
    const areaFraction = normalizedBoxAreaFraction(obj.box2d);
    if (areaFraction >= 0.82 && stage1.length > 1) {
      const enclosesForeground = stage1.some(
        (other) =>
          other !== obj &&
          normalizedBoxAreaFraction(other.box2d) < areaFraction * 0.65 &&
          other.confidence >= obj.confidence &&
          boxEncloses(obj.box2d, other.box2d, 0.85)
      );
      if (enclosesForeground) {
        filteredClasses.push(obj.detectedClass);
        continue;
      }
    }
    stage2.push(obj);
  }

  // Pass 3: Sort by confidence descending and suppress near-identical duplicate boxes (IoU >= 0.85)
  const sorted = [...stage2].sort((a, b) => b.confidence - a.confidence);
  const deduped: YoloDetectedObject[] = [];
  for (const obj of sorted) {
    const isDuplicate = deduped.some((kept) => computeBoxIoU(kept.box2d, obj.box2d) >= 0.85);
    if (isDuplicate) continue;
    deduped.push(obj);
  }

  // Re-index sequentially with crisp, distinct per-object colors
  const kept: YoloDetectedObject[] = deduped.map((obj, idx) => {
    const seqIndex = idx + 1;
    return {
      ...obj,
      objectId: `OBJ-${String(seqIndex).padStart(2, "0")}`,
      index: seqIndex,
      isLowConfidence: obj.confidence < LOW_CONFIDENCE_THRESHOLD,
      accentColor: assignObjectColor(idx),
    };
  });

  const uniqueFilteredClasses = Array.from(new Set(filteredClasses));

  return {
    kept,
    filteredBackgroundCount: filteredClasses.length,
    filteredBackgroundClasses: uniqueFilteredClasses,
  };
}

export interface ParsedYoloDetection {
  imageWidth: number;
  imageHeight: number;
  totalObjects: number;
  rawTotalObjects: number;
  filteredBackgroundCount: number;
  filteredBackgroundClasses: string[];
  objects: YoloDetectedObject[];
}

/**
 * Strictly validates, normalizes, and background-filters structured object detection payloads.
 */
export function parseYoloDetectResponse(raw: unknown): ParsedYoloDetection {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("YOLO API returned an unexpected payload format.");
  }

  const payload = raw as Record<string, unknown>;
  const status = typeof payload.status === "string" ? payload.status.toLowerCase() : "";
  if (status && status !== "success" && status !== "ok") {
    const detail =
      typeof payload.message === "string"
        ? payload.message
        : typeof payload.error === "string"
          ? payload.error
          : "YOLO detection reported an error.";
    throw new Error(detail);
  }

  if (!Array.isArray(payload.objects)) {
    throw new Error("YOLO API response is missing the 'objects' array.");
  }

  const rawWidth = Number(payload.image_width);
  const rawHeight = Number(payload.image_height);

  // Infer image dimensions from coordinates only if server omitted them
  let imageWidth = Number.isFinite(rawWidth) && rawWidth > 0 ? rawWidth : 0;
  let imageHeight = Number.isFinite(rawHeight) && rawHeight > 0 ? rawHeight : 0;

  if (imageWidth <= 0 || imageHeight <= 0) {
    let maxX = 1;
    let maxY = 1;
    for (const item of payload.objects) {
      if (typeof item !== "object" || item === null) continue;
      const box = (item as { box?: unknown }).box;
      if (Array.isArray(box) && box.length === 4) {
        maxX = Math.max(maxX, Number(box[2]) || 0);
        maxY = Math.max(maxY, Number(box[3]) || 0);
      }
    }
    imageWidth = imageWidth > 0 ? imageWidth : maxX;
    imageHeight = imageHeight > 0 ? imageHeight : maxY;
  }

  const rawObjects: YoloDetectedObject[] = [];

  for (let i = 0; i < payload.objects.length; i++) {
    const entry = payload.objects[i];
    if (typeof entry !== "object" || entry === null) continue;
    const obj = entry as Record<string, unknown>;

    const rawBox = obj.box;
    if (!Array.isArray(rawBox) || rawBox.length !== 4) continue;
    const bx1 = Number(rawBox[0]);
    const by1 = Number(rawBox[1]);
    const bx2 = Number(rawBox[2]);
    const by2 = Number(rawBox[3]);
    if (![bx1, by1, bx2, by2].every(Number.isFinite)) continue;

    const x1 = Math.max(0, Math.min(bx1, bx2));
    const y1 = Math.max(0, Math.min(by1, by2));
    const x2 = Math.min(imageWidth, Math.max(bx1, bx2));
    const y2 = Math.min(imageHeight, Math.max(by1, by2));
    if (x2 - x1 < 2 || y2 - y1 < 2) continue;

    const pixelBox: YoloBoundingBox = [x1, y1, x2, y2];
    const box2d: NormalizedBox = [
      clamp1000((y1 / imageHeight) * 1000),
      clamp1000((x1 / imageWidth) * 1000),
      clamp1000((y2 / imageHeight) * 1000),
      clamp1000((x2 / imageWidth) * 1000),
    ];

    const rawPolygon = obj.polygon;
    const normalizedPolygon: Point2D[] = [];
    if (Array.isArray(rawPolygon)) {
      for (const pt of rawPolygon) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        const px = Number(pt[0]);
        const py = Number(pt[1]);
        if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
        normalizedPolygon.push([
          clamp1000((px / imageWidth) * 1000),
          clamp1000((py / imageHeight) * 1000),
        ]);
      }
    }

    const hasSegmentation = normalizedPolygon.length >= 3;
    const simplifiedPolygon = hasSegmentation
      ? normalizedPolygon.length > 72
        ? simplifyPolygonRdp(normalizedPolygon, 2.2)
        : normalizedPolygon
      : box2dToPolygon(box2d);

    const detectedClass =
      typeof obj.detected_object === "string" && obj.detected_object.trim()
        ? obj.detected_object.trim().slice(0, 80)
        : "unknown object";

    const confidence = clamp01(Number(obj.confidence ?? 0));
    const rawId = Number(obj.id);
    const yoloId = Number.isFinite(rawId) && rawId > 0 ? Math.round(rawId) : i + 1;
    const seqIndex = rawObjects.length + 1;

    rawObjects.push({
      objectId: `OBJ-${String(seqIndex).padStart(2, "0")}`,
      yoloId,
      index: seqIndex,
      detectedClass,
      displayLabel: formatYoloClassName(detectedClass),
      confidence,
      isLowConfidence: confidence < LOW_CONFIDENCE_THRESHOLD,
      pixelBox,
      box2d,
      polygon: simplifiedPolygon.length >= 3 ? simplifiedPolygon : box2dToPolygon(box2d),
      hasSegmentation,
      accentColor: assignObjectColor(seqIndex - 1),
      analysisStatus: "pending",
      analysis: null,
    });
  }

  const filtered = filterYoloDetections(rawObjects);

  return {
    imageWidth,
    imageHeight,
    totalObjects: filtered.kept.length,
    rawTotalObjects: rawObjects.length,
    filteredBackgroundCount: filtered.filteredBackgroundCount,
    filteredBackgroundClasses: filtered.filteredBackgroundClasses,
    objects: filtered.kept,
  };
}

/**
 * Computes non-overlapping normalized (0..1000) top-left anchor coordinates for
 * each object's label badge so multiple nearby labels do not collide.
 */
export function computeYoloLabelPlacements(
  objects: YoloDetectedObject[]
): Record<string, { x: number; y: number }> {
  const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
  const result: Record<string, { x: number; y: number }> = {};

  for (const obj of objects) {
    const [ymin, xmin, ymax, xmax] = obj.box2d;
    const labelText = `${String(obj.index).padStart(2, "0")} ${obj.displayLabel} ${Math.round(
      obj.confidence * 100
    )}%`;
    const estW = Math.min(265, Math.max(120, labelText.length * 9.5 + 36));
    const estH = 44;

    const candidates: Array<{ x: number; y: number }> = [
      { x: xmin, y: Math.max(8, ymin - estH - 6) },
      { x: xmin + 8, y: ymin + 8 },
      { x: Math.max(8, xmax - estW), y: Math.max(8, ymin - estH - 6) },
      { x: xmin + 8, y: Math.min(1000 - estH - 8, ymax + 8) },
      {
        x: Math.max(8, (xmin + xmax) / 2 - estW / 2),
        y: Math.max(8, (ymin + ymax) / 2 - estH / 2),
      },
    ];

    let chosen = {
      x: Math.max(8, Math.min(1000 - estW - 8, candidates[0].x)),
      y: Math.max(8, Math.min(1000 - estH - 8, candidates[0].y)),
    };

    const collides = (cand: { x: number; y: number }) =>
      placed.some(
        (box) =>
          cand.x < box.x + box.w + 8 &&
          cand.x + estW + 8 > box.x &&
          cand.y < box.y + box.h + 6 &&
          cand.y + estH + 6 > box.y
      );

    for (const raw of candidates) {
      const clamped = {
        x: Math.max(8, Math.min(1000 - estW - 8, raw.x)),
        y: Math.max(8, Math.min(1000 - estH - 8, raw.y)),
      };
      if (!collides(clamped)) {
        chosen = clamped;
        break;
      }
    }

    let nudgeGuard = 0;
    while (collides(chosen) && nudgeGuard < 8) {
      chosen = {
        x: chosen.x,
        y: Math.min(1000 - estH - 8, chosen.y + estH + 8),
      };
      nudgeGuard++;
    }

    placed.push({ x: chosen.x, y: chosen.y, w: estW, h: estH });
    result[obj.objectId] = chosen;
  }

  return result;
}

/**
 * Maps Gemini's material & waste analysis strictly onto EcoSort's 8 canonical
 * categories: Plastic, Paper, Cardboard, Metal, Glass, Organic, Textile, Others ("Other").
 */
export function mapToDashboardCategory(
  rawDashboardCategory: unknown,
  wasteClassification: string,
  materialType: string,
  detectedClass: string
): WasteCategory {
  if (typeof rawDashboardCategory === "string" && rawDashboardCategory.trim()) {
    const direct = coerceCategory(rawDashboardCategory);
    if (direct !== "Other" || rawDashboardCategory.trim().toLowerCase().startsWith("other")) {
      return direct;
    }
  }

  const combined = `${wasteClassification} ${materialType} ${detectedClass}`.toLowerCase();

  if (/\b(cardboard|corrugated|carton|boxboard)\b/.test(combined)) return "Cardboard";
  if (
    /\b(aluminium|aluminum|steel|tin|metal|iron|copper|brass|soda can|beverage can)\b/.test(
      combined
    )
  )
    return "Metal";
  if (/\b(glass|jar|wine bottle|beer bottle|soda-lime)\b/.test(combined)) return "Glass";
  if (
    /\b(plastic|pet|hdpe|ldpe|polypropylene|polymer|pvc|styrofoam|polystyrene|wrapper)\b/.test(
      combined
    )
  )
    return "Plastic";
  if (/\b(paper|newspaper|notebook|magazine|envelope|receipt|book|tissue|kraft)\b/.test(combined))
    return "Paper";
  if (
    /\b(biodegradable|organic|banana|apple|orange|fruit|vegetable|food|peel|compost|leaf|plant|wood|coffee|tea)\b/.test(
      combined
    )
  ) {
    return "Organic";
  }
  if (
    /\b(textile|fabric|cloth|shirt|jeans|cotton|wool|shoe|garment|towel|linen|backpack|handbag)\b/.test(
      combined
    )
  )
    return "Textile";

  return "Other";
}

export function normalizeGeminiObjectAnalysis(
  raw: unknown,
  yoloObj: YoloDetectedObject
): GeminiObjectAnalysis {
  const obj = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};

  const str = (keys: readonly string[], fallback = ""): string => {
    for (const key of keys) {
      const val = obj[key];
      if (typeof val === "string" && val.trim()) return val.trim();
    }
    return fallback;
  };

  const strArray = (keys: readonly string[], max = 5): string[] => {
    for (const key of keys) {
      const val = obj[key];
      if (Array.isArray(val)) {
        return val
          .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
          .map((s) => s.trim())
          .slice(0, max);
      }
      if (typeof val === "string" && val.trim()) {
        return val
          .split(/[;\n]+/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, max);
      }
    }
    return [];
  };

  const bool = (keys: readonly string[], fallback = false): boolean => {
    for (const key of keys) {
      const val = obj[key];
      if (typeof val === "boolean") return val;
      if (typeof val === "string") {
        const lower = val.trim().toLowerCase();
        if (lower === "true" || lower === "yes") return true;
        if (lower === "false" || lower === "no") return false;
      }
    }
    return fallback;
  };

  const wasteClassification = str(
    ["wasteClassification", "waste_classification", "classification", "stream"],
    "Uncertain"
  );
  const rawMaterialType = str(["materialType", "material_type", "material"], "");
  const uncertaintyNote = str(["uncertaintyNote", "uncertainty_note"], "");
  const isUncertain =
    bool(["isUncertain", "is_uncertain", "uncertain"], false) ||
    yoloObj.confidence < LOW_CONFIDENCE_THRESHOLD ||
    wasteClassification.toLowerCase().includes("uncertain") ||
    rawMaterialType.toLowerCase().includes("uncertain") ||
    !rawMaterialType;

  const materialType =
    !rawMaterialType ||
    (isUncertain && rawMaterialType.toLowerCase() === "unknown")
      ? "Material identification uncertain."
      : rawMaterialType;

  const dashboardCategory = mapToDashboardCategory(
    obj.dashboardCategory ?? obj.dashboard_category ?? obj.category ?? obj.wasteCategory,
    wasteClassification,
    materialType,
    yoloObj.detectedClass
  );

  return {
    objectId: yoloObj.objectId,
    detectedObjectName: yoloObj.displayLabel,
    refinedTitle: str(
      ["refinedTitle", "refined_title", "label", "itemName", "item_name", "name", "title"],
      yoloObj.displayLabel
    ),
    materialType,
    materialDetails: str(
      ["materialDetails", "material_details", "conditionNotes", "condition_notes", "explanation"],
      "Inspect physical labels, texture, or resin markings to confirm exact composition."
    ),
    uncertaintyNote:
      uncertaintyNote ||
      (isUncertain
        ? "Material identification uncertain. Inspect physical markings or retake the photo in brighter lighting before sorting."
        : ""),
    wasteClassification,
    dashboardCategory,
    isUncertain,
    disposalInstructions: str(
      ["disposalInstructions", "disposal_instructions", "disposalMethod", "disposal_method", "disposal"],
      "Check your local municipal waste guidelines before placing this item in recycling or general waste."
    ),
    preparationSteps: strArray(["preparationSteps", "preparation_steps", "steps"], 4),
    canBeRecycled: str(
      ["canBeRecycled", "can_be_recycled", "recyclability"],
      "Depends on local facility"
    ),
    howToRecycle: str(
      ["howToRecycle", "how_to_recycle"],
      "Clean and separate the primary material according to local collection stream rules."
    ),
    specialCollectionRequired: bool(
      ["specialCollectionRequired", "special_collection_required"],
      false
    ),
    specialCollectionNote: str(["specialCollectionNote", "special_collection_note"], ""),
    canBeReused: bool(["canBeReused", "can_be_reused"], false),
    reuseGuidance: str(["reuseGuidance", "reuse_guidance", "reuseIdea", "reuse_idea"], ""),
    environmentalImpact: str(
      ["environmentalImpact", "environmental_impact"],
      "Improper disposal can contribute to landfill volume or contaminate clean recycling streams."
    ),
    whyDisposalMatters: str(
      ["whyDisposalMatters", "why_disposal_matters"],
      "Proper segregation keeps recoverable materials out of landfills and avoids batch contamination."
    ),
    howRecyclingHelps: str(
      ["howRecyclingHelps", "how_recycling_helps"],
      "Reusing or recycling lowers demand for virgin raw materials and reduces waste processing strain."
    ),
    practicalRecommendations: strArray(
      ["practicalRecommendations", "practical_recommendations", "recommendations"],
      4
    ),
    hazardousWarning: str(
      ["hazardousWarning", "hazardous_warning", "hazardWarning", "hazard_warning"],
      ""
    ),
  };
}

/**
 * Browser-only helper: creates a compact full-scene JPEG (for Gemini scene context
 * and localStorage history thumbnail) plus high-clarity, 12%-padded per-object
 * cropped JPEG regions from YOLO's exact bounding box / segmentation polygon bounds
 * so Gemini distinguishes material from shape reliably (e.g., plastic bucket vs cup).
 */
export async function prepareCropsAndThumbnail(
  imageUrl: string,
  objects: YoloDetectedObject[]
): Promise<{
  thumbnailDataUrl: string;
  contextBase64: string;
  contextMimeType: string;
  crops: ObjectCropPayload[];
}> {
  const fallbackPayload = () => ({
    thumbnailDataUrl: "",
    contextBase64: "",
    contextMimeType: "image/jpeg",
    crops: objects.slice(0, 16).map((obj) => ({
      objectId: obj.objectId,
      detectedClass: obj.detectedClass,
      confidence: obj.confidence,
      box2d: obj.box2d,
      hasSegmentation: obj.hasSegmentation,
    })),
  });

  if (!imageUrl || objects.length === 0) {
    return fallbackPayload();
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (payload: {
      thumbnailDataUrl: string;
      contextBase64: string;
      contextMimeType: string;
      crops: ObjectCropPayload[];
    }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(safetyTimer);
      resolve(payload);
    };

    // Guaranteed safety timeout so the pipeline can never hang on a stalled image decode
    const safetyTimer = window.setTimeout(() => {
      finish(fallbackPayload());
    }, 4500);

    const img = new Image();
    // Only set crossOrigin for external http(s) URLs; setting it on same-origin cached
    // assets or blob:/data: URLs can stall or fail decode in Chromium.
    const isExternalHttp =
      /^https?:\/\//i.test(imageUrl) &&
      typeof window !== "undefined" &&
      !imageUrl.startsWith(window.location.origin);
    if (isExternalHttp) {
      img.crossOrigin = "anonymous";
    }

    img.onload = () => {
      try {
        const natW = img.naturalWidth || 1;
        const natH = img.naturalHeight || 1;

        // 1. Compact scene thumbnail (max 560px) for localStorage history & Gemini context
        const thumbScale = Math.min(1, 560 / Math.max(natW, natH));
        const thumbW = Math.max(1, Math.round(natW * thumbScale));
        const thumbH = Math.max(1, Math.round(natH * thumbScale));
        const thumbCanvas = document.createElement("canvas");
        thumbCanvas.width = thumbW;
        thumbCanvas.height = thumbH;
        const thumbCtx = thumbCanvas.getContext("2d");

        let thumbnailDataUrl = "";
        let contextBase64 = "";
        if (thumbCtx) {
          try {
            thumbCtx.drawImage(img, 0, 0, thumbW, thumbH);
            thumbnailDataUrl = thumbCanvas.toDataURL("image/jpeg", 0.74);
            const comma = thumbnailDataUrl.indexOf(",");
            contextBase64 = comma >= 0 ? thumbnailDataUrl.slice(comma + 1) : "";
          } catch {
            thumbnailDataUrl = "";
            contextBase64 = "";
          }
        }

        // 2. Individual cropped object regions (max 448px, 12% padding to preserve rim/handle/texture)
        const crops: ObjectCropPayload[] = objects.slice(0, 16).map((obj) => {
          let [ymin, xmin, ymax, xmax] = obj.box2d;

          // Refine crop bounds tightly around the segmentation polygon when valid
          if (obj.hasSegmentation && obj.polygon.length >= 3) {
            let pMinX = 1000;
            let pMinY = 1000;
            let pMaxX = 0;
            let pMaxY = 0;
            for (const [px, py] of obj.polygon) {
              if (px < pMinX) pMinX = px;
              if (px > pMaxX) pMaxX = px;
              if (py < pMinY) pMinY = py;
              if (py > pMaxY) pMaxY = py;
            }
            if (pMaxX - pMinX > 10 && pMaxY - pMinY > 10) {
              xmin = Math.min(xmin, pMinX);
              ymin = Math.min(ymin, pMinY);
              xmax = Math.max(xmax, pMaxX);
              ymax = Math.max(ymax, pMaxY);
            }
          }

          const rawX = (xmin / 1000) * natW;
          const rawY = (ymin / 1000) * natH;
          const rawW = Math.max(8, ((xmax - xmin) / 1000) * natW);
          const rawH = Math.max(8, ((ymax - ymin) / 1000) * natH);

          const padX = rawW * 0.12;
          const padY = rawH * 0.12;
          const sx = Math.max(0, Math.floor(rawX - padX));
          const sy = Math.max(0, Math.floor(rawY - padY));
          const sw = Math.min(natW - sx, Math.ceil(rawW + padX * 2));
          const sh = Math.min(natH - sy, Math.ceil(rawH + padY * 2));

          let cropBase64: string | undefined;
          try {
            const cropScale = Math.min(1, 448 / Math.max(sw, sh));
            const cw = Math.max(24, Math.round(sw * cropScale));
            const ch = Math.max(24, Math.round(sh * cropScale));
            const cropCanvas = document.createElement("canvas");
            cropCanvas.width = cw;
            cropCanvas.height = ch;
            const cropCtx = cropCanvas.getContext("2d");
            if (cropCtx && sw > 2 && sh > 2) {
              cropCtx.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);
              const dataUrl = cropCanvas.toDataURL("image/jpeg", 0.84);
              const cIdx = dataUrl.indexOf(",");
              if (cIdx >= 0) {
                cropBase64 = dataUrl.slice(cIdx + 1);
              }
            }
          } catch {
            // Canvas tainted or crop failed — Gemini still receives YOLO class + scene context
          }

          return {
            objectId: obj.objectId,
            detectedClass: obj.detectedClass,
            confidence: obj.confidence,
            box2d: obj.box2d,
            hasSegmentation: obj.hasSegmentation,
            cropBase64,
            cropMimeType: cropBase64 ? "image/jpeg" : undefined,
          };
        });

        finish({
          thumbnailDataUrl,
          contextBase64,
          contextMimeType: "image/jpeg",
          crops,
        });
      } catch {
        finish(fallbackPayload());
      }
    };

    img.onerror = () => {
      finish(fallbackPayload());
    };

    img.src = imageUrl;
  });
}

// =============================================================================
// PERSISTENT LOCAL DETECTION HISTORY (Stores compact local data URLs only)
// =============================================================================

function sanitizeStoredThumbnail(rawUrl: unknown): string {
  if (typeof rawUrl !== "string") return "";
  const trimmed = rawUrl.trim();
  // Allow only local data:image/* thumbnails or local app asset paths (/assets/...)
  if (/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }
  return "";
}

/**
 * Only successful scans (at least 1 confirmed AI-classified object with completed
 * Gemini analysis) should be persisted to Detection History or counted in stats.
 * Unclassified provisional YOLO localization proposals NEVER qualify.
 */
export function isSuccessfulScanSession(session: YoloScanSession): boolean {
  if (!session || session.objects.length === 0) return false;
  if (session.geminiStatus !== "complete" && session.geminiStatus !== "partial") {
    return false;
  }
  return session.objects.some(
    (obj) =>
      obj.classificationStatus !== "unclassified" &&
      obj.detectionSource !== "yolo-proposal" &&
      obj.analysisStatus === "ready" &&
      obj.analysis !== null
  );
}

export function loadScanSessionsWithStatus(
  storage: Pick<Storage, "getItem"> | null
): {
  sessions: YoloScanSession[];
  status: "ok" | "empty" | "corrupted" | "unavailable";
  errorDetail?: string;
} {
  if (!storage) {
    return {
      sessions: [],
      status: "unavailable",
      errorDetail: "Browser localStorage is unavailable for saved scans.",
    };
  }
  let raw: string | null = null;
  try {
    raw = storage.getItem(YOLO_HISTORY_STORAGE_KEY);
  } catch (err) {
    return {
      sessions: [],
      status: "unavailable",
      errorDetail: err instanceof Error ? err.message : "Failed to read saved scan storage.",
    };
  }
  if (!raw || !raw.trim()) {
    return { sessions: [], status: "empty" };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return {
        sessions: [],
        status: "corrupted",
        errorDetail: "Saved scan sessions payload is not a JSON array.",
      };
    }

    const sessions = parsed
      .filter(
        (item): item is YoloScanSession =>
          Boolean(
            item &&
              typeof item === "object" &&
              typeof item.id === "string" &&
              Array.isArray(item.objects)
          )
      )
      .map((session) => ({
        ...session,
        imageThumbnailDataUrl: sanitizeStoredThumbnail(session.imageThumbnailDataUrl),
      }))
      .slice(0, MAX_SAVED_SESSIONS);

    return { sessions, status: "ok" };
  } catch (err) {
    return {
      sessions: [],
      status: "corrupted",
      errorDetail: err instanceof Error ? err.message : "Corrupted saved sessions JSON.",
    };
  }
}

export function loadScanSessions(
  storage: Pick<Storage, "getItem"> | null
): YoloScanSession[] {
  return loadScanSessionsWithStatus(storage).sessions;
}

export function saveScanSession(
  storage: Pick<Storage, "getItem" | "setItem"> | null,
  session: YoloScanSession
): { sessions: YoloScanSession[]; saved: boolean } {
  const sanitized: YoloScanSession = {
    ...session,
    imageThumbnailDataUrl: sanitizeStoredThumbnail(session.imageThumbnailDataUrl),
  };

  const existing = loadScanSessions(storage).filter((s) => s.id !== sanitized.id);
  let next = [sanitized, ...existing].slice(0, MAX_SAVED_SESSIONS);

  if (!storage) {
    return { sessions: next, saved: false };
  }

  // Try saving; if localStorage quota is full, progressively trim oldest entries
  while (next.length > 0) {
    try {
      storage.setItem(YOLO_HISTORY_STORAGE_KEY, JSON.stringify(next));
      return { sessions: next, saved: true };
    } catch {
      if (next.length === 1) {
        const compactOnly: YoloScanSession[] = [{ ...next[0], imageThumbnailDataUrl: "" }];
        try {
          storage.setItem(YOLO_HISTORY_STORAGE_KEY, JSON.stringify(compactOnly));
          return { sessions: compactOnly, saved: true };
        } catch {
          return { sessions: [sanitized], saved: false };
        }
      }
      next = next.slice(0, next.length - 1);
    }
  }

  return { sessions: next, saved: false };
}

export function deleteScanSession(
  storage: Pick<Storage, "getItem" | "setItem"> | null,
  sessionId: string
): YoloScanSession[] {
  const next = loadScanSessions(storage).filter((s) => s.id !== sessionId);
  if (storage) {
    try {
      storage.setItem(YOLO_HISTORY_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage write error on deletion
    }
  }
  return next;
}

export function clearScanSessions(
  storage: Pick<Storage, "removeItem"> | null
): void {
  if (!storage) return;
  try {
    storage.removeItem(YOLO_HISTORY_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}
