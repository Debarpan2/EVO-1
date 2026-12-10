import { MATERIAL_DATABASE } from "../data/wasteDatabase";
import type { NormalizedBox, Point2D, WasteCategory } from "../types/eco";
import type { YoloDetectedObject, YoloScanSession } from "../types/yolo";
import {
  formatConfidencePercent,
  getEffectiveObjectCategory,
  hasValidBoundingBox,
} from "./scannerExperience";

export const MAX_ANNOTATED_UPLOAD_BYTES = 10 * 1024 * 1024;
export const SAFE_ANNOTATED_TARGET_BYTES = Math.floor(9.5 * 1024 * 1024);

export type AnnotatedOutputMimeType = "image/webp" | "image/png" | "image/jpeg";

export interface CreateAnnotatedImageParams {
  originalBlob: Blob;
  session: Pick<YoloScanSession, "objects" | "imageWidth" | "imageHeight">;
  originalFilename?: string;
  preferWebp?: boolean;
  maxBytes?: number;
}

export interface AnnotatedImageResult {
  blob: Blob;
  mimeType: AnnotatedOutputMimeType;
  fileSizeBytes: number;
  filename: string;
  width: number;
  height: number;
  naturalWidth: number;
  naturalHeight: number;
  annotationCount: number;
  usedFallbackFormat: boolean;
}

export interface CanvasPixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CanvasPoint {
  x: number;
  y: number;
}

export interface AnnotationLabelParts {
  objectId: string;
  indexLabel: string;
  category: WasteCategory;
  categoryLabel: string;
  displayLabel: string;
  primaryText: string;
  confidenceLabel: string | null;
  color: string;
}

export interface CanvasExportAttempt {
  mimeType: AnnotatedOutputMimeType;
  quality?: number;
  scaleFactor: number;
}

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, val));
}

export function normalizeMimeToExtension(
  mimeType: string
): "webp" | "png" | "jpg" {
  const lower = (mimeType || "").toLowerCase().trim();
  if (lower === "image/webp") return "webp";
  if (lower === "image/png") return "png";
  return "jpg";
}

export function resolveAnnotatedFilename(
  originalFilename: string | undefined,
  actualMimeType: string
): string {
  const leaf =
    (originalFilename || "waste-scan").split(/[\\/]/).pop() || "waste-scan";
  const withoutExt = leaf.replace(/\.[^.]+$/, "");
  const cleanedBase = withoutExt
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  const safeBase = cleanedBase || "waste-scan";
  const ext = normalizeMimeToExtension(actualMimeType);
  return `${safeBase}-annotated.${ext}`;
}

/**
 * Normalizes a detection box into strict [ymin, xmin, ymax, xmax] 0..1000 space.
 * Supports 0..1000 normalized coordinates, 0..1 unit coordinates, and raw pixelBox fallback.
 */
export function normalizeAnnotatedBox2d(
  obj: Pick<YoloDetectedObject, "box2d" | "pixelBox">,
  sourceWidth?: number,
  sourceHeight?: number
): NormalizedBox | null {
  if (Array.isArray(obj.box2d) && obj.box2d.length === 4) {
    const nums = obj.box2d.map(Number);
    if (nums.every(Number.isFinite)) {
      const maxVal = Math.max(...nums);
      const minVal = Math.min(...nums);
      const scale = minVal >= 0 && maxVal > 0 && maxVal <= 1.05 ? 1000 : 1;
      const ymin = clamp(Math.min(nums[0], nums[2]) * scale, 0, 1000);
      const xmin = clamp(Math.min(nums[1], nums[3]) * scale, 0, 1000);
      const ymax = clamp(Math.max(nums[0], nums[2]) * scale, 0, 1000);
      const xmax = clamp(Math.max(nums[1], nums[3]) * scale, 0, 1000);
      if (hasValidBoundingBox([ymin, xmin, ymax, xmax])) {
        return [ymin, xmin, ymax, xmax];
      }
    }
  }

  if (
    Array.isArray(obj.pixelBox) &&
    obj.pixelBox.length === 4 &&
    typeof sourceWidth === "number" &&
    sourceWidth > 0 &&
    typeof sourceHeight === "number" &&
    sourceHeight > 0
  ) {
    const [bx1, by1, bx2, by2] = obj.pixelBox.map(Number);
    if ([bx1, by1, bx2, by2].every(Number.isFinite)) {
      const x1 = clamp(Math.min(bx1, bx2), 0, sourceWidth);
      const y1 = clamp(Math.min(by1, by2), 0, sourceHeight);
      const x2 = clamp(Math.max(bx1, bx2), 0, sourceWidth);
      const y2 = clamp(Math.max(by1, by2), 0, sourceHeight);
      const box: NormalizedBox = [
        (y1 / sourceHeight) * 1000,
        (x1 / sourceWidth) * 1000,
        (y2 / sourceHeight) * 1000,
        (x2 / sourceWidth) * 1000,
      ];
      if (hasValidBoundingBox(box)) {
        return box;
      }
    }
  }

  return null;
}

