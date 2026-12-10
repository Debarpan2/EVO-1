import { MATERIAL_DATABASE } from "../data/wasteDatabase";
import type { NormalizedBox, WasteCategory } from "../types/eco";
import type {
  DetectionSource,
  YoloDetectedObject,
  YoloLocalizationProposal,
} from "../types/yolo";
import { CATEGORY_TO_GRID_INDEX } from "./dswdSegmentation";
import { strictMapWasteCategory } from "./hybridFusion";
import { computeBoxIoU } from "./yoloPipeline";

export const DUAL_YOLO_NMS_IOU_THRESHOLD = 0.45;
export const DEFAULT_YOLO_CONFIDENCE_THRESHOLD = 0.25;
export const WASTE_YOLO_V2_INPUT_SIZE = 256;
export const DWSG_YOLO_DEFAULT_INPUT_SIZE = 640;

/**
 * 9-class label table for the second YOLO model (waste_yolo_v2, 256x256, output0)
 * deterministically mapped onto EcoSort AI's exact 8 canonical waste categories.
 * Both "Food Organics" (1) and "Vegetation" (8) map to "Organic", producing
 * a clean 9 -> 8 mapping with zero raw numeric labels surfaced to users.
 */
export const WASTE_YOLO_V2_CLASS_ENTRIES: ReadonlyArray<{
  classIndex: number;
  label: string;
  category: WasteCategory;
}> = [
  { classIndex: 0, label: "Cardboard", category: "Cardboard" },
  { classIndex: 1, label: "Food Organics", category: "Organic" },
  { classIndex: 2, label: "Glass", category: "Glass" },
  { classIndex: 3, label: "Metal", category: "Metal" },
  { classIndex: 4, label: "Miscellaneous Waste", category: "Other" },
  { classIndex: 5, label: "Paper", category: "Paper" },
  { classIndex: 6, label: "Plastic", category: "Plastic" },
  { classIndex: 7, label: "Textile", category: "Textile" },
  { classIndex: 8, label: "Vegetation", category: "Organic" },
];

export const WASTE_YOLO_V2_NUM_CLASSES = WASTE_YOLO_V2_CLASS_ENTRIES.length;

/**
 * Fallback class table for the primary DWSG YOLOv8 model when class metadata
 * is not embedded in the ONNX model file.
 */
export const DWSG_YOLO_CLASS_ENTRIES: ReadonlyArray<{
  classIndex: number;
  label: string;
  category: WasteCategory;
}> = [
  { classIndex: 0, label: "Cardboard", category: "Cardboard" },
  { classIndex: 1, label: "Metal", category: "Metal" },
  { classIndex: 2, label: "Plastic", category: "Plastic" },
  { classIndex: 3, label: "Paper", category: "Paper" },
  { classIndex: 4, label: "Organic", category: "Organic" },
  { classIndex: 5, label: "Glass", category: "Glass" },
  { classIndex: 6, label: "Textile", category: "Textile" },
  { classIndex: 7, label: "Other Waste", category: "Other" },
];

export type YoloModelOrigin = "dwsg" | "v2";

export interface RawYoloBoxDetection {
  origin: YoloModelOrigin;
  classIndex: number;
  rawLabel: string;
  category: WasteCategory;
  confidence: number;
  /** Normalized 0..1000 bounding box [ymin, xmin, ymax, xmax] */
  box2d: NormalizedBox;
}

export interface LetterboxTransform {
  srcWidth: number;
  srcHeight: number;
  targetSize: number;
  scale: number;
  resizedWidth: number;
  resizedHeight: number;
  padX: number;
  padY: number;
}

/**
 * Checks that a fetched byte buffer looks like a real binary ONNX protobuf rather
 * than an SPA HTML fallback page (e.g. `<!doctype html>`) or JSON error payload.
 */
export function isLikelyOnnxBinary(bytes: Uint8Array): boolean {
  if (!bytes || bytes.byteLength < 64) return false;

  // Skip leading ASCII whitespace
  let i = 0;
  while (
    i < Math.min(bytes.byteLength, 32) &&
    (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0a || bytes[i] === 0x0d)
  ) {
    i++;
  }
  if (i >= bytes.byteLength) return false;

  const first = bytes[i];
  // Reject HTML/XML (`<`) or JSON (`{`, `[`) responses served with 200 OK by SPA fallback
  if (first === 0x3c || first === 0x7b || first === 0x5b) {
    return false;
  }

  return true;
}

