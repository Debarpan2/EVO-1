export type WasteCategory =
  | "Cardboard"
  | "Metal"
  | "Plastic"
  | "Paper"
  | "Organic"
  | "Glass"
  | "Textile"
  | "Other";

export type Language = "en" | "bn";

export interface PredictionCandidate {
  className: WasteCategory;
  probability: number;
}

export interface ClassificationResult {
  itemName: string;
  category: WasteCategory;
  confidence: number;
  predictions: PredictionCandidate[];
  isUncertain: boolean;
  materialDetails: string;
  binRecommendation: string;
  preparationSteps: string[];
  reuseIdea: string;
  hazardousWarning: string;
}

/** Normalized bounding box [ymin, xmin, ymax, xmax] in 0..1000 image coordinate space */
export type NormalizedBox = [number, number, number, number];

/** Normalized 2D vertex [x, y] in 0..1000 image coordinate space */
export type Point2D = [number, number];

export type ContourSource = "segmentation" | "edge-contour" | "bounding-box";

export interface DetectedWasteObject {
  objectId: string;
  index: number;
  itemName: string;
  category: WasteCategory;
  material: string;
  mixedMaterials: string;
  confidence: number;
  isUncertain: boolean;
  explanation: string;
  binRecommendation: string;
  disposalMethod: string;
  recyclability: string;
  preparationSteps: string[];
  reuseIdea: string;
  hazardousWarning: string;
  box2d: NormalizedBox;
  polygon: Point2D[];
  contourSource: ContourSource;
}

export interface MultiObjectScanResult {
  sceneSummary: string;
  noWasteDetected: boolean;
  objects: DetectedWasteObject[];
  imageWidth: number;
  imageHeight: number;
  edgeOverlayDataUrl?: string;
}

export interface ScanRecord {
  id: string;
  itemName: string;
  category: WasteCategory;
  confidence: number;
  date: string;
  day: string; // YYYY-MM-DD
  uncertain: boolean;
  pointsEarned: number;
}

export interface EcoData {
  score: number;
  history: ScanRecord[];
  counts: Partial<Record<WasteCategory, number>>;
  lastDailyBonus: string | null;
}

export interface EcoLevelInfo {
  title: string;
  nextTitle: string | null;
  currentMin: number;
  nextMin: number | null;
  progressPercent: number;
  pointsToNext: number;
}

export interface AchievementStatus {
  id: string;
  title: string;
  description: string;
  categoryTag: string;
  unlocked: boolean;
  progress: number;
  target: number;
  progressPercent: number;
}

export interface CategoryDistributionItem {
  category: WasteCategory;
  count: number;
  percentage: number;
  color: string;
}

export interface WeeklyActivityPoint {
  dayKey: string;
  label: string;
  fullDate: string;
  count: number;
}

export interface RecyclingPlace {
  title: string;
  uri: string;
  snippet?: string;
}

export interface RecyclingSearchResponse {
  category: WasteCategory;
  locationLabel: string;
  summary: string;
  places: RecyclingPlace[];
  mapsSearchUrl: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "model";
  text: string;
  timestamp: string;
}
