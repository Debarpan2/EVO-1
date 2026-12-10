export type ImageQualityStatus =
  | "good"
  | "hazy"
  | "low_light"
  | "hazy_and_low_light"
  | "poor";

export interface ImageQualityMetrics {
  /** Laplacian variance of luminance (sharpness / focus indicator). */
  laplacianVariance: number;
  /** Mean Sobel gradient magnitude (edge clarity / haze indicator). */
  edgeStrength: number;
  /** Fraction of pixels with noticeable local edge structure. */
  edgeDensity: number;
  /** Standard deviation of grayscale luminance (global contrast). */
  localContrast: number;
  /** Inter-percentile luminance range (P95 - P05). */
  dynamicRange: number;
  /** Mean grayscale luminance (0..255). */
  meanLuminance: number;
  /** 90th-percentile luminance (0..255) — protects dark-background / bright-subject scenes. */
  p90Luminance: number;
  /** 75th-percentile luminance (0..255). */
  p75Luminance: number;
  /** Fraction of pixels darker than threshold (< 46/255). */
  darkPixelRatio: number;
  /** Fraction of pixels with strong foreground visibility (> 125/255). */
  brightPixelRatio: number;
  /** Luminance contrast between the central subject region and outer border. */
  foregroundSeparation: number;
  /** Sampled dimensions used for fast client-side analysis. */
  sampledWidth: number;
  sampledHeight: number;
}

export interface ImageQualityAssessment {
  status: ImageQualityStatus;
  statusLabel: string;
  statusLabelBn: string;
  warningHeadline: string | null;
  warningHeadlineBn: string | null;
  warningDetails: string | null;
  warningDetailsBn: string | null;
  isHazy: boolean;
  isLowLight: boolean;
  needsUserDecision: boolean;
  metrics: ImageQualityMetrics;
}

const DEFAULT_MAX_ANALYSIS_DIM = 256;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function percentileFromHistogram(hist: Uint32Array, total: number, p: number): number {
  if (total <= 0) return 0;
  const target = clamp(p, 0, 1) * (total - 1);
  let cumulative = 0;
  for (let i = 0; i < 256; i++) {
    cumulative += hist[i];
    if (cumulative > target) {
      return i;
    }
  }
  return 255;
}

/**
 * Pure, deterministic, lightweight client-side image quality assessment from RGBA pixels.
 * Independent of YOLO/ONNX/Gemini — runs strictly on luminance, Laplacian variance,
 * Sobel edge strength, local contrast, and foreground-vs-background illumination separation.
 *
 * Explicitly avoids false low-light flags on:
 *  - Bright or normally lit foreground objects photographed against a dark background
 *  - A single dark waste object photographed in a well-lit environment
 */
