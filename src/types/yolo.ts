import type { NormalizedBox, Point2D, WasteCategory } from "./eco";
import type { EWasteDetectionMetadata } from "../utils/ewaste";
import type { ImageQualityAssessment } from "../utils/imageQuality";

/** Raw pixel-space bounding box returned by YOLO: [x1, y1, x2, y2] */
export type YoloBoundingBox = [number, number, number, number];

/** Raw pixel-space segmentation polygon returned by YOLO: [[x, y], ...] */
export type YoloPolygon = Array<[number, number]>;

export interface YoloRawObject {
  id: number;
  detected_object: string;
  confidence: number;
  box: YoloBoundingBox;
  polygon?: YoloPolygon;
}

export interface YoloApiResponse {
  status: string;
  total_objects: number;
  image_width: number;
  image_height: number;
  objects: YoloRawObject[];
}

export type WasteClassificationLabel =
  | "Biodegradable"
  | "Recyclable"
  | "Non-recyclable"
  | "Hazardous"
  | "Electronic waste"
  | "Reusable"
  | "Uncertain"
  | string;

export interface GeminiObjectAnalysis {
  objectId: string;
  detectedObjectName: string;
  refinedTitle: string;
  /** Likely material, or "Material identification uncertain." when ambiguous */
  materialType: string;
  /** Confidence note or explanation of visual cues used to identify material */
  materialDetails: string;
  uncertaintyNote: string;
  /** Disposal stream nature (e.g., Recyclable, Biodegradable, Uncertain) */
  wasteClassification: WasteClassificationLabel;
  /** Canonical EcoSort 8-stream waste category */
  dashboardCategory: WasteCategory;
  isUncertain: boolean;
  disposalInstructions: string;
  preparationSteps: string[];
  canBeRecycled: string;
  howToRecycle: string;
  specialCollectionRequired: boolean;
  specialCollectionNote: string;
  canBeReused: boolean;
  reuseGuidance: string;
  environmentalImpact: string;
  whyDisposalMatters: string;
  howRecyclingHelps: string;
  practicalRecommendations: string[];
  hazardousWarning: string;
}

export type ObjectAnalysisStatus = "pending" | "loading" | "ready" | "error";

export type DetectionSource =
  | "onnx-local"
  | "yolo-dwsg"
  | "yolo-v2"
  | "yolo-ensemble"
  | "yolo-proposal"
  | "gemini"
  | "fused";

export type ObjectClassificationStatus =
  | "confirmed"
  | "local_fallback"
  | "unclassified";

export interface YoloLocalizationProposal {
  proposalId: string;
  /** Normalized bounding box [ymin, xmin, ymax, xmax] in 0..1000 space */
  box2d: NormalizedBox;
  /** Original pixel bounding box [x1, y1, x2, y2] */
  pixelBox: YoloBoundingBox;
  /** Region-localization confidence score (0..1) */
  confidence: number;
  origin: "v2" | "dwsg" | "ensemble";
  /**
   * Optional local ONNX waste class prediction preserved strictly for resilient
   * fallback when Gemini Flash-Lite is unavailable; ignored whenever Flash-Lite succeeds.
   */
  localCategory?: WasteCategory;
  localLabel?: string;
  localClassIndex?: number;
}

export interface YoloDetectedObject {
  objectId: string;
  yoloId: number;
  index: number;
  /** Exact mapped 8-category display name (never raw numeric class IDs) */
  detectedClass: string;
  /** Clean display label for the detected waste item */
  displayLabel: string;
  /** Strict canonical EcoSort 8-category mapping (undefined when unclassified provisional) */
  category?: WasteCategory;
  /** Confirmed AI classification vs unclassified provisional YOLO localization */
  classificationStatus?: ObjectClassificationStatus;
  /** Corroborated YOLO proposal ID when matched */
  yoloProposalId?: string;
  /** Image/batch item identity tag to prevent cross-image contamination */
  sourceImageId?: string;
  /** Source of detection in the hybrid pipeline */
  detectionSource?: DetectionSource;
  /** Concise condition and preparation notes from Gemini Vision */
  conditionNotes?: string;
  /** Detection confidence in 0..1 */
  confidence: number;
  /** True when confidence was explicitly supplied by the AI/CV response */
  hasConfidence?: boolean;
  /** True when confidence is modest (< 0.45) and needs extra care */
  isLowConfidence?: boolean;
  /** Original pixel bounding box [x1, y1, x2, y2] */
  pixelBox: YoloBoundingBox;
  /** Normalized bounding box [ymin, xmin, ymax, xmax] in 0..1000 space */
  box2d: NormalizedBox;
  /** Normalized segmentation polygon [[x, y], ...] in 0..1000 space */
  polygon: Point2D[];
  /** True when backed by a segmentation polygon contour */
  hasSegmentation: boolean;
  /** Canonical category accent color */
  accentColor: string;
  analysisStatus: ObjectAnalysisStatus;
  analysisError?: string;
  analysis: GeminiObjectAnalysis | null;
  /** Optional specialized E-Waste detection metadata (additive to the 8 canonical categories) */
  ewaste?: EWasteDetectionMetadata;
  /** Optional user-submitted category correction persisted locally */
  userCorrectedCategory?: WasteCategory;
  /** Optional user-submitted correction note */
  userCorrectionNote?: string;
}

export type SessionGeminiStatus =
  | "idle"
  | "analyzing"
  | "complete"
  | "partial"
  | "error";

export interface AdvancedReasoningState {
  status: "idle" | "loading" | "ready" | "unavailable";
  modelUsed?: string;
  summary?: string;
  disposalReasoning?: string;
  environmentalContext?: string;
  contaminationTips?: string[];
  unavailableMessage?: string;
}

export interface YoloScanSession {
  id: string;
  scannedAtIso: string;
  scannedAtLabel: string;
  imageLabel: string;
  /** Compact local data-URL thumbnail stored offline in browser storage */
  imageThumbnailDataUrl: string;
  /** Optional local ONNX segmentation mask data URL */
  maskDataUrl?: string;
  /** Structured 2-3 sentence Gemini scene assessment */
  sceneSummary?: string;
  /** Unified object count breakdown across all 8 canonical categories */
  categoryCounts?: Record<WasteCategory, number>;
  /** Local ONNX pixel area coverage percentage across all 8 categories */
  categoryAreaPct?: Record<WasteCategory, number>;
  imageWidth: number;
  imageHeight: number;
  totalObjects: number;
  /** Number of irrelevant background/surface detections filtered out transparently */
  filteredBackgroundCount?: number;
  /** Raw class names filtered out as background/non-waste surroundings */
  filteredBackgroundClasses?: string[];
  /** Preserved image quality warning when user chose "Continue Scanning" on a hazy/low-light image */
  qualityWarning?: ImageQualityAssessment | null;
  objects: YoloDetectedObject[];
  geminiStatus: SessionGeminiStatus;
  geminiError?: string;
  modelUsed?: string;
  /** Independent optional Gemini Hydrogen advanced reasoning state (never required for scan completion) */
  advancedReasoning?: AdvancedReasoningState;
  userCorrectionsCount?: number;
}

export interface ObjectCropPayload {
  objectId: string;
  detectedClass: string;
  confidence: number;
  box2d: NormalizedBox;
  hasSegmentation?: boolean;
  cropBase64?: string;
  cropMimeType?: string;
}
