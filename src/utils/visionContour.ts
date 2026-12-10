import { MATERIAL_DATABASE } from "../data/wasteDatabase";
import type {
  ContourSource,
  DetectedWasteObject,
  MultiObjectScanResult,
  NormalizedBox,
  Point2D,
} from "../types/eco";
import { clamp01, coerceCategory, UNCERTAINTY_CONFIDENCE_THRESHOLD } from "./ecoLogic";

const MAX_COORD = 1000;
const MIN_BOX_SPAN = 12;
const DUPLICATE_IOU_THRESHOLD = 0.72;

export function clampCoord(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(MAX_COORD, v));
}

/**
 * Validates and normalizes [ymin, xmin, ymax, xmax] into 0..1000 space.
 * Automatically rescales 0..1 float coordinates if a model returned normalized floats.
 */
export function normalizeBox2d(raw: unknown): NormalizedBox | null {
  if (!Array.isArray(raw) || raw.length < 4) return null;
  const nums = raw.slice(0, 4).map((n) => Number(n));
  if (nums.some((n) => !Number.isFinite(n))) return null;

  const maxVal = Math.max(...nums);
  const scale = maxVal <= 1.05 ? 1000 : 1;

  const y1 = clampCoord(nums[0] * scale);
  const x1 = clampCoord(nums[1] * scale);
  const y2 = clampCoord(nums[2] * scale);
  const x2 = clampCoord(nums[3] * scale);

  const ymin = Math.min(y1, y2);
  const ymax = Math.max(y1, y2);
  const xmin = Math.min(x1, x2);
  const xmax = Math.max(x1, x2);

  if (xmax - xmin < MIN_BOX_SPAN || ymax - ymin < MIN_BOX_SPAN) {
    return null;
  }

  return [ymin, xmin, ymax, xmax];
}

export function normalizePolygonPoints(raw: unknown, box: NormalizedBox): Point2D[] {
  if (!Array.isArray(raw) || raw.length < 4) return [];

  const parsed: Point2D[] = [];
  let maxVal = 0;

  for (const pt of raw) {
    if (Array.isArray(pt) && pt.length >= 2) {
      const x = Number(pt[0]);
      const y = Number(pt[1]);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        maxVal = Math.max(maxVal, x, y);
        parsed.push([x, y]);
      }
    } else if (typeof pt === "object" && pt !== null) {
      const obj = pt as { x?: unknown; y?: unknown };
      const x = Number(obj.x);
      const y = Number(obj.y);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        maxVal = Math.max(maxVal, x, y);
        parsed.push([x, y]);
      }
    }
  }

  if (parsed.length < 4) return [];

  const scale = maxVal <= 1.05 ? 1000 : 1;
  const [ymin, xmin, ymax, xmax] = box;
  const padX = Math.max(18, (xmax - xmin) * 0.14);
  const padY = Math.max(18, (ymax - ymin) * 0.14);

  const clamped: Point2D[] = parsed.map(([x, y]) => [
    clampCoord(Math.max(xmin - padX, Math.min(xmax + padX, x * scale))),
    clampCoord(Math.max(ymin - padY, Math.min(ymax + padY, y * scale))),
  ]);

  // Verify polygon covers a sane area relative to its bounding box
  const area = computePolygonArea(clamped);
  const boxArea = (xmax - xmin) * (ymax - ymin);
  if (boxArea <= 0 || area < boxArea * 0.12) {
    return [];
  }

  return clamped;
}

export function computeBoxIoU(a: NormalizedBox, b: NormalizedBox): number {
  const interYMin = Math.max(a[0], b[0]);
  const interXMin = Math.max(a[1], b[1]);
  const interYMax = Math.min(a[2], b[2]);
  const interXMax = Math.min(a[3], b[3]);

  const interW = Math.max(0, interXMax - interXMin);
  const interH = Math.max(0, interYMax - interYMin);
  const interArea = interW * interH;
  if (interArea <= 0) return 0;

  const areaA = Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1]);
  const areaB = Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  const unionArea = areaA + areaB - interArea;
  return unionArea > 0 ? interArea / unionArea : 0;
}