/**
 * Converts normalized [ymin, xmin, ymax, xmax] (0..1000) directly into canvas pixel geometry.
 * Matches MultiLayerVisionViewport's exact object-contain full-frame coordinate mapping.
 */
export function normalizedBoxToCanvasRect(
  box2d: NormalizedBox,
  canvasWidth: number,
  canvasHeight: number
): CanvasPixelRect {
  const [ymin, xmin, ymax, xmax] = box2d;
  const x = clamp((xmin / 1000) * canvasWidth, 0, canvasWidth);
  const y = clamp((ymin / 1000) * canvasHeight, 0, canvasHeight);
  const x2 = clamp((xmax / 1000) * canvasWidth, 0, canvasWidth);
  const y2 = clamp((ymax / 1000) * canvasHeight, 0, canvasHeight);

  return {
    x,
    y,
    width: Math.max(4, x2 - x),
    height: Math.max(4, y2 - y),
  };
}

export function normalizedPolygonToCanvasPoints(
  polygon: Point2D[] | undefined,
  canvasWidth: number,
  canvasHeight: number
): CanvasPoint[] {
  if (!Array.isArray(polygon) || polygon.length < 3) return [];
  const validNums: Array<[number, number]> = [];
  let maxCoord = 0;
  for (const pt of polygon) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const px = Number(pt[0]);
    const py = Number(pt[1]);
    if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
    maxCoord = Math.max(maxCoord, px, py);
    validNums.push([px, py]);
  }
  if (validNums.length < 3) return [];

  const scale = maxCoord > 0 && maxCoord <= 1.05 ? 1000 : 1;
  return validNums.map(([px, py]) => ({
    x: clamp((px * scale) / 1000, 0, 1) * canvasWidth,
    y: clamp((py * scale) / 1000, 0, 1) * canvasHeight,
  }));
}

export function formatAnnotationLabelParts(
  obj: YoloDetectedObject,
  fallbackIndex = 1
): AnnotationLabelParts {
  const category = getEffectiveObjectCategory(obj);
  const guide = MATERIAL_DATABASE[category] ?? MATERIAL_DATABASE.Other;
  const color = obj.accentColor || guide.color;
  const indexNum =
    typeof obj.index === "number" && Number.isFinite(obj.index) && obj.index > 0
      ? Math.round(obj.index)
      : fallbackIndex;
  const indexLabel = String(indexNum).padStart(2, "0");

  const rawDisplay = (obj.displayLabel || obj.analysis?.refinedTitle || guide.name).trim();
  const compactDisplay =
    rawDisplay.length > 26 ? `${rawDisplay.slice(0, 25)}…` : rawDisplay;
  const lowerDisp = compactDisplay.toLowerCase();
  const lowerCat = guide.name.toLowerCase();
  const altOther = category === "Other" ? "other" : lowerCat;

  const alreadyIncludesCategory =
    lowerDisp === lowerCat ||
    lowerDisp === altOther ||
    lowerDisp.includes(lowerCat) ||
    (category === "Other" && lowerDisp.includes("other"));

  const isGenericCategoryPlaceholder =
    lowerDisp === `${lowerCat} region` ||
    lowerDisp === `${lowerCat} item` ||
    lowerDisp === `${altOther} region` ||
    lowerDisp === `${altOther} item`;

  const primaryText = isGenericCategoryPlaceholder
    ? guide.name
    : alreadyIncludesCategory
      ? compactDisplay
      : `${guide.name} · ${compactDisplay}`;

  return {
    objectId: obj.objectId || `OBJ-${indexLabel}`,
    indexLabel,
    category,
    categoryLabel: guide.name,
    displayLabel: compactDisplay,
    primaryText,
    confidenceLabel: formatConfidencePercent(obj),
    color,
  };
}

