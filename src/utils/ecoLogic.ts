import { MATERIAL_DATABASE, WASTE_CATEGORIES } from "../data/wasteDatabase";
import type {
  AchievementStatus,
  CategoryDistributionItem,
  ClassificationResult,
  EcoData,
  EcoLevelInfo,
  PredictionCandidate,
  ScanRecord,
  WasteCategory,
  WeeklyActivityPoint,
} from "../types/eco";

export const STORAGE_KEY = "ecosort_data_v3";
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const UNCERTAINTY_CONFIDENCE_THRESHOLD = 0.55;
export const UNCERTAINTY_MARGIN_THRESHOLD = 0.12;

export function getDefaultEcoData(): EcoData {
  return {
    score: 0,
    history: [],
    counts: {},
    lastDailyBonus: null,
  };
}

export function formatDayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export type StorageLoadStatus = "ok" | "empty" | "corrupted" | "unavailable";

function parseEcoDataPayload(raw: string): EcoData {
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid eco data root payload");
  }
  const obj = parsed as Partial<EcoData>;
  const history: ScanRecord[] = Array.isArray(obj.history)
    ? obj.history
        .filter((item): item is ScanRecord => Boolean(item && typeof item.category === "string"))
        .map((item, idx) => ({
          id: typeof item.id === "string" ? item.id : `legacy-${idx}-${item.day || "0"}`,
          itemName:
            typeof item.itemName === "string" && item.itemName.trim()
              ? item.itemName
              : `${item.category} Item`,
          category: coerceCategory(item.category),
          confidence: typeof item.confidence === "number" ? clamp01(item.confidence) : 0.85,
          date: typeof item.date === "string" ? item.date : "",
          day: typeof item.day === "string" ? item.day : formatDayKey(new Date()),
          uncertain: Boolean(item.uncertain),
          pointsEarned: typeof item.pointsEarned === "number" ? item.pointsEarned : 0,
        }))
    : [];

  const counts: Partial<Record<WasteCategory, number>> = {};
  if (obj.counts && typeof obj.counts === "object") {
    for (const cat of WASTE_CATEGORIES) {
      const val = Number((obj.counts as Record<string, unknown>)[cat] ?? 0);
      if (val > 0) counts[cat] = val;
    }
  }

  return {
    score: Math.max(0, Number(obj.score) || 0),
    history: history.slice(0, 100),
    counts,
    lastDailyBonus: typeof obj.lastDailyBonus === "string" ? obj.lastDailyBonus : null,
  };
}

export function loadEcoDataWithStatus(
  storage: Pick<Storage, "getItem"> | null
): {
  data: EcoData;
  status: StorageLoadStatus;
  errorDetail?: string;
} {
  if (!storage) {
    return {
      data: getDefaultEcoData(),
      status: "unavailable",
      errorDetail: "Browser localStorage is unavailable in this environment.",
    };
  }
  let raw: string | null = null;
  try {
    raw = storage.getItem(STORAGE_KEY) ?? storage.getItem("ecosort_data_v2");
  } catch (err) {
    return {
      data: getDefaultEcoData(),
      status: "unavailable",
      errorDetail: err instanceof Error ? err.message : "Failed to access localStorage.",
    };
  }
  if (!raw || !raw.trim()) {
    return { data: getDefaultEcoData(), status: "empty" };
  }
  try {
    return { data: parseEcoDataPayload(raw), status: "ok" };
  } catch (err) {
    return {
      data: getDefaultEcoData(),
      status: "corrupted",
      errorDetail: err instanceof Error ? err.message : "Corrupted eco history JSON.",
    };
  }
}

export function loadEcoData(storage: Pick<Storage, "getItem"> | null): EcoData {
  return loadEcoDataWithStatus(storage).data;
}

export function saveEcoData(
  storage: Pick<Storage, "setItem"> | null,
  data: EcoData
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function coerceCategory(raw: unknown): WasteCategory {
  if (typeof raw !== "string") return "Other";
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === "others" || cleaned === "other") return "Other";
  const matched = WASTE_CATEGORIES.find((c) => c.toLowerCase() === cleaned);
  return matched ?? "Other";
}

export function validateImageFile(file: { type: string; size: number; name?: string }): string | null {
  const hasImageMime = Boolean(file.type && file.type.startsWith("image/"));
  const hasImageExt = Boolean(
    file.name && /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i.test(file.name)
  );
  if (!hasImageMime && !hasImageExt) {
    return "Please upload a valid image file (JPG, PNG, or WEBP).";
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return "Image exceeds the 10 MB limit. Please choose a smaller photo.";
  }
  if (file.size === 0) {
    return "This image file appears to be empty. Please choose another file.";
  }
  return null;
}