export function computePolygonArea(points: Point2D[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

export function boxToRoundedPolygon(box: NormalizedBox): Point2D[] {
  const [ymin, xmin, ymax, xmax] = box;
  const rx = Math.min(18, (xmax - xmin) * 0.12);
  const ry = Math.min(18, (ymax - ymin) * 0.12);
  return [
    [xmin + rx, ymin],
    [xmax - rx, ymin],
    [xmax, ymin + ry],
    [xmax, ymax - ry],
    [xmax - rx, ymax],
    [xmin + rx, ymax],
    [xmin, ymax - ry],
    [xmin, ymin + ry],
  ];
}

export function chaikinSmoothPolygon(points: Point2D[], iterations = 1): Point2D[] {
  let current = points;
  for (let iter = 0; iter < iterations; iter++) {
    if (current.length < 3) return current;
    const next: Point2D[] = [];
    for (let i = 0; i < current.length; i++) {
      const p0 = current[i];
      const p1 = current[(i + 1) % current.length];
      next.push([0.75 * p0[0] + 0.25 * p1[0], 0.75 * p0[1] + 0.25 * p1[1]]);
      next.push([0.25 * p0[0] + 0.75 * p1[0], 0.25 * p0[1] + 0.75 * p1[1]]);
    }
    current = next;
  }
  return current;
}

/**
 * Normalizes, validates, deduplicates (NMS via IoU), and sorts multi-object AI output.
 */
export function normalizeMultiObjectResult(raw: unknown): MultiObjectScanResult {
  const root = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const rawObjects = Array.isArray(root.objects) ? root.objects : [];
  const noWasteFlag = Boolean(root.noWasteDetected);

  const candidates: Array<Omit<DetectedWasteObject, "objectId" | "index">> = [];

  for (const entry of rawObjects) {
    if (typeof entry !== "object" || entry === null) continue;
    const obj = entry as Record<string, unknown>;
    const box2d = normalizeBox2d(obj.box_2d ?? obj.box2d ?? obj.boundingBox);
    if (!box2d) continue;

    const category = coerceCategory(obj.category);
    const guide = MATERIAL_DATABASE[category];
    const confidence =
      typeof obj.confidence === "number" ? clamp01(obj.confidence) : 0.72;
    const isUncertain =
      Boolean(obj.isUncertain) || confidence < UNCERTAINTY_CONFIDENCE_THRESHOLD;

    const aiPoly = normalizePolygonPoints(obj.contourPoints ?? obj.polygon, box2d);
    const polygon = aiPoly.length >= 4 ? aiPoly : boxToRoundedPolygon(box2d);
    const contourSource: ContourSource =
      aiPoly.length >= 4 ? "segmentation" : "bounding-box";

    const steps = Array.isArray(obj.preparationSteps)
      ? obj.preparationSteps
          .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
          .slice(0, 4)
      : [];

    const itemName =
      typeof obj.itemName === "string" && obj.itemName.trim()
        ? obj.itemName.trim()
        : `${guide.name} Item`;

    const material =
      typeof obj.material === "string" && obj.material.trim()
        ? obj.material.trim()
        : guide.resinOrSpec;

    const mixedMaterials =
      typeof obj.mixedMaterials === "string" ? obj.mixedMaterials.trim() : "";

    const disposalMethod =
      typeof obj.disposalMethod === "string" && obj.disposalMethod.trim()
        ? obj.disposalMethod.trim()
        : guide.instructions[0] || `Sort into ${guide.binLabel}.`;

    const recyclability =
      typeof obj.recyclability === "string" && obj.recyclability.trim()
        ? obj.recyclability.trim()
        : category === "Organic"
          ? "Compostable (Wet / Organic Stream)"
          : category === "Textile"
            ? "Donate or Textile Take-Back"
            : category === "Other"
              ? "Special / Residual — Verify Locally"
              : "Recyclable (Check Local Facility Rules)";

    const explanation =
      typeof obj.explanation === "string" && obj.explanation.trim()
        ? obj.explanation.trim()
        : `Identified visually as ${itemName} belonging to the ${guide.name} waste stream.`;

    candidates.push({
      itemName,
      category,
      material,
      mixedMaterials,
      confidence,
      isUncertain,
      explanation,
      binRecommendation:
        typeof obj.binRecommendation === "string" && obj.binRecommendation.trim()
          ? obj.binRecommendation.trim()
          : guide.binLabel,
      disposalMethod,
      recyclability,
      preparationSteps: steps.length > 0 ? steps : guide.instructions.slice(0, 3),
      reuseIdea:
        typeof obj.reuseIdea === "string" && obj.reuseIdea.trim()
          ? obj.reuseIdea.trim()
          : guide.reuseIdea,
      hazardousWarning:
        typeof obj.hazardousWarning === "string" ? obj.hazardousWarning.trim() : "",
      box2d,
      polygon,
      contourSource,
    });
  }

  // Non-Maximum Suppression: remove near-duplicate detections of the same physical object
  const byConfidence = [...candidates].sort((a, b) => b.confidence - a.confidence);
  const kept: typeof candidates = [];
  for (const cand of byConfidence) {
    const isDuplicate = kept.some((existing) => {
      const iou = computeBoxIoU(existing.box2d, cand.box2d);
      if (iou > DUPLICATE_IOU_THRESHOLD && existing.category === cand.category) {
        return true;
      }
      if (iou > 0.86) {
        return true;
      }
      return false;
    });
    if (!isDuplicate) {
      kept.push(cand);
    }
  }

  // Sort deterministically in natural reading order (row bands of 180 units, then left-to-right)
  kept.sort((a, b) => {
    const rowA = Math.floor(((a.box2d[0] + a.box2d[2]) / 2) / 180);
    const rowB = Math.floor(((b.box2d[0] + b.box2d[2]) / 2) / 180);
    if (rowA !== rowB) return rowA - rowB;
    return a.box2d[1] - b.box2d[1];
  });

  const objects: DetectedWasteObject[] = kept.slice(0, 15).map((item, idx) => ({
    ...item,
    index: idx + 1,
    objectId: `OBJ-${String(idx + 1).padStart(2, "0")}`,
  }));

  const noWasteDetected = noWasteFlag || objects.length === 0;
  const sceneSummary =
    typeof root.sceneSummary === "string" && root.sceneSummary.trim()
      ? root.sceneSummary.trim()
      : noWasteDetected
        ? "No clear waste or recyclable objects were detected in this image."
        : `Detected ${objects.length} distinct waste ${objects.length === 1 ? "object" : "objects"} across the image.`;

  return {
    sceneSummary,
    noWasteDetected,
    objects,
    imageWidth: 0,
    imageHeight: 0,
  };
}

/**
 * Genuine Canny Edge Detector on RGBA pixel buffer:
 * Grayscale -> 3x3 Gaussian blur -> Sobel gradients -> Non-Maximum Suppression -> Hysteresis thresholding.
 */
export function runCannyEdgeDetector(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Uint8Array {
  const total = width * height;
  const gray = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    gray[i] = 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
  }

  // 3x3 Gaussian blur
  const blurred = new Float32Array(total);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      blurred[idx] =
        (gray[idx - width - 1] +
          2 * gray[idx - width] +
          gray[idx - width + 1] +
          2 * gray[idx - 1] +
          4 * gray[idx] +
          2 * gray[idx + 1] +
          gray[idx + width - 1] +
          2 * gray[idx + width] +
          gray[idx + width + 1]) *
        0.0625;
    }
  }

  // Sobel gradient magnitude & quantized direction (0, 1, 2, 3)
  const mag = new Float32Array(total);
  const dir = new Uint8Array(total);
  let maxMag = 1;

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const gx =
        -blurred[idx - width - 1] +
        blurred[idx - width + 1] -
        2 * blurred[idx - 1] +
        2 * blurred[idx + 1] -
        blurred[idx + width - 1] +
        blurred[idx + width + 1];

      const gy =
        -blurred[idx - width - 1] -
        2 * blurred[idx - width] -
        blurred[idx - width + 1] +
        blurred[idx + width - 1] +
        2 * blurred[idx + width] +
        blurred[idx + width + 1];

      const m = Math.hypot(gx, gy);
      mag[idx] = m;
      if (m > maxMag) maxMag = m;

      let angle = (Math.atan2(gy, gx) * 180) / Math.PI;
      if (angle < 0) angle += 180;
      if (angle < 22.5 || angle >= 157.5) dir[idx] = 0;
      else if (angle < 67.5) dir[idx] = 1;
      else if (angle < 112.5) dir[idx] = 2;
      else dir[idx] = 3;
    }
  }

  // Non-Maximum Suppression
  const nms = new Float32Array(total);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const m = mag[idx];
      if (m <= 0) continue;

      let n1 = 0;
      let n2 = 0;
      switch (dir[idx]) {
        case 0:
          n1 = mag[idx - 1];
          n2 = mag[idx + 1];
          break;
        case 1:
          n1 = mag[idx - width + 1];
          n2 = mag[idx + width - 1];
          break;
        case 2:
          n1 = mag[idx - width];
          n2 = mag[idx + width];
          break;
        default:
          n1 = mag[idx - width - 1];
          n2 = mag[idx + width + 1];
          break;
      }
      if (m >= n1 && m >= n2) {
        nms[idx] = m;
      }
    }
  }

  // Adaptive double thresholding + hysteresis tracking
  const highThresh = Math.max(26, maxMag * 0.16);
  const lowThresh = highThresh * 0.42;

  const edges = new Uint8Array(total);
  const stack: number[] = [];

  for (let i = 0; i < total; i++) {
    if (nms[i] >= highThresh) {
      edges[i] = 255;
      stack.push(i);
    } else if (nms[i] >= lowThresh) {
      edges[i] = 128; // weak candidate
    }
  }

  while (stack.length > 0) {
    const idx = stack.pop()!;
    const x = idx % width;
    const y = Math.floor(idx / width);
    if (x <= 0 || x >= width - 1 || y <= 0 || y >= height - 1) continue;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nIdx = (y + dy) * width + (x + dx);
        if (edges[nIdx] === 128) {
          edges[nIdx] = 255;
          stack.push(nIdx);
        }
      }
    }
  }

  for (let i = 0; i < total; i++) {
    if (edges[i] !== 255) edges[i] = 0;
  }

  return edges;
}