export interface AnnotationBadgeLayout {
  objectId: string;
  rect: CanvasPixelRect;
  boxRect: CanvasPixelRect;
  polygonPoints: CanvasPoint[];
  parts: AnnotationLabelParts;
}

/**
 * Computes pixel-space collision-free positions for all detection badges
 * inside canvas boundaries so labels match EVO's scanner style and never overlap.
 */
export function computePixelBadgeLayouts(
  objects: YoloDetectedObject[],
  canvasWidth: number,
  canvasHeight: number,
  measureBadgeSize: (parts: AnnotationLabelParts) => { width: number; height: number },
  sourceWidth?: number,
  sourceHeight?: number
): AnnotationBadgeLayout[] {
  const layouts: AnnotationBadgeLayout[] = [];
  const placedRects: CanvasPixelRect[] = [];
  const minDim = Math.max(1, Math.min(canvasWidth, canvasHeight));
  const margin = Math.max(4, Math.round(minDim * 0.008));
  const gap = Math.max(4, Math.round(minDim * 0.007));

  const intersects = (a: CanvasPixelRect, b: CanvasPixelRect): boolean =>
    a.x < b.x + b.width + gap &&
    a.x + a.width + gap > b.x &&
    a.y < b.y + b.height + gap &&
    a.y + a.height + gap > b.y;

  objects.forEach((obj, idx) => {
    const box2d = normalizeAnnotatedBox2d(obj, sourceWidth, sourceHeight);
    if (!box2d) return;

    const boxRect = normalizedBoxToCanvasRect(box2d, canvasWidth, canvasHeight);
    const polygonPoints = obj.hasSegmentation
      ? normalizedPolygonToCanvasPoints(obj.polygon, canvasWidth, canvasHeight)
      : [];
    const parts = formatAnnotationLabelParts(obj, idx + 1);
    const measured = measureBadgeSize(parts);
    const maxBadgeW = Math.max(48, canvasWidth - margin * 2);
    const badgeW = Math.min(maxBadgeW, measured.width);
    const badgeH = Math.min(Math.max(18, canvasHeight - margin * 2), measured.height);

    const maxX = Math.max(margin, canvasWidth - badgeW - margin);
    const maxY = Math.max(margin, canvasHeight - badgeH - margin);

    const candidates: Array<{ x: number; y: number }> = [
      // 1. Directly above top-left corner (EVO default)
      { x: boxRect.x, y: boxRect.y - badgeH - gap },
      // 2. Inside top-left corner
      { x: boxRect.x + gap, y: boxRect.y + gap },
      // 3. Above top-right corner
      { x: boxRect.x + boxRect.width - badgeW, y: boxRect.y - badgeH - gap },
      // 4. Below bottom-left corner
      { x: boxRect.x, y: boxRect.y + boxRect.height + gap },
      // 5. Below bottom-right corner
      { x: boxRect.x + boxRect.width - badgeW, y: boxRect.y + boxRect.height + gap },
      // 6. Centered inside box
      {
        x: boxRect.x + (boxRect.width - badgeW) / 2,
        y: boxRect.y + (boxRect.height - badgeH) / 2,
      },
    ];

    let chosen: CanvasPixelRect = {
      x: clamp(candidates[0].x, margin, maxX),
      y: clamp(candidates[0].y, margin, maxY),
      width: badgeW,
      height: badgeH,
    };

    let foundClear = false;
    for (const cand of candidates) {
      const candidateRect: CanvasPixelRect = {
        x: clamp(cand.x, margin, maxX),
        y: clamp(cand.y, margin, maxY),
        width: badgeW,
        height: badgeH,
      };
      if (!placedRects.some((p) => intersects(candidateRect, p))) {
        chosen = candidateRect;
        foundClear = true;
        break;
      }
    }

    let step = 0;
    while (!foundClear && placedRects.some((p) => intersects(chosen, p)) && step < 10) {
      const nextY = clamp(chosen.y + badgeH + gap, margin, maxY);
      if (nextY === chosen.y) {
        const altY = clamp(chosen.y - (badgeH + gap), margin, maxY);
        chosen = { ...chosen, y: altY };
        break;
      }
      chosen = { ...chosen, y: nextY };
      step += 1;
    }

    placedRects.push(chosen);
    layouts.push({
      objectId: parts.objectId,
      rect: chosen,
      boxRect,
      polygonPoints,
      parts,
    });
  });

  return layouts;
}