export function analyzeImageQualityFromRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): ImageQualityAssessment {
  const safeW = Math.max(1, Math.floor(width));
  const safeH = Math.max(1, Math.floor(height));
  const pixelCount = safeW * safeH;

  if (rgba.length < pixelCount * 4 || safeW < 8 || safeH < 8) {
    return {
      status: "poor",
      statusLabel: "Poor Image Quality",
      statusLabelBn: "নিম্নমানের ছবি",
      warningHeadline: "WARNING: THIS IMAGE HAS VERY LOW RESOLUTION OR POOR QUALITY.",
      warningHeadlineBn: "সতর্কতা: এই ছবিটির রেজোলিউশন বা মান অনেক কম।",
      warningDetails:
        "Detection accuracy may be reduced. You can still continue scanning or remove this image and upload a clearer photo.",
      warningDetailsBn:
        "শনাক্তকরণের নির্ভুলতা কমে যেতে পারে। আপনি চাইলে স্ক্যান চালিয়ে যেতে পারেন বা ছবিটি সরিয়ে পরিষ্কার ছবি দিতে পারেন।",
      isHazy: true,
      isLowLight: false,
      needsUserDecision: true,
      metrics: {
        laplacianVariance: 0,
        edgeStrength: 0,
        edgeDensity: 0,
        localContrast: 0,
        dynamicRange: 0,
        meanLuminance: 0,
        p90Luminance: 0,
        p75Luminance: 0,
        darkPixelRatio: 1,
        brightPixelRatio: 0,
        foregroundSeparation: 0,
        sampledWidth: safeW,
        sampledHeight: safeH,
      },
    };
  }

  const gray = new Float32Array(pixelCount);
  const hist = new Uint32Array(256);

  let lumSum = 0;
  let lumSqSum = 0;
  let darkPixels = 0;
  let brightPixels = 0;

  // Separate inner foreground window (central 50% area) vs outer frame to detect dark-backdrop studio shots
  const xMinFg = Math.floor(safeW * 0.22);
  const xMaxFg = Math.ceil(safeW * 0.78);
  const yMinFg = Math.floor(safeH * 0.22);
  const yMaxFg = Math.ceil(safeH * 0.78);
  let fgSum = 0;
  let fgCount = 0;
  let bgSum = 0;
  let bgCount = 0;

  for (let y = 0; y < safeH; y++) {
    const rowOff = y * safeW;
    for (let x = 0; x < safeW; x++) {
      const idx = rowOff + x;
      const p4 = idx * 4;
      // Rec. 709 perceived luminance
      const lum = 0.2126 * rgba[p4] + 0.7152 * rgba[p4 + 1] + 0.0722 * rgba[p4 + 2];
      gray[idx] = lum;
      const bin = clamp(Math.round(lum), 0, 255);
      hist[bin] += 1;

      lumSum += lum;
      lumSqSum += lum * lum;
      if (lum < 46) darkPixels += 1;
      if (lum > 125) brightPixels += 1;

      if (x >= xMinFg && x < xMaxFg && y >= yMinFg && y < yMaxFg) {
        fgSum += lum;
        fgCount += 1;
      } else {
        bgSum += lum;
        bgCount += 1;
      }
    }
  }

  const meanLuminance = lumSum / pixelCount;
  const lumVariance = Math.max(0, lumSqSum / pixelCount - meanLuminance * meanLuminance);
  const localContrast = Math.sqrt(lumVariance);
  const darkPixelRatio = darkPixels / pixelCount;
  const brightPixelRatio = brightPixels / pixelCount;

  const p05 = percentileFromHistogram(hist, pixelCount, 0.05);
  const p75 = percentileFromHistogram(hist, pixelCount, 0.75);
  const p90 = percentileFromHistogram(hist, pixelCount, 0.9);
  const p95 = percentileFromHistogram(hist, pixelCount, 0.95);
  const dynamicRange = Math.max(0, p95 - p05);

  const fgMean = fgCount > 0 ? fgSum / fgCount : meanLuminance;
  const bgMean = bgCount > 0 ? bgSum / bgCount : meanLuminance;
  const foregroundSeparation = Math.abs(fgMean - bgMean);

  // Laplacian variance (sharpness) + Sobel edge magnitude (haze/focus clarity)
  let lapSum = 0;
  let lapSqSum = 0;
  let sobelSum = 0;
  let strongEdgeCount = 0;
  let interiorCount = 0;

  for (let y = 1; y < safeH - 1; y++) {
    const rowPrev = (y - 1) * safeW;
    const rowCurr = y * safeW;
    const rowNext = (y + 1) * safeW;

    for (let x = 1; x < safeW - 1; x++) {
      const c = gray[rowCurr + x];
      const top = gray[rowPrev + x];
      const bottom = gray[rowNext + x];
      const left = gray[rowCurr + x - 1];
      const right = gray[rowCurr + x + 1];

      // 4-neighbor discrete Laplacian
      const lap = top + bottom + left + right - 4 * c;
      lapSum += lap;
      lapSqSum += lap * lap;

      // Sobel 3x3 gradient magnitude
      const tl = gray[rowPrev + x - 1];
      const tr = gray[rowPrev + x + 1];
      const bl = gray[rowNext + x - 1];
      const br = gray[rowNext + x + 1];
      const gx = -tl + tr - 2 * left + 2 * right - bl + br;
      const gy = -tl - 2 * top - tr + bl + 2 * bottom + br;
      const mag = Math.sqrt(gx * gx + gy * gy) / 4; // Normalized gradient magnitude

      sobelSum += mag;
      if (mag >= 14) {
        strongEdgeCount += 1;
      }
      interiorCount += 1;
    }
  }

  const lapMean = interiorCount > 0 ? lapSum / interiorCount : 0;
  const laplacianVariance =
    interiorCount > 0 ? Math.max(0, lapSqSum / interiorCount - lapMean * lapMean) : 0;
  const edgeStrength = interiorCount > 0 ? sobelSum / interiorCount : 0;
  const edgeDensity = interiorCount > 0 ? strongEdgeCount / interiorCount : 0;

  // --- Low-light classification with dark-background / dark-object protection ---
  // A scene is truly underexposed / low-light only when:
  // 1. Overall mean luminance is very low AND high percentiles (P90 / P75) are also dim,
  //    meaning there is NO well-lit foreground subject standing out against a dark backdrop.
  // 2. Specifically protect studio/dark-table shots where brightPixelRatio >= 0.08 or
  //    (p90 >= 112 and foregroundSeparation >= 18).
  const hasWellLitSubjectOnDarkBackdrop =
    (p90 >= 112 && (brightPixelRatio >= 0.06 || foregroundSeparation >= 18)) ||
    (p90 >= 135 && edgeStrength >= 4.2);

  const isSeverelyDark =
    meanLuminance < 44 && p90 < 92 && darkPixelRatio > 0.65;
  const isModeratelyLowLight =
    !hasWellLitSubjectOnDarkBackdrop &&
    ((meanLuminance < 56 && p90 < 104 && darkPixelRatio > 0.56) ||
      (meanLuminance < 62 && p75 < 78 && p90 < 98 && darkPixelRatio > 0.62));

  const isLowLight = isSeverelyDark || isModeratelyLowLight;

  // --- Hazy / blurry / washed-out classification ---
  // Distinguish genuinely soft/blurry or foggy/hazy scenes from clean studio photos with
  // simple uniform backgrounds (studio photos still have crisp object borders -> high Laplacian
  // variance or localized strong edges even if global mean edgeStrength is modest).
  const isSeverelyBlurry =
    laplacianVariance < 28 && edgeStrength < 4.5 && edgeDensity < 0.04;
  const isHazyWashedOut =
    dynamicRange < 58 && localContrast < 20 && edgeStrength < 5.2 && laplacianVariance < 60;
  const isModeratelyBlurry =
    laplacianVariance < 42 && edgeStrength < 5.0 && edgeDensity < 0.055 && localContrast < 42;
  // In dark images, gradient magnitudes naturally shrink slightly; require stronger flatness when dark
  const isBlurryEvenConsideringLight = isLowLight
    ? laplacianVariance < 16 && edgeStrength < 3.0 && edgeDensity < 0.025
    : isSeverelyBlurry || isHazyWashedOut || isModeratelyBlurry;

  const isHazy = isBlurryEvenConsideringLight;

  // Extremely uniform/corrupted frame (near-zero variance & near-zero edges)
  const isNearlyBlankFrame =
    dynamicRange < 12 && laplacianVariance < 4 && localContrast < 5 && !isLowLight;

  let status: ImageQualityStatus = "good";
  if (isNearlyBlankFrame) {
    status = "poor";
  } else if (isHazy && isLowLight) {
    status = "hazy_and_low_light";
  } else if (isHazy) {
    status = "hazy";
  } else if (isLowLight) {
    status = "low_light";
  }

  const metrics: ImageQualityMetrics = {
    laplacianVariance: Number(laplacianVariance.toFixed(2)),
    edgeStrength: Number(edgeStrength.toFixed(2)),
    edgeDensity: Number(edgeDensity.toFixed(4)),
    localContrast: Number(localContrast.toFixed(2)),
    dynamicRange: Number(dynamicRange.toFixed(1)),
    meanLuminance: Number(meanLuminance.toFixed(1)),
    p90Luminance: Number(p90.toFixed(1)),
    p75Luminance: Number(p75.toFixed(1)),
    darkPixelRatio: Number(darkPixelRatio.toFixed(3)),
    brightPixelRatio: Number(brightPixelRatio.toFixed(3)),
    foregroundSeparation: Number(foregroundSeparation.toFixed(1)),
    sampledWidth: safeW,
    sampledHeight: safeH,
  };

  if (status === "good") {
    return {
      status,
      statusLabel: "Good Quality",
      statusLabelBn: "ভালো মানের ছবি",
      warningHeadline: null,
      warningHeadlineBn: null,
      warningDetails: null,
      warningDetailsBn: null,
      isHazy: false,
      isLowLight: false,
      needsUserDecision: false,
      metrics,
    };
  }

  if (status === "hazy_and_low_light") {
    return {
      status,
      statusLabel: "Hazy and Low Lighting",
      statusLabelBn: "ঝাপসা ও কম আলো",
      warningHeadline: "WARNING: THIS IMAGE APPEARS HAZY AND HAS LOW LIGHTING.",
      warningHeadlineBn: "সতর্কতা: এই ছবিটি ঝাপসা এবং এতে আলো কম রয়েছে।",
      warningDetails:
        "Both blur/haze and dim lighting can reduce object detection accuracy. Continue Scanning to proceed anyway, or Remove Image to upload a clearer, better-lit photo.",
      warningDetailsBn:
        "ঝাপসা ভাব ও কম আলোর কারণে বস্তু শনাক্তকরণের নির্ভুলতা কমে যেতে পারে। তবুও স্ক্যান চালিয়ে যান অথবা ছবিটি সরিয়ে পরিষ্কার ছবি আপলোড করুন।",
      isHazy: true,
      isLowLight: true,
      needsUserDecision: true,
      metrics,
    };
  }

  if (status === "hazy") {
    return {
      status,
      statusLabel: "Hazy / Blurry",
      statusLabelBn: "ঝাপসা / অস্পষ্ট",
      warningHeadline: "WARNING: THIS IMAGE APPEARS HAZY OR BLURRY.",
      warningHeadlineBn: "সতর্কতা: এই ছবিটি ঝাপসা বা অস্পষ্ট মনে হচ্ছে।",
      warningDetails:
        "Low edge sharpness or washed-out haze may affect material classification accuracy. Continue Scanning to analyse anyway, or Remove Image to choose a sharper photo.",
      warningDetailsBn:
        "কম শার্পনেস বা ঝাপসা ভাবের কারণে উপাদান শনাক্তকরণে প্রভাব পড়তে পারে। স্ক্যান চালিয়ে যান অথবা ছবিটি সরিয়ে স্পষ্ট ছবি দিন।",
      isHazy: true,
      isLowLight: false,
      needsUserDecision: true,
      metrics,
    };
  }

  if (status === "low_light") {
    return {
      status,
      statusLabel: "Low Lighting",
      statusLabelBn: "কম আলো",
      warningHeadline: "WARNING: THIS IMAGE APPEARS TO HAVE LOW LIGHTING.",
      warningHeadlineBn: "সতর্কতা: এই ছবিটিতে আলো অনেক কম মনে হচ্ছে।",
      warningDetails:
        "Underexposed or dimly lit waste items are harder to separate accurately. Continue Scanning to proceed anyway, or Remove Image to retake in brighter light.",
      warningDetailsBn:
        "কম আলোর ছবিতে বর্জ্য বস্তুগুলো সঠিকভাবে আলাদা করা কঠিন হতে পারে। স্ক্যান চালিয়ে যান অথবা ছবিটি সরিয়ে ভালো আলোয় ছবি তুলুন।",
      isHazy: false,
      isLowLight: true,
      needsUserDecision: true,
      metrics,
    };
  }

  return {
    status: "poor",
    statusLabel: "Poor Image Quality",
    statusLabelBn: "নিম্নমানের ছবি",
    warningHeadline: "WARNING: POOR IMAGE QUALITY DETECTED.",
    warningHeadlineBn: "সতর্কতা: ছবিটির মান অত্যন্ত কম শনাক্ত হয়েছে।",
    warningDetails:
      "This image contains minimal visible detail or contrast. Continue Scanning to attempt analysis anyway, or Remove Image to replace it.",
    warningDetailsBn:
      "এই ছবিতে পর্যাপ্ত দৃশ্যমান বৈশিষ্ট্য বা কনট্রাস্ট নেই। তবুও বিশ্লেষণ করতে চালিয়ে যান অথবা ছবিটি সরিয়ে ফেলুন।",
    isHazy: true,
    isLowLight: false,
    needsUserDecision: true,
    metrics,
  };
}