/**
 * Combines AI spatial detection (box2d + optional coarse polygon) with Canny edges
 * and local foreground-vs-border color contrast to trace an accurate silhouette outline.
 */
export function extractObjectContourFromEdges(
  edgeMap: Uint8Array,
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  box2d: NormalizedBox,
  aiPolygon?: Point2D[]
): { polygon: Point2D[]; contourSource: ContourSource } {
  const [ymin, xmin, ymax, xmax] = box2d;
  const pxX1 = Math.max(1, Math.floor((xmin / MAX_COORD) * width));
  const pxY1 = Math.max(1, Math.floor((ymin / MAX_COORD) * height));
  const pxX2 = Math.min(width - 2, Math.ceil((xmax / MAX_COORD) * width));
  const pxY2 = Math.min(height - 2, Math.ceil((ymax / MAX_COORD) * height));

  const roiW = pxX2 - pxX1;
  const roiH = pxY2 - pxY1;

  if (roiW < 10 || roiH < 10) {
    return { polygon: boxToRoundedPolygon(box2d), contourSource: "bounding-box" };
  }

  // Case 1: AI provided a valid coarse silhouette polygon -> snap vertices to nearest Canny edge
  if (aiPolygon && aiPolygon.length >= 5) {
    const snapRadius = Math.max(3, Math.min(12, Math.round(Math.min(roiW, roiH) * 0.06)));
    const snapped: Point2D[] = aiPolygon.map(([nx, ny]) => {
      const px = Math.round((nx / MAX_COORD) * width);
      const py = Math.round((ny / MAX_COORD) * height);
      let bestX = px;
      let bestY = py;
      let bestDistSq = snapRadius * snapRadius + 1;

      for (let dy = -snapRadius; dy <= snapRadius; dy++) {
        const sy = py + dy;
        if (sy < pxY1 || sy > pxY2) continue;
        for (let dx = -snapRadius; dx <= snapRadius; dx++) {
          const sx = px + dx;
          if (sx < pxX1 || sx > pxX2) continue;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestDistSq && edgeMap[sy * width + sx] === 255) {
            bestDistSq = d2;
            bestX = sx;
            bestY = sy;
          }
        }
      }

      return [
        clampCoord((bestX / width) * MAX_COORD),
        clampCoord((bestY / height) * MAX_COORD),
      ];
    });

    const smoothed = chaikinSmoothPolygon(snapped, 1);
    const boxArea = (xmax - xmin) * (ymax - ymin);
    if (computePolygonArea(smoothed) >= boxArea * 0.16) {
      return { polygon: smoothed, contourSource: "segmentation" };
    }
  }

  // Case 2: Radial inward Canny-edge + color-divergence contour tracing inside ROI
  // Estimate ROI border background color from the 4 corners & perimeter samples
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  let bgSamples = 0;
  const sampleBorder = (x: number, y: number) => {
    const cx = Math.max(0, Math.min(width - 1, x));
    const cy = Math.max(0, Math.min(height - 1, y));
    const o = (cy * width + cx) * 4;
    bgR += rgba[o];
    bgG += rgba[o + 1];
    bgB += rgba[o + 2];
    bgSamples++;
  };

  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    sampleBorder(Math.round(pxX1 + t * roiW), pxY1);
    sampleBorder(Math.round(pxX1 + t * roiW), pxY2);
    sampleBorder(pxX1, Math.round(pxY1 + t * roiH));
    sampleBorder(pxX2, Math.round(pxY1 + t * roiH));
  }
  bgR /= Math.max(1, bgSamples);
  bgG /= Math.max(1, bgSamples);
  bgB /= Math.max(1, bgSamples);

  const cx = (pxX1 + pxX2) / 2;
  const cy = (pxY1 + pxY2) / 2;
  const halfW = roiW / 2;
  const halfH = roiH / 2;
  const numRays = 32;
  const rawRadii: number[] = [];
  let edgeHits = 0;

  for (let r = 0; r < numRays; r++) {
    const theta = (r / numRays) * Math.PI * 2;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    // Distance from center to ROI rectangle edge along this ray
    const distX = Math.abs(cosT) > 1e-4 ? halfW / Math.abs(cosT) : 1e6;
    const distY = Math.abs(sinT) > 1e-4 ? halfH / Math.abs(sinT) : 1e6;
    const maxDist = Math.min(distX, distY);

    let hitDist = maxDist * 0.94;
    let foundHit = false;

    // Scan inward from 98% of box edge down to 25% of radius to hit outer object contour
    const steps = Math.max(12, Math.round(maxDist));
    for (let s = 0; s <= Math.floor(steps * 0.72); s++) {
      const d = maxDist * 0.98 - (s / steps) * maxDist;
      const sx = Math.round(cx + cosT * d);
      const sy = Math.round(cy + sinT * d);
      if (sx < pxX1 || sx > pxX2 || sy < pxY1 || sy > pxY2) continue;

      const idx = sy * width + sx;
      const isEdge = edgeMap[idx] === 255;

      const o = idx * 4;
      const colorDiff =
        Math.abs(rgba[o] - bgR) +
        Math.abs(rgba[o + 1] - bgG) +
        Math.abs(rgba[o + 2] - bgB);

      if (isEdge || colorDiff > 78) {
        hitDist = d;
        foundHit = true;
        break;
      }
    }

    if (foundHit) edgeHits++;
    rawRadii.push(hitDist);
  }

  // If enough rays locked onto real edges/foreground contrast, smooth circularly
  if (edgeHits >= Math.floor(numRays * 0.45)) {
    const filtered: Point2D[] = [];
    for (let r = 0; r < numRays; r++) {
      const prev = rawRadii[(r - 1 + numRays) % numRays];
      const curr = rawRadii[r];
      const next = rawRadii[(r + 1) % numRays];
      // Circular median of 3 neighbors kills single-ray noise spikes
      const med = [prev, curr, next].sort((a, b) => a - b)[1];
      const theta = (r / numRays) * Math.PI * 2;
      const px = Math.max(pxX1, Math.min(pxX2, cx + Math.cos(theta) * med));
      const py = Math.max(pxY1, Math.min(pxY2, cy + Math.sin(theta) * med));
      filtered.push([
        clampCoord((px / width) * MAX_COORD),
        clampCoord((py / height) * MAX_COORD),
      ]);
    }

    const smoothed = chaikinSmoothPolygon(filtered, 1);
    const boxArea = (xmax - xmin) * (ymax - ymin);
    if (computePolygonArea(smoothed) >= boxArea * 0.22) {
      return { polygon: smoothed, contourSource: "edge-contour" };
    }
  }

  return { polygon: boxToRoundedPolygon(box2d), contourSource: "bounding-box" };
}