export function buildCanvasExportAttempts(
  preferWebp = true
): CanvasExportAttempt[] {
  const attempts: CanvasExportAttempt[] = [];
  if (preferWebp) {
    attempts.push(
      { mimeType: "image/webp", quality: 0.92, scaleFactor: 1 },
      { mimeType: "image/webp", quality: 0.84, scaleFactor: 1 },
      { mimeType: "image/webp", quality: 0.76, scaleFactor: 1 }
    );
  }
  attempts.push({ mimeType: "image/png", scaleFactor: 1 });
  if (preferWebp) {
    attempts.push(
      { mimeType: "image/webp", quality: 0.85, scaleFactor: 0.8 },
      { mimeType: "image/webp", quality: 0.78, scaleFactor: 0.65 }
    );
  }
  attempts.push(
    { mimeType: "image/jpeg", quality: 0.9, scaleFactor: 1 },
    { mimeType: "image/jpeg", quality: 0.84, scaleFactor: 0.8 },
    { mimeType: "image/jpeg", quality: 0.78, scaleFactor: 0.65 }
  );
  return attempts;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, width, height, r);
  } else {
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + width - r, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + r);
    ctx.lineTo(x + width, y + height - r);
    ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    ctx.lineTo(x + r, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
  }
  ctx.closePath();
}

