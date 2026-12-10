import { MATERIAL_DATABASE, WASTE_CATEGORIES } from "../data/wasteDatabase";
import type { NormalizedBox, WasteCategory } from "../types/eco";
import type { YoloDetectedObject } from "../types/yolo";

export const DSWD_INPUT_SIZE = 128;
export const DSWD_NUM_CHANNELS = 15;

/**
 * Maps each of the 15 output logit channel indices (0..14) to its raw DSWD class ID.
 * Class 0 represents background and is rendered fully transparent.
 */
export const DSWD_CHANNEL_TO_CLASS_ID = [
  0, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
] as const;

export type DswdClassId = (typeof DSWD_CHANNEL_TO_CLASS_ID)[number];

/**
 * Strict deterministic mapping from every non-background DSWD output class ID (1, 3..15)
 * into EcoSort AI's exact 8 canonical waste categories.
 * No raw numeric IDs ("Class 3", "Class 11", etc.) ever surface to the user.
 */
export const DSWD_CLASS_ID_TO_CATEGORY: Record<Exclude<DswdClassId, 0>, WasteCategory> = {
  1: "Cardboard",
  3: "Plastic",
  4: "Plastic",
  5: "Paper",
  6: "Metal",
  7: "Glass",
  8: "Organic",
  9: "Textile",
  10: "Plastic",
  11: "Metal",
  12: "Cardboard",
  13: "Paper",
  14: "Organic",
  15: "Other",
};

/** 1-indexed lookup for fast Uint8Array category grid storage (0 = background). */
export const CATEGORY_TO_GRID_INDEX: Record<WasteCategory, number> = {
  Cardboard: 1,
  Metal: 2,
  Plastic: 3,
  Paper: 4,
  Organic: 5,
  Glass: 6,
  Textile: 7,
  Other: 8,
};

export const GRID_INDEX_TO_CATEGORY: Record<number, WasteCategory> = {
  1: "Cardboard",
  2: "Metal",
  3: "Plastic",
  4: "Paper",
  5: "Organic",
  6: "Glass",
  7: "Textile",
  8: "Other",
};

export function hexToRgb(hex: string): readonly [number, number, number] {
  const cleaned = hex.replace("#", "").trim();
  if (cleaned.length !== 6) return [52, 211, 153];
  const r = parseInt(cleaned.slice(0, 2), 16);
  const g = parseInt(cleaned.slice(2, 4), 16);
  const b = parseInt(cleaned.slice(4, 6), 16);
  return [
    Number.isFinite(r) ? r : 52,
    Number.isFinite(g) ? g : 211,
    Number.isFinite(b) ? b : 153,
  ];
}

export const CATEGORY_RGB_PALETTE: Record<WasteCategory, readonly [number, number, number]> = {
  Cardboard: hexToRgb(MATERIAL_DATABASE.Cardboard.color),
  Metal: hexToRgb(MATERIAL_DATABASE.Metal.color),
  Plastic: hexToRgb(MATERIAL_DATABASE.Plastic.color),
  Paper: hexToRgb(MATERIAL_DATABASE.Paper.color),
  Organic: hexToRgb(MATERIAL_DATABASE.Organic.color),
  Glass: hexToRgb(MATERIAL_DATABASE.Glass.color),
  Textile: hexToRgb(MATERIAL_DATABASE.Textile.color),
  Other: hexToRgb(MATERIAL_DATABASE.Other.color),
};

export function mapDswdClassIdToCategory(classId: DswdClassId): WasteCategory | null {
  if (classId === 0) return null;
  return DSWD_CLASS_ID_TO_CATEGORY[classId];
}

export interface DswdDetectedCategory {
  category: WasteCategory;
  label: string;
  hex: string;
  rgb: readonly [number, number, number];
  pixelCount: number;
  coveragePct: number;
  meanConfidence: number;
  /** Bounding box in grid coordinates [minX, minY, maxX, maxY] (0..width/height) */
  gridBounds: [number, number, number, number];
}