function stripWhitespaceIfNeeded(str: string): string {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code <= 32) {
      return str.replace(/\s+/g, "");
    }
  }
  return str;
}

function isValidBase64Body(str: string): boolean {
  const len = str.length;
  if (len < 32) return false;
  let seenEquals = false;
  for (let i = 0; i < len; i++) {
    const c = str.charCodeAt(i);
    if (c === 61 /* '=' */) {
      seenEquals = true;
      continue;
    }
    if (seenEquals) return false;
    const isAlphaNumPlusSlash =
      (c >= 65 && c <= 90) || // A-Z
      (c >= 97 && c <= 122) || // a-z
      (c >= 48 && c <= 57) || // 0-9
      c === 43 || // +
      c === 47; // /
    if (!isAlphaNumPlusSlash) return false;
  }
  return true;
}

/**
 * Decodes a Base64-encoded ONNX text file (e.g. `/waste_yolo_v2_b64.txt`) into a
 * raw `Uint8Array` suitable for `ort.InferenceSession.create(bytes)`.
 * Rejects HTML/SPA fallback pages and invalid Base64 payloads cleanly.
 */
export function decodeBase64ToUint8Array(rawText: string): Uint8Array {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error("Base64 model payload is empty.");
  }
  if (/^\s*(?:<!doctype|<html|<head|<body|\{)/i.test(trimmed.slice(0, 64))) {
    throw new Error("Received HTML/JSON fallback instead of Base64 ONNX model text.");
  }

  const withoutPrefix = trimmed.startsWith("data:")
    ? trimmed.replace(/^data:[^;]+;base64,/i, "")
    : trimmed;
  const cleaned = stripWhitespaceIfNeeded(withoutPrefix);
  if (!isValidBase64Body(cleaned)) {
    throw new Error("Model text file is not valid Base64 data.");
  }

  let bytes: Uint8Array;
  const uint8WithFromBase64 = Uint8Array as unknown as {
    fromBase64?: (input: string) => Uint8Array;
  };
  if (typeof uint8WithFromBase64.fromBase64 === "function") {
    try {
      bytes = uint8WithFromBase64.fromBase64(cleaned);
    } catch {
      throw new Error("Model text file is not valid Base64 data.");
    }
  } else if (typeof globalThis.atob === "function") {
    let binary: string;
    try {
      binary = globalThis.atob(cleaned);
    } catch {
      throw new Error("Model text file is not valid Base64 data.");
    }
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
  } else if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(cleaned, "base64");
    bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  } else {
    throw new Error("No Base64 decoder available in this runtime.");
  }

  if (!isLikelyOnnxBinary(bytes)) {
    throw new Error("Decoded Base64 bytes do not appear to be a valid ONNX model binary.");
  }

  return bytes;
}

/**
 * Computes aspect-ratio-preserving letterbox resize geometry for YOLO inference.
 */
export function computeLetterboxTransform(
  srcWidth: number,
  srcHeight: number,
  targetSize: number
): LetterboxTransform {
  const safeW = Math.max(1, Math.round(srcWidth));
  const safeH = Math.max(1, Math.round(srcHeight));
  const safeTarget = Math.max(32, Math.round(targetSize));

  const scale = Math.min(safeTarget / safeW, safeTarget / safeH);
  const resizedWidth = Math.max(1, Math.round(safeW * scale));
  const resizedHeight = Math.max(1, Math.round(safeH * scale));
  const padX = (safeTarget - resizedWidth) / 2;
  const padY = (safeTarget - resizedHeight) / 2;

  return {
    srcWidth: safeW,
    srcHeight: safeH,
    targetSize: safeTarget,
    scale,
    resizedWidth,
    resizedHeight,
    padX,
    padY,
  };
}

/**
 * Converts RGBA pixels from a square letterboxed canvas into an NCHW Float32Array
 * of shape [1, 3, targetSize, targetSize] with RGB normalized to [0, 1].
 */
