import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  Cloud,
  HelpCircle,
  History,
  Loader2,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useGeminiSession } from "../context/GeminiSessionContext";
import { GeminiKeySwitcher } from "./GeminiKeySwitcher";
import {
  MATERIAL_DATABASE,
  SAMPLE_WASTE_ITEMS,
  TRANSLATIONS,
} from "../data/wasteDatabase";
import {
  fetchHealthManifest,
  getLocalModelStatus,
  preloadYoloLocalizer,
  subscribeLocalModelStatus,
  type LocalModelStatus,
  type YoloLocalizationResult,
} from "../services/yolo";
import {
  diagnoseSupabaseConfig,
  hydrateSupabaseRuntimeConfig,
  loadCloudStorageConsent,
  saveCloudStorageConsent,
  type SupabaseConfigDiagnostic,
  type SupabaseErrorCategory,
} from "../lib/supabase";
import {
  ALLOWED_SCAN_MIME_TYPES,
  createBatchUuid,
  persistScanToSupabase,
} from "../services/supabaseScans";
import type { Language, WasteCategory } from "../types/eco";
import type {
  SessionGeminiStatus,
  YoloDetectedObject,
  YoloScanSession,
} from "../types/yolo";
import { coerceCategory, validateImageFile } from "../utils/ecoLogic";
import {
  compressImageForGemini,
  createEmptyCategoryCounts,
  isConfirmedClassifiedObject,
} from "../utils/hybridFusion";
import { decodeImageOnce, releaseCanvas } from "../utils/imageLoader";
import {
  extractSobelMapFromImage,
  type SobelGradientMap,
} from "../utils/sobelEdgeDetector";
import { getDetectedCategoriesFromSession } from "../utils/recyclingMaps";
import {
  beginBatchTelemetry,
  beginImageTelemetry,
  finishBatchTelemetry,
  finishImageTelemetry,
  recordFileValidationDuration,
} from "../utils/scanTelemetry";
import { playScanSuccessPing } from "../utils/soundEffect";
import { ECO_EASE } from "../utils/motionPresets";
import {
  applyCorrectionToSession,
  buildDetectionSummaryData,
  buildScanReportPayload,
  classifyAiPipelineStatus,
  deleteFeedbackReport,
  formatScanReportText,
  getEffectiveObjectCategory,
  loadFeedbackReports,
  loadScannerExperienceMode,
  saveFeedbackReport,
  saveScannerExperienceMode,
  verifyImageDecodable,
  type PredictionFeedbackReport,
  type PredictionIssueType,
  type ScannerExperienceMode,
} from "../utils/scannerExperience";
import { isSuccessfulScanSession } from "../utils/yoloPipeline";
import { BreadcrumbBar } from "./BreadcrumbBar";
import { CategoryBreakdownPanel } from "./CategoryBreakdownPanel";
import { DetectionSummaryPanel } from "./DetectionSummaryPanel";
import { GeminiAnalysisCard } from "./GeminiAnalysisCard";
import { MultiLayerVisionViewport } from "./MultiLayerVisionViewport";
import { PredictionFeedbackForm } from "./PredictionFeedbackForm";
import { SavedScansPanel } from "./SavedScansPanel";
import { ScanReportPreviewModal } from "./ScanReportPreviewModal";
import { ScanResultActionsBar, type ActionButtonStatus } from "./ScanResultActionsBar";
import { ScannerRecyclingCard } from "./ScannerRecyclingCard";
import { ScannerTechnicalPipelinePanel } from "./ScannerTechnicalPipelinePanel";
import { DetectionResultsSkeleton } from "./SectionSkeletons";
import { SelectedObjectAnalysisPanel } from "./SelectedObjectAnalysisPanel";
import { StructuredErrorCard } from "./StructuredErrorCard";
import type { ToastInput } from "./ToastBanner";
import { InfoTooltip } from "./InfoTooltip";
import {
  classifyScannerError,
  getScannerStageCopy,
  isPipelineStageActive,
  isStalePipelineRun,
  type ScannerPipelineStage,
  type StructuredErrorInfo,
} from "../utils/scannerPipelineState";
import type { ScannerPresentationSnapshot } from "../utils/onboarding";
import type { PresentationScannerAction } from "./GuidedTourOverlay";
import {
  runGroupedBatchWasteScanPipeline,
  runIndependentWasteScanPipeline,
  type UnifiedScanOutcome,
} from "../services/scanPipeline";
import {
  MAX_BATCH_IMAGES,
  computeBatchProgress,
  isBatchItemActive,
  isBatchItemRetryable,
  validateBatchFileSelection,
  validateSingleBatchFile,
  type BatchImageItem,
} from "../utils/batchScanner";
import { BatchUploadPanel } from "./BatchUploadPanel";
import { CombinedBatchReportPanel } from "./CombinedBatchReportPanel";
import { BatchIndividualReportsPanel } from "./BatchIndividualReportsPanel";
import {
  extractValidatedEWasteRecordsFromSession,
  type EWasteRecord,
} from "../utils/ewaste";

interface ScannerSectionProps {
  language: Language;
  isOnline?: boolean;
  savedSessions: YoloScanSession[];
  restoredSessionRequest: { id: number; session: YoloScanSession } | null;
  openHistoryTrayRequest?: { id: number } | null;
  newScanRequest?: { id: number } | null;
  presentationActionRequest?: {
    id: number;
    action: PresentationScannerAction;
  } | null;
  onPresentationSnapshotChange?: (snapshot: ScannerPresentationSnapshot) => void;
  scannerIntroDismissed?: boolean;
  onDismissScannerIntro?: () => void;
  onRestoreScannerIntro?: () => void;
  onActiveScanContextChange?: (ctx: {
    scanLabel: string | null;
    objectLabel: string | null;
    showingHistory: boolean;
  }) => void;
  onNavigateHome?: () => void;
  onSaveScanSession: (session: YoloScanSession) => boolean | void;
  onDeleteScanSession?: (sessionId: string) => void;
  onLogDetectedObjects: (
    objects: Array<{
      itemName: string;
      category: WasteCategory;
      confidence: number;
      isUncertain: boolean;
    }>
  ) => {
    pointsEarned: number;
    dailyBonusAwarded: boolean;
  };
  onDetectedCategoriesChange?: (categories: WasteCategory[]) => void;
  onFindCentersForCategory: (category: WasteCategory) => void;
  onOpenDisposalGuide?: (category: WasteCategory) => void;
  onAskEcoGuideAboutObject: (obj: YoloDetectedObject) => void;
  onRecordEWasteDetections?: (records: EWasteRecord[]) => void;
  onCloudScanSaved?: () => void;
  onNotify?: (notice: ToastInput) => void;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  deactivateHandlerRef?: React.MutableRefObject<(() => void) | null>;
}

interface ActiveImageSource {
  blob: Blob;
  filename: string;
  label: string;
  fingerprint: string;
}

const EMPTY_AREA_PCT: Record<WasteCategory, number> = {
  Cardboard: 0,
  Metal: 0,
  Plastic: 0,
  Paper: 0,
  Organic: 0,
  Glass: 0,
  Textile: 0,
  Other: 0,
};

function createSessionId(): string {
  return `scan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function resolveMimeAndExtensionForUrl(
  rawBlobType: string,
  headerContentType: string | null,
  urlOrFilename: string
): { mimeType: string; ext: "jpg" | "png" | "webp" } {
  const candidates = [rawBlobType, headerContentType ?? ""]
    .map((v) => v.split(";")[0].trim().toLowerCase())
    .filter(Boolean);

  for (const cand of candidates) {
    if (cand === "image/jpg" || cand === "image/jpeg") {
      return { mimeType: "image/jpeg", ext: "jpg" };
    }
    if (cand === "image/png") {
      return { mimeType: "image/png", ext: "png" };
    }
    if (cand === "image/webp") {
      return { mimeType: "image/webp", ext: "webp" };
    }
    if (ALLOWED_SCAN_MIME_TYPES.has(cand)) {
      return { mimeType: cand, ext: "jpg" };
    }
  }

  const lower = urlOrFilename.toLowerCase();
  if (/\.png(\?|$)/i.test(lower)) return { mimeType: "image/png", ext: "png" };
  if (/\.webp(\?|$)/i.test(lower)) return { mimeType: "image/webp", ext: "webp" };
  return { mimeType: "image/jpeg", ext: "jpg" };
}

async function fetchImageBlobWithMime(
  imageUrl: string,
  fallbackFilename: string,
  signal?: AbortSignal
): Promise<
  | { ok: true; blob: Blob; filename: string }
  | { ok: false; error: string }
> {
  try {
    const response = await fetch(imageUrl, { signal });
    if (!response.ok) {
      return {
        ok: false,
        error: `Failed to load image file "${fallbackFilename}" (HTTP ${response.status}).`,
      };
    }
    const rawBlob = await response.blob();
    if (!rawBlob || rawBlob.size <= 0) {
      return {
        ok: false,
        error: `Image file "${fallbackFilename}" returned an empty payload (0 bytes).`,
      };
    }
    const { mimeType, ext } = resolveMimeAndExtensionForUrl(
      rawBlob.type || "",
      response.headers.get("content-type"),
      imageUrl || fallbackFilename
    );
    const normalizedBlob =
      rawBlob.type === mimeType
        ? rawBlob
        : new Blob([rawBlob], { type: mimeType });
    const baseName = (fallbackFilename || "waste-sample")
      .replace(/\.[^.]+$/, "")
      .trim() || "waste-sample";
    return {
      ok: true,
      blob: normalizedBlob,
      filename: `${baseName}.${ext}`,
    };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Could not fetch image "${fallbackFilename}": ${err.message}`
          : `Could not fetch image "${fallbackFilename}".`,
    };
  }
}

function countObjectsByCategory(
  objects: YoloDetectedObject[]
): Record<WasteCategory, number> {
  const counts = createEmptyCategoryCounts();
  for (const obj of objects) {
    if (!isConfirmedClassifiedObject(obj)) continue;
    const cat: WasteCategory =
      obj.userCorrectedCategory ??
      obj.category ??
      obj.analysis?.dashboardCategory ??
      coerceCategory(obj.detectedClass);
    counts[cat] += 1;
  }
  return counts;
}