export interface LocalConnectedComponent {
  category: WasteCategory;
  pixelCount: number;
  meanConfidence: number;
  /** Inclusive-exclusive bounds on 128x128 grid: [minX, minY, maxX, maxY] */
  gridBounds: [number, number, number, number];
  /** Center on 128x128 grid */
  centerX: number;
  centerY: number;
  /** Normalized 0..1000 bounding box [ymin, xmin, ymax, xmax] */
  box2d: NormalizedBox;
}

export interface DswdMaskDecodeResult {
  maskRgba: Uint8ClampedArray;
  /** Raw mapped DSWD class IDs per pixel (0 = background) */
  classIdMap: Uint8Array;
  /** Strict 8-category index per pixel (0 = background, 1..8 = WASTE_CATEGORIES) */
  categoryGrid: Uint8Array;
  /** Per-pixel winning channel softmax confidence (0..1) */
  confidenceGrid: Float32Array;
  /** Non-zero detected categories sorted by pixel count */
  detectedCategories: DswdDetectedCategory[];
  /** Area coverage percentage across ALL 8 canonical categories */
  categoryCoveragePct: Record<WasteCategory, number>;
  /** Connected-component boxes (Pass 1) after 8-connected BFS + 12px same-category merge */
  connectedComponents: LocalConnectedComponent[];
  foregroundPixelCount: number;
  totalPixels: number;
  foregroundCoveragePct: number;
}

/**
 * Converts RGBA pixel data from a canvas of size width x height into a normalized
 * Float32Array in CHW channel-first layout [1, 3, height, width], dividing RGB by 255.0.
 */
export function rgbaToChwFloat32(
  rgba: Uint8ClampedArray | Uint8Array,
  width = DSWD_INPUT_SIZE,
  height = DSWD_INPUT_SIZE
): Float32Array {
  const pixelCount = width * height;
  if (rgba.length < pixelCount * 4) {
    throw new Error(
      `Expected at least ${pixelCount * 4} RGBA bytes for ${width}x${height} image, received ${rgba.length}.`
    );
  }

  const chw = new Float32Array(3 * pixelCount);
  const greenOffset = pixelCount;
  const blueOffset = pixelCount * 2;

  for (let i = 0; i < pixelCount; i++) {
    const rgbaIdx = i * 4;
    chw[i] = rgba[rgbaIdx] / 255.0;
    chw[greenOffset + i] = rgba[rgbaIdx + 1] / 255.0;
    chw[blueOffset + i] = rgba[rgbaIdx + 2] / 255.0;
  }

  return chw;
}

interface ComponentAccum {
  category: WasteCategory;
  pixelCount: number;
  confidenceSum: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Layer C — Pass 1:
 * Runs 8-connected flood-fill (BFS) on the 128x128 mapped category grid with a low
 * minimum area threshold (>= 6 pixels) and iteratively merges fragmented components
 * of the same category whose centers are within `mergeCenterDistancePx` (12px).
 */
export function extractLocalConnectedComponents(
  categoryGrid: Uint8Array,
  confidenceGrid: Float32Array,
  width = DSWD_INPUT_SIZE,
  height = DSWD_INPUT_SIZE,
  minPixels = 6,
  mergeCenterDistancePx = 12
): LocalConnectedComponent[] {
  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const rawComponents: ComponentAccum[] = [];

  for (let startY = 0; startY < height; startY++) {
    const rowOffset = startY * width;
    for (let startX = 0; startX < width; startX++) {
      const startIdx = rowOffset + startX;
      if (visited[startIdx]) continue;
      const catIndex = categoryGrid[startIdx];
      if (catIndex === 0) continue;

      const category = GRID_INDEX_TO_CATEGORY[catIndex];
      if (!category) continue;

      // 8-connected BFS flood-fill
      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      visited[startIdx] = 1;

      let pixelCount = 0;
      let confidenceSum = 0;
      let minX = startX;
      let maxX = startX;
      let minY = startY;
      let maxY = startY;

      while (head < tail) {
        const curr = queue[head++];
        const cx = curr % width;
        const cy = (curr - cx) / width;

        pixelCount += 1;
        confidenceSum += confidenceGrid[curr] || 0.5;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= height) continue;
          const nRow = ny * width;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            if (nx < 0 || nx >= width) continue;
            const nIdx = nRow + nx;
            if (!visited[nIdx] && categoryGrid[nIdx] === catIndex) {
              visited[nIdx] = 1;
              queue[tail++] = nIdx;
            }
          }
        }
      }