export function renderAnnotationsOntoCanvas(params: {
  ctx: CanvasRenderingContext2D;
  sourceImage: CanvasImageSource;
  canvasWidth: number;
  canvasHeight: number;
  objects: YoloDetectedObject[];
  sourceWidth?: number;
  sourceHeight?: number;
}): number {
  const {
    ctx,
    sourceImage,
    canvasWidth,
    canvasHeight,
    objects,
    sourceWidth,
    sourceHeight,
  } = params;

  ctx.clearRect(0, 0, canvasWidth, canvasHeight);
  ctx.drawImage(sourceImage, 0, 0, canvasWidth, canvasHeight);

  const maxDim = Math.max(canvasWidth, canvasHeight);
  const minDim = Math.min(canvasWidth, canvasHeight);
  const uiScale = Math.max(0.75, minDim / 720);

  const fontSize = Math.max(12, Math.min(56, Math.round(maxDim * 0.0175)));
  const indexFontSize = Math.max(10, Math.round(fontSize * 0.88));
  const padX = Math.max(8, Math.round(fontSize * 0.65));
  const padY = Math.max(4, Math.round(fontSize * 0.36));
  const dotRadius = Math.max(3, Math.round(fontSize * 0.28));
  const itemGap = Math.max(5, Math.round(fontSize * 0.42));
  const labelFont = `600 ${fontSize}px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif`;
  const monoFont = `700 ${indexFontSize}px "JetBrains Mono", ui-monospace, SFMono-Regular, monospace`;

  const measureBadgeSize = (
    parts: AnnotationLabelParts
  ): { width: number; height: number } => {
    ctx.save();
    ctx.font = monoFont;
    const idxW = ctx.measureText(parts.indexLabel).width;
    const confW = parts.confidenceLabel
      ? ctx.measureText(parts.confidenceLabel).width + itemGap
      : 0;
    ctx.font = labelFont;
    const textW = ctx.measureText(parts.primaryText).width;
    ctx.restore();

    const contentW =
      dotRadius * 2 + itemGap + idxW + itemGap + textW + confW;
    return {
      width: Math.ceil(contentW + padX * 2),
      height: Math.ceil(fontSize * 1.25 + padY * 2),
    };
  };

  const layouts = computePixelBadgeLayouts(
    objects,
    canvasWidth,
    canvasHeight,
    measureBadgeSize,
    sourceWidth,
    sourceHeight
  );

  // Pass 1: Draw segmentation outlines (when present) and crisp bounding boxes
  for (const layout of layouts) {
    const { boxRect, polygonPoints, parts } = layout;
    const boxRadius = Math.max(4, Math.round(8 * (minDim / 1000)));
    const haloWidth = Math.max(3, Math.round(4.4 * uiScale));
    const strokeWidth = Math.max(2, Math.round(2.4 * uiScale));

    if (polygonPoints.length >= 3) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(polygonPoints[0].x, polygonPoints[0].y);
      for (let i = 1; i < polygonPoints.length; i += 1) {
        ctx.lineTo(polygonPoints[i].x, polygonPoints[i].y);
      }
      ctx.closePath();
      ctx.lineJoin = "round";
      ctx.strokeStyle = "rgba(4, 8, 6, 0.72)";
      ctx.lineWidth = haloWidth;
      ctx.stroke();

      ctx.strokeStyle = parts.color;
      ctx.lineWidth = Math.max(1.8, strokeWidth * 0.85);
      ctx.stroke();
      ctx.restore();
    }

    // Bounding Box Halo + Primary Color Stroke (transparent interior)
    ctx.save();
    drawRoundedRectPath(
      ctx,
      boxRect.x,
      boxRect.y,
      boxRect.width,
      boxRect.height,
      boxRadius
    );
    ctx.strokeStyle = "rgba(4, 8, 6, 0.72)";
    ctx.lineWidth = haloWidth;
    ctx.stroke();

    drawRoundedRectPath(
      ctx,
      boxRect.x,
      boxRect.y,
      boxRect.width,
      boxRect.height,
      boxRadius
    );
    ctx.strokeStyle = parts.color;
    ctx.lineWidth = strokeWidth;
    ctx.stroke();

    // Corner L-brackets matching EVO's scanner reticle style
    const cornerLen = Math.min(
      Math.max(12, Math.round(22 * uiScale)),
      boxRect.width * 0.24,
      boxRect.height * 0.24
    );
    const bx = boxRect.x;
    const by = boxRect.y;
    const bx2 = boxRect.x + boxRect.width;
    const by2 = boxRect.y + boxRect.height;

    ctx.beginPath();
    // Top-left
    ctx.moveTo(bx, by + cornerLen);
    ctx.lineTo(bx, by);
    ctx.lineTo(bx + cornerLen, by);
    // Top-right
    ctx.moveTo(bx2 - cornerLen, by);
    ctx.lineTo(bx2, by);
    ctx.lineTo(bx2, by + cornerLen);
    // Bottom-right
    ctx.moveTo(bx2, by2 - cornerLen);
    ctx.lineTo(bx2, by2);
    ctx.lineTo(bx2 - cornerLen, by2);
    // Bottom-left
    ctx.moveTo(bx + cornerLen, by2);
    ctx.lineTo(bx, by2);
    ctx.lineTo(bx, by2 - cornerLen);

    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = parts.color;
    ctx.lineWidth = Math.max(2.6, Math.round(3.4 * uiScale));
    ctx.stroke();
    ctx.restore();
  }

  // Pass 2: Draw crisp non-overlapping EVO label badges on top of all boxes
  for (const layout of layouts) {
    const { rect, parts } = layout;
    const badgeRadius = Math.max(5, Math.round(rect.height * 0.22));
    const badgeBorderW = Math.max(1.5, Math.round(2 * uiScale));

    ctx.save();
    ctx.shadowColor = "rgba(4, 14, 10, 0.55)";
    ctx.shadowBlur = Math.max(4, Math.round(8 * uiScale));
    ctx.shadowOffsetY = Math.max(1, Math.round(2 * uiScale));

    drawRoundedRectPath(ctx, rect.x, rect.y, rect.width, rect.height, badgeRadius);
    ctx.fillStyle = "rgba(12, 35, 26, 0.94)";
    ctx.fill();

    ctx.shadowColor = "transparent";
    ctx.lineWidth = badgeBorderW;
    ctx.strokeStyle = parts.color;
    ctx.stroke();

    // Clip text safely inside badge
    ctx.clip();

    const centerY = rect.y + rect.height / 2;
    let cursorX = rect.x + padX;

    // Color dot
    ctx.beginPath();
    ctx.arc(cursorX + dotRadius, centerY, dotRadius, 0, Math.PI * 2);
    ctx.fillStyle = parts.color;
    ctx.fill();
    cursorX += dotRadius * 2 + itemGap;

    // Object index (01, 02, ...)
    ctx.font = monoFont;
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#A8BCB1";
    ctx.fillText(parts.indexLabel, cursorX, centerY + 0.5);
    cursorX += ctx.measureText(parts.indexLabel).width + itemGap;

    // Confidence reserved width
    let confW = 0;
    if (parts.confidenceLabel) {
      confW = ctx.measureText(parts.confidenceLabel).width + itemGap;
    }

    // Category + Display Label
    const availableTextW = Math.max(
      16,
      rect.x + rect.width - padX - confW - cursorX
    );
    ctx.font = labelFont;
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText(parts.primaryText, cursorX, centerY + 0.5, availableTextW);

    // Confidence percentage in EVO luminous lime (#A3E635)
    if (parts.confidenceLabel) {
      ctx.font = monoFont;
      ctx.fillStyle = "#A3E635";
      const confX = rect.x + rect.width - padX - ctx.measureText(parts.confidenceLabel).width;
      ctx.fillText(parts.confidenceLabel, confX, centerY + 0.5);
    }

    ctx.restore();
  }

  return layouts.length;
}