export function normalizeClassificationResult(raw: unknown): ClassificationResult {
  const obj = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const category = coerceCategory(obj.category);
  const guide = MATERIAL_DATABASE[category];

  const rawConfidence =
    typeof obj.confidence === "number" ? clamp01(obj.confidence) : 0.72;

  const rawPredictions = Array.isArray(obj.predictions) ? obj.predictions : [];
  const deduped = new Map<WasteCategory, number>();
  for (const item of rawPredictions) {
    if (typeof item !== "object" || item === null) continue;
    const candidate = item as { className?: unknown; probability?: unknown };
    const cls = coerceCategory(candidate.className);
    const prob = clamp01(Number(candidate.probability) || 0);
    if (!deduped.has(cls) || prob > (deduped.get(cls) ?? 0)) {
      deduped.set(cls, prob);
    }
  }
  deduped.set(category, rawConfidence);

  const predictions: PredictionCandidate[] = Array.from(deduped.entries())
    .map(([className, probability]) => ({ className, probability }))
    .sort((a, b) => b.probability - a.probability)
    .slice(0, 3);

  const primary = predictions[0]?.probability ?? rawConfidence;
  const runnerUp = predictions[1]?.probability ?? 0;
  const margin = primary - runnerUp;
  const isUncertain =
    primary < UNCERTAINTY_CONFIDENCE_THRESHOLD ||
    (predictions.length > 1 && margin < UNCERTAINTY_MARGIN_THRESHOLD);

  const steps = Array.isArray(obj.preparationSteps)
    ? obj.preparationSteps
        .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        .slice(0, 5)
    : [];

  return {
    itemName:
      typeof obj.itemName === "string" && obj.itemName.trim()
        ? obj.itemName.trim()
        : `${guide.name} Item`,
    category,
    confidence: primary,
    predictions,
    isUncertain,
    materialDetails:
      typeof obj.materialDetails === "string" && obj.materialDetails.trim()
        ? obj.materialDetails.trim()
        : guide.resinOrSpec,
    binRecommendation:
      typeof obj.binRecommendation === "string" && obj.binRecommendation.trim()
        ? obj.binRecommendation.trim()
        : guide.binLabel,
    preparationSteps: steps.length > 0 ? steps : guide.instructions,
    reuseIdea:
      typeof obj.reuseIdea === "string" && obj.reuseIdea.trim()
        ? obj.reuseIdea.trim()
        : guide.reuseIdea,
    hazardousWarning:
      typeof obj.hazardousWarning === "string" ? obj.hazardousWarning.trim() : "",
  };
}