/**
 * Browser helper: loads an image URL/Blob/File onto a lightweight downscaled canvas (<= 256px)
 * and evaluates sharpness, haze, and lighting before AI inference starts.
 */
export async function assessImageQualityFromSource(
  source: string | Blob,
  maxDim = DEFAULT_MAX_ANALYSIS_DIM
): Promise<ImageQualityAssessment> {
  let objectUrlToRevoke: string | null = null;
  try {
    const srcUrl =
      typeof source === "string"
        ? source
        : ((objectUrlToRevoke = URL.createObjectURL(source)), objectUrlToRevoke);

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = "anonymous";
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image for quality check."));
      el.src = srcUrl;
    });

    const natW = img.naturalWidth || img.width || 1;
    const natH = img.naturalHeight || img.height || 1;
    const scale = Math.min(1, maxDim / Math.max(natW, natH));
    const targetW = Math.max(16, Math.round(natW * scale));
    const targetH = Math.max(16, Math.round(natH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("2D canvas unavailable for quality check.");
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);
    const { data } = ctx.getImageData(0, 0, targetW, targetH);
    return analyzeImageQualityFromRgba(data, targetW, targetH);
  } catch {
    // If canvas inspection fails (e.g., CORS restriction on external image), do not falsely block scanning
    return {
      status: "good",
      statusLabel: "Good Quality",
      statusLabelBn: "ভালো মানের ছবি",
      warningHeadline: null,
      warningHeadlineBn: null,
      warningDetails: null,
      warningDetailsBn: null,
      isHazy: false,
      isLowLight: false,
      needsUserDecision: false,
      metrics: {
        laplacianVariance: 100,
        edgeStrength: 15,
        edgeDensity: 0.2,
        localContrast: 45,
        dynamicRange: 180,
        meanLuminance: 128,
        p90Luminance: 200,
        p75Luminance: 160,
        darkPixelRatio: 0.1,
        brightPixelRatio: 0.4,
        foregroundSeparation: 20,
        sampledWidth: 0,
        sampledHeight: 0,
      },
    };
  } finally {
    if (objectUrlToRevoke) {
      URL.revokeObjectURL(objectUrlToRevoke);
    }
  }
}