/**
 * Computes non-overlapping normalized (x, y) anchor coordinates for object tags.
 */
export function computeLabelPlacements(
  objects: DetectedWasteObject[]
): Record<string, { x: number; y: number }> {
  const placements: Record<string, { x: number; y: number }> = {};
  const placedRects: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  const labelW = 155;
  const labelH = 40;

  for (const obj of objects) {
    const [ymin, xmin, ymax, xmax] = obj.box2d;
    let x = Math.min(MAX_COORD - labelW - 8, Math.max(8, xmin + 4));
    let y = ymin > labelH + 10 ? ymin - labelH - 4 : Math.min(MAX_COORD - labelH - 8, ymin + 8);

    // Nudge vertically if overlapping any previously placed label
    for (let attempt = 0; attempt < 6; attempt++) {
      const rect = { x1: x, y1: y, x2: x + labelW, y2: y + labelH };
      const collides = placedRects.some(
        (other) =>
          rect.x1 < other.x2 + 6 &&
          rect.x2 + 6 > other.x1 &&
          rect.y1 < other.y2 + 6 &&
          rect.y2 + 6 > other.y1
      );
      if (!collides) break;

      // Try placing inside bottom-left or shifting downward
      if (attempt === 2 && ymax - labelH - 6 > 8) {
        y = Math.min(MAX_COORD - labelH - 8, ymax - labelH - 6);
      } else if (attempt === 4 && xmax - labelW - 6 > 8) {
        x = Math.max(8, xmax - labelW - 6);
      } else {
        y = Math.min(MAX_COORD - labelH - 8, y + labelH + 8);
      }
    }

    placedRects.push({ x1: x, y1: y, x2: x + labelW, y2: y + labelH });
    placements[obj.objectId] = { x, y };
  }

  return placements;
}