export function recordClassification(
  prev: EcoData,
  result: Pick<ClassificationResult, "itemName" | "category" | "confidence" | "isUncertain">,
  now: Date = new Date()
): { nextData: EcoData; pointsEarned: number; dailyBonusAwarded: boolean } {
  const today = formatDayKey(now);
  let pointsEarned = 0;
  let dailyBonusAwarded = false;
  let nextLastDailyBonus = prev.lastDailyBonus;

  if (!result.isUncertain && result.category !== "Other") {
    pointsEarned += 10;
    if (prev.lastDailyBonus !== today) {
      pointsEarned += 5;
      dailyBonusAwarded = true;
      nextLastDailyBonus = today;
    }
  }

  const nextCounts: Partial<Record<WasteCategory, number>> = {
    ...prev.counts,
    [result.category]: (prev.counts[result.category] ?? 0) + 1,
  };

  const record: ScanRecord = {
    id: `scan-${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
    itemName: result.itemName,
    category: result.category,
    confidence: clamp01(result.confidence),
    date: now.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }),
    day: today,
    uncertain: result.isUncertain,
    pointsEarned,
  };

  const nextData: EcoData = {
    score: prev.score + pointsEarned,
    counts: nextCounts,
    history: [record, ...prev.history].slice(0, 100),
    lastDailyBonus: nextLastDailyBonus,
  };

  return { nextData, pointsEarned, dailyBonusAwarded };
}

export function recordMultiObjectScan(
  prev: EcoData,
  objects: Array<{
    itemName: string;
    category: WasteCategory;
    confidence: number;
    isUncertain: boolean;
  }>,
  now: Date = new Date()
): { nextData: EcoData; pointsEarned: number; dailyBonusAwarded: boolean } {
  let current = prev;
  let totalPointsEarned = 0;
  let dailyBonusAwarded = false;

  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    const stamp = new Date(now.getTime() + i);
    const step = recordClassification(current, obj, stamp);
    current = step.nextData;
    totalPointsEarned += step.pointsEarned;
    if (step.dailyBonusAwarded) {
      dailyBonusAwarded = true;
    }
  }

  return {
    nextData: current,
    pointsEarned: totalPointsEarned,
    dailyBonusAwarded,
  };
}

export function getEcoLevelInfo(score: number): EcoLevelInfo {
  const safeScore = Math.max(0, Math.floor(score));
  const tiers = [
    { title: "Beginner Eco Hero", min: 0 },
    { title: "Eco Explorer", min: 100 },
    { title: "Green Champion", min: 250 },
    { title: "Circular Steward", min: 400 },
    { title: "Eco Legend", min: 600 },
  ];

  let currentIdx = 0;
  for (let i = 0; i < tiers.length; i++) {
    if (safeScore >= tiers[i].min) {
      currentIdx = i;
    }
  }

  const current = tiers[currentIdx];
  const next = tiers[currentIdx + 1] ?? null;

  if (!next) {
    return {
      title: current.title,
      nextTitle: null,
      currentMin: current.min,
      nextMin: null,
      progressPercent: 100,
      pointsToNext: 0,
    };
  }

  const span = next.min - current.min;
  const gained = safeScore - current.min;
  const progressPercent = Math.min(100, Math.max(0, Math.round((gained / span) * 100)));

  return {
    title: current.title,
    nextTitle: next.title,
    currentMin: current.min,
    nextMin: next.min,
    progressPercent,
    pointsToNext: Math.max(0, next.min - safeScore),
  };
}

export function calculateStreakDays(history: ScanRecord[], now: Date = new Date()): number {
  if (history.length === 0) return 0;
  const activeDays = new Set(history.map((h) => h.day));
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const todayKey = formatDayKey(cursor);
  if (!activeDays.has(todayKey)) {
    cursor.setDate(cursor.getDate() - 1);
    if (!activeDays.has(formatDayKey(cursor))) {
      return 0;
    }
  }

  let streak = 0;
  while (activeDays.has(formatDayKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export function computeCategoryDistribution(data: EcoData): {
  total: number;
  items: CategoryDistributionItem[];
} {
  const total = WASTE_CATEGORIES.reduce(
    (sum, category) => sum + (data.counts[category] ?? 0),
    0
  );

  const items: CategoryDistributionItem[] = WASTE_CATEGORIES.map((category) => {
    const count = data.counts[category] ?? 0;
    const percentage = total > 0 ? Math.round((count / total) * 1000) / 10 : 0;
    return {
      category,
      count,
      percentage,
      color: MATERIAL_DATABASE[category].color,
    };
  });

  return { total, items };
}

export function computeWeeklyActivity(
  history: ScanRecord[],
  now: Date = new Date()
): WeeklyActivityPoint[] {
  const points: WeeklyActivityPoint[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const dayKey = formatDayKey(d);
    const count = history.filter((item) => item.day === dayKey).length;
    points.push({
      dayKey,
      label: d.toLocaleDateString("en-US", { weekday: "short" }),
      fullDate: d.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
      count,
    });
  }
  return points;
}

export function evaluateAchievements(
  data: EcoData,
  now: Date = new Date()
): AchievementStatus[] {
  const totalScans = data.history.length;
  const distinctCategories = WASTE_CATEGORIES.filter(
    (c) => (data.counts[c] ?? 0) > 0
  ).length;
  const streak = calculateStreakDays(data.history, now);
  const plasticCount = data.counts.Plastic ?? 0;
  const paperCardboardCount = (data.counts.Paper ?? 0) + (data.counts.Cardboard ?? 0);
  const organicCount = data.counts.Organic ?? 0;

  const specs = [
    {
      id: "first-scan",
      title: "First Sort",
      description: "Complete your very first AI waste classification.",
      categoryTag: "Milestone",
      progress: totalScans,
      target: 1,
    },
    {
      id: "eco-explorer",
      title: "Eco Explorer",
      description: "Classify 5 items across any waste streams.",
      categoryTag: "Milestone",
      progress: totalScans,
      target: 5,
    },
    {
      id: "variety-sorter",
      title: "Material Polyglot",
      description: "Sort items from at least 4 different material categories.",
      categoryTag: "Diversity",
      progress: distinctCategories,
      target: 4,
    },
    {
      id: "plastic-guardian",
      title: "Plastic Intercept",
      description: "Identify and sort 3 plastic items properly.",
      categoryTag: "Plastic",
      progress: plasticCount,
      target: 3,
    },
    {
      id: "fibre-keeper",
      title: "Fibre Keeper",
      description: "Keep 3 paper or cardboard items clean and sorted.",
      categoryTag: "Paper & Board",
      progress: paperCardboardCount,
      target: 3,
    },
    {
      id: "compost-starter",
      title: "Compost Steward",
      description: "Segregate 3 organic waste items for composting.",
      categoryTag: "Organic",
      progress: organicCount,
      target: 3,
    },
    {
      id: "three-day-streak",
      title: "Consistent Sorter",
      description: "Maintain a 3-day waste-sorting streak.",
      categoryTag: "Habit",
      progress: streak,
      target: 3,
    },
    {
      id: "eco-legend",
      title: "Circular Champion",
      description: "Reach 25 total waste classifications.",
      categoryTag: "Mastery",
      progress: totalScans,
      target: 25,
    },
  ];

  return specs.map((spec) => {
    const clamped = Math.min(spec.progress, spec.target);
    return {
      ...spec,
      unlocked: spec.progress >= spec.target,
      progress: clamped,
      progressPercent: Math.round((clamped / spec.target) * 100),
    };
  });
}