export function rgbaToYoloChwFloat32(
  rgba: Uint8ClampedArray | Uint8Array,
  targetSize: number
): Float32Array {
  const pixelCount = targetSize * targetSize;
  if (rgba.length < pixelCount * 4) {
    throw new Error(
      `Expected at least ${pixelCount * 4} RGBA bytes for ${targetSize}x${targetSize}, got ${rgba.length}.`
    );
  }

  const chw = new Float32Array(3 * pixelCount);
  const gOffset = pixelCount;
  const bOffset = pixelCount * 2;

  for (let i = 0; i < pixelCount; i++) {
    const idx = i * 4;
    chw[i] = rgba[idx] / 255.0;
    chw[gOffset + i] = rgba[idx + 1] / 255.0;
    chw[bOffset + i] = rgba[idx + 2] / 255.0;
  }

  return chw;
}

/**
 * Maps a raw class index from either YOLO model into a canonical EcoSort 8-category
 * value and human-readable label. Supports optional embedded class names from ONNX metadata.
 */
export function mapYoloClassIndexToCategory(
  origin: YoloModelOrigin,
  classIndex: number,
  customClassNames?: ReadonlyArray<string>
): { label: string; category: WasteCategory } {
  if (customClassNames && classIndex >= 0 && classIndex < customClassNames.length) {
    const rawName = customClassNames[classIndex]?.trim();
    if (rawName) {
      const category = strictMapWasteCategory(rawName);
      return {
        label: rawName,
        category,
      };
    }
  }

  const table = origin === "v2" ? WASTE_YOLO_V2_CLASS_ENTRIES : DWSG_YOLO_CLASS_ENTRIES;
  const entry = table[classIndex];
  if (entry) {
    return { label: entry.label, category: entry.category };
  }

  return { label: "Other Waste", category: "Other" };
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

export interface DecodeYoloV8Options {
  origin: YoloModelOrigin;
  letterbox: LetterboxTransform;
  expectedNumClasses?: number;
  confidenceThreshold?: number;
  customClassNames?: ReadonlyArray<string>;
}

/**
 * Decodes Ultralytics YOLOv8 `output0` tensor into normalized [0..1000] detections.
 * Supports both standard channel-first `[1, 4 + C, N]` (e.g. `[1, 13, 1344]` for
 * 9-class 256x256) and transposed `[1, N, 4 + C]` layouts, as well as both pixel
 * (`0..targetSize`) and unit-normalized (`0..1`) box coordinates.
 */
export function decodeYoloV8Output0(
  data: Float32Array | ArrayLike<number>,
  dims: readonly number[],
  options: DecodeYoloV8Options
): RawYoloBoxDetection[] {
  const {
    origin,
    letterbox,
    expectedNumClasses,
    confidenceThreshold = DEFAULT_YOLO_CONFIDENCE_THRESHOLD,
    customClassNames,
  } = options;

  if (dims.length !== 3 || dims[0] !== 1) {
    throw new Error(
      `Unsupported YOLOv8 output0 shape [${dims.join(", ")}]; expected [1, 4+C, N] or [1, N, 4+C].`
    );
  }

  const d1 = dims[1];
  const d2 = dims[2];

  let isChannelsFirst: boolean;
  if (expectedNumClasses !== undefined) {
    const expectedChannels = 4 + expectedNumClasses;
    if (d1 === expectedChannels) {
      isChannelsFirst = true;
    } else if (d2 === expectedChannels) {
      isChannelsFirst = false;
    } else {
      isChannelsFirst = d1 <= d2;
    }
  } else {
    isChannelsFirst = d1 <= d2;
  }

  const numChannels = isChannelsFirst ? d1 : d2;
  const numAnchors = isChannelsFirst ? d2 : d1;
  const numClasses = numChannels - 4;

  if (numClasses < 1 || numAnchors < 1) {
    return [];
  }

  const read = (channel: number, anchor: number): number =>
    isChannelsFirst ? data[channel * numAnchors + anchor] : data[anchor * numChannels + channel];

  // Inspect a sample of coordinates and class scores to detect unit-normalized coords or raw logits
  const sampleCount = Math.min(numAnchors, 64);
  let maxCoordVal = 0;
  let needsSigmoid = false;
  for (let a = 0; a < sampleCount; a++) {
    for (let c = 0; c < 4; c++) {
      const v = Math.abs(read(c, a));
      if (v > maxCoordVal) maxCoordVal = v;
    }
    for (let cls = 0; cls < numClasses; cls++) {
      const score = read(4 + cls, a);
      if (score < -0.001 || score > 1.001) {
        needsSigmoid = true;
      }
    }
  }

  const coordScale = maxCoordVal <= 1.5 ? letterbox.targetSize : 1;
  const detections: RawYoloBoxDetection[] = [];

  for (let a = 0; a < numAnchors; a++) {
    let bestClass = -1;
    let bestScore = -Infinity;

    for (let cls = 0; cls < numClasses; cls++) {
      const rawScore = read(4 + cls, a);
      const score = needsSigmoid ? sigmoid(rawScore) : rawScore;
      if (score > bestScore) {
        bestScore = score;
        bestClass = cls;
      }
    }

    if (bestClass < 0 || !Number.isFinite(bestScore) || bestScore < confidenceThreshold) {
      continue;
    }

    const cx = read(0, a) * coordScale;
    const cy = read(1, a) * coordScale;
    const bw = read(2, a) * coordScale;
    const bh = read(3, a) * coordScale;

    if (!Number.isFinite(cx) || !Number.isFinite(cy) || bw <= 1 || bh <= 1) {
      continue;
    }

    // Undo letterbox padding & scale back into original source image pixel space
    const x1Px = (cx - bw / 2 - letterbox.padX) / letterbox.scale;
    const y1Px = (cy - bh / 2 - letterbox.padY) / letterbox.scale;
    const x2Px = (cx + bw / 2 - letterbox.padX) / letterbox.scale;
    const y2Px = (cy + bh / 2 - letterbox.padY) / letterbox.scale;

    const clampedX1 = Math.max(0, Math.min(letterbox.srcWidth, x1Px));
    const clampedY1 = Math.max(0, Math.min(letterbox.srcHeight, y1Px));
    const clampedX2 = Math.max(0, Math.min(letterbox.srcWidth, x2Px));
    const clampedY2 = Math.max(0, Math.min(letterbox.srcHeight, y2Px));

    const xmin = Math.round((clampedX1 / letterbox.srcWidth) * 1000);
    const ymin = Math.round((clampedY1 / letterbox.srcHeight) * 1000);
    const xmax = Math.round((clampedX2 / letterbox.srcWidth) * 1000);
    const ymax = Math.round((clampedY2 / letterbox.srcHeight) * 1000);

    // Discard degenerate tiny slivers
    if (xmax - xmin < 10 || ymax - ymin < 10) {
      continue;
    }

    const mapped = mapYoloClassIndexToCategory(origin, bestClass, customClassNames);

    detections.push({
      origin,
      classIndex: bestClass,
      rawLabel: mapped.label,
      category: mapped.category,
      confidence: Math.max(0.01, Math.min(0.99, Number(bestScore.toFixed(4)))),
      box2d: [ymin, xmin, ymax, xmax],
    });
  }

  return detections;
}

/**
 * Class-aware Non-Maximum Suppression (NMS, default IoU = 0.45):
 * Suppresses lower-confidence boxes that overlap an already-kept box of the SAME
 * canonical waste category with IoU >= iouThreshold, while preserving overlapping
 * detections of DIFFERENT categories.
 */
export function applyClassAwareNms(
  detections: RawYoloBoxDetection[],
  iouThreshold = DUAL_YOLO_NMS_IOU_THRESHOLD
): RawYoloBoxDetection[] {
  const sorted = [...detections].sort((a, b) => b.confidence - a.confidence);
  const kept: RawYoloBoxDetection[] = [];

  for (const cand of sorted) {
    const suppressed = kept.some(
      (existing) =>
        existing.category === cand.category &&
        computeBoxIoU(existing.box2d, cand.box2d) >= iouThreshold
    );
    if (!suppressed) {
      kept.push(cand);
    }
  }

  return kept;
}

/**
 * Combines detections from the primary DWSG YOLOv8 model and the secondary
 * 256x256 9-class YOLO model using class-aware NMS (IoU = 0.45) and formats
 * them into EcoSort AI's `YoloDetectedObject` records.
 */
export function mergeDualYoloDetections(
  dwsgDetections: RawYoloBoxDetection[],
  v2Detections: RawYoloBoxDetection[],
  imageWidth: number,
  imageHeight: number,
  iouThreshold = DUAL_YOLO_NMS_IOU_THRESHOLD
): YoloDetectedObject[] {
  const safeW = Math.max(1, Math.round(imageWidth));
  const safeH = Math.max(1, Math.round(imageHeight));

  const combined = [...dwsgDetections, ...v2Detections];
  if (combined.length === 0) return [];

  const nmsKept = applyClassAwareNms(combined, iouThreshold);

  // Determine whether a kept detection was corroborated by the other model
  const otherModelMatches = (det: RawYoloBoxDetection): boolean => {
    const peers = det.origin === "dwsg" ? v2Detections : dwsgDetections;
    return peers.some(
      (peer) =>
        peer.category === det.category &&
        computeBoxIoU(peer.box2d, det.box2d) >= iouThreshold
    );
  };

  return nmsKept.slice(0, 16).map((det, idx) => {
    const seq = idx + 1;
    const guide = MATERIAL_DATABASE[det.category];
    const [ymin, xmin, ymax, xmax] = det.box2d;
    const x1 = Math.round((xmin / 1000) * safeW);
    const y1 = Math.round((ymin / 1000) * safeH);
    const x2 = Math.max(x1 + 1, Math.round((xmax / 1000) * safeW));
    const y2 = Math.max(y1 + 1, Math.round((ymax / 1000) * safeH));

    const corroborated = otherModelMatches(det);
    const source: DetectionSource = corroborated
      ? "yolo-ensemble"
      : det.origin === "v2"
        ? "yolo-v2"
        : "yolo-dwsg";

    const confidence = corroborated
      ? Math.min(0.99, Number((det.confidence + 0.03).toFixed(3)))
      : det.confidence;

    return {
      objectId: `YOLO-${String(seq).padStart(2, "0")}`,
      yoloId: CATEGORY_TO_GRID_INDEX[det.category],
      index: seq,
      detectedClass: guide.name,
      displayLabel: det.rawLabel || guide.name,
      category: det.category,
      detectionSource: source,
      confidence,
      isLowConfidence: confidence < 0.45,
      pixelBox: [x1, y1, x2, y2],
      box2d: det.box2d,
      polygon: [],
      hasSegmentation: false,
      accentColor: guide.color,
      analysisStatus: "pending",
      analysis: null,
    };
  });
}

/**
 * Merges dual-YOLO ensemble detections with local 15-class TinyUNet segmentation
 * connected-component objects using class-aware NMS (IoU = 0.45), preserving
 * YOLO's sharper boxes when overlapping the same category while retaining
 * non-overlapping TinyUNet segmentation regions.
 */
export function combineYoloAndSegmentationObjects(
  yoloObjects: YoloDetectedObject[],
  segmentationObjects: YoloDetectedObject[],
  iouThreshold = DUAL_YOLO_NMS_IOU_THRESHOLD
): YoloDetectedObject[] {
  if (yoloObjects.length === 0) return segmentationObjects;
  if (segmentationObjects.length === 0) return yoloObjects;

  const kept: YoloDetectedObject[] = [...yoloObjects];
  for (const segObj of segmentationObjects) {
    const segCat = segObj.category ?? strictMapWasteCategory(segObj.detectedClass);
    const overlappedByYolo = kept.some((yoloObj) => {
      const yoloCat = yoloObj.category ?? strictMapWasteCategory(yoloObj.detectedClass);
      return yoloCat === segCat && computeBoxIoU(yoloObj.box2d, segObj.box2d) >= iouThreshold;
    });
    if (!overlappedByYolo) {
      kept.push(segObj);
    }
  }

  return kept.slice(0, 16).map((obj, idx) => ({
    ...obj,
    index: idx + 1,
    objectId: `OBJ-${String(idx + 1).padStart(2, "0")}`,
  }));
}

// =============================================================================
// PHASE 3: YOLO LOCALIZATION-ONLY CANDIDATE DECODING (NO FINAL WASTE CATEGORY)
// =============================================================================

export interface RawYoloLocalizationCandidate {
  origin: YoloModelOrigin;
  /** Region-localization score (max channel activation across output0 class logits) */
  confidence: number;
  /** Normalized bounding box [ymin, xmin, ymax, xmax] in 0..1000 space */
  box2d: NormalizedBox;
  /** Deterministic local waste category from the ONNX model, used ONLY if Flash-Lite is unavailable */
  localCategory?: WasteCategory;
  localLabel?: string;
  localClassIndex?: number;
}

export interface DecodeYoloLocalizationOptions {
  origin: YoloModelOrigin;
  letterbox: LetterboxTransform;
  expectedNumClasses?: number;
  confidenceThreshold?: number;
}

/**
 * Decodes Ultralytics YOLOv8 `output0` tensor (`[1, 13, 1344]` for waste_yolo_v2_best.onnx:
 * 4 box coordinates + 9 class scores, with no separate objectness channel) strictly into
 * class-agnostic localization candidates.
 *
 * Uses `max(classScores)` purely as a region-localization confidence score (threshold = 0.25)
 * and NEVER assigns or emits a final waste category label.
 */
export function decodeYoloLocalizationCandidates(
  data: Float32Array | ArrayLike<number>,
  dims: readonly number[],
  options: DecodeYoloLocalizationOptions
): RawYoloLocalizationCandidate[] {
  const {
    origin,
    letterbox,
    expectedNumClasses,
    confidenceThreshold = DEFAULT_YOLO_CONFIDENCE_THRESHOLD,
  } = options;

  if (dims.length !== 3 || dims[0] !== 1) {
    throw new Error(
      `Unsupported YOLOv8 output0 shape [${dims.join(", ")}]; expected [1, 4+C, N] or [1, N, 4+C].`
    );
  }

  const d1 = dims[1];
  const d2 = dims[2];

  let isChannelsFirst: boolean;
  if (expectedNumClasses !== undefined) {
    const expectedChannels = 4 + expectedNumClasses;
    if (d1 === expectedChannels) {
      isChannelsFirst = true;
    } else if (d2 === expectedChannels) {
      isChannelsFirst = false;
    } else {
      isChannelsFirst = d1 <= d2;
    }
  } else {
    isChannelsFirst = d1 <= d2;
  }

  const numChannels = isChannelsFirst ? d1 : d2;
  const numAnchors = isChannelsFirst ? d2 : d1;
  const numClasses = numChannels - 4;

  if (numClasses < 1 || numAnchors < 1) {
    return [];
  }

  const read = (channel: number, anchor: number): number =>
    isChannelsFirst ? data[channel * numAnchors + anchor] : data[anchor * numChannels + channel];

  const sampleCount = Math.min(numAnchors, 64);
  let maxCoordVal = 0;
  let needsSigmoid = false;
  for (let a = 0; a < sampleCount; a++) {
    for (let c = 0; c < 4; c++) {
      const v = Math.abs(read(c, a));
      if (v > maxCoordVal) maxCoordVal = v;
    }
    for (let cls = 0; cls < numClasses; cls++) {
      const score = read(4 + cls, a);
      if (score < -0.001 || score > 1.001) {
        needsSigmoid = true;
      }
    }
  }

  const coordScale = maxCoordVal <= 1.5 ? letterbox.targetSize : 1;
  const candidates: RawYoloLocalizationCandidate[] = [];

  for (let a = 0; a < numAnchors; a++) {
    let bestScore = -Infinity;
    let bestClass = -1;
    for (let cls = 0; cls < numClasses; cls++) {
      const rawScore = read(4 + cls, a);
      const score = needsSigmoid ? sigmoid(rawScore) : rawScore;
      if (score > bestScore) {
        bestScore = score;
        bestClass = cls;
      }
    }

    if (!Number.isFinite(bestScore) || bestScore < confidenceThreshold) {
      continue;
    }

    const cx = read(0, a) * coordScale;
    const cy = read(1, a) * coordScale;
    const bw = read(2, a) * coordScale;
    const bh = read(3, a) * coordScale;

    if (!Number.isFinite(cx) || !Number.isFinite(cy) || bw <= 1 || bh <= 1) {
      continue;
    }

    const x1Px = (cx - bw / 2 - letterbox.padX) / letterbox.scale;
    const y1Px = (cy - bh / 2 - letterbox.padY) / letterbox.scale;
    const x2Px = (cx + bw / 2 - letterbox.padX) / letterbox.scale;
    const y2Px = (cy + bh / 2 - letterbox.padY) / letterbox.scale;

    const clampedX1 = Math.max(0, Math.min(letterbox.srcWidth, x1Px));
    const clampedY1 = Math.max(0, Math.min(letterbox.srcHeight, y1Px));
    const clampedX2 = Math.max(0, Math.min(letterbox.srcWidth, x2Px));
    const clampedY2 = Math.max(0, Math.min(letterbox.srcHeight, y2Px));

    const xmin = Math.round((clampedX1 / letterbox.srcWidth) * 1000);
    const ymin = Math.round((clampedY1 / letterbox.srcHeight) * 1000);
    const xmax = Math.round((clampedX2 / letterbox.srcWidth) * 1000);
    const ymax = Math.round((clampedY2 / letterbox.srcHeight) * 1000);

    if (xmax - xmin < 10 || ymax - ymin < 10) {
      continue;
    }

    const classTable =
      origin === "v2" ? WASTE_YOLO_V2_CLASS_ENTRIES : DWSG_YOLO_CLASS_ENTRIES;
    const mappedEntry =
      bestClass >= 0 && bestClass < classTable.length ? classTable[bestClass] : undefined;

    candidates.push({
      origin,
      confidence: Math.max(0.01, Math.min(0.99, Number(bestScore.toFixed(4)))),
      box2d: [ymin, xmin, ymax, xmax],
      ...(mappedEntry
        ? {
            localCategory: mappedEntry.category,
            localLabel: mappedEntry.label,
            localClassIndex: bestClass,
          }
        : {}),
    });
  }

  return candidates;
}

/**
 * Class-agnostic Non-Maximum Suppression (NMS, default IoU = 0.45):
 * Suppresses overlapping duplicate YOLO region proposals regardless of which raw
 * YOLO class channel triggered the anchor, preventing duplicate overlapping proposals
 * on the same physical object.
 */
export function applyClassAgnosticNms(
  candidates: readonly RawYoloLocalizationCandidate[],
  iouThreshold = DUAL_YOLO_NMS_IOU_THRESHOLD
): RawYoloLocalizationCandidate[] {
  const sorted = [...candidates].sort((a, b) => b.confidence - a.confidence);
  const kept: RawYoloLocalizationCandidate[] = [];

  for (const cand of sorted) {
    const suppressed = kept.some(
      (existing) => computeBoxIoU(existing.box2d, cand.box2d) >= iouThreshold
    );
    if (!suppressed) {
      kept.push(cand);
    }
  }

  return kept;
}

/**
 * Applies class-agnostic NMS (IoU = 0.45) and formats YOLO candidates into
 * clean, class-free `YoloLocalizationProposal` records for Gemini Vision context.
 */
export function buildYoloLocalizationProposals(
  candidates: readonly RawYoloLocalizationCandidate[],
  imageWidth: number,
  imageHeight: number,
  iouThreshold = DUAL_YOLO_NMS_IOU_THRESHOLD,
  maxProposals = 24
): YoloLocalizationProposal[] {
  if (candidates.length === 0) return [];
  const safeW = Math.max(1, Math.round(imageWidth));
  const safeH = Math.max(1, Math.round(imageHeight));
  const kept = applyClassAgnosticNms(candidates, iouThreshold).slice(0, maxProposals);

  return kept.map((cand, idx) => {
    const [ymin, xmin, ymax, xmax] = cand.box2d;
    const x1 = Math.round((xmin / 1000) * safeW);
    const y1 = Math.round((ymin / 1000) * safeH);
    const x2 = Math.max(x1 + 1, Math.round((xmax / 1000) * safeW));
    const y2 = Math.max(y1 + 1, Math.round((ymax / 1000) * safeH));
    return {
      proposalId: `P${String(idx + 1).padStart(2, "0")}`,
      box2d: cand.box2d,
      pixelBox: [x1, y1, x2, y2],
      confidence: cand.confidence,
      origin: cand.origin,
      ...(cand.localCategory
        ? {
            localCategory: cand.localCategory,
            localLabel: cand.localLabel,
            localClassIndex: cand.localClassIndex,
          }
        : {}),
    };
  });
}