export const ScannerSection = memo(function ScannerSection({
  language,
  isOnline = true,
  savedSessions,
  restoredSessionRequest,
  openHistoryTrayRequest,
  newScanRequest,
  presentationActionRequest,
  onPresentationSnapshotChange,
  scannerIntroDismissed = false,
  onDismissScannerIntro,
  onRestoreScannerIntro,
  onActiveScanContextChange,
  onNavigateHome,
  onSaveScanSession,
  onDeleteScanSession,
  onLogDetectedObjects,
  onDetectedCategoriesChange,
  onFindCentersForCategory,
  onOpenDisposalGuide,
  onAskEcoGuideAboutObject,
  onRecordEWasteDetections,
  onCloudScanSaved,
  onNotify,
  fileInputRef,
  deactivateHandlerRef,
}: ScannerSectionProps) {
  const t = TRANSLATIONS[language];
  const isBn = language === "bn";

  const [isLoadingSample, setIsLoadingSample] = useState(false);
  const [isPreparingUpload, setIsPreparingUpload] = useState(false);
  const [loadingSampleId, setLoadingSampleId] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [imageSource, setImageSource] = useState<ActiveImageSource | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);
  const [inputErrorInfo, setInputErrorInfo] = useState<StructuredErrorInfo | null>(null);
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);

  // Layer A (Off-Main-Thread YOLO Localization Worker) state
  const [localModelStatus, setLocalModelStatus] = useState<LocalModelStatus>(
    () => getLocalModelStatus().status
  );
  const [localModelError, setLocalModelError] = useState<string | null>(
    () => getLocalModelStatus().error
  );
  const [onnxStatus, setOnnxStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [yoloResult, setYoloResult] = useState<YoloLocalizationResult | null>(null);
  const [onnxError, setOnnxError] = useState<string | null>(null);

  // Layer B (Worker Sobel Edge Detection) state
  const [sobelMap, setSobelMap] = useState<SobelGradientMap | null>(null);

  // Layer C + Gemini Vision Fusion state
  const [pipelineStage, setPipelineStage] = useState<ScannerPipelineStage>("idle");
  const [activeSession, setActiveSession] = useState<YoloScanSession | null>(null);
  const [geminiStatus, setGeminiStatus] = useState<SessionGeminiStatus>("idle");
  const [geminiError, setGeminiError] = useState<string | null>(null);
  const [geminiErrorMeta, setGeminiErrorMeta] = useState<{
    httpStatus?: number;
    code?: string;
  } | null>(null);
  const [storageError, setStorageError] = useState<StructuredErrorInfo | null>(null);
  const [actionError, setActionError] = useState<StructuredErrorInfo | null>(null);
  const [sceneSummary, setSceneSummary] = useState<string | null>(null);
  const [isRestoredHistoryView, setIsRestoredHistoryView] = useState(false);
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const [hoveredObjectId, setHoveredObjectId] = useState<string | null>(null);
  const [activeCategoryFilter, setActiveCategoryFilter] = useState<WasteCategory | null>(null);
  const [earnedPoints, setEarnedPoints] = useState(0);
  const [dailyBonus, setDailyBonus] = useState(false);
  const [showHistoryTray, setShowHistoryTray] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [saveStatus, setSaveStatus] = useState<ActionButtonStatus>("idle");
  const [exportJsonStatus, setExportJsonStatus] = useState<ActionButtonStatus>("idle");
  const [exportTxtStatus, setExportTxtStatus] = useState<ActionButtonStatus>("idle");
  const [copyStatus, setCopyStatus] = useState<ActionButtonStatus>("idle");

  // Normal ("beginner") vs Advanced ("advanced") workspace mode — switching never resets active scan or results
  const [experienceMode, setExperienceMode] = useState<ScannerExperienceMode>(() =>
    loadScannerExperienceMode(typeof window !== "undefined" ? window.localStorage : null)
  );
  const [technicalExpanded, setTechnicalExpanded] = useState<boolean>(() =>
    loadScannerExperienceMode(typeof window !== "undefined" ? window.localStorage : null) ===
    "advanced"
  );
  const [showInputTips, setShowInputTips] = useState(false);
  const [samplesExpanded, setSamplesExpanded] = useState(true);

  const handleChangeExperienceMode = useCallback((nextMode: ScannerExperienceMode) => {
    const persisted = saveScannerExperienceMode(
      typeof window !== "undefined" ? window.localStorage : null,
      nextMode
    );
    setExperienceMode(persisted);
    setTechnicalExpanded(persisted === "advanced");
  }, []);

  // Prediction correction feedback state (persisted locally)
  const [feedbackReports, setFeedbackReports] = useState<PredictionFeedbackReport[]>(() =>
    loadFeedbackReports(typeof window !== "undefined" ? window.localStorage : null)
  );
  const [feedbackModalOpen, setFeedbackModalOpen] = useState(false);
  const [feedbackTargetObjectId, setFeedbackTargetObjectId] = useState<string | null>(null);
  const [reportPreviewOpen, setReportPreviewOpen] = useState(false);
  const [expandObjectSectionsSignal, setExpandObjectSectionsSignal] = useState(0);

  // Independent Visual Layer Toggles & Sliders
  const [showOverlays, setShowOverlays] = useState(true);
  const [showEdges, setShowEdges] = useState(true);
  const [showBoxes, setShowBoxes] = useState(true);
  const [edgeThreshold, setEdgeThreshold] = useState(42);
  const [soundMuted, setSoundMuted] = useState(false);

  const detectedCategories = useMemo(
    () => getDetectedCategoriesFromSession(activeSession),
    [activeSession]
  );

  useEffect(() => {
    onDetectedCategoriesChange?.(detectedCategories);
  }, [detectedCategories, onDetectedCategoriesChange]);

  const [statusMessage, setStatusMessage] = useState(
    "Upload a waste photo, use your camera, or choose a sample image to begin scanning."
  );

  // Camera & async lifecycle refs
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const runCounterRef = useRef<number>(0);
  const yoloResultRef = useRef<YoloLocalizationResult | null>(null);
  const sobelMapRef = useRef<SobelGradientMap | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const imageSourceRef = useRef<ActiveImageSource | null>(null);
  const soundMutedRef = useRef<boolean>(soundMuted);
  const loggedSessionIdsRef = useRef<Set<string>>(new Set());
  const lastRestoredReqIdRef = useRef<number>(0);
  const lastHistoryReqIdRef = useRef<number>(0);
  const lastNewScanReqIdRef = useRef<number>(0);
  const lastPresentationReqIdRef = useRef<number>(0);
  const analysisPanelRef = useRef<HTMLDivElement | null>(null);
  const dragDepthRef = useRef<number>(0);
  const chooseImageBtnRef = useRef<HTMLButtonElement | null>(null);
  const onNotifyRef = useRef(onNotify);
  const onCloudScanSavedRef = useRef(onCloudScanSaved);
  onCloudScanSavedRef.current = onCloudScanSaved;
  const onRecordEWasteDetectionsRef = useRef(onRecordEWasteDetections);
  onRecordEWasteDetectionsRef.current = onRecordEWasteDetections;
  const resetScannerRef = useRef<() => void>(() => {});
  const isOnlineRef = useRef(isOnline);
  const languageRef = useRef(language);
  const activeSessionRef = useRef<YoloScanSession | null>(activeSession);

  // Explicit user consent for saving scanned photographs to private Supabase storage
  const [supabaseDiagnostic, setSupabaseDiagnostic] = useState<SupabaseConfigDiagnostic>(() =>
    diagnoseSupabaseConfig()
  );
  const supabaseConfigured = supabaseDiagnostic.ok;
  const [cloudStorageConsent, setCloudStorageConsent] = useState<boolean>(() =>
    loadCloudStorageConsent(typeof window !== "undefined" ? window.localStorage : null)
  );
  const cloudStorageConsentRef = useRef<boolean>(cloudStorageConsent);
  cloudStorageConsentRef.current = cloudStorageConsent;
  const cloudUploadedSessionIdsRef = useRef<Set<string>>(new Set());
  const [cloudScanRecordIdBySessionId, setCloudScanRecordIdBySessionId] = useState<
    Record<string, string>
  >({});
  const sessionOriginalBlobByIdRef = useRef<Map<string, { blob: Blob; filename: string }>>(
    new Map()
  );
  const batchUploadGroupIdRef = useRef<string>(createBatchUuid());
  const batchBlobPromisesRef = useRef<
    Map<string, Promise<{ ok: true; blob: Blob; filename: string } | { ok: false; error: string }>>
  >(new Map());
  const batchBlobErrorsRef = useRef<Map<string, string>>(new Map());
  const cloudSyncCountersRef = useRef<{
    runToken: number;
    inFlight: number;
    saved: number;
    failed: number;
    lastErrorReason?: SupabaseErrorCategory;
    lastErrorDetail?: string;
    lastErrorHint?: string;
  }>({ runToken: 0, inFlight: 0, saved: 0, failed: 0 });
  const [cloudSyncStatus, setCloudSyncStatus] = useState<{
    state: "idle" | "uploading" | "saved" | "skipped" | "error";
    reason?: SupabaseErrorCategory;
    detail?: string;
    hint?: string;
    savedCount?: number;
    failedCount?: number;
    inFlightCount?: number;
  }>({ state: "idle" });

  const handleToggleCloudConsent = useCallback((nextValue: boolean) => {
    setCloudStorageConsent(nextValue);
    saveCloudStorageConsent(
      typeof window !== "undefined" ? window.localStorage : null,
      nextValue
    );
    if (nextValue) {
      setCloudSyncStatus((prev) => (prev.state === "skipped" ? { state: "idle" } : prev));
    }
  }, []);

  // 6-Image Batch Scanning State (extends Multi-Object Scanner seamlessly)
  const [batchItems, setBatchItems] = useState<BatchImageItem[]>([]);
  const [batchValidationMessage, setBatchValidationMessage] = useState<string | null>(null);
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const [focusedBatchImageId, setFocusedBatchImageId] = useState<string | null>(null);

  const batchItemsRef = useRef<BatchImageItem[]>(batchItems);
  const batchRunIdRef = useRef<number>(0);
  const batchAbortRef = useRef<AbortController | null>(null);
  // Synchronous submission & upload locks eliminate race conditions and stale closures
  const isSubmittingScanRef = useRef<boolean>(false);
  const isPreparingUploadRef = useRef<boolean>(false);
  const isLoadingSampleRef = useRef<boolean>(false);

  batchItemsRef.current = batchItems;

  yoloResultRef.current = yoloResult;
  sobelMapRef.current = sobelMap;
  previewUrlRef.current = previewUrl;
  imageSourceRef.current = imageSource;
  soundMutedRef.current = soundMuted;
  onNotifyRef.current = onNotify;
  isOnlineRef.current = isOnline;
  languageRef.current = language;
  activeSessionRef.current = activeSession;
  isPreparingUploadRef.current = isPreparingUpload;
  isLoadingSampleRef.current = isLoadingSample;

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
    setCameraError(null);
  }, []);

  const cancelInFlight = useCallback(() => {
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
  }, []);

  const geminiSession = useGeminiSession();
  const ensureGeminiPreflight = geminiSession.ensurePreflight;
  const acquireGeminiBatchLock = geminiSession.acquireBatchLock;

  // Automatically check and lock a usable Gemini API credential ONCE when Scanner opens
  useEffect(() => {
    if (isOnline) {
      void ensureGeminiPreflight();
    }
  }, [isOnline, ensureGeminiPreflight]);

  // Automatically warm up off-main-thread YOLO worker & inspect /api/health configuration on startup
  useEffect(() => {
    const unsubscribe = subscribeLocalModelStatus((status, err) => {
      setLocalModelStatus(status);
      setLocalModelError(err);
    });
    void preloadYoloLocalizer().catch(() => {
      // Error surfaced cleanly via localModelStatus
    });

    let cancelled = false;
    void hydrateSupabaseRuntimeConfig().then(() => {
      if (!cancelled) {
        setSupabaseDiagnostic(diagnoseSupabaseConfig());
      }
    });

    void fetchHealthManifest().then((data) => {
      if (!cancelled && data && typeof data.aiConfigured === "boolean") {
        setAiConfigured(data.aiConfigured);
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!deactivateHandlerRef) return;
    deactivateHandlerRef.current = () => {
      if (streamRef.current) {
        stopCamera();
      }
    };
    return () => {
      if (deactivateHandlerRef.current) {
        deactivateHandlerRef.current = null;
      }
    };
  }, [deactivateHandlerRef, stopCamera]);

  const isMountedRef = useRef<boolean>(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      runCounterRef.current += 1;
      batchRunIdRef.current += 1;
      cancelInFlight();
      if (batchAbortRef.current) {
        batchAbortRef.current.abort();
        batchAbortRef.current = null;
      }
      stopCamera();
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
      for (const item of batchItemsRef.current) {
        if (item.isObjectUrl) {
          URL.revokeObjectURL(item.previewUrl);
        }
      }
      sessionOriginalBlobByIdRef.current.clear();
      batchBlobPromisesRef.current.clear();
      batchBlobErrorsRef.current.clear();
    };
  }, [cancelInFlight, stopCamera]);

  const commitSuccessfulSession = useCallback(
    (
      session: YoloScanSession,
      batchId?: string,
      cloudUploadSource?: {
        blob?: Blob;
        filename: string;
        cloudBatchId?: string;
        blobError?: string;
        scannerMode?: "single" | "batch";
      }
    ): { pointsEarned: number; dailyBonusAwarded: boolean; saved: boolean } => {
      if (!isSuccessfulScanSession(session)) {
        if (cloudStorageConsentRef.current) {
          setCloudSyncStatus({
            state: "skipped",
            reason: "unsuccessful_scan",
            detail:
              languageRef.current === "bn"
                ? "ক্লাউড আপলোড এড়িয়ে যাওয়া হয়েছে: কেবল সফল শনাক্তকরণসহ স্ক্যানই সংরক্ষিত হয়।"
                : "Cloud upload skipped: Only completed scans with detected waste objects are uploaded.",
          });
        }
        return { pointsEarned: 0, dailyBonusAwarded: false, saved: true };
      }
      const saveOutcome = onSaveScanSession(session);
      const saved = saveOutcome !== false;
      if (!saved) {
        const storageErr = classifyScannerError(
          { code: "STORAGE_WRITE_FAILED" },
          languageRef.current,
          !isOnlineRef.current
        );
        setStorageError(storageErr);
        onNotifyRef.current?.({
          type: "warning",
          title: storageErr.whatHappened,
          message: storageErr.whatToDoNext,
        });
      } else {
        setStorageError(null);
      }

      // Post-detection E-Waste routing strictly AFTER completed YOLO + Gemini detection
      const validatedEWaste = extractValidatedEWasteRecordsFromSession(session, batchId);
      if (validatedEWaste.length > 0) {
        onRecordEWasteDetectionsRef.current?.(validatedEWaste);
      }

      // Preserve bounded LRU cache (max 10) of original blobs so user can archive & submit AI feedback without unbounded RAM growth
      if (cloudUploadSource?.blob && cloudUploadSource.blob.size > 0) {
        const blobMap = sessionOriginalBlobByIdRef.current;
        blobMap.delete(session.id);
        blobMap.set(session.id, {
          blob: cloudUploadSource.blob,
          filename: cloudUploadSource.filename || "waste-scan.jpg",
        });
        while (blobMap.size > 10) {
          const oldestKey = blobMap.keys().next().value;
          if (oldestKey === undefined) break;
          blobMap.delete(oldestKey);
        }
      }

      // Non-blocking post-detection Supabase upload (never silently skipped; preserves local report)
      const isBnNow = languageRef.current === "bn";
      if (!cloudStorageConsentRef.current) {
        setCloudSyncStatus({
          state: "skipped",
          reason: "consent_disabled",
          detail: isBnNow
            ? "ক্লাউড আপলোড এড়িয়ে যাওয়া হয়েছে: ছবি সংরক্ষণের সম্মতি চালু নেই।"
            : "Cloud upload skipped: Photo storage consent is not enabled. Check the consent box above to archive scans.",
        });
      } else if (!cloudUploadSource?.blob || cloudUploadSource.blob.size === 0) {
        const missingMsg =
          cloudUploadSource?.blobError ||
          "Cloud upload failed: Missing image Blob payload for this scan.";
        cloudSyncCountersRef.current.failed += 1;
        cloudSyncCountersRef.current.lastErrorReason = "missing_blob";
        cloudSyncCountersRef.current.lastErrorDetail = missingMsg;
        setCloudSyncStatus({
          state: "error",
          reason: "missing_blob",
          detail: missingMsg,
          savedCount: cloudSyncCountersRef.current.saved,
          failedCount: cloudSyncCountersRef.current.failed,
          inFlightCount: cloudSyncCountersRef.current.inFlight,
        });
        onNotifyRef.current?.({
          type: "warning",
          title: isBnNow
            ? "ক্লাউড আপলোড এড়িয়ে যাওয়া হয়েছে (লোকাল ফলাফল নিরাপদ)"
            : "Cloud upload failed (local results kept)",
          message: missingMsg,
        });
      } else if (!cloudUploadedSessionIdsRef.current.has(session.id)) {
        cloudUploadedSessionIdsRef.current.add(session.id);
        const resolvedCloudBatchId = cloudUploadSource.cloudBatchId || createBatchUuid();
        const uploadBlob = cloudUploadSource.blob;
        const uploadFilename = cloudUploadSource.filename || "waste-scan.jpg";
        const activeToken = cloudSyncCountersRef.current.runToken;

        cloudSyncCountersRef.current.inFlight += 1;
        setCloudSyncStatus({
          state: "uploading",
          savedCount: cloudSyncCountersRef.current.saved,
          failedCount: cloudSyncCountersRef.current.failed,
          inFlightCount: cloudSyncCountersRef.current.inFlight,
        });

        void (async () => {
          const cloudOutcome = await persistScanToSupabase({
            session,
            blob: uploadBlob,
            filename: uploadFilename,
            batchId: resolvedCloudBatchId,
            scannerMode: cloudUploadSource.scannerMode ?? "single",
          });

          const counters = cloudSyncCountersRef.current;
          if (counters.runToken === activeToken) {
            counters.inFlight = Math.max(0, counters.inFlight - 1);
          }

          if (cloudOutcome.ok) {
            if (cloudOutcome.record?.id) {
              setCloudScanRecordIdBySessionId((prev) => ({
                ...prev,
                [session.id]: cloudOutcome.record.id,
              }));
            }
            if (counters.runToken === activeToken) {
              counters.saved += 1;
            }
            onCloudScanSavedRef.current?.();
            if (counters.runToken !== activeToken) return;

            if (counters.failed > 0) {
              setCloudSyncStatus({
                state: counters.inFlight > 0 ? "uploading" : "error",
                reason: counters.lastErrorReason,
                detail: counters.lastErrorDetail,
                hint: counters.lastErrorHint,
                savedCount: counters.saved,
                failedCount: counters.failed,
                inFlightCount: counters.inFlight,
              });
            } else {
              setCloudSyncStatus({
                state: counters.inFlight > 0 ? "uploading" : "saved",
                detail: cloudOutcome.usedResumableUpload ? "resumable" : "standard",
                savedCount: counters.saved,
                failedCount: 0,
                inFlightCount: counters.inFlight,
              });
            }
          } else if (cloudOutcome.skipped) {
            if (counters.runToken !== activeToken) return;
            setCloudSyncStatus({
              state: counters.inFlight > 0 ? "uploading" : "skipped",
              reason: cloudOutcome.reason,
              detail: cloudOutcome.message,
              savedCount: counters.saved,
              failedCount: counters.failed,
              inFlightCount: counters.inFlight,
            });
          } else {
            const fullDetail = cloudOutcome.cleanedUpStorage
              ? `${cloudOutcome.message} Orphaned uploads were removed safely.`
              : cloudOutcome.cleanupError
                ? `${cloudOutcome.message} (Storage cleanup error: ${cloudOutcome.cleanupError})`
                : cloudOutcome.message;

            if (counters.runToken === activeToken) {
              counters.failed += 1;
              counters.lastErrorReason = cloudOutcome.reason;
              counters.lastErrorDetail = fullDetail;
              counters.lastErrorHint = cloudOutcome.errorDetails?.hint;
              setCloudSyncStatus({
                state: "error",
                reason: cloudOutcome.reason,
                detail: fullDetail,
                hint: cloudOutcome.errorDetails?.hint,
                savedCount: counters.saved,
                failedCount: counters.failed,
                inFlightCount: counters.inFlight,
              });
            }
            onNotifyRef.current?.({
              type: "warning",
              title: isBnNow
                ? "ক্লাউড সংরক্ষণ ব্যর্থ (লোকাল ফলাফল নিরাপদ)"
                : "Cloud save failed (local results kept)",
              message: fullDetail,
            });
          }
        })();
      }

      if (!loggedSessionIdsRef.current.has(session.id)) {
        const analyzedObjects = session.objects.filter(
          (o) => o.analysisStatus === "ready" && o.analysis !== null
        );
        if (analyzedObjects.length > 0) {
          loggedSessionIdsRef.current.add(session.id);
          const logPayload = analyzedObjects.map((o) => ({
            itemName: o.analysis?.refinedTitle || o.displayLabel,
            category:
              o.category ??
              o.analysis?.dashboardCategory ??
              coerceCategory(o.detectedClass),
            confidence: o.confidence,
            isUncertain: o.analysis?.isUncertain ?? o.confidence < 0.45,
          }));
          const reward = onLogDetectedObjects(logPayload);
          setEarnedPoints(reward.pointsEarned);
          setDailyBonus(reward.dailyBonusAwarded);
          return { ...reward, saved };
        }
      }
      return { pointsEarned: 0, dailyBonusAwarded: false, saved };
    },
    [onLogDetectedObjects, onSaveScanSession]
  );

  /**
   * Executes EVO AI's Phase 3 single-image pipeline:
   * - Off-main-thread YOLO localization (`yoloWorker.ts`, conf=0.25, NMS IoU=0.45)
   * - Non-blocking Sobel edge worker (`sobelWorker.ts`)
   * - Authoritative Gemini Vision detection & 8-category classification with 15s deadline
   * - Honest separation of completed, partially completed (unclassified), and failed outcomes
   */
  const executeFullScanPipeline = useCallback(
    async (
      url: string,
      source: ActiveImageSource,
      options?: { reuseLocalCv?: boolean }
    ) => {
      cancelInFlight();
      isSubmittingScanRef.current = true;
      const runId = ++runCounterRef.current;
      const controller = new AbortController();
      activeAbortRef.current = controller;
      const currentLang = languageRef.current;

      setInputError(null);
      setInputErrorInfo(null);
      setStorageError(null);
      setActionError(null);
      setIsRestoredHistoryView(false);
      setActiveCategoryFilter(null);
      setGeminiError(null);
      setGeminiErrorMeta(null);
      cloudSyncCountersRef.current = {
        runToken: cloudSyncCountersRef.current.runToken + 1,
        inFlight: 0,
        saved: 0,
        failed: 0,
      };
      setCloudSyncStatus({ state: "idle" });

      const priorSession = activeSessionRef.current;
      const hasPriorReanalyzeObjects =
        Boolean(options?.reuseLocalCv) &&
        Boolean(
          priorSession &&
            priorSession.objects.some((obj) => isConfirmedClassifiedObject(obj))
        );

      if (!options?.reuseLocalCv) {
        setYoloResult(null);
        setSobelMap(null);
        setActiveSession(null);
        setSceneSummary(null);
        setSelectedObjectId(null);
      }

      setOnnxStatus("loading");
      setOnnxError(null);
      setGeminiStatus("analyzing");
      setPipelineStage("preparing_image");
      setStatusMessage(getScannerStageCopy("preparing_image", currentLang).label);

      const singleTelemetry = beginImageTelemetry(source.fingerprint, source.label);
      beginBatchTelemetry(`single-${runId}`, "single", 1);

      try {
        const result = await runIndependentWasteScanPipeline({
          imageUrl: url,
          label: source.label,
          sourceImageId: source.fingerprint,
          language: languageRef.current,
          isOnline: isOnlineRef.current,
          signal: controller.signal,
          isCancelled: () =>
            isStalePipelineRun(runCounterRef.current, runId, controller.signal.aborted),
          reuseYoloResult: options?.reuseLocalCv ? yoloResultRef.current : null,
          reuseSobelMap: options?.reuseLocalCv ? sobelMapRef.current : null,
          telemetry: singleTelemetry,
          onStageChange: (stageLabel) => {
            if (isStalePipelineRun(runCounterRef.current, runId, controller.signal.aborted)) {
              return;
            }
            setStatusMessage(stageLabel);
            if (stageLabel.toLowerCase().includes("gemini")) {
              setPipelineStage("running_gemini");
            } else if (stageLabel.toLowerCase().includes("fus")) {
              setPipelineStage("combining_results");
            } else {
              setPipelineStage("running_local_cv");
            }
          },
        });

        if (isStalePipelineRun(runCounterRef.current, runId, controller.signal.aborted)) {
          return;
        }

        if (result.sobelMap) {
          setSobelMap(result.sobelMap);
        }
        if (result.yoloResult) {
          setYoloResult(result.yoloResult);
          setOnnxStatus("ready");
        } else {
          setOnnxStatus("idle");
        }

        if (result.scanOutcome === "completed") {
          setActiveSession(result.session);
          setSceneSummary(result.session.sceneSummary ?? null);
          setGeminiStatus("complete");
          setGeminiError(null);
          setGeminiErrorMeta(null);
          setSelectedObjectId(result.session.objects[0]?.objectId ?? null);

          const reward = commitSuccessfulSession(result.session, undefined, {
            blob: source.blob,
            filename: source.filename,
            cloudBatchId: createBatchUuid(),
            scannerMode: "single",
          });

          setPipelineStage("completed");
          playScanSuccessPing(soundMutedRef.current);
          finishImageTelemetry(singleTelemetry, true, result.session.totalObjects);

          const countText =
            languageRef.current === "bn"
              ? `${result.session.objects.length}টি বর্জ্য বস্তু`
              : `${result.session.objects.length} waste ${
                  result.session.objects.length === 1 ? "object" : "objects"
                }`;
          setStatusMessage(
            languageRef.current === "bn"
              ? `স্ক্যান সম্পন্ন: ${countText} ৮টি শ্রেণিতে সমন্বিত হয়েছে।`
              : `Scan complete: ${countText} classified across EVO's 8 categories.`
          );
          onNotifyRef.current?.({
            type: "success",
            title:
              languageRef.current === "bn"
                ? `${countText} শনাক্ত হয়েছে`
                : `Detected ${countText}`,
            message:
              reward.pointsEarned > 0
                ? languageRef.current === "bn"
                  ? `+${reward.pointsEarned} ইকোপয়েন্ট অর্জিত হয়েছে।`
                  : `+${reward.pointsEarned} EcoPoints earned${
                      reward.dailyBonusAwarded ? " (includes +5 daily bonus)" : ""
                    }.`
                : languageRef.current === "bn"
                  ? "নিচে বস্তুর বিবরণ ও করণীয় নির্দেশিকা দেখুন।"
                  : "Review object breakdown and preparation guidance below.",
          });
          return;
        }

        // Honest partial or failed outcome — NEVER commit provisional boxes as confirmed scans
        finishImageTelemetry(singleTelemetry, false, 0);
        const msg =
          result.geminiError || "AI service temporarily unavailable.";
        const classified = classifyScannerError(
          {
            code: result.geminiErrorCode ?? undefined,
            httpStatus: result.geminiHttpStatus,
            rawMessage: msg,
          },
          languageRef.current,
          !isOnlineRef.current
        );

        setGeminiErrorMeta({
          httpStatus: result.geminiHttpStatus,
          code: result.geminiErrorCode ?? classified.code,
        });
        setPipelineStage("error");
        setGeminiStatus("error");
        setGeminiError(msg);

        if (hasPriorReanalyzeObjects && priorSession) {
          setActiveSession({
            ...priorSession,
            geminiStatus: "error",
            geminiError: msg,
          });
        } else {
          setActiveSession(result.session);
          setSelectedObjectId(result.session.objects[0]?.objectId ?? null);
          setSceneSummary(null);
        }

        setStatusMessage(msg);
        if (cloudStorageConsentRef.current) {
          setCloudSyncStatus({
            state: "skipped",
            reason: "unsuccessful_scan",
            detail:
              languageRef.current === "bn"
                ? "ক্লাউড আপলোড এড়িয়ে যাওয়া হয়েছে: এআই শ্রেণিবিন্যাস সম্পন্ন না হওয়ায় ছবি সংরক্ষণ করা হয়নি।"
                : "Cloud upload skipped: Photo was not uploaded because AI classification did not complete.",
          });
        }

        onNotifyRef.current?.({
          type: result.scanOutcome === "partial" ? "warning" : "error",
          title:
            result.scanOutcome === "partial"
              ? languageRef.current === "bn"
                ? "আংশিক সম্পন্ন · এআই শ্রেণিবিন্যাস ব্যর্থ"
                : "Partially completed · AI classification failed"
              : languageRef.current === "bn"
                ? "স্ক্যান ব্যর্থ হয়েছে"
                : "Scan failed",
          message: msg,
        });
      } catch (err) {
        finishImageTelemetry(singleTelemetry, false, 0);
        if (
          (err instanceof DOMException && err.name === "AbortError") ||
          isStalePipelineRun(runCounterRef.current, runId, controller.signal.aborted)
        ) {
          return;
        }
        const rawMsg =
          err instanceof Error ? err.message : "Image could not be decoded.";
        const errInfo = classifyScannerError(
          { code: "UNSUPPORTED_FORMAT", rawMessage: rawMsg },
          languageRef.current,
          !isOnlineRef.current
        );
        setInputError(errInfo.whatHappened);
        setInputErrorInfo(errInfo);
        setPipelineStage("error");
        setOnnxStatus("error");
        setOnnxError(errInfo.whatHappened);
        setGeminiStatus("error");
        setGeminiError(rawMsg);
        setStatusMessage(errInfo.whatToDoNext);
        onNotifyRef.current?.({
          type: "error",
          title: errInfo.whatHappened,
          message: errInfo.whatToDoNext,
        });
      } finally {
        finishBatchTelemetry();
        isSubmittingScanRef.current = false;
        if (activeAbortRef.current === controller) {
          activeAbortRef.current = null;
        }
      }
    },
    [cancelInFlight, commitSuccessfulSession]
  );

  // Restore saved scan session from history
  const restoreSavedSession = useCallback(
    (session: YoloScanSession) => {
      cancelInFlight();
      stopCamera();
      runCounterRef.current += 1;

      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }

      setImageSource(null);
      setPreviewUrl(session.imageThumbnailDataUrl || null);
      setActiveSession(session);
      setSceneSummary(session.sceneSummary ?? null);
      setGeminiStatus(session.geminiStatus);
      setGeminiError(session.geminiError ?? null);
      setGeminiErrorMeta(null);
      setInputError(null);
      setInputErrorInfo(null);
      setStorageError(null);
      setActionError(null);
      setPipelineStage(session.geminiStatus === "error" ? "error" : "completed");
      setIsRestoredHistoryView(true);
      setSelectedObjectId(session.objects[0]?.objectId ?? null);
      setHoveredObjectId(null);
      setActiveCategoryFilter(null);
      setEarnedPoints(0);
      setDailyBonus(false);
      setShowHistoryTray(false);

      if (session.imageThumbnailDataUrl) {
        const restoreRunId = ++runCounterRef.current;
        setOnnxStatus("idle");
        setYoloResult(null);
        void decodeImageOnce(session.imageThumbnailDataUrl)
          .catch(() => null)
          .then(async (decoded) => {
            if (runCounterRef.current !== restoreRunId) {
              decoded?.release?.();
              return;
            }
            const input = decoded ?? session.imageThumbnailDataUrl;
            try {
              const sobelOut = await extractSobelMapFromImage(input, 640).catch(() => null);
              if (runCounterRef.current !== restoreRunId) {
                return;
              }
              if (sobelOut) setSobelMap(sobelOut);
            } finally {
              decoded?.release?.();
            }
          });
      }

      setStatusMessage(
        languageRef.current === "bn"
          ? `সংরক্ষিত স্ক্যান "${session.imageLabel}" পুনরুদ্ধার করা হয়েছে (${session.totalObjects}টি বস্তু)।`
          : `Restored saved scan "${session.imageLabel}" (${session.totalObjects} ${
              session.totalObjects === 1 ? "object" : "objects"
            }).`
      );
    },
    [cancelInFlight, stopCamera]
  );

  useEffect(() => {
    if (
      !restoredSessionRequest ||
      restoredSessionRequest.id === lastRestoredReqIdRef.current
    ) {
      return;
    }
    lastRestoredReqIdRef.current = restoredSessionRequest.id;
    restoreSavedSession(restoredSessionRequest.session);
  }, [restoredSessionRequest, restoreSavedSession]);

  const loadLocalFile = async (file: File) => {
    if (
      isSubmittingScanRef.current ||
      isPreparingUploadRef.current ||
      isLoadingSampleRef.current
    ) {
      return;
    }

    isPreparingUploadRef.current = true;
    setIsPreparingUpload(true);
    setActionError(null);
    setInputError(null);
    setInputErrorInfo(null);
    setStatusMessage(
      languageRef.current === "bn" ? "ছবি প্রস্তুত করা হচ্ছে…" : "Preparing image…"
    );

    try {
      const validationError = validateImageFile(file);
      if (validationError) {
        const code =
          file.size > 10 * 1024 * 1024
            ? "FILE_TOO_LARGE"
            : file.size === 0
              ? "EMPTY_FILE"
              : "UNSUPPORTED_FORMAT";
        const errInfo = classifyScannerError(
          {
            code,
            rawMessage: validationError,
            fileSizeBytes: file.size,
            fileName: file.name,
          },
          languageRef.current,
          !isOnlineRef.current
        );
        setInputError(errInfo.whatHappened);
        setInputErrorInfo(errInfo);
        setStatusMessage(errInfo.whatToDoNext);
        onNotifyRef.current?.({
          type: "error",
          title: errInfo.whatHappened,
          message: errInfo.why,
        });
        return;
      }

      stopCamera();
      const candidateUrl = URL.createObjectURL(file);
      const decodeCheck = await verifyImageDecodable(candidateUrl);
      if (!isMountedRef.current) {
        URL.revokeObjectURL(candidateUrl);
        return;
      }
      if (!decodeCheck.ok) {
        URL.revokeObjectURL(candidateUrl);
        const errInfo = classifyScannerError(
          {
            code: "CORRUPT_IMAGE",
            rawMessage: decodeCheck.error,
            fileSizeBytes: file.size,
            fileName: file.name,
          },
          languageRef.current,
          !isOnlineRef.current
        );

        // Preserve any existing valid image/session if a replacement file failed to decode
        if (!previewUrlRef.current) {
          runCounterRef.current += 1;
          cancelInFlight();
          if (objectUrlRef.current) {
            URL.revokeObjectURL(objectUrlRef.current);
            objectUrlRef.current = null;
          }
          previewUrlRef.current = null;
          imageSourceRef.current = null;
          setPreviewUrl(null);
          setImageSource(null);
          setActiveSession(null);
          setYoloResult(null);
          setOnnxStatus("idle");
          setSobelMap(null);
          setSceneSummary(null);
          setGeminiStatus("idle");
          setGeminiError(null);
          setGeminiErrorMeta(null);
          setPipelineStage("error");
        }

        setInputError(errInfo.whatHappened);
        setInputErrorInfo(errInfo);
        setStatusMessage(errInfo.whatToDoNext);
        onNotifyRef.current?.({
          type: "error",
          title: errInfo.whatHappened,
          message: errInfo.why,
        });
        return;
      }

      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
      objectUrlRef.current = candidateUrl;
      previewUrlRef.current = candidateUrl;
      setPreviewUrl(candidateUrl);

      const nextSource: ActiveImageSource = {
        blob: file,
        filename: file.name || "waste-photo.jpg",
        label: file.name || "Uploaded photo",
        fingerprint: `${file.name}:${file.size}:${file.lastModified}`,
      };
      imageSourceRef.current = nextSource;
      setImageSource(nextSource);
      setEarnedPoints(0);
      setDailyBonus(false);

      onNotifyRef.current?.({
        type: "info",
        title:
          languageRef.current === "bn"
            ? "ছবি সফলভাবে আপলোড হয়েছে — বিশ্লেষণ শুরু হচ্ছে"
            : "Image uploaded — preparing scan",
        message: nextSource.label,
      });

      void executeFullScanPipeline(candidateUrl, nextSource);
    } finally {
      isPreparingUploadRef.current = false;
      setIsPreparingUpload(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const loadSampleItem = async (
    sampleId: string,
    sampleUrl: string,
    sampleLabel: string
  ) => {
    if (
      isSubmittingScanRef.current ||
      isPreparingUploadRef.current ||
      isLoadingSampleRef.current
    ) {
      return;
    }
    stopCamera();
    if (batchItemsRef.current.length > 0) {
      handleClearBatch();
    }
    isLoadingSampleRef.current = true;
    setIsLoadingSample(true);
    setLoadingSampleId(sampleId);
    setInputError(null);
    setInputErrorInfo(null);
    setStorageError(null);
    setActionError(null);
    setStatusMessage(
      languageRef.current === "bn"
        ? `নমুনা "${sampleLabel}" লোড হচ্ছে…`
        : `Loading sample "${sampleLabel}"…`
    );

    try {
      const baseSampleSlug = sampleLabel
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "waste-sample";
      const fetchedSample = await fetchImageBlobWithMime(
        sampleUrl,
        `${baseSampleSlug}.jpg`
      );
      if (!fetchedSample.ok) {
        throw new Error(fetchedSample.error);
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
      previewUrlRef.current = sampleUrl;
      setPreviewUrl(sampleUrl);

      const nextSource: ActiveImageSource = {
        blob: fetchedSample.blob,
        filename: fetchedSample.filename,
        label: sampleLabel,
        fingerprint: `sample:${sampleUrl}:${fetchedSample.blob.size}`,
      };
      imageSourceRef.current = nextSource;
      setImageSource(nextSource);
      setEarnedPoints(0);
      setDailyBonus(false);

      void executeFullScanPipeline(sampleUrl, nextSource);
    } catch {
      const errInfo = classifyScannerError(
        {
          code: !isOnlineRef.current ? "OFFLINE" : "NETWORK_ERROR",
          rawMessage: "Unable to load studio sample image.",
        },
        languageRef.current,
        !isOnlineRef.current
      );
      setInputError(errInfo.whatHappened);
      setInputErrorInfo(errInfo);
      onNotifyRef.current?.({
        type: "error",
        title: errInfo.whatHappened,
        message: errInfo.whatToDoNext,
      });
    } finally {
      isLoadingSampleRef.current = false;
      setIsLoadingSample(false);
      setLoadingSampleId(null);
    }
  };

  const startCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      const msg = "Camera capture is not supported in this browser.";
      setCameraError(msg);
      onNotifyRef.current?.({
        type: "error",
        title: "Camera unavailable",
        message: msg,
      });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 960 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      });
    } catch {
      const msg =
        "Camera access was denied or unavailable. You can upload an image instead.";
      setCameraError(msg);
      onNotifyRef.current?.({
        type: "error",
        title: "Camera permission needed",
        message: msg,
      });
    }
  };

  const captureFromCamera = async () => {
    if (
      isSubmittingScanRef.current ||
      isPreparingUploadRef.current ||
      isLoadingSampleRef.current
    ) {
      return;
    }
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    let blob: Blob | null = null;
    try {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), "image/jpeg", 0.9)
      );
    } finally {
      releaseCanvas(canvas);
    }
    if (!blob) {
      const msg =
        languageRef.current === "bn"
          ? "ক্যামেরা ফ্রেম ধারণ করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।"
          : "Could not capture camera frame. Please try again.";
      setCameraError(msg);
      onNotifyRef.current?.({
        type: "error",
        title: languageRef.current === "bn" ? "ক্যাপচার ব্যর্থ হয়েছে" : "Capture failed",
        message: msg,
      });
      return;
    }

    stopCamera();
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
    }
    const nextUrl = URL.createObjectURL(blob);
    objectUrlRef.current = nextUrl;
    previewUrlRef.current = nextUrl;
    setPreviewUrl(nextUrl);

    const nextSource: ActiveImageSource = {
      blob,
      filename: `camera-capture-${Date.now()}.jpg`,
      label: languageRef.current === "bn" ? "ক্যামেরা স্ন্যাপশট" : "Camera Snapshot",
      fingerprint: `camera:${Date.now()}:${blob.size}`,
    };
    imageSourceRef.current = nextSource;
    setImageSource(nextSource);
    setEarnedPoints(0);
    setDailyBonus(false);
    setActionError(null);

    onNotifyRef.current?.({
      type: "info",
      title:
        languageRef.current === "bn"
          ? "স্ন্যাপশট গৃহীত — স্ক্যান চলছে"
          : "Snapshot captured — running scan",
      message:
        languageRef.current === "bn"
          ? "স্থানীয় CV ও Gemini Vision দিয়ে বিশ্লেষণ করা হচ্ছে।"
          : "Analysing waste items locally and with Gemini Vision.",
    });

    void executeFullScanPipeline(nextUrl, nextSource);
  };

  // ============================================================
  // FIVE-IMAGE BATCH SCANNING HANDLERS
  // ============================================================

  const updateBatchItems = useCallback(
    (updater: (prev: BatchImageItem[]) => BatchImageItem[]) => {
      setBatchItems((prev) => {
        const next = updater(prev);
        batchItemsRef.current = next;
        return next;
      });
    },
    []
  );

  const handleBatchFilesAdded = useCallback(
    async (incomingFiles: File[]) => {
      if (incomingFiles.length === 0) return;

      const currentBatch = batchItemsRef.current;

      // Single-image workflow preserved untouched: picking or dropping 1 file
      // when not in batch mode ALWAYS loads and scans immediately in one step.
      if (currentBatch.length === 0 && incomingFiles.length === 1) {
        await loadLocalFile(incomingFiles[0]);
        return;
      }

      if (isPreparingUploadRef.current) return;
      const addEpoch = batchRunIdRef.current;
      isPreparingUploadRef.current = true;
      setIsPreparingUpload(true);
      setInputError(null);
      setInputErrorInfo(null);
      setBatchValidationMessage(null);

      try {
        // If user already had 1 single image open and added more files, promote it into slot #1
        const promotedSeed: BatchImageItem[] = [];
        if (currentBatch.length === 0 && previewUrlRef.current) {
          const existingSession = activeSessionRef.current;
          const existingPreview = previewUrlRef.current;
          const existingLabel =
            imageSourceRef.current?.label ||
            existingSession?.imageLabel ||
            "Image 1";
          const ownsExistingObjectUrl = objectUrlRef.current === existingPreview;
          if (ownsExistingObjectUrl) {
            objectUrlRef.current = null;
          }
          promotedSeed.push({
            id: `batch-${Date.now()}-seed`,
            blob: imageSourceRef.current?.blob,
            filename: imageSourceRef.current?.filename || "image-1.jpg",
            label: existingLabel,
            previewUrl: existingPreview,
            isObjectUrl: ownsExistingObjectUrl,
            status: existingSession && existingSession.geminiStatus === "complete" ? "completed" : "waiting",
            session: existingSession && existingSession.geminiStatus === "complete" ? existingSession : null,
            yoloResult: yoloResultRef.current,
            sobelMap: null,
          });
        }

        const validationStart = performance.now();
        const existingCount = currentBatch.length + promotedSeed.length;
        const validation = validateBatchFileSelection(
          incomingFiles,
          existingCount,
          MAX_BATCH_IMAGES
        );

        const rejectedMessages: string[] = [];
        if (validation.limitMessage) {
          rejectedMessages.push(validation.limitMessage);
        }
        for (const rej of validation.rejected) {
          if (!rej.reason.includes("Batch limit")) {
            rejectedMessages.push(rej.reason);
          }
        }

        const pendingDecodes = validation.accepted.map((file, i) => ({
          file,
          index: i,
          url: URL.createObjectURL(file),
        }));
        const decodeChecks = await Promise.all(
          pendingDecodes.map((entry) => verifyImageDecodable(entry.url))
        );

        if (batchRunIdRef.current !== addEpoch) {
          // Batch was cleared or reset mid-decode: immediately release all newly allocated ObjectURLs
          for (const entry of pendingDecodes) {
            URL.revokeObjectURL(entry.url);
          }
          return;
        }

        const readyNewItems: BatchImageItem[] = [];
        const stamp = Date.now();
        for (let i = 0; i < pendingDecodes.length; i += 1) {
          const { file, url } = pendingDecodes[i];
          const decodeCheck = decodeChecks[i];
          if (!decodeCheck.ok) {
            URL.revokeObjectURL(url);
            rejectedMessages.push(
              `"${file.name || "Image"}" could not be decoded as a valid image.`
            );
            continue;
          }
          readyNewItems.push({
            id: `batch-${stamp}-${i}-${Math.random().toString(36).slice(2, 6)}`,
            file,
            blob: file,
            filename: file.name || `batch-image-${existingCount + i + 1}.jpg`,
            label: file.name || `Image ${existingCount + i + 1}`,
            previewUrl: url,
            isObjectUrl: true,
            status: "waiting",
            error: null,
            errorCode: null,
            provisionalCount: 0,
            session: null,
            yoloResult: null,
            sobelMap: null,
          });
        }
        recordFileValidationDuration(performance.now() - validationStart);

        if (rejectedMessages.length > 0) {
          const combinedMsg = rejectedMessages.slice(0, 2).join(" ");
          setBatchValidationMessage(combinedMsg);
          onNotifyRef.current?.({
            type: "warning",
            title:
              languageRef.current === "bn"
                ? "ব্যাচ আপলোড সীমা / ফাইল যাচাইকরণ"
                : "Batch upload notice",
            message: combinedMsg,
          });
        }

        if (readyNewItems.length > 0) {
          stopCamera();
          updateBatchItems((prev) => [...prev, ...promotedSeed, ...readyNewItems]);
          const totalNow = existingCount + readyNewItems.length;
          setStatusMessage(
            languageRef.current === "bn"
              ? `${totalNow}/${MAX_BATCH_IMAGES}টি ছবি ব্যাচে নির্বাচিত হয়েছে। সব ছবি একসাথে স্ক্যান করতে 'ব্যাচ বিশ্লেষণ' ক্লিক করুন।`
              : `${totalNow}/${MAX_BATCH_IMAGES} images selected. Review previews and click Analyse Batch to scan all images.`
          );
        }
      } finally {
        isPreparingUploadRef.current = false;
        setIsPreparingUpload(false);
        if (fileInputRef.current) {
          fileInputRef.current.value = "";
        }
      }
    },
    [stopCamera, updateBatchItems]
  );

  const loadDemoFiveImageBatch = useCallback(() => {
    if (isSubmittingScanRef.current || isBatchRunning) return;
    stopCamera();
    cancelInFlight();
    runCounterRef.current += 1;
    batchRunIdRef.current += 1;

    // Clean up any prior object URLs and cached blob promises in batch
    for (const old of batchItemsRef.current) {
      if (old.isObjectUrl) URL.revokeObjectURL(old.previewUrl);
    }
    batchBlobPromisesRef.current.clear();
    batchBlobErrorsRef.current.clear();
    batchUploadGroupIdRef.current = createBatchUuid();
    cloudSyncCountersRef.current = {
      runToken: cloudSyncCountersRef.current.runToken + 1,
      inFlight: 0,
      saved: 0,
      failed: 0,
    };
    setCloudSyncStatus({ state: "idle" });

    const demoSamples = SAMPLE_WASTE_ITEMS.slice(0, MAX_BATCH_IMAGES);
    const stamp = Date.now();
    const items: BatchImageItem[] = demoSamples.map((sample, idx) => ({
      id: `batch-demo-${stamp}-${idx}`,
      filename: `${sample.id}.jpg`,
      label: sample.label,
      previewUrl: sample.imageUrl,
      isObjectUrl: false,
      status: "waiting",
      error: null,
      errorCode: null,
      provisionalCount: 0,
      session: null,
      yoloResult: null,
      sobelMap: null,
    }));

    setBatchValidationMessage(null);
    setFocusedBatchImageId(items[0]?.id ?? null);
    updateBatchItems(() => items);

    // Fetch real image Blobs (preserving actual format and MIME type) for every demo item
    for (const item of items) {
      const blobPromise = fetchImageBlobWithMime(item.previewUrl, item.filename).then(
        (res) => {
          if (res.ok) {
            batchBlobErrorsRef.current.delete(item.id);
            updateBatchItems((prev) =>
              prev.map((it) =>
                it.id === item.id
                  ? { ...it, blob: res.blob, filename: res.filename }
                  : it
              )
            );
          } else {
            batchBlobErrorsRef.current.set(item.id, res.error);
          }
          return res;
        }
      );
      batchBlobPromisesRef.current.set(item.id, blobPromise);
    }

    setStatusMessage(
      languageRef.current === "bn"
        ? `${items.length}/${MAX_BATCH_IMAGES}টি নমুনা ছবি ব্যাচে লোড হয়েছে। স্ক্যান শুরু করতে 'ব্যাচ বিশ্লেষণ' ক্লিক করুন।`
        : `Loaded ${items.length}/${MAX_BATCH_IMAGES} sample images into batch. Click Analyse Batch to run full AI detection on every photo.`
    );
  }, [cancelInFlight, isBatchRunning, stopCamera, updateBatchItems]);

  const handleRemoveBatchItem = useCallback(
    (id: string) => {
      const target = batchItemsRef.current.find((it) => it.id === id);
      if (target && isBatchItemActive(target.status)) return;
      if (target?.isObjectUrl) {
        URL.revokeObjectURL(target.previewUrl);
      }
      batchBlobPromisesRef.current.delete(id);
      batchBlobErrorsRef.current.delete(id);
      setBatchValidationMessage(null);
      updateBatchItems((prev) => prev.filter((it) => it.id !== id));
    },
    [updateBatchItems]
  );

  const handleReplaceBatchItem = useCallback(
    async (id: string, file: File) => {
      const existingTarget = batchItemsRef.current.find((it) => it.id === id);
      if (!existingTarget || isBatchItemActive(existingTarget.status)) return;

      const check = validateSingleBatchFile(file);
      if (!check.valid) {
        setBatchValidationMessage(check.reason || "Unsupported image file.");
        return;
      }
      const replaceEpoch = batchRunIdRef.current;
      const nextUrl = URL.createObjectURL(file);
      const decodeCheck = await verifyImageDecodable(nextUrl);
      if (!decodeCheck.ok) {
        URL.revokeObjectURL(nextUrl);
        setBatchValidationMessage(
          `"${file.name || "Image"}" could not be decoded as a valid image.`
        );
        return;
      }
      const latestTarget = batchItemsRef.current.find((it) => it.id === id);
      if (
        batchRunIdRef.current !== replaceEpoch ||
        !latestTarget ||
        isBatchItemActive(latestTarget.status)
      ) {
        URL.revokeObjectURL(nextUrl);
        return;
      }
      batchBlobPromisesRef.current.delete(id);
      batchBlobErrorsRef.current.delete(id);
      setBatchValidationMessage(null);
      updateBatchItems((prev) =>
        prev.map((it) => {
          if (it.id !== id) return it;
          if (it.isObjectUrl) URL.revokeObjectURL(it.previewUrl);
          return {
            ...it,
            file,
            blob: file,
            filename: file.name || it.filename,
            label: file.name || it.label,
            previewUrl: nextUrl,
            isObjectUrl: true,
            status: "waiting",
            stageLabel: undefined,
            error: null,
            errorCode: null,
            provisionalCount: 0,
            session: null,
            yoloResult: null,
            sobelMap: null,
          };
        })
      );
    },
    [updateBatchItems]
  );

  const handleClearBatch = useCallback(() => {
    batchRunIdRef.current += 1;
    if (batchAbortRef.current) {
      batchAbortRef.current.abort();
      batchAbortRef.current = null;
    }
    const urlsToRevoke = batchItemsRef.current
      .filter((item) => item.isObjectUrl)
      .map((item) => item.previewUrl);
    if (urlsToRevoke.length > 0) {
      window.setTimeout(() => {
        for (const url of urlsToRevoke) {
          URL.revokeObjectURL(url);
        }
      }, 1500);
    }
    batchBlobPromisesRef.current.clear();
    batchBlobErrorsRef.current.clear();
    isSubmittingScanRef.current = false;
    setIsBatchRunning(false);
    setBatchValidationMessage(null);
    setFocusedBatchImageId(null);
    batchUploadGroupIdRef.current = createBatchUuid();
    cloudSyncCountersRef.current = {
      runToken: cloudSyncCountersRef.current.runToken + 1,
      inFlight: 0,
      saved: 0,
      failed: 0,
    };
    setCloudSyncStatus({ state: "idle" });
    updateBatchItems(() => []);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    setStatusMessage(
      languageRef.current === "bn"
        ? `ব্যাচ পরিষ্কার করা হয়েছে। ১ থেকে ${MAX_BATCH_IMAGES}টি ছবি নির্বাচন করুন।`
        : `Batch cleared. Select 1 to ${MAX_BATCH_IMAGES} waste photos to scan.`
    );
  }, [fileInputRef, updateBatchItems]);

  const executeSingleBatchItem = useCallback(
    async (
      item: BatchImageItem,
      runId: number,
      signal: AbortSignal,
      options?: { isRetry?: boolean; batchId?: string }
    ): Promise<UnifiedScanOutcome | "cancelled"> => {
      if (runId !== batchRunIdRef.current || signal.aborted) {
        return "cancelled";
      }

      const activeStatus = options?.isRetry ? "retrying" : "scanning";
      updateBatchItems((prev) =>
        prev.map((it) =>
          it.id === item.id
            ? {
                ...it,
                status: activeStatus,
                stageLabel:
                  options?.isRetry
                    ? languageRef.current === "bn"
                      ? "পুনরায় চেষ্টা চলছে…"
                      : "Retrying scan…"
                    : languageRef.current === "bn"
                      ? "স্ক্যান শুরু হচ্ছে…"
                      : "Starting scan…",
                error: null,
                errorCode: null,
                provisionalCount: 0,
                session: null,
                startedAt: Date.now(),
              }
            : it
        )
      );

      const itemTelemetry = beginImageTelemetry(item.id, item.label);
      try {
        const latestItem = batchItemsRef.current.find((it) => it.id === item.id) ?? item;
        let resolvedBlob: Blob | undefined = latestItem.file ?? latestItem.blob;
        let resolvedFilename = latestItem.filename;
        let resolvedBlobError: string | undefined = batchBlobErrorsRef.current.get(item.id);

        const cachedBlobPromise = batchBlobPromisesRef.current.get(item.id);
        const blobResolutionPromise =
          !resolvedBlob && latestItem.previewUrl
            ? (cachedBlobPromise
                ? cachedBlobPromise.then((res) =>
                    res.ok
                      ? res
                      : fetchImageBlobWithMime(latestItem.previewUrl, latestItem.filename, signal)
                  )
                : fetchImageBlobWithMime(latestItem.previewUrl, latestItem.filename, signal))
            : null;

        const [result, blobOutcome] = await Promise.all([
          runIndependentWasteScanPipeline({
            imageUrl: item.previewUrl,
            label: item.label,
            sourceImageId: item.id,
            language: languageRef.current,
            isOnline: isOnlineRef.current,
            batchId: options?.batchId,
            signal,
            isCancelled: () =>
              runId !== batchRunIdRef.current ||
              signal.aborted ||
              !batchItemsRef.current.some((it) => it.id === item.id),
            telemetry: itemTelemetry,
            onStageChange: (stageLabel) => {
              if (runId !== batchRunIdRef.current || signal.aborted) return;
              updateBatchItems((prev) =>
                prev.map((it) =>
                  it.id === item.id && isBatchItemActive(it.status)
                    ? { ...it, stageLabel }
                    : it
                )
              );
            },
          }),
          blobResolutionPromise,
        ]);

        if (blobOutcome) {
          if (blobOutcome.ok) {
            resolvedBlob = blobOutcome.blob;
            resolvedFilename = blobOutcome.filename;
            resolvedBlobError = undefined;
          } else {
            resolvedBlobError = blobOutcome.error;
          }
        }

        // Strict stale-result guard: verify runId, abort signal, and item membership
        if (
          runId !== batchRunIdRef.current ||
          signal.aborted ||
          !batchItemsRef.current.some((it) => it.id === item.id)
        ) {
          finishImageTelemetry(itemTelemetry, false, 0);
          return "cancelled";
        }

        const renderStart = performance.now();
        updateBatchItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? {
                  ...it,
                  blob: resolvedBlob ?? it.blob,
                  filename: resolvedFilename,
                  status: result.scanOutcome,
                  stageLabel: undefined,
                  error: result.geminiError,
                  errorCode: result.geminiErrorCode,
                  provisionalCount: result.provisionalCount,
                  session: result.scanOutcome === "failed" ? null : result.session,
                  yoloResult: result.yoloResult,
                  sobelMap: result.sobelMap,
                  completedAt: Date.now(),
                }
              : it
          )
        );

        if (result.scanOutcome === "completed") {
          commitSuccessfulSession(result.session, `batch-${runId}`, {
            blob: resolvedBlob,
            filename: resolvedFilename,
            cloudBatchId: batchUploadGroupIdRef.current,
            blobError: resolvedBlobError,
            scannerMode: "batch",
          });
          if (typeof requestAnimationFrame === "function") {
            requestAnimationFrame(() => {
              itemTelemetry.renderCommitMs = Number((performance.now() - renderStart).toFixed(2));
            });
          }
          finishImageTelemetry(itemTelemetry, true, result.session.totalObjects);
          return "completed";
        }

        // Partial or failed: NEVER commit provisional detections to confirmed stats or Supabase
        finishImageTelemetry(itemTelemetry, false, 0);
        return result.scanOutcome;
      } catch (err) {
        finishImageTelemetry(itemTelemetry, false, 0);
        if (err instanceof DOMException && err.name === "AbortError") {
          return "cancelled";
        }
        if (
          runId !== batchRunIdRef.current ||
          !batchItemsRef.current.some((it) => it.id === item.id)
        ) {
          return "cancelled";
        }

        const message =
          err instanceof Error
            ? err.message
            : "Analysis failed for this image. Click Retry Scan to try again.";

        updateBatchItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? {
                  ...it,
                  status: "failed",
                  stageLabel: undefined,
                  error: message,
                  errorCode: "SCAN_ERROR",
                  provisionalCount: 0,
                  session: null,
                  completedAt: Date.now(),
                }
              : it
          )
        );
        return "failed";
      }
    },
    [commitSuccessfulSession, updateBatchItems]
  );

  const handleRunBatchScan = useCallback(async () => {
    if (isSubmittingScanRef.current) return;
    const currentItems = batchItemsRef.current;
    if (currentItems.length === 0) return;

    isSubmittingScanRef.current = true;
    const runId = ++batchRunIdRef.current;
    if (batchAbortRef.current) {
      batchAbortRef.current.abort();
    }
    const controller = new AbortController();
    batchAbortRef.current = controller;

    // Scan waiting/failed/partial items by default (supports one explicit whole-batch retry);
    // if all are already completed, re-scan the entire batch cleanly in one grouped request.
    const incomplete = currentItems.filter(
      (it) => it.status === "waiting" || isBatchItemRetryable(it.status)
    );
    const targets = incomplete.length > 0 ? incomplete : currentItems;
    const isWholeBatchRetry =
      incomplete.length > 0 && incomplete.every((it) => isBatchItemRetryable(it.status));

    if (incomplete.length === 0 || currentItems.every((it) => it.status === "waiting")) {
      batchUploadGroupIdRef.current = createBatchUuid();
      cloudSyncCountersRef.current = {
        runToken: cloudSyncCountersRef.current.runToken + 1,
        inFlight: 0,
        saved: 0,
        failed: 0,
      };
      setCloudSyncStatus({ state: "idle" });
    }
    const targetIds = new Set(targets.map((t) => t.id));
    const startedAtMs = Date.now();

    setIsBatchRunning(true);
    setBatchValidationMessage(null);
    updateBatchItems((prev) =>
      prev.map((it) =>
        targetIds.has(it.id)
          ? {
              ...it,
              status: isWholeBatchRetry ? "retrying" : "scanning",
              stageLabel: isWholeBatchRetry
                ? languageRef.current === "bn"
                  ? "পুনরায় ব্যাচ স্ক্যান চলছে…"
                  : "Retrying batch scan…"
                : languageRef.current === "bn"
                  ? "স্ক্যান শুরু হচ্ছে…"
                  : "Starting scan…",
              error: null,
              errorCode: null,
              provisionalCount: 0,
              session: null,
              startedAt: startedAtMs,
            }
          : it
      )
    );
    setStatusMessage(
      languageRef.current === "bn"
        ? `একক Gemini অনুরোধে ${targets.length}টি ছবির ব্যাচ বিশ্লেষণ চলছে…`
        : `Scanning ${targets.length} ${targets.length === 1 ? "image" : "images"} in 1 grouped Gemini request…`
    );

    beginBatchTelemetry(`batch-${runId}`, "batch", targets.length);
    const telemetryById = new Map<string, ReturnType<typeof beginImageTelemetry>>();
    for (const item of targets) {
      telemetryById.set(item.id, beginImageTelemetry(item.id, item.label));
    }

    try {
      // Lock ONE active Gemini credential slot ONCE for the entire grouped batch
      // (zero per-image preflight checks, zero mid-batch key switching).
      let lockedBatchId: string | undefined;
      if (isOnlineRef.current) {
        const lockResult = await acquireGeminiBatchLock();
        if (runId !== batchRunIdRef.current || controller.signal.aborted) {
          return;
        }
        lockedBatchId = lockResult.batchId;
      }

      // Resolve any missing image blobs concurrently for Supabase upload while the grouped scan runs
      const blobResolutionsPromise = Promise.all(
        targets.map(async (item) => {
          const latestItem = batchItemsRef.current.find((it) => it.id === item.id) ?? item;
          let resolvedBlob: Blob | undefined = latestItem.file ?? latestItem.blob;
          let resolvedFilename = latestItem.filename;
          let resolvedBlobError: string | undefined = batchBlobErrorsRef.current.get(item.id);

          if (!resolvedBlob && latestItem.previewUrl) {
            const cachedBlobPromise = batchBlobPromisesRef.current.get(item.id);
            const blobOutcome = cachedBlobPromise
              ? await cachedBlobPromise.then((res) =>
                  res.ok
                    ? res
                    : fetchImageBlobWithMime(latestItem.previewUrl, latestItem.filename, controller.signal)
                )
              : await fetchImageBlobWithMime(latestItem.previewUrl, latestItem.filename, controller.signal);

            if (blobOutcome.ok) {
              resolvedBlob = blobOutcome.blob;
              resolvedFilename = blobOutcome.filename;
              resolvedBlobError = undefined;
            } else {
              resolvedBlobError = blobOutcome.error;
            }
          }
          return { id: item.id, resolvedBlob, resolvedFilename, resolvedBlobError };
        })
      );

      // ONE grouped multimodal Gemini request for all valid targets (1..6 images),
      // with independent per-image YOLO localization, Sobel edges, and strict image_id fusion.
      const [groupedOutput, blobResolutions] = await Promise.all([
        runGroupedBatchWasteScanPipeline({
          items: targets.map((item) => ({
            imageId: item.id,
            imageUrl: item.previewUrl,
            label: item.label,
            telemetry: telemetryById.get(item.id),
          })),
          language: languageRef.current,
          isOnline: isOnlineRef.current,
          batchId: lockedBatchId,
          signal: controller.signal,
          isCancelled: () => runId !== batchRunIdRef.current || controller.signal.aborted,
          onItemStageChange: (imageId, stageLabel) => {
            if (runId !== batchRunIdRef.current || controller.signal.aborted) return;
            updateBatchItems((prev) =>
              prev.map((it) =>
                it.id === imageId && isBatchItemActive(it.status) ? { ...it, stageLabel } : it
              )
            );
          },
        }),
        blobResolutionsPromise,
      ]);

      if (runId !== batchRunIdRef.current || controller.signal.aborted) {
        for (const t of telemetryById.values()) {
          finishImageTelemetry(t, false, 0);
        }
        return;
      }

      const blobInfoById = new Map(blobResolutions.map((b) => [b.id, b]));
      const completedAtMs = Date.now();
      const renderStart = performance.now();

      let succeeded = 0;
      let partial = 0;
      let failed = 0;

      updateBatchItems((prev) =>
        prev.map((it) => {
          if (!targetIds.has(it.id)) return it;
          const blobInfo = blobInfoById.get(it.id);
          const localErr = groupedOutput.localErrorsById.get(it.id);
          if (localErr) {
            return {
              ...it,
              blob: blobInfo?.resolvedBlob ?? it.blob,
              filename: blobInfo?.resolvedFilename ?? it.filename,
              status: "failed",
              stageLabel: undefined,
              error: localErr,
              errorCode: "SCAN_ERROR",
              provisionalCount: 0,
              session: null,
              completedAt: completedAtMs,
            };
          }

          const res = groupedOutput.resultsById.get(it.id);
          if (!res) {
            return {
              ...it,
              blob: blobInfo?.resolvedBlob ?? it.blob,
              filename: blobInfo?.resolvedFilename ?? it.filename,
              status: "failed",
              stageLabel: undefined,
              error: "Analysis failed for this image. Click Retry Scan to try again.",
              errorCode: "SCAN_ERROR",
              provisionalCount: 0,
              session: null,
              completedAt: completedAtMs,
            };
          }

          return {
            ...it,
            blob: blobInfo?.resolvedBlob ?? it.blob,
            filename: blobInfo?.resolvedFilename ?? it.filename,
            status: res.scanOutcome,
            stageLabel: undefined,
            error: res.geminiError,
            errorCode: res.geminiErrorCode,
            provisionalCount: res.provisionalCount,
            session: res.scanOutcome === "failed" ? null : res.session,
            yoloResult: res.yoloResult,
            sobelMap: res.sobelMap,
            completedAt: completedAtMs,
          };
        })
      );

      for (const item of targets) {
        const itemTelemetry = telemetryById.get(item.id);
        const res = groupedOutput.resultsById.get(item.id);
        const blobInfo = blobInfoById.get(item.id);

        if (res && res.scanOutcome === "completed") {
          succeeded += 1;
          commitSuccessfulSession(res.session, `batch-${runId}`, {
            blob: blobInfo?.resolvedBlob,
            filename: blobInfo?.resolvedFilename ?? item.filename,
            cloudBatchId: batchUploadGroupIdRef.current,
            blobError: blobInfo?.resolvedBlobError,
            scannerMode: "batch",
          });
          if (itemTelemetry) {
            if (typeof requestAnimationFrame === "function") {
              requestAnimationFrame(() => {
                itemTelemetry.renderCommitMs = Number((performance.now() - renderStart).toFixed(2));
              });
            }
            finishImageTelemetry(itemTelemetry, true, res.session.totalObjects);
          }
        } else if (res && res.scanOutcome === "partial") {
          partial += 1;
          if (itemTelemetry) finishImageTelemetry(itemTelemetry, false, 0);
        } else {
          failed += 1;
          if (itemTelemetry) finishImageTelemetry(itemTelemetry, false, 0);
        }
      }

      if (succeeded > 0) {
        playScanSuccessPing(soundMutedRef.current);
      }

      const incompleteCount = partial + failed;
      setStatusMessage(
        languageRef.current === "bn"
          ? `ব্যাচ স্ক্যান সম্পন্ন: ${succeeded}/${targets.length} সফল${
              partial > 0 ? `, ${partial}টি আংশিক` : ""
            }${failed > 0 ? `, ${failed}টি ব্যর্থ` : ""}।`
          : `Batch complete: ${succeeded}/${targets.length} completed${
              partial > 0 ? `, ${partial} partially completed` : ""
            }${failed > 0 ? `, ${failed} failed` : ""}${
              incompleteCount > 0 ? " (retry batch or individual images below)" : ""
            }.`
      );
      onNotifyRef.current?.({
        type: incompleteCount > 0 ? "warning" : "success",
        title:
          languageRef.current === "bn"
            ? "ব্যাচ স্ক্যান সম্পন্ন হয়েছে"
            : "Batch scan finished",
        message:
          incompleteCount > 0
            ? `${succeeded} of ${targets.length} images completed classification. Use Retry Batch or individual Retry below.`
            : `All ${succeeded} images analysed in 1 grouped Gemini request with combined summary ready.`,
      });
    } catch (err) {
      for (const t of telemetryById.values()) {
        finishImageTelemetry(t, false, 0);
      }
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      if (runId !== batchRunIdRef.current) {
        return;
      }
      const message =
        err instanceof Error
          ? err.message
          : "Batch scan failed. Click Analyze to retry the batch.";
      updateBatchItems((prev) =>
        prev.map((it) =>
          targetIds.has(it.id)
            ? {
                ...it,
                status: "failed",
                stageLabel: undefined,
                error: message,
                errorCode: "SCAN_ERROR",
                provisionalCount: 0,
                session: null,
                completedAt: Date.now(),
              }
            : it
        )
      );
      setStatusMessage(message);
    } finally {
      finishBatchTelemetry();
      isSubmittingScanRef.current = false;
      if (batchAbortRef.current === controller) {
        batchAbortRef.current = null;
      }
      if (runId === batchRunIdRef.current) {
        setIsBatchRunning(false);
      }
    }
  }, [acquireGeminiBatchLock, commitSuccessfulSession, updateBatchItems]);

  const handleRetryBatchItem = useCallback(
    async (id: string) => {
      if (isSubmittingScanRef.current) return;
      const target = batchItemsRef.current.find((it) => it.id === id);
      if (!target || !isBatchItemRetryable(target.status)) return;

      isSubmittingScanRef.current = true;
      const runId = batchRunIdRef.current;
      const controller = new AbortController();
      batchAbortRef.current = controller;
      setIsBatchRunning(true);

      try {
        const outcome = await executeSingleBatchItem(target, runId, controller.signal, {
          isRetry: true,
        });
        if (outcome === "completed" && runId === batchRunIdRef.current) {
          playScanSuccessPing(soundMutedRef.current);
        }
      } finally {
        isSubmittingScanRef.current = false;
        if (batchAbortRef.current === controller) {
          batchAbortRef.current = null;
        }
        if (runId === batchRunIdRef.current) {
          setIsBatchRunning(false);
        }
      }
    },
    [executeSingleBatchItem]
  );

  // Single-click reliable primary Analyse handler (both Single-Image & Batch Mode)
  const handleReanalyzeGemini = () => {
    if (isSubmittingScanRef.current) {
      return;
    }

    // Batch mode: trigger concurrent batch scan immediately on first click
    if (batchItemsRef.current.length > 0) {
      void handleRunBatchScan();
      return;
    }

    if (
      isPreparingUpload ||
      isLoadingSample ||
      onnxStatus === "loading" ||
      geminiStatus === "analyzing" ||
      isPipelineStageActive(pipelineStage)
    ) {
      return;
    }

    const url = previewUrlRef.current;
    if (!url) return;

    isSubmittingScanRef.current = true;
    const source: ActiveImageSource = imageSourceRef.current ?? {
      blob: new Blob(),
      filename: "saved-scan.jpg",
      label: activeSessionRef.current?.imageLabel || "Saved scan",
      fingerprint: `reanalyze:${Date.now()}`,
    };
    void executeFullScanPipeline(url, source, { reuseLocalCv: Boolean(yoloResultRef.current) });
  };

  const handleRerunLocalCv = () => {
    if (
      isSubmittingScanRef.current ||
      isPreparingUpload ||
      isLoadingSample ||
      onnxStatus === "loading" ||
      geminiStatus === "analyzing" ||
      isPipelineStageActive(pipelineStage)
    ) {
      return;
    }
    const url = previewUrlRef.current;
    if (!url) return;
    isSubmittingScanRef.current = true;
    const source: ActiveImageSource = imageSourceRef.current ?? {
      blob: new Blob(),
      filename: "scan.jpg",
      label: activeSessionRef.current?.imageLabel || "Uploaded photo",
      fingerprint: `local:${Date.now()}`,
    };
    void executeFullScanPipeline(url, source, { reuseLocalCv: false });
  };

  const resetScanner = () => {
    const hadSessionOrPreview = Boolean(
      previewUrlRef.current || activeSession || batchItemsRef.current.length > 0
    );
    runCounterRef.current += 1;
    batchRunIdRef.current += 1;
    cancelInFlight();
    if (batchAbortRef.current) {
      batchAbortRef.current.abort();
      batchAbortRef.current = null;
    }
    stopCamera();
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    for (const item of batchItemsRef.current) {
      if (item.isObjectUrl) {
        URL.revokeObjectURL(item.previewUrl);
      }
    }
    batchBlobPromisesRef.current.clear();
    batchBlobErrorsRef.current.clear();
    sessionOriginalBlobByIdRef.current.clear();
    isSubmittingScanRef.current = false;
    setIsBatchRunning(false);
    setBatchValidationMessage(null);
    setFocusedBatchImageId(null);
    updateBatchItems(() => []);
    dragDepthRef.current = 0;
    setDragActive(false);
    previewUrlRef.current = null;
    imageSourceRef.current = null;
    setPreviewUrl(null);
    setImageSource(null);
    setInputError(null);
    setInputErrorInfo(null);
    setStorageError(null);
    setActionError(null);
    setPipelineStage("idle");
    setOnnxStatus("idle");
    setYoloResult(null);
    setOnnxError(null);
    setSobelMap(null);
    setActiveSession(null);
    setGeminiStatus("idle");
    setGeminiError(null);
    setGeminiErrorMeta(null);
    setSceneSummary(null);
    setIsRestoredHistoryView(false);
    setSelectedObjectId(null);
    setHoveredObjectId(null);
    setActiveCategoryFilter(null);
    setEarnedPoints(0);
    setDailyBonus(false);
    setSaveStatus("idle");
    setExportJsonStatus("idle");
    setExportTxtStatus("idle");
    setCopyStatus("idle");
    setCloudSyncStatus({ state: "idle" });
    batchUploadGroupIdRef.current = createBatchUuid();
    setStatusMessage(
      languageRef.current === "bn"
        ? "স্থানীয় YOLO ওয়ার্কার ও Gemini Vision চালাতে একটি ছবি আপলোড করুন, ক্যামেরা খুলুন অথবা স্টুডিও নমুনা বেছে নিন।"
        : "Upload a waste photo, capture with your camera, or pick a studio sample to run local YOLO + Gemini Vision."
    );
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    if (hadSessionOrPreview) {
      onNotifyRef.current?.({
        type: "info",
        title: languageRef.current === "bn" ? "স্ক্যানার পরিষ্কার করা হয়েছে" : "Scanner cleared",
        message:
          languageRef.current === "bn"
            ? "নতুন ছবি দিন অথবা স্টুডিও নমুনা বেছে নিন।"
            : "Drop a new photo, open camera, or choose a studio sample.",
      });
      requestAnimationFrame(() => {
        chooseImageBtnRef.current?.focus({ preventScroll: true });
      });
    }
  };

  const displayedObjects = useMemo(() => {
    const all = activeSession?.objects ?? [];
    if (!activeCategoryFilter) return all;
    return all.filter(
      (obj) =>
        isConfirmedClassifiedObject(obj) &&
        getEffectiveObjectCategory(obj) === activeCategoryFilter
    );
  }, [activeCategoryFilter, activeSession]);

  const allSessionObjects = activeSession?.objects ?? [];

  const categoryCounts = useMemo(
    () => activeSession?.categoryCounts ?? countObjectsByCategory(allSessionObjects),
    [activeSession, allSessionObjects]
  );

  const categoryAreaPct = useMemo(
    () => activeSession?.categoryAreaPct ?? EMPTY_AREA_PCT,
    [activeSession]
  );

  const selectedObject =
    allSessionObjects.find((o) => o.objectId === selectedObjectId) ??
    allSessionObjects[0] ??
    null;

  const isSessionSaved = Boolean(
    activeSession && savedSessions.some((s) => s.id === activeSession.id)
  );

  const activeSessionFeedback = useMemo(
    () =>
      activeSession
        ? feedbackReports.filter((r) => r.sessionId === activeSession.id)
        : [],
    [activeSession, feedbackReports]
  );

  const pipelineStatus = useMemo(
    () =>
      classifyAiPipelineStatus({
        onnxStatus,
        geminiStatus,
        geminiError,
        aiConfigured,
        objectCount: allSessionObjects.length,
        modelUsed: activeSession?.modelUsed,
      }),
    [
      onnxStatus,
      geminiStatus,
      geminiError,
      aiConfigured,
      allSessionObjects.length,
      activeSession?.modelUsed,
    ]
  );

  const buildReportableSession = useCallback((): YoloScanSession | null => {
    if (activeSession) return activeSession;
    if (!previewUrl) return null;
    const now = new Date();
    return {
      id: createSessionId(),
      scannedAtIso: now.toISOString(),
      scannedAtLabel: now.toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }),
      imageLabel: imageSource?.label || "Uploaded photo",
      imageThumbnailDataUrl: "",
      categoryCounts,
      imageWidth: yoloResult?.naturalWidth ?? 512,
      imageHeight: yoloResult?.naturalHeight ?? 512,
      totalObjects: allSessionObjects.filter((o) => isConfirmedClassifiedObject(o)).length,
      objects: allSessionObjects,
      geminiStatus,
      geminiError: geminiError ?? undefined,
    };
  }, [
    activeSession,
    allSessionObjects,
    categoryCounts,
    geminiError,
    geminiStatus,
    imageSource?.label,
    previewUrl,
    yoloResult?.naturalHeight,
    yoloResult?.naturalWidth,
  ]);

  const handleExplicitSaveScan = useCallback(async () => {
    if (saveStatus === "busy") return;
    const base = buildReportableSession();
    if (!base) return;
    setSaveStatus("busy");
    setStorageError(null);
    let sessionToSave = base;

    try {
      // Ensure thumbnail data URL exists when saving locally so thumbnails appear in Saved Scans
      if (!sessionToSave.imageThumbnailDataUrl && previewUrl) {
        try {
          const compressed = await compressImageForGemini(previewUrl, 640, 0.78);
          sessionToSave = {
            ...sessionToSave,
            imageThumbnailDataUrl: compressed.thumbnailDataUrl,
            imageWidth: compressed.naturalWidth,
            imageHeight: compressed.naturalHeight,
          };
        } catch {
          // Proceed even if compact thumbnail generation fails
        }
      }

      setActiveSession(sessionToSave);
      const savedOutcome = onSaveScanSession(sessionToSave);
      if (savedOutcome === false) {
        const errInfo = classifyScannerError(
          { code: "STORAGE_WRITE_FAILED" },
          languageRef.current,
          !isOnlineRef.current
        );
        setStorageError(errInfo);
        setSaveStatus("error");
        onNotify?.({
          type: "error",
          title: errInfo.whatHappened,
          message: errInfo.whatToDoNext,
        });
        return;
      }

      setSaveStatus("done");
      window.setTimeout(() => setSaveStatus("idle"), 1600);
      onNotify?.({
        type: "success",
        title: isSessionSaved
          ? languageRef.current === "bn"
            ? "সংরক্ষিত স্ক্যান আপডেট হয়েছে"
            : "Saved scan updated"
          : languageRef.current === "bn"
            ? "স্ক্যান ফলাফল সংরক্ষিত হয়েছে"
            : "Scan results saved",
        message: `${sessionToSave.imageLabel} (${sessionToSave.totalObjects} ${
          sessionToSave.totalObjects === 1 ? "object" : "objects"
        }) stored in Saved Scans.`,
      });
    } catch (err) {
      const errInfo = classifyScannerError(
        {
          code: "STORAGE_WRITE_FAILED",
          rawMessage: err instanceof Error ? err.message : undefined,
        },
        languageRef.current,
        !isOnlineRef.current
      );
      setStorageError(errInfo);
      setSaveStatus("error");
      onNotify?.({
        type: "error",
        title: errInfo.whatHappened,
        message: errInfo.whatToDoNext,
      });
    }
  }, [buildReportableSession, isSessionSaved, onNotify, onSaveScanSession, previewUrl, saveStatus]);

  const triggerDownload = useCallback((filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, []);

  const handleExportJson = useCallback(() => {
    if (exportJsonStatus === "busy") return;
    const target = buildReportableSession();
    if (!target) return;
    setExportJsonStatus("busy");
    setActionError(null);
    try {
      const payload = buildScanReportPayload(target, feedbackReports);
      const slug = target.imageLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      triggerDownload(
        `evo-scan-${slug || target.id}.json`,
        JSON.stringify(payload, null, 2),
        "application/json"
      );
      setExportJsonStatus("done");
      window.setTimeout(() => setExportJsonStatus("idle"), 1800);
      onNotify?.({
        type: "success",
        title: languageRef.current === "bn" ? "JSON রিপোর্ট এক্সপোর্ট হয়েছে" : "JSON report exported",
        message:
          languageRef.current === "bn"
            ? `${payload.objects.length}টি শনাক্তকৃত বস্তু অন্তর্ভুক্ত রয়েছে।`
            : `${payload.objects.length} detected ${
                payload.objects.length === 1 ? "item" : "items"
              } included.`,
      });
    } catch (err) {
      setExportJsonStatus("error");
      const errInfo = classifyScannerError(
        {
          code: "EXPORT_FAILED",
          rawMessage: err instanceof Error ? err.message : undefined,
        },
        languageRef.current,
        !isOnlineRef.current
      );
      setActionError(errInfo);
      onNotify?.({
        type: "error",
        title: errInfo.whatHappened,
        message: errInfo.whatToDoNext,
      });
    }
  }, [buildReportableSession, exportJsonStatus, feedbackReports, onNotify, triggerDownload]);

  const handleExportText = useCallback(() => {
    if (exportTxtStatus === "busy") return;
    const target = buildReportableSession();
    if (!target) return;
    setExportTxtStatus("busy");
    setActionError(null);
    try {
      const text = formatScanReportText(target, feedbackReports);
      const slug = target.imageLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      triggerDownload(
        `evo-report-${slug || target.id}.txt`,
        text,
        "text/plain;charset=utf-8"
      );
      setExportTxtStatus("done");
      window.setTimeout(() => setExportTxtStatus("idle"), 1800);
      onNotify?.({
        type: "success",
        title: languageRef.current === "bn" ? "টেক্সট রিপোর্ট সংরক্ষিত" : "Text report exported",
        message:
          languageRef.current === "bn"
            ? "ফরম্যাট করা স্ক্যান সারসংক্ষেপ (.txt) সংরক্ষিত হয়েছে।"
            : "Saved formatted scan summary (.txt).",
      });
    } catch (err) {
      setExportTxtStatus("error");
      const errInfo = classifyScannerError(
        {
          code: "EXPORT_FAILED",
          rawMessage: err instanceof Error ? err.message : undefined,
        },
        languageRef.current,
        !isOnlineRef.current
      );
      setActionError(errInfo);
      onNotify?.({
        type: "error",
        title: errInfo.whatHappened,
        message: errInfo.whatToDoNext,
      });
    }
  }, [buildReportableSession, exportTxtStatus, feedbackReports, onNotify, triggerDownload]);

  const handleCopyReport = useCallback(async () => {
    if (copyStatus === "busy") return;
    const target = buildReportableSession();
    if (!target) return;
    setCopyStatus("busy");
    setActionError(null);
    const text = formatScanReportText(target, feedbackReports);
    try {
      let copied = false;
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(text);
          copied = true;
        } catch {
          copied = false;
        }
      }
      if (!copied && typeof document !== "undefined") {
        const textarea = document.createElement("textarea");
        textarea.value = text;
        textarea.setAttribute("readonly", "");
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        textarea.style.pointerEvents = "none";
        document.body.appendChild(textarea);
        textarea.select();
        copied = document.execCommand("copy");
        document.body.removeChild(textarea);
      }
      if (!copied) {
        throw new Error("Clipboard write failed or blocked by browser permissions.");
      }
      setCopiedSummary(true);
      setCopyStatus("done");
      window.setTimeout(() => {
        setCopiedSummary(false);
        setCopyStatus("idle");
      }, 2200);
      onNotify?.({
        type: "success",
        title: languageRef.current === "bn" ? "স্ক্যান রিপোর্ট কপি হয়েছে" : "Scan report copied",
        message:
          languageRef.current === "bn"
            ? "সাধারণ টেক্সট রিপোর্ট ক্লিপবোর্ডে কপি করা হয়েছে।"
            : "Plain-text summary copied to clipboard.",
      });
    } catch (err) {
      setCopyStatus("error");
      const errInfo = classifyScannerError(
        {
          code: "CLIPBOARD_FAILED",
          rawMessage: err instanceof Error ? err.message : "Clipboard permission denied",
        },
        languageRef.current,
        !isOnlineRef.current
      );
      setActionError(errInfo);
      onNotify?.({
        type: "warning",
        title: errInfo.whatHappened,
        message: errInfo.whatToDoNext,
      });
    }
  }, [buildReportableSession, copyStatus, feedbackReports, onNotify]);

  const handleArchiveActiveScanForFeedback = useCallback(async (): Promise<string | null> => {
    if (!activeSession) return null;
    const existing = cloudScanRecordIdBySessionId[activeSession.id];
    if (existing) return existing;

    let blobEntry = sessionOriginalBlobByIdRef.current.get(activeSession.id);
    if (!blobEntry && previewUrlRef.current) {
      try {
        const res = await fetch(previewUrlRef.current);
        if (res.ok) {
          const fetchedBlob = await res.blob();
          if (fetchedBlob.size > 0) {
            blobEntry = {
              blob: fetchedBlob,
              filename: `${activeSession.imageLabel.replace(/[^a-zA-Z0-9._-]/g, "_") || "waste-scan"}.jpg`,
            };
          }
        }
      } catch {
        // Fallback failed
      }
    }
    if (!blobEntry) return null;

    const outcome = await persistScanToSupabase({
      session: activeSession,
      blob: blobEntry.blob,
      filename: blobEntry.filename,
      batchId: createBatchUuid(),
      scannerMode: "single",
    });

    if (outcome.ok && outcome.record?.id) {
      cloudUploadedSessionIdsRef.current.add(activeSession.id);
      setCloudScanRecordIdBySessionId((prev) => ({
        ...prev,
        [activeSession.id]: outcome.record.id,
      }));
      onCloudScanSavedRef.current?.();
      return outcome.record.id;
    }
    return null;
  }, [activeSession, cloudScanRecordIdBySessionId]);

  const handleSubmitPredictionFeedback = useCallback(
    (input: {
      objectId: string;
      originalLabel: string;
      predictedCategory: WasteCategory;
      issueType: PredictionIssueType;
      correctedCategory: WasteCategory | null;
      note: string;
      applyToSession: boolean;
    }) => {
      if (!activeSession) return;
      // Phase 3 rule: original detection results are preserved unchanged.
      const report: PredictionFeedbackReport = {
        id: `fb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        createdAtIso: new Date().toISOString(),
        sessionId: activeSession.id,
        imageLabel: activeSession.imageLabel,
        objectId: input.objectId,
        originalLabel: input.originalLabel,
        predictedCategory: input.predictedCategory,
        issueType: input.issueType,
        correctedCategory: input.correctedCategory,
        note: input.note,
        appliedToSession: false,
      };
      const nextReports = saveFeedbackReport(
        typeof window !== "undefined" ? window.localStorage : null,
        report
      );
      setFeedbackReports(nextReports);

      onNotify?.({
        type: "success",
        title: "AI correction submitted",
        message:
          "Your correction was recorded for human admin review. The original scan detection remains unchanged.",
      });
    },
    [activeSession, onNotify]
  );

  const handleDeletePredictionFeedback = useCallback(
    (reportId: string) => {
      const next = deleteFeedbackReport(
        typeof window !== "undefined" ? window.localStorage : null,
        reportId
      );
      setFeedbackReports(next);
    },
    []
  );

  const handleDeleteSavedSessionInScanner = useCallback(
    (sessionId: string) => {
      onDeleteScanSession?.(sessionId);
    },
    [onDeleteScanSession]
  );

  resetScannerRef.current = resetScanner;

  useEffect(() => {
    if (
      !openHistoryTrayRequest ||
      openHistoryTrayRequest.id === lastHistoryReqIdRef.current
    ) {
      return;
    }
    lastHistoryReqIdRef.current = openHistoryTrayRequest.id;
    setShowHistoryTray(true);
    document.getElementById("scanner")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }, [openHistoryTrayRequest]);

  useEffect(() => {
    if (!newScanRequest || newScanRequest.id === lastNewScanReqIdRef.current) {
      return;
    }
    lastNewScanReqIdRef.current = newScanRequest.id;
    setShowHistoryTray(false);
    resetScannerRef.current();
    requestAnimationFrame(() => {
      chooseImageBtnRef.current?.focus({ preventScroll: true });
    });
  }, [newScanRequest]);

  const activeScanLabel =
    activeSession?.imageLabel ||
    imageSource?.label ||
    (isRestoredHistoryView ? "Saved Scan" : null);

  const isAdvancedMode = experienceMode === "advanced";

  const selectedObjectLabel = selectedObject
    ? isAdvancedMode
      ? `${selectedObject.objectId} · ${selectedObject.analysis?.refinedTitle || selectedObject.displayLabel}`
      : selectedObject.analysis?.refinedTitle || selectedObject.displayLabel
    : null;

  useEffect(() => {
    onActiveScanContextChange?.({
      scanLabel: activeScanLabel,
      objectLabel: selectedObjectLabel,
      showingHistory: showHistoryTray && savedSessions.length > 0,
    });
  }, [
    activeScanLabel,
    onActiveScanContextChange,
    savedSessions.length,
    selectedObjectLabel,
    showHistoryTray,
  ]);

  const isBatchMode = batchItems.length > 0;
  const batchProgress = useMemo(() => computeBatchProgress(batchItems), [batchItems]);

  const isBusy =
    isPreparingUpload ||
    isLoadingSample ||
    isBatchRunning ||
    onnxStatus === "loading" ||
    geminiStatus === "analyzing" ||
    isPipelineStageActive(pipelineStage);
  const stageCopy = getScannerStageCopy(
    isPreparingUpload
      ? "preparing_image"
      : pipelineStage !== "idle"
        ? pipelineStage
        : onnxStatus === "loading"
          ? "running_local_cv"
          : geminiStatus === "analyzing"
            ? "running_gemini"
            : "idle",
    language,
    experienceMode
  );
  const showActiveStageProgress = !isBatchMode && (isBusy || isPipelineStageActive(pipelineStage));
  const currentStep = isBatchMode
    ? batchProgress.completed > 0
      ? 3
      : isBatchRunning
        ? 2
        : 1
    : !previewUrl
      ? 1
      : geminiStatus === "complete"
        ? 3
        : 2;
  const showScannerBreadcrumb = Boolean(
    previewUrl || activeSession || showHistoryTray || isBatchMode
  );

  const lastPresentationSnapshotSigRef = useRef<string>("");

  // Sync live scanner telemetry to Presentation Mode without interfering with CV logic
  useEffect(() => {
    if (!onPresentationSnapshotChange) return;
    const summaryData = buildDetectionSummaryData(allSessionObjects);
    const hasError =
      pipelineStage === "error" || Boolean(inputErrorInfo) || geminiStatus === "error";

    const nextSnapshot = {
      hasImage: Boolean(previewUrl),
      isBusy,
      pipelineStage,
      pipelineLabel: stageCopy.label,
      totalObjects: allSessionObjects.length,
      detectedCategoriesCount: detectedCategories.length,
      averageConfidencePct: summaryData.avgConfidencePct,
      selectedObjectId: selectedObject?.objectId ?? null,
      selectedObjectLabel,
      selectedObjectCategory: selectedObject
        ? getEffectiveObjectCategory(selectedObject)
        : null,
      experienceMode,
      showOverlays,
      showMask: false,
      showEdges,
      showBoxes,
      savedCount: savedSessions.length,
      feedbackCount: activeSessionFeedback.length,
      showHistoryTray,
      technicalExpanded,
      isRestoredHistoryView,
      activeScanLabel,
      geminiStatus,
      hasError,
      errorMessage: inputErrorInfo?.whatHappened || geminiError || null,
      feedbackModalOpen,
      reportPreviewOpen,
    };

    const sig = JSON.stringify(nextSnapshot);
    if (sig === lastPresentationSnapshotSigRef.current) return;
    lastPresentationSnapshotSigRef.current = sig;

    onPresentationSnapshotChange(nextSnapshot);
  }, [
    activeScanLabel,
    activeSessionFeedback.length,
    allSessionObjects,
    detectedCategories.length,
    experienceMode,
    feedbackModalOpen,
    geminiError,
    geminiStatus,
    inputErrorInfo,
    isBusy,
    isRestoredHistoryView,
    onPresentationSnapshotChange,
    pipelineStage,
    previewUrl,
    reportPreviewOpen,
    savedSessions.length,
    selectedObject,
    selectedObjectLabel,
    showBoxes,
    showEdges,
    showHistoryTray,
    showOverlays,
    stageCopy.label,
    technicalExpanded,
  ]);

  // Handle imperative triggers from Interactive Walkthrough controls
  useEffect(() => {
    if (
      !presentationActionRequest ||
      presentationActionRequest.id === lastPresentationReqIdRef.current
    ) {
      return;
    }
    lastPresentationReqIdRef.current = presentationActionRequest.id;
    const action = presentationActionRequest.action;

    if (action === "run-multi-sample") {
      setSamplesExpanded(true);
      setShowHistoryTray(false);
      if (batchItemsRef.current.length > 0) {
        handleClearBatch();
      }
      const multi =
        SAMPLE_WASTE_ITEMS.find((s) => s.id === "multi-scene") ?? SAMPLE_WASTE_ITEMS[0];
      if (multi) {
        void loadSampleItem(multi.id, multi.imageUrl, multi.label);
      }
      return;
    }

    if (action === "load-demo-batch") {
      setShowHistoryTray(false);
      loadDemoFiveImageBatch();
      return;
    }

    if (action === "run-demo-batch") {
      setShowHistoryTray(false);
      if (batchItemsRef.current.length === 0) {
        loadDemoFiveImageBatch();
        requestAnimationFrame(() => {
          void handleRunBatchScan();
        });
      } else {
        void handleRunBatchScan();
      }
      return;
    }

    if (action === "open-latest-saved-scan") {
      const candidate =
        savedSessions.find((s) => isSuccessfulScanSession(s)) ?? savedSessions[0];
      if (candidate) {
        restoreSavedSession(candidate);
      }
      return;
    }

    if (action === "retry-scan") {
      if (previewUrlRef.current) {
        handleReanalyzeGemini();
      } else {
        const multi =
          SAMPLE_WASTE_ITEMS.find((s) => s.id === "multi-scene") ?? SAMPLE_WASTE_ITEMS[0];
        if (multi) {
          void loadSampleItem(multi.id, multi.imageUrl, multi.label);
        }
      }
      return;
    }

    if (action === "switch-to-normal") {
      handleChangeExperienceMode("beginner");
      return;
    }

    if (action === "switch-to-advanced") {
      handleChangeExperienceMode("advanced");
      return;
    }

    if (action === "toggle-experience-mode") {
      handleChangeExperienceMode(experienceMode === "advanced" ? "beginner" : "advanced");
      return;
    }

    if (action === "toggle-history-tray") {
      setShowHistoryTray((prev) => !prev);
      return;
    }

    if (action === "toggle-mask-edges") {
      if (experienceMode !== "advanced") {
        handleChangeExperienceMode("advanced");
      }
      setShowOverlays(true);
      setShowEdges((prev) => !prev);
      return;
    }

    if (action === "select-next-object") {
      if (allSessionObjects.length === 0) return;
      const currentIdx = allSessionObjects.findIndex(
        (obj) => obj.objectId === selectedObject?.objectId
      );
      const nextIdx = currentIdx >= 0 ? (currentIdx + 1) % allSessionObjects.length : 0;
      const nextObj = allSessionObjects[nextIdx];
      if (nextObj) {
        setSelectedObjectId(nextObj.objectId);
      }
      return;
    }

    if (action === "expand-object-sections") {
      setExpandObjectSectionsSignal((n) => n + 1);
      return;
    }

    if (action === "open-report-preview") {
      if (activeSession) {
        setReportPreviewOpen(true);
      }
      return;
    }

    if (action === "close-report-preview") {
      setReportPreviewOpen(false);
      return;
    }

    if (action === "export-json") {
      handleExportJson();
      return;
    }

    if (action === "export-txt") {
      handleExportText();
      return;
    }

    if (action === "copy-scan-report") {
      void handleCopyReport();
      return;
    }

    if (action === "open-feedback-modal") {
      setFeedbackTargetObjectId(
        selectedObject?.objectId ?? allSessionObjects[0]?.objectId ?? null
      );
      setFeedbackModalOpen(true);
      return;
    }

    if (action === "open-technical-deep-dive") {
      handleChangeExperienceMode("advanced");
      setTechnicalExpanded(true);
      return;
    }

    if (action === "close-technical-deep-dive") {
      setTechnicalExpanded(false);
    }
  });

  return (
    <section
      id="scanner"
      data-testid="view-scanner"
      className="scroll-mt-16 bg-[var(--eco-canvas)] py-5 sm:py-7 lg:scroll-mt-0"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {showScannerBreadcrumb && (
          <BreadcrumbBar
            testId="scanner-breadcrumb"
            className="mb-3"
            segments={[
              {
                id: "workspace",
                label: t.sidebarGroupWorkspace,
                onClick: onNavigateHome,
              },
              {
                id: "scanner",
                label: t.navScanner,
                onClick: () => {
                  setShowHistoryTray(false);
                  if (previewUrl || activeSession) {
                    resetScanner();
                  }
                },
              },
              ...(showHistoryTray && savedSessions.length > 0
                ? [
                    {
                      id: "saved-scans",
                      label: `Saved Scans (${savedSessions.length})`,
                      isCurrent: !activeScanLabel,
                    },
                  ]
                : []),
              ...(activeScanLabel
                ? [
                    {
                      id: "active-scan",
                      label: activeScanLabel,
                      onClick: selectedObjectLabel
                        ? () =>
                            document.getElementById("scanner")?.scrollIntoView({
                              behavior: "smooth",
                              block: "start",
                            })
                        : undefined,
                      isCurrent: !selectedObjectLabel,
                    },
                  ]
                : []),
              ...(selectedObjectLabel
                ? [
                    {
                      id: "selected-object",
                      label: selectedObjectLabel,
                      isCurrent: true,
                    },
                  ]
                : []),
            ]}
          />
        )}

        {/* Section Header + Mode Switcher + Saved Scans + Stage Progress */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: ECO_EASE }}
          className="flex flex-col justify-between gap-3.5 md:flex-row md:items-end"
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <p className="font-mono text-xs font-semibold text-[var(--eco-emerald-text)]">
                {isAdvancedMode
                  ? t.scannerKicker
                  : isBn
                    ? "স্মার্ট বর্জ্য শনাক্তকরণ"
                    : "AI Waste Sorting Assistant"}
              </p>

              {/* Non-Intrusive Gemini Startup Preflight Status Indicator */}
              {isOnline && geminiSession.status !== "idle" && (
                <div
                  data-testid="gemini-preflight-status"
                  data-gemini-status={geminiSession.status}
                  data-active-slot={geminiSession.activeSlot ?? ""}
                  role="status"
                  aria-live="polite"
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                    geminiSession.status === "ready"
                      ? "border-[var(--eco-border-strong)] bg-[var(--eco-surface)] text-[var(--eco-emerald-text)]"
                      : geminiSession.status === "no_usable_key"
                        ? "border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] text-[var(--eco-danger-text)]"
                        : geminiSession.status === "temporarily_unavailable"
                          ? "border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] text-[var(--eco-warn-text)]"
                          : "border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink-muted)]"
                  }`}
                >
                  {geminiSession.status === "checking" || geminiSession.status === "switching" ? (
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--eco-emerald-text)]" aria-hidden="true" />
                  ) : geminiSession.status === "ready" ? (
                    <CheckCircle2 className="h-3 w-3 shrink-0 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                  )}
                  <span>{geminiSession.message}</span>
                  {(geminiSession.activeSlot !== null || geminiSession.availableSlots.length > 0) && (
                    <>
                      <span aria-hidden="true" className="opacity-50">·</span>
                      <GeminiKeySwitcher variant="scanner" />
                    </>
                  )}
                  {(geminiSession.status === "no_usable_key" ||
                    geminiSession.status === "temporarily_unavailable") && (
                    <button
                      type="button"
                      data-testid="gemini-preflight-retry"
                      onClick={() => void geminiSession.retryPreflight()}
                      className="ml-1 cursor-pointer font-semibold underline hover:opacity-80"
                    >
                      Retry
                    </button>
                  )}
                </div>
              )}

              {/* Local Browser Model Status Indicator (Advanced Mode only) */}
              {isAdvancedMode && (
                <div
                  data-testid="local-model-status"
                  role="status"
                  aria-live="polite"
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                    localModelStatus === "ready"
                      ? "border-[var(--eco-border-strong)] bg-[var(--eco-surface)] text-[var(--eco-emerald-text)]"
                      : localModelStatus === "error"
                        ? "border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] text-[var(--eco-danger-text)]"
                        : "border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink-muted)]"
                  }`}
                >
                  {localModelStatus === "ready" ? (
                    <>
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                      <span>{isBn ? "YOLO ওয়ার্কার প্রস্তুত" : "Local YOLO Worker Ready"}</span>
                    </>
                  ) : localModelStatus === "error" ? (
                    <>
                      <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>{localModelError || "Local YOLO Worker Error"}</span>
                      <button
                        type="button"
                        onClick={() => void preloadYoloLocalizer().catch(() => {})}
                        className="ml-1 cursor-pointer underline hover:opacity-80"
                      >
                        Retry
                      </button>
                    </>
                  ) : (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin text-[var(--eco-emerald-text)]" aria-hidden="true" />
                      <span>{isBn ? "YOLO ওয়ার্কার লোড হচ্ছে…" : "Loading Local YOLO Worker…"}</span>
                    </>
                  )}
                </div>
              )}
            </div>

            <h1 className="mt-1 font-display text-2xl font-medium tracking-tight text-[var(--eco-ink-deep)] sm:text-3xl">
              {t.scannerTitle}
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-[var(--eco-ink-muted)]">
              {isAdvancedMode
                ? t.scannerSubtitle
                : isBn
                  ? "ছবি আপলোড করুন, ক্যামেরা ব্যবহার করুন অথবা একটি নমুনা ছবি বেছে নিয়ে বর্জ্যের ধরন ও সঠিক নিষ্পত্তির ধাপ জানুন।"
                  : "Upload a photo, use your camera, or try a compact sample image to identify waste items and see disposal steps."}
            </p>
          </div>

          <div
            data-tour="scanner-mode-and-history"
            className="flex flex-wrap items-center gap-2"
          >
            {scannerIntroDismissed && onRestoreScannerIntro && (
              <button
                type="button"
                onClick={onRestoreScannerIntro}
                data-testid="restore-scanner-intro-btn"
                className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2.5 py-1 text-xs font-medium text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)] sm:min-h-[34px]"
              >
                <HelpCircle className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                <span>{isBn ? "৩-ধাপ গাইড" : "Scanner guide"}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowHistoryTray((prev) => !prev)}
              aria-expanded={showHistoryTray}
              data-testid="toggle-scan-history-btn"
              className={`group eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold sm:min-h-[36px] ${
                showHistoryTray
                  ? "border-[var(--eco-emerald)] bg-[var(--eco-pill-bg)] text-[var(--eco-pill-text)]"
                  : "border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
              }`}
            >
              <History className="eco-icon-hover h-3.5 w-3.5" aria-hidden="true" />
              {isBn
                ? `সংরক্ষিত স্ক্যান (${savedSessions.length})`
                : `Saved Scans (${savedSessions.length})`}
            </button>

            {/* Normal Mode vs Advanced Mode Switcher */}
            <div className="inline-flex items-center gap-1.5">
              <div
                role="group"
                aria-label={isBn ? "স্ক্যানার মোড" : "Scanner information mode"}
                data-testid="scanner-experience-mode-toggle"
                className="inline-flex rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] p-0.5"
              >
                <button
                  type="button"
                  onClick={() => handleChangeExperienceMode("beginner")}
                  aria-pressed={experienceMode === "beginner"}
                  data-testid="mode-beginner-btn"
                  title="Normal Mode: clean, beginner-friendly view with clear detection results and disposal steps"
                  className={`inline-flex min-h-[36px] cursor-pointer items-center rounded-md px-2.5 py-1 text-xs font-semibold transition-colors sm:min-h-0 ${
                    experienceMode === "beginner"
                      ? "bg-[var(--eco-pill-bg)] text-[var(--eco-pill-text)] shadow-xs"
                      : "text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                  }`}
                >
                  {isBn ? "সাধারণ" : "Normal"}
                </button>
                <button
                  type="button"
                  onClick={() => handleChangeExperienceMode("advanced")}
                  aria-pressed={experienceMode === "advanced"}
                  data-testid="mode-advanced-btn"
                  title="Advanced Mode: YOLO worker localization, Sobel edges, overlay sliders, and 8-stream breakdown"
                  className={`inline-flex min-h-[36px] cursor-pointer items-center rounded-md px-2.5 py-1 text-xs font-semibold transition-colors sm:min-h-0 ${
                    experienceMode === "advanced"
                      ? "bg-[var(--eco-pill-bg)] text-[var(--eco-pill-text)] shadow-xs"
                      : "text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                  }`}
                >
                  {isBn ? "উন্নত" : "Advanced"}
                </button>
              </div>
              <InfoTooltip
                label={isBn ? "সাধারণ বনাম উন্নত মোড ব্যাখ্যা" : "Explain Normal vs Advanced mode"}
                title={isBn ? "সাধারণ বনাম উন্নত মোড" : "Normal vs. Advanced Mode"}
                body={
                  isBn
                    ? "সাধারণ মোডে সহজ ভাষায় ফলাফল ও করণীয় দেখা যায়। উন্নত মোডে ONNX মাস্ক, Sobel এজ, স্লাইডার ও টেকনিক্যাল তথ্য দেখা যায়—ছবি বা ফলাফল বদলায় না।"
                    : "Normal Mode keeps the scanner clean with plain disposal guidance. Advanced Mode unlocks CV layers, overlay sliders, and technical detection data without altering your active scan."
                }
                align="right"
                testId="tooltip-experience-mode"
              />
            </div>

            {/* Compact 3-Stage Progress Indicator */}
            <ol
              className="flex flex-wrap items-center gap-2 text-xs font-medium"
              aria-label={isBn ? "স্ক্যানার ধাপসমূহ" : "Scanner workflow stages"}
            >
              {[
                { num: 1, label: isBn ? "ছবি দিন" : "Input Image" },
                { num: 2, label: isBn ? "এআই বিশ্লেষণ" : "AI Analysis" },
                { num: 3, label: isBn ? "ফলাফল ও করণীয়" : "Results & Disposal" },
              ].map((step, idx) => {
                const done = currentStep > step.num;
                const active = currentStep === step.num;
                return (
                  <li key={step.num} className="flex items-center gap-1.5 whitespace-nowrap">
                    <span
                      className={`flex h-5 w-5 items-center justify-center rounded-md font-mono text-[10px] font-semibold transition-all duration-200 ${
                        done
                          ? "scale-100 bg-[var(--eco-emerald)] text-white"
                          : active
                            ? "scale-105 bg-[var(--eco-pill-bg)] text-[var(--eco-pill-text)] ring-2 ring-[var(--eco-emerald-text)]/25"
                            : "border border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink-muted)]"
                      }`}
                    >
                      {done ? <CheckCircle2 className="h-3 w-3" aria-hidden="true" /> : step.num}
                    </span>
                    <span className={active || done ? "font-semibold text-[var(--eco-ink)]" : "text-[var(--eco-ink-muted)]"}>
                      {step.label}
                    </span>
                    {idx < 2 && (
                      <span
                        className={`h-px w-2.5 transition-colors duration-200 ${
                          done ? "bg-[var(--eco-emerald)]" : "bg-[var(--eco-border-strong)]"
                        }`}
                        aria-hidden="true"
                      />
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
        </motion.div>

        {/* Compact Dismissible 3-Step Intro Strip (Keeps upload area above the fold) */}
        <AnimatePresence>
          {!scannerIntroDismissed && (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: ECO_EASE }}
              data-testid="scanner-onboarding-intro"
              className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[var(--eco-emerald-text)]/30 bg-[var(--eco-sage)]/55 px-3.5 py-2.5 text-xs"
            >
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  {isBn ? "দ্রুত গাইড:" : "How to scan:"}
                </span>
                <span className="text-[var(--eco-ink-muted)]">
                  <strong className="text-[var(--eco-ink)]">1.</strong>{" "}
                  {isBn ? "ছবি বা নমুনা দিন" : "Add photo or sample"}
                </span>
                <span className="text-[var(--eco-ink-muted)]">
                  <strong className="text-[var(--eco-ink)]">2.</strong>{" "}
                  {isBn ? "এআই সব বস্তু চিনবে" : "AI detects each item"}
                </span>
                <span className="text-[var(--eco-ink-muted)]">
                  <strong className="text-[var(--eco-ink)]">3.</strong>{" "}
                  {isBn ? "বস্তুতে ক্লিক করে করণীয় দেখুন" : "Tap an item for disposal steps"}
                </span>
              </div>

              {onDismissScannerIntro && (
                <button
                  type="button"
                  onClick={onDismissScannerIntro}
                  data-testid="dismiss-scanner-intro-btn"
                  className="eco-btn inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-ink)]"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                  <span>{isBn ? "লুকান" : "Dismiss"}</span>
                </button>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Collapsible Detection History, Search, Filter & Comparison Tray */}
        <AnimatePresence>
          {showHistoryTray && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
            >
              <SavedScansPanel
                language={language}
                savedSessions={savedSessions}
                activeSessionId={activeSession?.id ?? null}
                onClose={() => setShowHistoryTray(false)}
                onOpenSession={restoreSavedSession}
                onDeleteSession={handleDeleteSavedSessionInScanner}
                onStartSampleScan={() => {
                  setShowHistoryTray(false);
                  const multi = SAMPLE_WASTE_ITEMS[0];
                  if (multi) {
                    void loadSampleItem(multi.id, multi.imageUrl, multi.label);
                  }
                }}
                onUploadScan={() => {
                  setShowHistoryTray(false);
                  fileInputRef.current?.click();
                }}
              />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Main 2-Column 3-Stage Workspace */}
        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
          {/* LEFT STICKY COLUMN: STAGE 1 — INPUT IMAGE */}
          <div
            data-testid="scanner-stage-1"
            data-tour="scanner-input"
            data-tour-target="scanner-workspace"
            className="flex flex-col justify-between rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4 sm:p-5 scroll-mt-20 lg:sticky lg:top-20 lg:col-span-4"
          >
            <div>
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--eco-emerald-text)]">
                    {isBn ? "ধাপ ১" : "Stage 1"}
                  </p>
                  <h2 className="text-sm font-semibold text-[var(--eco-ink)]">
                    {isBn ? "ইনপুট ছবি" : "Input Image"}
                  </h2>
                </div>
                {(previewUrl || cameraOpen || activeSession || isBatchMode) && (
                  <button
                    type="button"
                    onClick={resetScanner}
                    data-testid="scanner-reset-btn"
                    className="group eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1 rounded-md px-2 text-xs font-medium text-[var(--eco-ink-muted)] hover:text-[var(--eco-emerald-text)] sm:min-h-0 sm:px-0"
                  >
                    <RefreshCw className="eco-icon-hover h-3.5 w-3.5" aria-hidden="true" />
                    {isBn ? "রিসেট" : "Reset"}
                  </button>
                )}
              </div>

              {cameraOpen ? (
                <div className="overflow-hidden rounded-xl border border-[var(--eco-border)] bg-[#0A1D15]">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    autoPlay
                    className="aspect-[4/3] w-full object-cover"
                  />
                  <div className="flex items-center justify-between gap-2 bg-[#0C231A] p-3">
                    <button
                      type="button"
                      onClick={stopCamera}
                      className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#2D5242] px-3 py-1.5 text-xs font-medium text-[#D3E2DA] hover:bg-[#143528]"
                    >
                      <X className="h-3.5 w-3.5" /> {isBn ? "বাতিল" : "Cancel"}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void captureFromCamera()}
                      className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#10B981] px-4 py-1.5 text-xs font-semibold text-[#041E14] hover:bg-[#34D399] disabled:cursor-not-allowed disabled:opacity-55"
                    >
                      <Camera className="h-3.5 w-3.5" /> {isBn ? "ছবি তুলুন" : "Capture"}
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  data-testid="scanner-dropzone"
                  data-tour="batch-upload-zone"
                  data-drag-active={dragActive ? "true" : "false"}
                  onDragEnter={(e) => {
                    e.preventDefault();
                    if (isBusy) return;
                    dragDepthRef.current += 1;
                    setDragActive(true);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (!isBusy && !dragActive) setDragActive(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
                    if (dragDepthRef.current === 0) {
                      setDragActive(false);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    dragDepthRef.current = 0;
                    setDragActive(false);
                    if (isBusy) return;
                    const droppedFiles = Array.from(e.dataTransfer.files ?? []);
                    if (droppedFiles.length > 0) {
                      void handleBatchFilesAdded(droppedFiles);
                    }
                  }}
                  className={`relative flex min-h-[185px] flex-col items-center justify-center overflow-hidden rounded-xl border-2 border-dashed p-3.5 text-center transition-all duration-200 ${
                    dragActive
                      ? "scale-[1.015] border-[var(--eco-emerald)] bg-[var(--eco-lime-tint-bg)] shadow-[0_0_0_4px_rgba(16,185,129,0.16)]"
                      : "border-[var(--eco-border-strong)] bg-[var(--eco-surface-alt)] hover:border-[var(--eco-emerald-text)]"
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                    aria-label={
                      isBn
                        ? `১ থেকে ${MAX_BATCH_IMAGES}টি বর্জ্যের ছবি আপলোড করুন`
                        : `Upload up to ${MAX_BATCH_IMAGES} waste photos`
                    }
                    onChange={(e) => {
                      const picked = Array.from(e.target.files ?? []);
                      if (picked.length > 0) {
                        void handleBatchFilesAdded(picked);
                      }
                    }}
                    className="sr-only"
                  />

                  <AnimatePresence>
                    {dragActive && (
                      <motion.div
                        key="drag-overlay"
                        initial={{ opacity: 0, scale: 0.96 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.96 }}
                        transition={{ duration: 0.16, ease: ECO_EASE }}
                        className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-[var(--eco-lime-tint-bg)]/90 p-4 backdrop-blur-[1px]"
                      >
                        <div className="eco-dropzone-active-icon flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--eco-emerald)] text-white shadow-sm">
                          <Upload className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <p className="text-xs font-semibold text-[var(--eco-lime-tint-text)]">
                          {isBn ? "এআই স্ক্যান শুরু করতে ছবি ছাড়ুন" : "Drop waste photo to start AI scan"}
                        </p>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <AnimatePresence mode="wait" initial={false}>
                    {previewUrl && !isBatchMode ? (
                      <motion.div
                        key={`preview-${previewUrl}`}
                        initial={{ opacity: 0, scale: 0.97 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.97 }}
                        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                        className="w-full space-y-2"
                      >
                        <div className="overflow-hidden rounded-lg border border-[var(--eco-border)] bg-[#0A1D15]">
                          <img
                            src={previewUrl}
                            alt={
                              imageSource?.label ||
                              activeSession?.imageLabel ||
                              "Selected waste preview"
                            }
                            referrerPolicy="no-referrer"
                            className="mx-auto max-h-[155px] w-full object-contain"
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2 text-xs text-[var(--eco-ink-muted)]">
                          <span className="truncate font-semibold text-[var(--eco-ink)]">
                            {imageSource?.label || activeSession?.imageLabel || (isBn ? "সংরক্ষিত স্ক্যান" : "Saved scan")}
                          </span>
                          <div className="flex shrink-0 items-center gap-1 sm:gap-2.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void startCamera()}
                              title={isBn ? "ক্যামেরা দিয়ে নতুন ছবি তুলুন" : "Capture a new photo with your camera"}
                              className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center rounded-md px-2 font-medium text-[var(--eco-ink-muted)] hover:text-[var(--eco-emerald-text)] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-0 sm:px-0"
                            >
                              {isBn ? "ক্যামেরা" : "Camera"}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => fileInputRef.current?.click()}
                              className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center rounded-md px-2 font-semibold text-[var(--eco-emerald-text)] hover:underline disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-0 sm:px-0"
                            >
                              {isBn ? "ছবি যোগ / বদলান" : "Add / Replace"}
                            </button>
                          </div>
                        </div>
                      </motion.div>
                    ) : (
                      <motion.div
                        key="empty-upload"
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.16 }}
                        className="space-y-2.5"
                      >
                        <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-emerald-text)]">
                          <Upload className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <div>
                          <p className="text-sm font-semibold text-[var(--eco-ink)]">
                            {isBatchMode
                              ? isBn
                                ? `আরও ছবি যোগ করুন (${batchItems.length}/${MAX_BATCH_IMAGES})`
                                : `Drop or add more images (${batchItems.length}/${MAX_BATCH_IMAGES})`
                              : t.uploadTitle}
                          </p>
                          <p className="mt-1 text-xs text-[var(--eco-ink-muted)]">
                            {isBn
                              ? `১টি ছবি বা একসাথে সর্বোচ্চ ${MAX_BATCH_IMAGES}টি ছবি (JPG, PNG, WEBP) আপলোড করুন।`
                              : `Upload 1 photo or select up to ${MAX_BATCH_IMAGES} images per batch (JPG, PNG, WEBP).`}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
                          <button
                            ref={chooseImageBtnRef}
                            type="button"
                            disabled={isBusy || batchItems.length >= MAX_BATCH_IMAGES}
                            aria-busy={isPreparingUpload}
                            onClick={() => fileInputRef.current?.click()}
                            data-testid="choose-image-btn"
                            className="group eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] disabled:cursor-not-allowed disabled:opacity-55"
                          >
                            {isPreparingUpload ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Upload className="eco-icon-hover h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            {isPreparingUpload
                              ? isBn
                                ? "ছবি প্রস্তুত হচ্ছে…"
                                : "Preparing images…"
                              : isBn
                                ? `ছবি বেছে নিন (সর্বোচ্চ ${MAX_BATCH_IMAGES}টি)`
                                : `Choose Images (Up to ${MAX_BATCH_IMAGES})`}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void startCamera()}
                            className="group eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)] disabled:cursor-not-allowed disabled:opacity-55"
                          >
                            <Camera className="eco-icon-hover h-3.5 w-3.5" aria-hidden="true" />
                            {isBn ? "ক্যামেরা" : "Camera"}
                          </button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}

              {/* Five-Image Batch Queue Preview & Controls */}
              {isBatchMode && (
                <BatchUploadPanel
                  language={language}
                  items={batchItems}
                  isRunning={isBatchRunning}
                  validationMessage={batchValidationMessage}
                  onDismissValidation={() => setBatchValidationMessage(null)}
                  onAddMoreClick={() => fileInputRef.current?.click()}
                  onRemoveItem={handleRemoveBatchItem}
                  onReplaceItem={(id, file) => void handleReplaceBatchItem(id, file)}
                  onRetryItem={(id) => void handleRetryBatchItem(id)}
                  onClearAll={handleClearBatch}
                />
              )}

              {cameraError && (
                <p
                  className="mt-2.5 rounded-lg border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-3 py-2 text-xs font-medium text-[var(--eco-danger-text)]"
                  role="alert"
                >
                  {cameraError}
                </p>
              )}

              {!isOnline && (
                <p
                  role="status"
                  className="mt-2.5 rounded-lg border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] px-3 py-2 text-[11px] leading-relaxed text-[var(--eco-warn-text)]"
                >
                  {isAdvancedMode
                    ? isBn
                      ? "অফলাইন মোড: স্থানীয় ONNX ও Sobel বিশ্লেষণ কাজ করবে; ক্লাউড Gemini সংযোগ ফিরলে চালু হবে।"
                      : "Offline mode: Local YOLO localization & Sobel edges still run in-browser; Gemini Vision resumes once online."
                    : isBn
                      ? "অফলাইন মোড: বিস্তারিত এআই পরামর্শের জন্য ইন্টারনেট সংযোগ প্রয়োজন।"
                      : "Offline mode: Connect to the internet for detailed item guidance."}
                </p>
              )}

              {/* Expandable Upload & Camera Tips (Progressive Disclosure) */}
              <div className="mt-2.5 rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)]">
                <button
                  type="button"
                  onClick={() => setShowInputTips((prev) => !prev)}
                  aria-expanded={showInputTips}
                  data-testid="toggle-input-tips-btn"
                  className="flex min-h-[38px] w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-left text-[11px] font-medium text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)] sm:min-h-0"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <HelpCircle className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                    {isBn ? "ছবি আপলোড ও ক্যামেরা পরামর্শ" : "Upload & camera tips"}
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform duration-150 ${
                      showInputTips ? "rotate-180 text-[var(--eco-emerald-text)]" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>
                {showInputTips && (
                  <ul
                    data-testid="input-tips-list"
                    className="space-y-1.5 border-t border-[var(--eco-border-subtle)] px-3 py-2 text-[11px] leading-relaxed text-[var(--eco-ink-muted)]"
                  >
                    {isBn ? (
                      <>
                        <li>• একাধিক বস্তু পরিষ্কারভাবে আলাদা করার জন্য উজ্জ্বল আলোতে ছবি তুলুন।</li>
                        <li>• ফাইল আপলোড, ড্র্যাগ-অ্যান্ড-ড্রপ বা ক্যামেরা থেকে JPG, PNG ও WEBP ছবি সমর্থিত।</li>
                        <li>• কারিগরি স্তর ও স্লাইডার দেখতে উপরে <strong className="text-[var(--eco-ink)]">উন্নত</strong> মোড বেছে নিন।</li>
                      </>
                    ) : (
                      <>
                        <li>• Separate overlapping objects in bright lighting for clearer multi-object boxes.</li>
                        <li>• Supports JPG, PNG, and WEBP photos from file upload, drag-and-drop, or camera.</li>
                        <li>• Switch to <strong className="text-[var(--eco-ink)]">Advanced</strong> at the top for CV layers and overlay sliders.</li>
                      </>
                    )}
                  </ul>
                )}
              </div>

              {/* Compact Expandable Sample Image Gallery */}
              <div
                data-testid="sample-gallery-section"
                className="mt-3 rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)]/75"
              >
                <button
                  type="button"
                  onClick={() => setSamplesExpanded((prev) => !prev)}
                  aria-expanded={samplesExpanded}
                  data-testid="toggle-samples-btn"
                  className="flex min-h-[38px] w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold text-[var(--eco-ink)] hover:text-[var(--eco-emerald-text)] sm:min-h-0"
                >
                  <span className="flex items-center gap-1.5">
                    <span>{isBn ? "নমুনা ছবি দিয়ে চেষ্টা করুন" : "Try a sample image"}</span>
                    <span className="rounded bg-[var(--eco-sage)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--eco-emerald-text)]">
                      {SAMPLE_WASTE_ITEMS.length}
                    </span>
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-[var(--eco-ink-muted)] transition-transform duration-150 ${
                      samplesExpanded ? "rotate-180 text-[var(--eco-emerald-text)]" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {samplesExpanded && (
                  <div className="space-y-1.5 border-t border-[var(--eco-border-subtle)] p-2">
                    {/* Compact Featured Multi-Object 5-Item Scene Strip */}
                    {SAMPLE_WASTE_ITEMS.filter((s) => s.isMultiObject).map((sample) => {
                      const isSelected = previewUrl === sample.imageUrl;
                      const isLoadingThis = loadingSampleId === sample.id;
                      return (
                        <button
                          key={sample.id}
                          type="button"
                          disabled={isBusy}
                          data-tour={sample.id === "multi-scene" ? "sample-multi-scene" : undefined}
                          data-testid={`sample-card-${sample.id}`}
                          onClick={() => void loadSampleItem(sample.id, sample.imageUrl, sample.label)}
                          className={`group eco-card-interactive relative flex w-full cursor-pointer items-center gap-2.5 overflow-hidden rounded-lg border bg-[var(--eco-surface)] p-1.5 text-left disabled:cursor-not-allowed disabled:opacity-65 ${
                            isSelected
                              ? "border-[var(--eco-emerald-text)] ring-2 ring-[var(--eco-emerald-text)]/35"
                              : "border-[var(--eco-emerald-text)]/40 hover:border-[var(--eco-emerald-text)]"
                          }`}
                        >
                          <div className="relative h-11 w-16 shrink-0 overflow-hidden rounded-md bg-[#0A1D15]">
                            <img
                              src={sample.thumbnailUrl ?? sample.imageUrl}
                              loading="lazy"
                              decoding="async"
                              alt=""
                              referrerPolicy="no-referrer"
                              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                            />
                            {isLoadingThis && (
                              <span className="absolute inset-0 flex items-center justify-center bg-[#0C231A]/70 text-white">
                                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#A3E635]" aria-hidden="true" />
                              </span>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="truncate text-xs font-semibold text-[var(--eco-ink)]">
                                {sample.label}
                              </span>
                              <span className="shrink-0 rounded bg-[var(--eco-sage)] px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[var(--eco-emerald-text)]">
                                {isBn ? "৫টি বস্তু" : "5 OBJECTS"}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate text-[10.5px] text-[var(--eco-ink-muted)]">
                              {isBn
                                ? "একই ছবিতে একাধিক বর্জ্য পরীক্ষা করুন"
                                : "Multi-item mixed waste test photo"}
                            </p>
                          </div>
                        </button>
                      );
                    })}

                    {/* Compact 2x2 Thumbnail Strip for Individual Samples */}
                    <div className="grid grid-cols-2 gap-1.5">
                      {SAMPLE_WASTE_ITEMS.filter((s) => !s.isMultiObject).map((sample) => {
                        const isSelected = previewUrl === sample.imageUrl;
                        const isLoadingThis = loadingSampleId === sample.id;
                        return (
                          <button
                            key={sample.id}
                            type="button"
                            disabled={isBusy}
                            data-testid={`sample-card-${sample.id}`}
                            onClick={() => void loadSampleItem(sample.id, sample.imageUrl, sample.label)}
                            className={`group eco-card-interactive relative flex cursor-pointer items-center gap-2 overflow-hidden rounded-lg border bg-[var(--eco-surface)] p-1.5 text-left disabled:cursor-not-allowed disabled:opacity-65 ${
                              isSelected
                                ? "border-[var(--eco-emerald-text)] ring-2 ring-[var(--eco-emerald-text)]/35"
                                : "border-[var(--eco-border)] hover:border-[var(--eco-emerald-text)]"
                            }`}
                          >
                            <div className="relative h-8 w-9 shrink-0 overflow-hidden rounded bg-[#0A1D15]">
                              <img
                                src={sample.thumbnailUrl ?? sample.imageUrl}
                                loading="lazy"
                                decoding="async"
                                alt=""
                                referrerPolicy="no-referrer"
                                className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                              />
                              {isLoadingThis && (
                                <span className="absolute inset-0 flex items-center justify-center bg-[#0C231A]/70 text-white">
                                  <Loader2 className="h-3 w-3 animate-spin text-[#A3E635]" aria-hidden="true" />
                                </span>
                              )}
                            </div>
                            <span className="min-w-0 flex-1 text-[11px] font-medium leading-tight text-[var(--eco-ink)] line-clamp-2">
                              {sample.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {/* Quick 5-Image Batch Sample Loader */}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={loadDemoFiveImageBatch}
                      data-testid="load-demo-batch-btn"
                      className="eco-btn flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--eco-emerald-text)]/40 bg-[var(--eco-sage)]/55 px-2.5 py-2 text-left text-xs font-semibold text-[var(--eco-emerald-text)] hover:border-[var(--eco-emerald-text)] hover:bg-[var(--eco-sage)] disabled:cursor-not-allowed disabled:opacity-55"
                    >
                      <span>
                        {isBn
                          ? "৫টি নমুনা ছবি একসাথে লোড করুন (ব্যাচ)"
                          : "Load 5-Image Demo Batch"}
                      </span>
                      <span className="rounded bg-[var(--eco-surface)] px-1.5 py-0.5 font-mono text-[10px] font-semibold">
                        {Math.min(SAMPLE_WASTE_ITEMS.length, MAX_BATCH_IMAGES)}/{MAX_BATCH_IMAGES}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Explicit User Consent for Private Cloud Storage + Primary Analyse Button */}
            <div className="mt-5 space-y-3 border-t border-[var(--eco-border-subtle)] pt-4">
              <div
                data-testid="cloud-storage-consent-box"
                className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] p-3"
              >
                <label className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={cloudStorageConsent}
                    onChange={(e) => handleToggleCloudConsent(e.target.checked)}
                    data-testid="cloud-storage-consent-checkbox"
                    className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[#10B981]"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--eco-ink)]">
                      <Cloud className="h-3.5 w-3.5 shrink-0 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                      {isBn
                        ? "মূল ছবি ও এআই চিহ্নিত কপি ক্লাউডে সংরক্ষণের সম্মতি"
                        : "Save original + AI annotated photos to private Cloud Archive"}
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-relaxed text-[var(--eco-ink-muted)]">
                      {isBn
                        ? "ঐচ্ছিক সম্মতি: সফল স্ক্যানের পর আপনার মূল ছবি এবং এআই বক্স-চিহ্নিত কপি উভয়ই ব্যক্তিগতভাবে সংরক্ষিত হবে। ব্যর্থ স্ক্যান আপলোড করা হয় না।"
                        : "Optional opt-in: archives both the untouched original photograph and an AI-annotated copy with detection boxes privately after a successful scan. Failed scans are never uploaded."}
                    </span>
                  </span>
                </label>

                {!supabaseConfigured && cloudStorageConsent && !supabaseDiagnostic.ok && (
                  <div
                    data-testid="cloud-config-diagnostic"
                    className="mt-2 rounded-md border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] px-2.5 py-1.5 text-[10.5px] leading-relaxed text-[var(--eco-warn-text)]"
                  >
                    <p className="flex items-start gap-1.5 font-semibold">
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>{supabaseDiagnostic.message}</span>
                    </p>
                    {supabaseDiagnostic.hint && (
                      <p className="mt-0.5 pl-4 text-[10px] opacity-90">
                        {supabaseDiagnostic.hint}
                      </p>
                    )}
                  </div>
                )}

                {cloudSyncStatus.state !== "idle" && (
                  <div
                    data-testid="cloud-sync-status-line"
                    className={`mt-2 flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-[11px] leading-snug ${
                      cloudSyncStatus.state === "saved"
                        ? "border-[var(--eco-emerald-text)]/30 bg-[var(--eco-sage)]/45 font-medium text-[var(--eco-emerald-text)]"
                        : cloudSyncStatus.state === "error"
                          ? "border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] font-medium text-[var(--eco-warn-text)]"
                          : "border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] text-[var(--eco-ink-muted)]"
                    }`}
                  >
                    {cloudSyncStatus.state === "uploading" ? (
                      <>
                        <Loader2 className="mt-0.5 h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
                        <span>
                          {isBn
                            ? "এআই চিহ্নিত কপি তৈরি ও উভয় ছবি ক্লাউডে সংরক্ষণ হচ্ছে…"
                            : cloudSyncStatus.savedCount
                              ? `Saving dual scans (original + AI annotated) (${cloudSyncStatus.savedCount} saved, ${cloudSyncStatus.inFlightCount ?? 1} uploading)…`
                              : "Generating AI annotated copy & saving dual images to Cloud Archive…"}
                        </span>
                      </>
                    ) : cloudSyncStatus.state === "saved" ? (
                      <>
                        <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>
                          {isBn
                            ? "মূল ছবি ও এআই চিহ্নিত কপি ক্লাউড আর্কাইভে সংরক্ষিত হয়েছে"
                            : cloudSyncStatus.savedCount && cloudSyncStatus.savedCount > 1
                              ? `Saved ${cloudSyncStatus.savedCount} dual scans (original + AI annotated) to Cloud Archive`
                              : "Saved untouched original + AI annotated copy to Cloud Archive"}
                        </span>
                      </>
                    ) : cloudSyncStatus.state === "skipped" ? (
                      <>
                        <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0 text-[var(--eco-ink-muted)]" aria-hidden="true" />
                        <span>
                          {cloudSyncStatus.detail ||
                            (isBn
                              ? "ক্লাউড আপলোড এড়িয়ে যাওয়া হয়েছে।"
                              : "Cloud upload skipped.")}
                        </span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p>
                            {cloudSyncStatus.savedCount && cloudSyncStatus.savedCount > 0
                              ? `${cloudSyncStatus.savedCount} saved, ${cloudSyncStatus.failedCount ?? 1} failed — `
                              : ""}
                            {cloudSyncStatus.detail ||
                              (isBn
                                ? "ক্লাউড সংরক্ষণ ব্যর্থ হয়েছে (লোকাল স্ক্যান নিরাপদ)"
                                : "Cloud save failed (local results kept)")}
                          </p>
                          {cloudSyncStatus.hint && (
                            <p className="text-[10px] opacity-85">
                              {cloudSyncStatus.hint}
                            </p>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handleReanalyzeGemini}
                disabled={(!previewUrl && !isBatchMode) || isLoadingSample || isBusy}
                aria-busy={isBusy}
                data-testid="analyse-waste-btn"
                data-tour="batch-analyse-btn"
                className="group eco-btn flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-[var(--eco-emerald)] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[var(--eco-emerald-hover)] disabled:cursor-not-allowed disabled:bg-[var(--eco-sage-strong)] disabled:text-[var(--eco-ink-subtle)]"
              >
                {isBatchRunning ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>
                      {isBn
                        ? `ব্যাচ স্ক্যান চলছে (${batchProgress.completed}/${batchProgress.total})…`
                        : `Scanning Batch (${batchProgress.completed}/${batchProgress.total})…`}
                    </span>
                  </>
                ) : isBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>{stageCopy.label}</span>
                  </>
                ) : isLoadingSample ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    {isBn ? "নমুনা ছবি লোড হচ্ছে…" : "Loading sample photo…"}
                  </>
                ) : isBatchMode ? (
                  <>
                    <ScanLine className="eco-icon-hover h-4 w-4" aria-hidden="true" />
                    <span>
                      {isBn
                        ? `ব্যাচ বিশ্লেষণ করুন (${batchItems.length}টি ছবি)`
                        : `Analyse Batch (${batchItems.length} ${
                            batchItems.length === 1 ? "Image" : "Images"
                          })`}
                    </span>
                  </>
                ) : (
                  <>
                    <ScanLine className="eco-icon-hover h-4 w-4" aria-hidden="true" />
                    {t.analyseButton}
                  </>
                )}
              </button>

              <p
                className="mt-2.5 text-xs leading-relaxed text-[var(--eco-ink-muted)]"
                role="status"
                aria-live="polite"
                data-testid="scanner-status-message"
              >
                {statusMessage}
              </p>
            </div>
          </div>

          {/* RIGHT WORKSPACE COLUMN: BATCH MODE OR SINGLE-IMAGE STAGE 2 + STAGE 3 */}
          <div className="space-y-5 lg:col-span-8">
            {isBatchMode ? (
              <div className="space-y-5" data-testid="batch-workspace-column">
                <CombinedBatchReportPanel
                  language={language}
                  items={batchItems}
                  isRunning={isBatchRunning}
                  onFocusImageReport={(id) => setFocusedBatchImageId(id)}
                  onRetryImage={(id) => void handleRetryBatchItem(id)}
                  onExportDownload={triggerDownload}
                />

                <BatchIndividualReportsPanel
                  language={language}
                  items={batchItems}
                  experienceMode={experienceMode}
                  focusedImageId={focusedBatchImageId}
                  isBatchRunning={isBatchRunning}
                  onRetryImage={(id) => void handleRetryBatchItem(id)}
                  onFindCentersForCategory={onFindCentersForCategory}
                  onOpenDisposalGuide={onOpenDisposalGuide}
                  onAskEcoGuideAboutObject={onAskEcoGuideAboutObject}
                />
              </div>
            ) : (
              <>
            {/* STAGE 2 — AI ANALYSIS */}
            <section
              aria-label="Stage 2: AI Analysis"
              data-testid="scanner-stage-2"
              data-tour="scanner-stage-2"
              className="flex scroll-mt-20 flex-col gap-4 rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--eco-border-subtle)] pb-3.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div>
                    <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--eco-emerald-text)]">
                      {isAdvancedMode
                        ? isBn
                          ? "ধাপ ২ · ইনপুট → স্থানীয় CV → সমন্বিত বিশ্লেষণ"
                          : "Stage 2 · Input → Local CV → Fused Analysis"
                        : isBn
                          ? "ধাপ ২ · এআই স্ক্যান"
                          : "Stage 2 · AI Detection"}
                    </p>
                    <h2 className="text-sm font-semibold text-[var(--eco-ink)]">
                      {isAdvancedMode
                        ? isBn
                          ? "এআই বিশ্লেষণ ও মাল্টি-লেয়ার কম্পিউটার ভিশন"
                          : "AI Analysis & Multi-Layer Computer Vision"
                        : isBn
                          ? "শনাক্তকৃত বস্তু ও ছবির প্রিভিউ"
                          : "AI Scan & Object Detection"}
                    </h2>
                  </div>
                  {isRestoredHistoryView && (
                    <span className="font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                      · {isBn ? "সংরক্ষিত স্ক্যান" : "Saved Scan"}
                    </span>
                  )}
                </div>
                {earnedPoints > 0 && (
                  <motion.span
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ duration: 0.2 }}
                    className="inline-flex items-center gap-1 rounded-md bg-[var(--eco-lime-tint-bg)] px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-[var(--eco-lime-tint-text)]"
                  >
                    <Sparkles className="h-3 w-3" aria-hidden="true" />+{earnedPoints} EcoPoints
                    {dailyBonus ? " · Daily Bonus" : ""}
                  </motion.span>
                )}
              </div>

              {/* Structured Input Validation / Decode Error Card (never silently wipes valid prior session) */}
              <AnimatePresence>
                {inputErrorInfo && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.16 }}
                  >
                    <StructuredErrorCard
                      error={inputErrorInfo}
                      language={language}
                      testId="invalid-image-error-card"
                      retryTestId="invalid-image-choose-another-btn"
                      retryLabel={isBn ? "বৈধ ছবি বেছে নিন" : "Choose Valid Photo"}
                      onRetry={() => {
                        setInputError(null);
                        setInputErrorInfo(null);
                        fileInputRef.current?.click();
                      }}
                      onDismiss={() => {
                        setInputError(null);
                        setInputErrorInfo(null);
                      }}
                    />
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Real Stage-Accurate Active Scan Progress Banner (no fabricated percentages) */}
              <AnimatePresence>
                {showActiveStageProgress && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.16, ease: ECO_EASE }}
                    data-testid="scanner-stage-progress"
                    data-stage={stageCopy.stage}
                    role="status"
                    aria-live="polite"
                    className="rounded-xl border border-[var(--eco-emerald-text)]/35 bg-[var(--eco-sage)]/70 p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Loader2
                          className="h-4 w-4 shrink-0 animate-spin text-[var(--eco-emerald-text)]"
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[var(--eco-ink)]">
                            {stageCopy.label}
                          </p>
                          <p className="mt-0.5 text-[11px] text-[var(--eco-ink-muted)]">
                            {stageCopy.detail}
                          </p>
                        </div>
                      </div>
                      {stageCopy.stepIndex > 0 && (
                        <span className="shrink-0 rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums text-[var(--eco-emerald-text)]">
                          {isBn
                            ? `ধাপ ${stageCopy.stepIndex}/${stageCopy.totalSteps}`
                            : `Step ${stageCopy.stepIndex} of ${stageCopy.totalSteps}`}
                        </span>
                      )}
                    </div>

                    <div
                      role="progressbar"
                      aria-valuetext={stageCopy.label}
                      className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--eco-surface)]"
                    >
                      <div className="eco-shimmer h-full w-full rounded-full bg-[var(--eco-emerald-text)]/45" />
                    </div>

                    <ol className="mt-2.5 grid grid-cols-5 gap-1.5 text-[10px]">
                      {stageCopy.shortSteps.map((step, idx) => {
                        const stepNum = idx + 1;
                        const isDone = stageCopy.stepIndex > stepNum;
                        const isCurrent = stageCopy.stepIndex === stepNum;
                        return (
                          <li
                            key={step.id}
                            className={`flex items-center justify-center gap-1 truncate rounded-md border px-1.5 py-1 font-medium ${
                              isDone
                                ? "border-[var(--eco-emerald-text)]/40 bg-[var(--eco-surface)] text-[var(--eco-emerald-text)]"
                                : isCurrent
                                  ? "border-[var(--eco-emerald)] bg-[var(--eco-emerald)] font-semibold text-white"
                                  : "border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] text-[var(--eco-ink-subtle)]"
                            }`}
                          >
                            {isDone && (
                              <CheckCircle2 className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                            )}
                            <span className="truncate">{step.shortLabel}</span>
                          </li>
                        );
                      })}
                    </ol>
                  </motion.div>
                )}
              </AnimatePresence>

              {!previewUrl ? (
                <div className="space-y-4">
                  {isAdvancedMode ? (
                    <div className="rounded-xl border border-dashed border-[var(--eco-border-strong)] bg-[var(--eco-surface-alt)] p-4">
                      <p className="text-sm font-semibold text-[var(--eco-ink)]">
                        {isBn
                          ? "ওভারলে দেখতে বাম দিক থেকে ছবি আপলোড বা নমুনা বেছে নিন"
                          : "Upload an image or select a Studio Sample on the left to inspect overlays"}
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--eco-ink-muted)]">
                        {isBn
                          ? "ছবি স্ক্যান করলে স্থানীয় সেগমেন্টেশন ও এজ ডিটেকশন তাৎক্ষণিকভাবে চলে এবং ৮-শ্রেণির ফলাফলের সাথে যুক্ত হয়।"
                          : "When you scan a photo, EVO runs local browser segmentation + edge detection immediately, then fuses individual bounding boxes and 8-category disposal guidance."}
                      </p>

                      <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                        <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] p-3">
                          <span className="font-mono text-[10px] font-semibold text-[var(--eco-emerald-text)]">
                            01 · INPUT
                          </span>
                          <p className="mt-0.5 text-xs font-semibold text-[var(--eco-ink)]">
                            Photo Capture
                          </p>
                          <p className="mt-0.5 text-[11px] text-[var(--eco-ink-muted)]">
                            Validates image dimensions and prepares pixel tensors locally.
                          </p>
                        </div>
                        <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] p-3">
                          <span className="font-mono text-[10px] font-semibold text-[var(--eco-emerald-text)]">
                            02 · LOCAL CV
                          </span>
                          <p className="mt-0.5 text-xs font-semibold text-[var(--eco-ink)]">
                            Segmentation &amp; Edges
                          </p>
                          <p className="mt-0.5 text-[11px] text-[var(--eco-ink-muted)]">
                            Generates mask &amp; Sobel edge wireframes right inside your browser.
                          </p>
                        </div>
                        <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] p-3">
                          <span className="font-mono text-[10px] font-semibold text-[var(--eco-emerald-text)]">
                            03 · FUSED ANALYSIS
                          </span>
                          <p className="mt-0.5 text-xs font-semibold text-[var(--eco-ink)]">
                            Multi-Object Guidance
                          </p>
                          <p className="mt-0.5 text-[11px] text-[var(--eco-ink-muted)]">
                            Merges boxes via NMS (IoU 0.45) with step-by-step bin advice.
                          </p>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-[var(--eco-border-strong)] bg-[var(--eco-surface-alt)] p-5 text-center sm:text-left">
                      <p className="text-sm font-semibold text-[var(--eco-ink)]">
                        {isBn
                          ? "বাম দিক থেকে একটি ছবি আপলোড করুন বা নমুনা বেছে নিন"
                          : "Upload a waste photo or choose a sample image on the left"}
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--eco-ink-muted)]">
                        {isBn
                          ? "এআই ছবিতে থাকা প্রতিটি বর্জ্য বস্তু আলাদাভাবে চিহ্নিত করে এবং কীভাবে পরিষ্কার ও রিসাইকেল করতে হবে তা জানিয়ে দেবে।"
                          : "EVO will outline every waste item in your photo and show simple preparation, safety, and recycling steps below."}
                      </p>
                      <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                        <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] p-3">
                          <p className="text-xs font-semibold text-[var(--eco-ink)]">
                            {isBn ? "১. ছবি যোগ করুন" : "1. Add a Photo"}
                          </p>
                          <p className="mt-0.5 text-[11px] text-[var(--eco-ink-muted)]">
                            {isBn
                              ? "আপলোড করুন, ক্যামেরা দিয়ে তুলুন বা নমুনা বেছে নিন।"
                              : "Upload, snap with your camera, or pick a quick sample."}
                          </p>
                        </div>
                        <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] p-3">
                          <p className="text-xs font-semibold text-[var(--eco-ink)]">
                            {isBn ? "২. প্রতিটি বস্তু চিনুন" : "2. Spot Each Item"}
                          </p>
                          <p className="mt-0.5 text-[11px] text-[var(--eco-ink-muted)]">
                            {isBn
                              ? "প্লাস্টিক, ধাতু, কাগজ বা জৈব বর্জ্য আলাদাভাবে শনাক্ত হয়।"
                              : "Multiple items in one photo are detected and labeled clearly."}
                          </p>
                        </div>
                        <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] p-3">
                          <p className="text-xs font-semibold text-[var(--eco-ink)]">
                            {isBn ? "৩. সঠিক ডাস্টবিন ও কেন্দ্র" : "3. Sort & Recycle"}
                          </p>
                          <p className="mt-0.5 text-[11px] text-[var(--eco-ink-muted)]">
                            {isBn
                              ? "পরিষ্কার করার ধাপ ও কাছের রিসাইক্লিং কেন্দ্র দেখুন।"
                              : "Follow prep steps and find matching drop-off centres nearby."}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-4">
                  <MultiLayerVisionViewport
                    language={language}
                    isPipelineBusy={isBusy}
                    previewUrl={previewUrl}
                    imageAlt={
                      imageSource?.label ||
                      activeSession?.imageLabel ||
                      "Uploaded waste photo"
                    }
                    onnxStatus={onnxStatus}
                    yoloProposalCount={yoloResult?.proposals.length ?? 0}
                    onnxError={onnxError}
                    isGeminiAnalyzing={geminiStatus === "analyzing"}
                    sobelMap={sobelMap}
                    objects={displayedObjects}
                    allObjects={allSessionObjects}
                    selectedObjectId={selectedObjectId}
                    hoveredObjectId={hoveredObjectId}
                    activeCategoryFilter={activeCategoryFilter}
                    showOverlays={showOverlays}
                    showEdges={showEdges}
                    showBoxes={showBoxes}
                    edgeThreshold={edgeThreshold}
                    soundMuted={soundMuted}
                    experienceMode={experienceMode}
                    onToggleOverlays={() => setShowOverlays((prev) => !prev)}
                    onToggleEdges={() => setShowEdges((prev) => !prev)}
                    onToggleBoxes={() => setShowBoxes((prev) => !prev)}
                    onEdgeThresholdChange={setEdgeThreshold}
                    onToggleSound={() => setSoundMuted((prev) => !prev)}
                    onSelectObject={(id) => setSelectedObjectId(id)}
                    onHoverObject={setHoveredObjectId}
                    onSelectCategoryFilter={(cat) => setActiveCategoryFilter(cat)}
                    onRetryOnnx={handleRerunLocalCv}
                  />

                  <GeminiAnalysisCard
                    language={language}
                    isOffline={!isOnline}
                    experienceMode={experienceMode}
                    geminiStatus={geminiStatus}
                    sceneSummary={sceneSummary}
                    geminiError={geminiError}
                    geminiErrorMeta={geminiErrorMeta}
                    objects={displayedObjects}
                    selectedObjectId={selectedObjectId}
                    hoveredObjectId={hoveredObjectId}
                    isAnalyzing={isBusy}
                    hideObjectList={true}
                    showTechnicalMeta={experienceMode === "advanced"}
                    onSelectObject={(id) => setSelectedObjectId(id)}
                    onHoverObject={setHoveredObjectId}
                    onReanalyze={handleReanalyzeGemini}
                  />
                </div>
              )}

              {/* Technical 3-Layer CV Explanations (Visible in Advanced Mode only) */}
              {isAdvancedMode && (
                <ScannerTechnicalPipelinePanel
                  language={language}
                  expanded={technicalExpanded}
                  onToggle={() => setTechnicalExpanded((prev) => !prev)}
                  localModelStatus={localModelStatus}
                  yoloStatus={onnxStatus}
                  yoloResult={yoloResult}
                  sobelMap={sobelMap}
                  modelUsed={activeSession?.modelUsed}
                />
              )}
            </section>

            {/* STAGE 3 — RESULTS & DISPOSAL GUIDANCE */}
            <section
              aria-label="Stage 3: Results and Disposal Guidance"
              data-testid="scanner-stage-3"
              data-tour="scanner-stage-3"
              className="flex scroll-mt-20 flex-col gap-4 rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--eco-border-subtle)] pb-3.5">
                <div>
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--eco-emerald-text)]">
                    {isAdvancedMode
                      ? isBn
                        ? "ধাপ ৩ · ৮-শ্রেণির বর্জ্য নির্দেশিকা"
                        : "Stage 3 · Strict 8-Category Waste Guidance"
                      : isBn
                        ? "ধাপ ৩ · নিষ্পত্তি নির্দেশিকা"
                        : "Stage 3 · Disposal Guidance"}
                  </p>
                  <h2 className="text-sm font-semibold text-[var(--eco-ink)]">
                    {isBn ? "ফলাফল, প্রস্তুতি ও নিষ্পত্তি নির্দেশিকা" : "Results, Preparation & Disposal Guidance"}
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {activeCategoryFilter && (
                    <button
                      type="button"
                      onClick={() => setActiveCategoryFilter(null)}
                      data-testid="scanner-clear-filter-btn"
                      className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-emerald-text)]/35 bg-[var(--eco-sage)] px-2.5 py-1 text-xs font-semibold text-[var(--eco-emerald-text)] hover:border-[var(--eco-emerald-text)] sm:min-h-[32px]"
                    >
                      <span>
                        {isBn
                          ? MATERIAL_DATABASE[activeCategoryFilter].nameBn
                          : MATERIAL_DATABASE[activeCategoryFilter].name}
                      </span>
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                  {previewUrl && (
                    <button
                      type="button"
                      onClick={resetScanner}
                      data-testid="scan-another-btn"
                      className="group eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-1 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)] sm:min-h-[32px]"
                    >
                      <RefreshCw className="eco-icon-hover h-3.5 w-3.5" aria-hidden="true" />
                      {isBn ? "নতুন ছবি স্ক্যান করুন" : "Scan Another Image"}
                    </button>
                  )}
                </div>
              </div>

              {!previewUrl ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-4 py-3 text-xs text-[var(--eco-ink-muted)]">
                    <strong className="text-[var(--eco-ink)]">
                      {isBn ? "স্ক্যান ফলাফলের অপেক্ষায়:" : "Waiting for scan results:"}
                    </strong>{" "}
                    {isBn
                      ? "বিশ্লেষণ শেষ হলে এখানে শ্রেণিভিত্তিক সংখ্যা, প্রতিটি বস্তুর প্রস্তুতি ধাপ, EvoGuide, রিপোর্ট এক্সপোর্ট এবং কাছের রিসাইক্লিং কেন্দ্র দেখা যাবে।"
                      : "Once analysis finishes, this stage displays category counts, individual object condition & prep steps, EvoGuide ask actions, report exports, and nearest recycling drop-offs."}
                  </div>

                  {experienceMode === "advanced" && (
                    <CategoryBreakdownPanel
                      categoryCounts={categoryCounts}
                      categoryAreaPct={categoryAreaPct}
                      activeCategoryFilter={activeCategoryFilter}
                    />
                  )}

                  <ScannerRecyclingCard
                    language={language}
                    detectedCategories={detectedCategories}
                    onOpenFullLocator={(cat) =>
                      onFindCentersForCategory(cat ?? "Plastic")
                    }
                  />
                </div>
              ) : (
                <div className="space-y-4" data-testid="object-wise-results">
                  {/* Result Actions Bar: Scan Another, Save, Export JSON/TXT, Copy, Report Incorrect Prediction */}
                  <ScanResultActionsBar
                    language={language}
                    hasSession={Boolean(activeSession || previewUrl)}
                    isSaved={isSessionSaved}
                    isBusy={isBusy}
                    feedbackCount={activeSessionFeedback.length}
                    copiedSummary={copiedSummary}
                    saveStatus={saveStatus}
                    exportJsonStatus={exportJsonStatus}
                    exportTxtStatus={exportTxtStatus}
                    copyStatus={copyStatus}
                    onScanAnother={resetScanner}
                    onSaveScanResults={() => void handleExplicitSaveScan()}
                    onOpenReportPreview={() => setReportPreviewOpen(true)}
                    onExportJson={handleExportJson}
                    onExportText={handleExportText}
                    onCopySummary={() => void handleCopyReport()}
                    onOpenFeedbackModal={() => {
                      setFeedbackTargetObjectId(selectedObjectId);
                      setFeedbackModalOpen(true);
                    }}
                  />

                  {storageError && (
                    <StructuredErrorCard
                      error={storageError}
                      language={language}
                      testId="storage-error-card"
                      onRetry={() => void handleExplicitSaveScan()}
                      onSecondaryAction={handleExportJson}
                      secondaryLabel={isBn ? "JSON এক্সপোর্ট করুন" : "Export JSON"}
                      onDismiss={() => setStorageError(null)}
                    />
                  )}

                  {actionError && (
                    <StructuredErrorCard
                      error={actionError}
                      language={language}
                      testId="scanner-action-error-card"
                      onRetry={() => {
                        if (actionError.code === "CLIPBOARD_FAILED") {
                          void handleCopyReport();
                        } else {
                          handleExportJson();
                        }
                      }}
                      onSecondaryAction={
                        actionError.code === "CLIPBOARD_FAILED"
                          ? handleExportText
                          : () => void handleCopyReport()
                      }
                      secondaryLabel={
                        actionError.code === "CLIPBOARD_FAILED"
                          ? isBn
                            ? "রিপোর্ট (.txt)"
                            : "Export Report (.txt)"
                          : isBn
                            ? "রিপোর্ট কপি করুন"
                            : "Copy Report"
                      }
                      onDismiss={() => setActionError(null)}
                    />
                  )}

                  {/* Detection Results Skeleton during active scan before any objects arrive */}
                  {isBusy && allSessionObjects.length === 0 ? (
                    <DetectionResultsSkeleton
                      label={
                        isBn
                          ? "শনাক্তকরণ ফলাফল প্রস্তুত হচ্ছে…"
                          : "Loading detection results…"
                      }
                    />
                  ) : (
                    <>
                      {/* Honest Zero-Detection Guidance Card */}
                      {!isBusy && allSessionObjects.length === 0 && (() => {
                        const emptyErr = classifyScannerError(
                          { code: "EMPTY_DETECTIONS" },
                          language,
                          !isOnline
                        );
                        return (
                          <div
                            data-testid="zero-detections-card"
                            role="status"
                            className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-[var(--eco-warn-border)] bg-[var(--eco-warn-alt-bg)] p-4 text-xs text-[var(--eco-warn-text)]"
                          >
                            <div className="max-w-xl space-y-1">
                              <p className="font-semibold text-[var(--eco-ink)]">
                                {emptyErr.whatHappened}
                              </p>
                              <p className="leading-relaxed text-[var(--eco-ink-muted)]">
                                <strong className="text-[var(--eco-ink)]">
                                  {isBn ? "কেন হয়েছে:" : "Why:"}
                                </strong>{" "}
                                {emptyErr.why}
                              </p>
                              <p className="leading-relaxed text-[var(--eco-ink-muted)]">
                                <strong className="text-[var(--eco-ink)]">
                                  {isBn ? "করণীয়:" : "What to do next:"}
                                </strong>{" "}
                                {emptyErr.whatToDoNext}
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={handleReanalyzeGemini}
                                data-testid="zero-detections-retry-btn"
                                className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] disabled:cursor-not-allowed disabled:opacity-55 sm:min-h-[34px]"
                              >
                                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                                {isBn ? "পুনরায় বিশ্লেষণ করুন" : "Retry Analysis"}
                              </button>
                              {isAdvancedMode && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={handleRerunLocalCv}
                                  className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3 py-1.5 text-xs font-medium text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] disabled:cursor-not-allowed disabled:opacity-55 sm:min-h-[34px]"
                                >
                                  {isBn ? "আবার স্থানীয় CV চালান" : "Re-run Local CV"}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={resetScanner}
                                className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3 py-1.5 text-xs font-medium text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] sm:min-h-[34px]"
                              >
                                {isBn ? "অন্য ছবি চেষ্টা করুন" : "Try Another Photo"}
                              </button>
                            </div>
                          </div>
                        );
                      })()}

                      {/* Unified Detection Summary + Category Counts + Scrollable Individual Object List */}
                      <DetectionSummaryPanel
                        language={language}
                        objects={allSessionObjects}
                        categoryCounts={categoryCounts}
                        categoryAreaPct={categoryAreaPct}
                        selectedObjectId={selectedObjectId}
                        hoveredObjectId={hoveredObjectId}
                        activeCategoryFilter={activeCategoryFilter}
                        pipelineStatus={pipelineStatus}
                        experienceMode={experienceMode}
                        isBusy={isBusy}
                        onSelectCategory={(cat) => setActiveCategoryFilter(cat)}
                        onSelectObject={(id) => setSelectedObjectId(id)}
                        onInspectObjectDetails={(id) => {
                          setSelectedObjectId(id);
                          requestAnimationFrame(() => {
                            analysisPanelRef.current?.scrollIntoView({
                              behavior: "smooth",
                              block: "nearest",
                            });
                          });
                        }}
                        onHoverObject={setHoveredObjectId}
                        onFindCentersForCategory={onFindCentersForCategory}
                        onAskEcoGuide={onAskEcoGuideAboutObject}
                        onRetryGemini={handleReanalyzeGemini}
                        onRetryLocalCv={handleRerunLocalCv}
                      />
                    </>
                  )}

                  {/* Synchronized Selected Object Detailed 6-Part Condition, Preparation & Disposal Guidance */}
                  {selectedObject && (
                    <div ref={analysisPanelRef}>
                      <SelectedObjectAnalysisPanel
                        language={language}
                        object={selectedObject}
                        scanLabel={activeScanLabel ?? undefined}
                        experienceMode={experienceMode}
                        expandAllSignal={expandObjectSectionsSignal}
                        className="scroll-mt-16 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)]/55 p-4 sm:p-5 lg:scroll-mt-0"
                        onScrollToScanTop={() => {
                          document.getElementById("scanner")?.scrollIntoView({
                            behavior: "smooth",
                            block: "start",
                          });
                        }}
                        onResetScanner={resetScanner}
                        onFindCentersForCategory={onFindCentersForCategory}
                        onOpenDisposalGuide={onOpenDisposalGuide}
                        onAskEcoGuide={onAskEcoGuideAboutObject}
                        onReportPrediction={(obj) => {
                          setFeedbackTargetObjectId(obj.objectId);
                          setFeedbackModalOpen(true);
                        }}
                        onRetryAnalysis={handleReanalyzeGemini}
                        isRetrying={isBusy}
                      />
                    </div>
                  )}

                  {/* Nearest Recycling Centre Locator Card */}
                  <ScannerRecyclingCard
                    language={language}
                    detectedCategories={detectedCategories}
                    onOpenFullLocator={(cat) =>
                      onFindCentersForCategory(cat ?? "Plastic")
                    }
                  />
                </div>
              )}
            </section>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Live Generated Scan Report Preview Modal */}
      <ScanReportPreviewModal
        open={reportPreviewOpen}
        language={language}
        session={activeSession}
        feedbackReports={activeSessionFeedback}
        copiedSummary={copiedSummary}
        exportJsonStatus={exportJsonStatus}
        exportTxtStatus={exportTxtStatus}
        onClose={() => setReportPreviewOpen(false)}
        onExportJson={handleExportJson}
        onExportText={handleExportText}
        onCopySummary={() => void handleCopyReport()}
      />

      {/* Report Incorrect AI Prediction Modal */}
      <PredictionFeedbackForm
        open={feedbackModalOpen}
        session={activeSession}
        initialObjectId={feedbackTargetObjectId}
        sessionFeedback={activeSessionFeedback}
        cloudScanRecordId={
          activeSession
            ? cloudScanRecordIdBySessionId[activeSession.id] ??
              (activeSession.id.startsWith("cloud-")
                ? activeSession.id.slice("cloud-".length)
                : null)
            : null
        }
        originalImageUrl={previewUrl}
        onArchiveScanForFeedback={handleArchiveActiveScanForFeedback}
        onClose={() => setFeedbackModalOpen(false)}
        onSubmitFeedback={handleSubmitPredictionFeedback}
        onDeleteFeedback={handleDeletePredictionFeedback}
      />
    </section>
  );
});