      if (pixelCount >= minPixels) {
        rawComponents.push({
          category,
          pixelCount,
          confidenceSum,
          minX,
          minY,
          maxX: maxX + 1,
          maxY: maxY + 1,
        });
      }
    }
  }

  // Merge fragmented same-category components whose centers are within mergeCenterDistancePx (12px)
  const merged: ComponentAccum[] = rawComponents.map((c) => ({ ...c }));
  let didMerge = true;
  const maxDistSq = mergeCenterDistancePx * mergeCenterDistancePx;

  while (didMerge) {
    didMerge = false;
    for (let i = 0; i < merged.length; i++) {
      const a = merged[i];
      const acx = (a.minX + a.maxX) / 2;
      const acy = (a.minY + a.maxY) / 2;

      for (let j = i + 1; j < merged.length; j++) {
        const b = merged[j];
        if (a.category !== b.category) continue;
        const bcx = (b.minX + b.maxX) / 2;
        const bcy = (b.minY + b.maxY) / 2;
        const dx = acx - bcx;
        const dy = acy - bcy;

        if (dx * dx + dy * dy <= maxDistSq) {
          a.pixelCount += b.pixelCount;
          a.confidenceSum += b.confidenceSum;
          a.minX = Math.min(a.minX, b.minX);
          a.minY = Math.min(a.minY, b.minY);
          a.maxX = Math.max(a.maxX, b.maxX);
          a.maxY = Math.max(a.maxY, b.maxY);
          merged.splice(j, 1);
          didMerge = true;
          break;
        }
      }
      if (didMerge) break;
    }
  }

  // Convert merged grid components into normalized 0..1000 bounding boxes
  return merged
    .sort((a, b) => b.pixelCount - a.pixelCount)
    .map((comp) => {
      // Gentle padding for very small fragments so bounding boxes stay readable
      const padX = Math.max(1, Math.round((comp.maxX - comp.minX) * 0.08));
      const padY = Math.max(1, Math.round((comp.maxY - comp.minY) * 0.08));
      const px1 = Math.max(0, comp.minX - padX);
      const py1 = Math.max(0, comp.minY - padY);
      const px2 = Math.min(width, comp.maxX + padX);
      const py2 = Math.min(height, comp.maxY + padY);

      const ymin = Math.max(0, Math.min(1000, Math.round((py1 / height) * 1000)));
      const xmin = Math.max(0, Math.min(1000, Math.round((px1 / width) * 1000)));
      const ymax = Math.max(ymin + 12, Math.min(1000, Math.round((py2 / height) * 1000)));
      const xmax = Math.max(xmin + 12, Math.min(1000, Math.round((px2 / width) * 1000)));

      return {
        category: comp.category,
        pixelCount: comp.pixelCount,
        meanConfidence: Number((comp.confidenceSum / Math.max(1, comp.pixelCount)).toFixed(3)),
        gridBounds: [comp.minX, comp.minY, comp.maxX, comp.maxY] as [number, number, number, number],
        centerX: (comp.minX + comp.maxX) / 2,
        centerY: (comp.minY + comp.maxY) / 2,
        box2d: [ymin, xmin, ymax, xmax] as NormalizedBox,
      };
    });
}