function loadHtmlImageFromBlob(blob: Blob): Promise<{
  image: HTMLImageElement;
  naturalWidth: number;
  naturalHeight: number;
  cleanup: () => void;
}> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = "async";

    const cleanup = () => {
      URL.revokeObjectURL(objectUrl);
    };

    img.onload = async () => {
      if (typeof img.decode === "function") {
        try {
          await img.decode();
        } catch {
          // onload already completed cleanly
        }
      }
      const naturalWidth = img.naturalWidth || 0;
      const naturalHeight = img.naturalHeight || 0;
      if (naturalWidth <= 0 || naturalHeight <= 0) {
        cleanup();
        reject(new Error("Original image has invalid dimensions for annotation."));
        return;
      }
      resolve({ image: img, naturalWidth, naturalHeight, cleanup });
    };

    img.onerror = () => {
      cleanup();
      reject(new Error("Could not decode original image Blob for AI annotation."));
    };

    img.src = objectUrl;
  });
}

function exportCanvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: AnnotatedOutputMimeType,
  quality?: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob(
        (blob) => resolve(blob),
        mimeType,
        typeof quality === "number" ? quality : undefined
      );
    } catch {
      resolve(null);
    }
  });
}

function normalizeCanvasExportMime(rawType: string): AnnotatedOutputMimeType {
  const lower = (rawType || "").toLowerCase().trim();
  if (lower === "image/webp") return "image/webp";
  if (lower === "image/png") return "image/png";
  if (lower === "image/jpeg" || lower === "image/jpg") return "image/jpeg";
  return "image/png";
}