/**
 * Browser-side Computer Vision post-processor:
 * Runs Canny edge detection on the uploaded image, refines each AI-detected object's
 * boundary contour, and produces a transparent Edge Map overlay PNG.
 */
export async function refineContoursInBrowser(
  imageUrl: string,
  scanResult: MultiObjectScanResult
): Promise<MultiObjectScanResult> {
  if (typeof document === "undefined") return scanResult;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const natW = img.naturalWidth || 800;
      const natH = img.naturalHeight || 600;
      const maxDim = 480;
      const scale = Math.min(1, maxDim / Math.max(natW, natH));
      const w = Math.max(32, Math.round(natW * scale));
      const h = Math.max(32, Math.round(natH * scale));

      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) {
        resolve({ ...scanResult, imageWidth: natW, imageHeight: natH });
        return;
      }

      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      const edges = runCannyEdgeDetector(imageData.data, w, h);

      // Render transparent luminous emerald-cyan Canny Edge Map overlay
      const edgeCanvas = document.createElement("canvas");
      edgeCanvas.width = w;
      edgeCanvas.height = h;
      const edgeCtx = edgeCanvas.getContext("2d");
      let edgeOverlayDataUrl: string | undefined;

      if (edgeCtx) {
        const out = edgeCtx.createImageData(w, h);
        const dst = out.data;
        for (let i = 0; i < edges.length; i++) {
          if (edges[i] === 255) {
            const o = i * 4;
            dst[o] = 52; // #34D399 emerald-mint edge line
            dst[o + 1] = 211;
            dst[o + 2] = 153;
            dst[o + 3] = 185;
          }
        }
        edgeCtx.putImageData(out, 0, 0);
        edgeOverlayDataUrl = edgeCanvas.toDataURL("image/png");
      }

      // Refine every detected object's contour against the actual Canny edge map
      const refinedObjects: DetectedWasteObject[] = scanResult.objects.map((obj) => {
        const aiPoly = obj.contourSource === "segmentation" ? obj.polygon : undefined;
        const { polygon, contourSource } = extractObjectContourFromEdges(
          edges,
          imageData.data,
          w,
          h,
          obj.box2d,
          aiPoly
        );
        return {
          ...obj,
          polygon,
          contourSource,
        };
      });

      resolve({
        ...scanResult,
        objects: refinedObjects,
        imageWidth: natW,
        imageHeight: natH,
        edgeOverlayDataUrl,
      });
    };

    img.onerror = () => resolve(scanResult);
    img.src = imageUrl;
  });
}