interface CatAccum {
  pixelCount: number;
  confidenceSum: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Decodes ONNX logits of shape [1, 15, height, width] by:
 * 1. Computing per-pixel argmax across channels 0..14.
 * 2. Mapping channel index -> DSWD class ID through [0, 1, 3..15] (0 = transparent background).
 * 3. Deterministically mapping every non-background DSWD class ID into the exact 8 EcoSort categories.
 * 4. Coloring the RGBA mask using each category's official MATERIAL_DATABASE color.
 * 5. Running 8-connected BFS connected-component clustering (>= 6px, 12px merge).
 */
export function decodeLogitsToMask(
  logits: Float32Array | ArrayLike<number>,
  width = DSWD_INPUT_SIZE,
  height = DSWD_INPUT_SIZE,
  overlayAlpha = 156
): DswdMaskDecodeResult {
  const totalPixels = width * height;
  const expectedLength = DSWD_NUM_CHANNELS * totalPixels;
  if (logits.length < expectedLength) {
    throw new Error(
      `Expected at least ${expectedLength} logit values for [1, ${DSWD_NUM_CHANNELS}, ${height}, ${width}], received ${logits.length}.`
    );
  }

  const clampedAlpha = Math.max(0, Math.min(255, Math.round(overlayAlpha)));
  const maskRgba = new Uint8ClampedArray(totalPixels * 4);
  const classIdMap = new Uint8Array(totalPixels);
  const categoryGrid = new Uint8Array(totalPixels);
  const confidenceGrid = new Float32Array(totalPixels);
  const statsByCategory = new Map<WasteCategory, CatAccum>();

  let foregroundPixelCount = 0;

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x++) {
      const pixelIdx = rowOffset + x;
      let bestChannel = 0;
      let bestScore = logits[pixelIdx];

      for (let c = 1; c < DSWD_NUM_CHANNELS; c++) {
        const score = logits[c * totalPixels + pixelIdx];
        if (score > bestScore) {
          bestScore = score;
          bestChannel = c;
        }
      }

      const mappedClassId = DSWD_CHANNEL_TO_CLASS_ID[bestChannel];
      classIdMap[pixelIdx] = mappedClassId;

      const rgbaIdx = pixelIdx * 4;
      if (mappedClassId === 0) {
        maskRgba[rgbaIdx] = 0;
        maskRgba[rgbaIdx + 1] = 0;
        maskRgba[rgbaIdx + 2] = 0;
        maskRgba[rgbaIdx + 3] = 0;
        categoryGrid[pixelIdx] = 0;
        confidenceGrid[pixelIdx] = 0;
      } else {
        const category = DSWD_CLASS_ID_TO_CATEGORY[mappedClassId];
        foregroundPixelCount += 1;

        // Softmax confidence for the winning channel at this pixel
        let expSum = 0;
        for (let c = 0; c < DSWD_NUM_CHANNELS; c++) {
          expSum += Math.exp(logits[c * totalPixels + pixelIdx] - bestScore);
        }
        const pixelProb = expSum > 0 ? 1 / expSum : 0;

        categoryGrid[pixelIdx] = CATEGORY_TO_GRID_INDEX[category];
        confidenceGrid[pixelIdx] = pixelProb;

        const existing = statsByCategory.get(category);
        if (existing) {
          existing.pixelCount += 1;
          existing.confidenceSum += pixelProb;
          if (x < existing.minX) existing.minX = x;
          if (y < existing.minY) existing.minY = y;
          if (x > existing.maxX) existing.maxX = x;
          if (y > existing.maxY) existing.maxY = y;
        } else {
          statsByCategory.set(category, {
            pixelCount: 1,
            confidenceSum: pixelProb,
            minX: x,
            minY: y,
            maxX: x,
            maxY: y,
          });
        }

        const rgb = CATEGORY_RGB_PALETTE[category];
        maskRgba[rgbaIdx] = rgb[0];
        maskRgba[rgbaIdx + 1] = rgb[1];
        maskRgba[rgbaIdx + 2] = rgb[2];
        maskRgba[rgbaIdx + 3] = clampedAlpha;
      }
    }
  }

  const categoryCoveragePct: Record<WasteCategory, number> = {
    Cardboard: 0,
    Metal: 0,
    Plastic: 0,
    Paper: 0,
    Organic: 0,
    Glass: 0,
    Textile: 0,
    Other: 0,
  };

  const detectedCategories: DswdDetectedCategory[] = Array.from(statsByCategory.entries())
    .map(([category, acc]) => {
      const guide = MATERIAL_DATABASE[category];
      const rgb = CATEGORY_RGB_PALETTE[category];
      const coveragePct = Number(((acc.pixelCount / totalPixels) * 100).toFixed(1));
      categoryCoveragePct[category] = coveragePct;
      return {
        category,
        label: guide.name,
        hex: guide.color,
        rgb,
        pixelCount: acc.pixelCount,
        coveragePct,
        meanConfidence: Number((acc.confidenceSum / acc.pixelCount).toFixed(3)),
        gridBounds: [acc.minX, acc.minY, acc.maxX + 1, acc.maxY + 1] as [
          number,
          number,
          number,
          number,
        ],
      };
    })
    .sort((a, b) => b.pixelCount - a.pixelCount || WASTE_CATEGORIES.indexOf(a.category) - WASTE_CATEGORIES.indexOf(b.category));

  const connectedComponents = extractLocalConnectedComponents(
    categoryGrid,
    confidenceGrid,
    width,
    height,
    6,
    12
  );

  return {
    maskRgba,
    classIdMap,
    categoryGrid,
    confidenceGrid,
    detectedCategories,
    categoryCoveragePct,
    connectedComponents,
    foregroundPixelCount,
    totalPixels,
    foregroundCoveragePct: Number(((foregroundPixelCount / totalPixels) * 100).toFixed(1)),
  };
}