/**
 * Generates an independently stored, permanently annotated image Blob
 * from the untouched original photograph Blob and EVO's actual AI detections.
 * Never mutates the original Blob and respects the 10 MB Supabase bucket limit.
 */
export async function createAnnotatedImageBlob(
  params: CreateAnnotatedImageParams
): Promise<AnnotatedImageResult> {
  const {
    originalBlob,
    session,
    originalFilename,
    preferWebp = true,
    maxBytes = MAX_ANNOTATED_UPLOAD_BYTES,
  } = params;

  if (!originalBlob || originalBlob.size <= 0) {
    throw new Error("Original image Blob is missing or empty.");
  }

  if (typeof document === "undefined") {
    throw new Error("Canvas image annotation requires a browser environment.");
  }

  const objects = Array.isArray(session?.objects) ? session.objects : [];
  const boxableCount = objects.filter(
    (obj) => normalizeAnnotatedBox2d(obj, session.imageWidth, session.imageHeight) !== null
  ).length;
  if (boxableCount === 0) {
    throw new Error(
      "Cannot generate annotated image: no valid bounding-box detections were present."
    );
  }

  const decoded = await loadHtmlImageFromBlob(originalBlob);
  const { image, naturalWidth, naturalHeight, cleanup } = decoded;
  const safeTargetBytes = Math.min(maxBytes, SAFE_ANNOTATED_TARGET_BYTES);

  // Guard extreme resolutions above browser safe canvas limits (~4096px max side)
  const initialMaxSide = 4096;
  const baseScale = Math.min(1, initialMaxSide / Math.max(naturalWidth, naturalHeight));
  const attempts = buildCanvasExportAttempts(preferWebp);

  const canvas = document.createElement("canvas");
  try {
    let lastRenderedScale = -1;
    let annotationCount = 0;

    for (const attempt of attempts) {
      const effectiveScale = baseScale * attempt.scaleFactor;
      const targetW = Math.max(16, Math.round(naturalWidth * effectiveScale));
      const targetH = Math.max(16, Math.round(naturalHeight * effectiveScale));

      if (effectiveScale !== lastRenderedScale) {
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          throw new Error("Canvas 2D rendering context unavailable for AI annotation.");
        }
        annotationCount = renderAnnotationsOntoCanvas({
          ctx,
          sourceImage: image,
          canvasWidth: targetW,
          canvasHeight: targetH,
          objects,
          sourceWidth: session.imageWidth || naturalWidth,
          sourceHeight: session.imageHeight || naturalHeight,
        });
        lastRenderedScale = effectiveScale;
      }

      const exported = await exportCanvasToBlob(
        canvas,
        attempt.mimeType,
        attempt.quality
      );
      if (!exported || exported.size <= 0) continue;

      const actualMime = normalizeCanvasExportMime(exported.type);
      // Verify canvas produced requested WebP or acceptable fallback within limit
      if (exported.size <= safeTargetBytes || exported.size <= maxBytes) {
        // If we asked for WebP and browser silently produced PNG larger than target, continue trying smaller/compressed options first unless PNG fits comfortably
        if (
          attempt.mimeType === "image/webp" &&
          actualMime !== "image/webp" &&
          exported.size > 4 * 1024 * 1024
        ) {
          continue;
        }
        return {
          blob: exported,
          mimeType: actualMime,
          fileSizeBytes: exported.size,
          filename: resolveAnnotatedFilename(originalFilename, actualMime),
          width: canvas.width,
          height: canvas.height,
          naturalWidth,
          naturalHeight,
          annotationCount,
          usedFallbackFormat: actualMime !== "image/webp",
        };
      }
    }

    throw new Error(
      `Generated annotated image exceeds the ${(maxBytes / (1024 * 1024)).toFixed(0)} MB Supabase Storage upload limit.`
    );
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    cleanup();
  }
}