/**
 * Converts Pass 1 connected-component detections into structured detected-object
 * regions mapped strictly to the 8 EcoSort waste categories.
 */
export function buildLocalDetectedObjects(
  components: LocalConnectedComponent[],
  imageWidth: number,
  imageHeight: number
): YoloDetectedObject[] {
  const safeWidth = Math.max(1, Math.round(imageWidth));
  const safeHeight = Math.max(1, Math.round(imageHeight));

  return components.slice(0, 16).map((comp, idx) => {
    const [ymin, xmin, ymax, xmax] = comp.box2d;
    const x1 = Math.round((xmin / 1000) * safeWidth);
    const y1 = Math.round((ymin / 1000) * safeHeight);
    const x2 = Math.max(x1 + 1, Math.round((xmax / 1000) * safeWidth));
    const y2 = Math.max(y1 + 1, Math.round((ymax / 1000) * safeHeight));

    const index = idx + 1;
    const guide = MATERIAL_DATABASE[comp.category];
    const confidence = Math.max(0.1, Math.min(0.99, comp.meanConfidence));

    return {
      objectId: `OBJ-${String(index).padStart(2, "0")}`,
      yoloId: CATEGORY_TO_GRID_INDEX[comp.category],
      index,
      detectedClass: guide.name,
      displayLabel: `${guide.name} Region`,
      category: comp.category,
      detectionSource: "onnx-local",
      confidence,
      isLowConfidence: confidence < 0.45,
      pixelBox: [x1, y1, x2, y2],
      box2d: comp.box2d,
      polygon: [],
      hasSegmentation: true,
      accentColor: guide.color,
      analysisStatus: "pending",
      analysis: null,
    };
  });
}

/**
 * Formats detected coverage cleanly, avoiding misleading "0.0%" for tiny non-zero regions.
 */
export function formatCoveragePct(coveragePct: number, pixelCount: number): string {
  if (pixelCount > 0 && coveragePct < 0.1) {
    return "<0.1%";
  }
  return `${coveragePct.toFixed(1)}%`;
}
