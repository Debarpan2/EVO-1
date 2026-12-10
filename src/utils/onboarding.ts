import type { Language } from "../types/eco";
import type { SessionGeminiStatus } from "../types/yolo";
import type { AppSectionId } from "./navigation";
import type { ScannerExperienceMode } from "./scannerExperience";

export const ONBOARDING_STORAGE_KEY = "ecosort_onboarding_state_v1";

export type TourMode = "quick" | "presentation" | "batch";

export type PresentationStageId =
  | "pres-workspace-entry"
  | "pres-live-scan"
  | "pres-normal-mode"
  | "pres-interactive-detection"
  | "pres-object-guidance"
  | "pres-advanced-mode"
  | "pres-technical-cv"
  | "pres-scan-report"
  | "pres-materials-guide"
  | "pres-recycling-centres"
  | "pres-dashboard-analytics"
  | "pres-missions-summary";

export type QuickTourStepId =
  | "quick-scanner-input"
  | "quick-scanner-modes"
  | "quick-disposal-guide"
  | "quick-centres"
  | "quick-dashboard";

export type BatchTourStepId =
  | "batch-step-1-upload"
  | "batch-step-2-quality"
  | "batch-step-3-cancel"
  | "batch-step-4-progress"
  | "batch-step-5-reports"
  | "batch-step-6-ewaste-stream"
  | "batch-step-7-ewaste-manage";

export type TourStepId = PresentationStageId | QuickTourStepId | BatchTourStepId;

export type PresentationScannerAction =
  | "run-multi-sample"
  | "load-demo-batch"
  | "run-demo-batch"
  | "open-latest-saved-scan"
  | "retry-scan"
  | "switch-to-normal"
  | "switch-to-advanced"
  | "toggle-experience-mode"
  | "toggle-history-tray"
  | "toggle-mask-edges"
  | "select-next-object"
  | "expand-object-sections"
  | "open-report-preview"
  | "close-report-preview"
  | "export-json"
  | "export-txt"
  | "copy-scan-report"
  | "open-feedback-modal"
  | "open-technical-deep-dive"
  | "close-technical-deep-dive";

export interface PresentationScannerActionRequest {
  id: number;
  action: PresentationScannerAction;
}

export interface ScannerPresentationSnapshot {
  hasImage: boolean;
  isBusy: boolean;
  pipelineStage: string;
  pipelineLabel: string;
  totalObjects: number;
  detectedCategoriesCount: number;
  averageConfidencePct: number | null;
  selectedObjectId: string | null;
  selectedObjectLabel: string | null;
  selectedObjectCategory: string | null;
  experienceMode: ScannerExperienceMode;
  showOverlays: boolean;
  showMask: boolean;
  showEdges: boolean;
  showBoxes: boolean;
  savedCount: number;
  feedbackCount: number;
  showHistoryTray: boolean;
  technicalExpanded: boolean;
  isRestoredHistoryView: boolean;
  activeScanLabel: string | null;
  geminiStatus: SessionGeminiStatus;
  hasError: boolean;
  errorMessage: string | null;
  feedbackModalOpen: boolean;
  reportPreviewOpen: boolean;
}

export const EMPTY_SCANNER_PRESENTATION_SNAPSHOT: ScannerPresentationSnapshot = {
  hasImage: false,
  isBusy: false,
  pipelineStage: "idle",
  pipelineLabel: "Idle",
  totalObjects: 0,
  detectedCategoriesCount: 0,
  averageConfidencePct: null,
  selectedObjectId: null,
  selectedObjectLabel: null,
  selectedObjectCategory: null,
  experienceMode: "beginner",
  showOverlays: true,
  showMask: false,
  showEdges: false,
  showBoxes: true,
  savedCount: 0,
  feedbackCount: 0,
  showHistoryTray: false,
  technicalExpanded: false,
  isRestoredHistoryView: false,
  activeScanLabel: null,
  geminiStatus: "idle",
  hasError: false,
  errorMessage: null,
  feedbackModalOpen: false,
  reportPreviewOpen: false,
};

export type OnboardingStatus = "unseen" | "completed" | "skipped";

export interface OnboardingState {
  welcomeStatus: OnboardingStatus;
  tourStatus: OnboardingStatus;
  quickTourStatus: OnboardingStatus;
  presentationStatus: OnboardingStatus;
  scannerIntroDismissed: boolean;
  updatedAtIso: string | null;
}

export const DEFAULT_ONBOARDING_STATE: OnboardingState = {
  welcomeStatus: "unseen",
  tourStatus: "unseen",
  quickTourStatus: "unseen",
  presentationStatus: "unseen",
  scannerIntroDismissed: false,
  updatedAtIso: null,
};

export const EMPTY_SCANNER_SNAPSHOT: ScannerPresentationSnapshot =
  EMPTY_SCANNER_PRESENTATION_SNAPSHOT;

export type SpotlightTargetKind = "panel" | "viewport" | "control" | "bbox" | "nav";

export interface TourStep {
  id: TourStepId;
  mode: TourMode;
  section: AppSectionId;
  /** Primary data-tour selector, e.g. `[data-tour="vision-viewport"]` */
  targetSelector: string;
  /** Fallback data-tour selectors if primary is not currently mounted */
  fallbackSelectors?: string[];
  /** Visual geometry preset used to adapt spotlight padding & radius */
  targetKind?: SpotlightTargetKind;
  /** Preferred coaching panel placement relative to the highlighted target */
  preferredPlacement: "right" | "left" | "bottom" | "top" | "center";
  /** True when the step shows the final journey summary card */
  isSummaryStage?: boolean;
  /** Section/chapter label shown cleanly in the walkthrough header */
  chapter: string;
  chapterBn: string;
  title: string;
  titleBn: string;
  description: string;
  descriptionBn: string;
  /** Concise key takeaways grounded strictly in implemented features */
  highlights?: string[];
  highlightsBn?: string[];
  /** Optional interactive prompt telling the judge what to click right now */
  tryItHint?: string;
  tryItHintBn?: string;
}

export const QUICK_TOUR_STEPS: TourStep[] = [
  {
    id: "quick-scanner-input",
    mode: "quick",
    section: "scanner",
    targetSelector: '[data-tour="scanner-input"]',
    fallbackSelectors: ['[data-tour="sample-multi-scene"]'],
    targetKind: "panel",
    preferredPlacement: "bottom",
    chapter: "Quick Tour",
    chapterBn: "সংক্ষিপ্ত ট্যুর",
    title: "Upload, capture, or pick a real sample",
    titleBn: "ছবি আপলোড করুন, ক্যামেরা ব্যবহার করুন বা নমুনা বাছুন",
    description:
      "Start with any JPG/PNG/WEBP photo, your device camera, or the bundled 5-Item Multi-Object Scene to detect every waste item simultaneously.",
    descriptionBn:
      "যেকোনো ছবি, ক্যামেরা বা ৫-বস্তুর নমুনা দৃশ্য ব্যবহার করে একসাথে একাধিক বর্জ্য শনাক্ত করুন।",
    tryItHint: "Click the 5-Item Scene card to run a live scan.",
    tryItHintBn: "সরাসরি স্ক্যান করতে ৫-বস্তুর দৃশ্য কার্ডে ক্লিক করুন।",
  },
  {
    id: "quick-scanner-modes",
    mode: "quick",
    section: "scanner",
    targetSelector: '[data-tour="scanner-mode-and-history"]',
    fallbackSelectors: ['[data-tour="scanner-input"]'],
    targetKind: "control",
    preferredPlacement: "bottom",
    chapter: "Quick Tour",
    chapterBn: "সংক্ষিপ্ত ট্যুর",
    title: "Switch Normal & Advanced modes anytime",
    titleBn: "যেকোনো সময় নরমাল ও অ্যাডভান্সড মোড পরিবর্তন করুন",
    description:
      "Normal mode focuses on clear sorting guidance. Advanced mode reveals ONNX segmentation masks, Sobel edges, confidence telemetry, and Saved Scans without re-scanning.",
    descriptionBn:
      "নরমাল মোডে সহজ নিষ্পত্তি নির্দেশনা এবং অ্যাডভান্সড মোডে ONNX মাস্ক, Sobel এজ ও সংরক্ষিত স্ক্যান দেখুন।",
  },
  {
    id: "quick-disposal-guide",
    mode: "quick",
    section: "materials",
    targetSelector: '[data-tour="materials-guide"]',
    targetKind: "panel",
    preferredPlacement: "bottom",
    chapter: "Quick Tour",
    chapterBn: "সংক্ষিপ্ত ট্যুর",
    title: "8-Stream Smart Disposal Guide",
    titleBn: "৮-শ্রেণির স্মার্ট নিষ্পত্তি নির্দেশিকা",
    description:
      "Filter by category or search any everyday item to inspect accepted materials, contamination pitfalls, and preparation checklists.",
    descriptionBn:
      "শ্রেণি বা নাম দিয়ে খুঁজে গ্রহণযোগ্য উপাদান, প্রস্তুতি ও করণীয় দেখুন।",
  },
  {
    id: "quick-centres",
    mode: "quick",
    section: "centres",
    targetSelector: '[data-tour="centres-locator"]',
    targetKind: "panel",
    preferredPlacement: "bottom",
    chapter: "Quick Tour",
    chapterBn: "সংক্ষিপ্ত ট্যুর",
    title: "Verified Recycling Centres & Maps",
    titleBn: "কাছের রিসাইক্লিং কেন্দ্র ও ম্যাপ",
    description:
      "Search by city, PIN code, or GPS to match detected streams with priority drop-offs, map markers, and Google Maps directions.",
    descriptionBn:
      "শহর, পিন কোড বা জিপিএস দিয়ে নিকটস্থ রিসাইক্লিং কেন্দ্র ও গুগল ম্যাপস দিকনির্দেশনা পান।",
  },
  {
    id: "quick-dashboard",
    mode: "quick",
    section: "dashboard",
    targetSelector: '[data-tour="dashboard-kpis"]',
    targetKind: "panel",
    preferredPlacement: "bottom",
    chapter: "Quick Tour",
    chapterBn: "সংক্ষিপ্ত ট্যুর",
    title: "Impact Dashboard & Saved History",
    titleBn: "ইমপ্যাক্ট ড্যাশবোর্ড ও ইতিহাস",
    description:
      "Every real scan updates your diversion metrics, stream breakdown charts, and reusable saved scan records.",
    descriptionBn:
      "প্রতিটি প্রকৃত স্ক্যান আপনার ইমপ্যাক্ট মেট্রিক্স, চার্ট ও ইতিহাসে যুক্ত হয়।",
  },
];

/**
 * 12-Stage Interactive Judge Presentation.
 * Scanner-centric: Stages 1–8 (plus live interactive actions) showcase the real AI Scanner,
 * cleanly contrasting Normal Mode vs Advanced Mode, previewing the exact generated scan report,
 * and connecting the scanner to Materials, Recycling Centres, Dashboard, and Missions.
 */
export const PRESENTATION_STAGES: TourStep[] = [
  {
    id: "pres-workspace-entry",
    mode: "presentation",
    section: "scanner",
    targetSelector: '[data-tour="scanner-input"]',
    fallbackSelectors: ['[data-tour="workspace-nav"]'],
    targetKind: "panel",
    preferredPlacement: "bottom",
    chapter: "01 · Live Workspace",
    chapterBn: "০১ · লাইভ ওয়ার্কস্পেস",
    title: "Inside the Live EVO Scanner Studio",
    titleBn: "লাইভ EVO স্ক্যানার স্টুডিওতে প্রবেশ",
    description:
      "You are now inside the real EVO application—not a slideshow. Every control behind this guide is live: drag-and-drop photo upload, live camera capture, 5 studio samples, Normal/Advanced mode switching, and Saved Scans.",
    descriptionBn:
      "আপনি এখন সরাসরি প্রকৃত EVO অ্যাপ্লিকেশনের ভেতরে আছেন। ছবি আপলোড, লাইভ ক্যামেরা, ৫টি নমুনা দৃশ্য, মোড পরিবর্তন ও সংরক্ষিত স্ক্যান—সবকিছুই সক্রিয়।",
    highlights: [
      "Three structured scanner stages: Input Image → AI Analysis → Results & Disposal",
      "Real client-side ONNX models paired with server-side Gemini Vision fusion",
    ],
    highlightsBn: [
      "৩টি স্পষ্ট স্ক্যানার ধাপ: ছবি ইনপুট → এআই বিশ্লেষণ → ফলাফল ও নিষ্পত্তি",
      "ব্রাউজার-ভিত্তিক ONNX মডেল ও সার্ভার-ভিত্তিক Gemini Vision সমন্বয়",
    ],
    tryItHint: "Click Next to launch a genuine multi-object demonstration scan.",
    tryItHintBn: "প্রকৃত মাল্টি-অবজেক্ট ডেমো স্ক্যান শুরু করতে 'পরবর্তী' চাপুন।",
  },
  {
    id: "pres-live-scan",
    mode: "presentation",
    section: "scanner",
    targetSelector: '[data-tour="sample-multi-scene"]',
    fallbackSelectors: ['[data-tour="vision-viewport"]', '[data-tour="scanner-input"]'],
    targetKind: "control",
    preferredPlacement: "right",
    chapter: "02 · Real AI Execution",
    chapterBn: "০২ · প্রকৃত এআই বিশ্লেষণ",
    title: "Run a Genuine 5-Item Multi-Object Scan",
    titleBn: "প্রকৃত ৫-বস্তুর মাল্টি-অবজেক্ট স্ক্যান চালান",
    description:
      "Launch the bundled 5-Item Multi-Object Scene—or reopen a saved multi-object scan—to watch EVO execute its real pipeline live: image validation, local ONNX segmentation, Sobel edge extraction, and Gemini Vision fusion.",
    descriptionBn:
      "৫-বস্তুর নমুনা দৃশ্য (বা সংরক্ষিত স্ক্যান) চালু করে প্রকৃত এআই পাইপলাইন দেখুন: ছবি যাচাই, স্থানীয় ONNX সেগমেন্টেশন, Sobel এজ ও Gemini Vision সমন্বয়।",
    highlights: [
      "Zero hardcoded or simulated detections—every bounding box comes from live inference",
      "Starts in Normal Mode so you experience the everyday user journey first",
    ],
    highlightsBn: [
      "কোনো কাল্পনিক ফলাফল নয়—প্রতিটি বক্স প্রকৃত মডেল ইনফারেন্স থেকে তৈরি",
      "সাধারণ ব্যবহারকারীর অভিজ্ঞতা দেখাতে প্রথমে নরমাল মোডে শুরু হয়",
    ],
    tryItHint: "Click 'Run 5-Item Scene' below or click the highlighted sample card directly.",
    tryItHintBn: "নিচের বাটনে ক্লিক করুন বা সরাসরি হাইলাইট করা নমুনা কার্ডে ক্লিক করুন।",
  },
  {
    id: "pres-normal-mode",
    mode: "presentation",
    section: "scanner",
    targetSelector: '[data-tour="detection-summary"]',
    fallbackSelectors: ['[data-tour="scanner-stage-3"]', '[data-tour="vision-viewport"]'],
    targetKind: "panel",
    preferredPlacement: "left",
    chapter: "03 · Normal Mode",
    chapterBn: "০৩ · নরমাল মোড",
    title: "Normal Mode: Clear, Accessible Everyday Sorting",
    titleBn: "নরমাল মোড: সাধারণ ব্যবহারকারীর জন্য সহজ বর্জ্য বাছাই",
    description:
      "Designed for households and everyday citizens, Normal Mode keeps the interface calm and jargon-free: total detected items, category-wise counts across 8 waste streams, honestly reported confidence, and plain-language sorting actions.",
    descriptionBn:
      "সাধারণ নাগরিকদের জন্য তৈরি নরমাল মোডে কোনো জটিল কারিগরি পরিভাষা নেই—মোট বস্তু, ৮-শ্রেণির গণনা, আত্মবিশ্বাস ও সহজ নিষ্পত্তি নির্দেশনা স্পষ্টভাবে দেখা যায়।",
    highlights: [
      "Category filter buttons isolate specific streams across both the image and item list",
      "Honest confidence reporting: shows scores only when reported by the active pipeline",
    ],
    highlightsBn: [
      "শ্রেণি ফিল্টার বাটনে ক্লিক করলে ছবি ও তালিকায় সেই শ্রেণির বস্তু আলাদা হয়",
      "সৎ আত্মবিশ্বাস প্রদর্শন: কেবল মডেল প্রদত্ত স্কোরই দেখানো হয়",
    ],
    tryItHint: "Click any waste category filter or item card right inside the live panel.",
    tryItHintBn: "লাইভ প্যানেলের যেকোনো শ্রেণি ফিল্টার বা বস্তুর কার্ডে ক্লিক করুন।",
  },
  {
    id: "pres-interactive-detection",
    mode: "presentation",
    section: "scanner",
    targetSelector: '[data-tour="selected-bbox"]',
    fallbackSelectors: ['[data-tour="vision-viewport"]', '[data-tour="scanner-stage-2"]'],
    targetKind: "bbox",
    preferredPlacement: "left",
    chapter: "04 · Interactive Vision",
    chapterBn: "০৪ · ইন্টারেক্টিভ শনাক্তকরণ",
    title: "Click Any Bounding Box to Inspect Individual Items",
    titleBn: "প্রতিটি বস্তু আলাদাভাবে দেখতে বাউন্ডিং বক্সে ক্লিক করুন",
    description:
      "Every detected waste item gets its own interactive bounding box and color-coded category label. Selecting a box—or using arrow keys—immediately highlights that item and synchronizes the detailed guidance below.",
    descriptionBn:
      "শনাক্ত হওয়া প্রতিটি বস্তুর নিজস্ব ইন্টারেক্টিভ বাউন্ডিং বক্স ও রঙিন লেবেল রয়েছে। বক্সে ক্লিক করলে সাথে সাথে নিচের বিস্তারিত নির্দেশনা আপডেট হয়।",
    highlights: [
      "Supports mouse click, hover highlight, keyboard arrow navigation, and category filtering",
      "Toggle Item Boxes or expand the viewport full-width without losing selection state",
    ],
    highlightsBn: [
      "মাউস ক্লিক, হোভার হাইলাইট, কীবোর্ড অ্যারো নেভিগেশন ও শ্রেণি ফিল্টার সাপোর্ট",
      "বক্স টগল বা বড় ভিউ খুললেও নির্বাচিত বস্তু অক্ষুণ্ণ থাকে",
    ],
    tryItHint: "Click a different bounding box on the image or press 'Select Next Object' below.",
    tryItHintBn: "ছবির অন্য একটি বক্সে ক্লিক করুন বা 'পরবর্তী বস্তু দেখুন' চাপুন।",
  },
  {
    id: "pres-object-guidance",
    mode: "presentation",
    section: "scanner",
    targetSelector: '[data-tour="selected-object-analysis"]',
    fallbackSelectors: ['[data-tour="scanner-stage-3"]'],
    targetKind: "panel",
    preferredPlacement: "left",
    chapter: "05 · Object Intelligence",
    chapterBn: "০৫ · বস্তুভিত্তিক নির্দেশিকা",
    title: "Condition, Safety, Preparation & Disposal per Item",
    titleBn: "প্রতিটি বস্তুর অবস্থা, নিরাপত্তা, প্রস্তুতি ও নিষ্পত্তি",
    description:
      "Selecting any item unlocks structured, object-specific intelligence: observed physical condition, contamination/safety alerts, step-by-step preparation (rinse, flatten, separate caps), recycling/reuse potential, environmental impact, and one-click EvoGuide Q&A.",
    descriptionBn:
      "যেকোনো বস্তু নির্বাচন করলে তার পর্যবেক্ষিত অবস্থা, নিরাপত্তা সতর্কতা, ধাপে ধাপে প্রস্তুতি, রিসাইক্লিং সম্ভাবনা, পরিবেশগত প্রভাব ও EvoGuide প্রশ্নোত্তর দেখা যায়।",
    highlights: [
      "Covers 6 structured dimensions (Identification, Classification, Disposal & Prep, Reuse, Impact, Action)",
      "Direct bridges to Find Centres, Disposal Guide, Ask EvoGuide, and Report Prediction",
    ],
    highlightsBn: [
      "৬টি সংগঠিত অংশে সম্পূর্ণ বিশ্লেষণ (পরিচিতি, শ্রেণি, প্রস্তুতি ও নিষ্পত্তি, পুনর্ব্যবহার, প্রভাব, করণীয়)",
      "সরাসরি কেন্দ্র খুঁজুন, নির্দেশিকা, EvoGuide ও ভুল সংশোধনের বাটন",
    ],
    tryItHint: "Expand the accordion sections or switch objects to watch this panel update live.",
    tryItHintBn: "অ্যাকর্ডিয়ন খুলুন বা অন্য বস্তু বেছে লাইভ আপডেট দেখুন।",
  },
  {
    id: "pres-advanced-mode",
    mode: "presentation",
    section: "scanner",
    targetSelector: '[data-tour="vision-layer-toolbar"]',
    fallbackSelectors: ['[data-tour="scanner-mode-and-history"]', '[data-tour="vision-viewport"]'],
    targetKind: "control",
    preferredPlacement: "left",
    chapter: "06 · Advanced Mode",
    chapterBn: "০৬ · অ্যাডভান্সড মোড",
    title: "Advanced Mode: Same Scan, Full Computer Vision Transparency",
    titleBn: "অ্যাডভান্সড মোড: একই স্ক্যানে সম্পূর্ণ কম্পিউটার ভিশন লেয়ার",
    description:
      "Switching from Normal to Advanced Mode preserves your exact uploaded image and live detections with zero re-scanning—while unlocking off-main-thread Sobel edge wireframes, edge threshold sliders, YOLO proposal telemetry, detection source tags, and bounding-box coordinates.",
    descriptionBn:
      "নরমাল থেকে অ্যাডভান্সড মোডে গেলে পুনরায় স্ক্যান ছাড়াই আপনার ছবি ও ফলাফল অক্ষুণ্ণ থাকে—সাথে চালু হয় Sobel এজ, স্লাইডার, YOLO প্রোপোজাল ও বক্স কোঅর্ডিনেট।",
    highlights: [
      "Preserves active image, selected item, and detections identically across mode switches",
      "Toggle Edges & Boxes, and fine-tune Sobel Edge Threshold (15–120)",
    ],
    highlightsBn: [
      "মোড বদলালেও ছবি, নির্বাচিত বস্তু ও শনাক্তকরণ ফলাফল হুবহু সংরক্ষিত থাকে",
      "এজ, বক্স টগল এবং Sobel এজ থ্রেশহোল্ড স্লাইডার নিয়ন্ত্রণ",
    ],
    tryItHint: "Toggle Edges / Boxes in the toolbar or click 'Cycle Mask & Edges' below.",
    tryItHintBn: "টুলবারে এজ বা বক্স টগল করুন অথবা নিচের বাটনে চাপুন।",
  },
  {
    id: "pres-technical-cv",
    mode: "presentation",
    section: "scanner",
    targetSelector: '[data-tour="technical-pipeline"]',
    fallbackSelectors: ['[data-tour="vision-viewport"]', '[data-tour="scanner-stage-2"]'],
    targetKind: "panel",
    preferredPlacement: "left",
    chapter: "07 · Hybrid CV Architecture",
    chapterBn: "০৭ · হাইব্রিড সিভি আর্কিটেকচার",
    title: "3-Layer Worker ONNX + Sobel + Gemini Vision Pipeline",
    titleBn: "৩-স্তরের ওয়ার্কার ONNX, Sobel ও Gemini Vision পাইপলাইন",
    description:
      "Advanced Mode exposes the engineering underneath: Layer A runs local YOLO object localization (/waste_yolo_v2_best.onnx) inside a background Web Worker, Layer B computes non-blocking Sobel gradient contours in a Web Worker, and Layer C sends the full image plus YOLO region proposals to Gemini Vision for authoritative 8-category classification.",
    descriptionBn:
      "অ্যাডভান্সড মোডে মূল আর্কিটেকচার দেখা যায়: স্তর A ব্যাকগ্রাউন্ড ওয়েব ওয়ার্কারে YOLO লোকালাইজেশন চালায়, স্তর B Sobel এজ তৈরি করে এবং স্তর C Gemini Vision দিয়ে চূড়ান্ত ৮-শ্রেণির শ্রেণিবিন্যাস করে।",
    highlights: [
      "Layer A: /waste_yolo_v2_best.onnx in Web Worker (class-agnostic region proposals, IoU 0.45)",
      "Layer B + C: Worker Sobel contours + Gemini Vision full-image detection & final classification",
    ],
    highlightsBn: [
      "স্তর A: ওয়েব ওয়ার্কারে /waste_yolo_v2_best.onnx (অবজেক্ট লোকালাইজেশন প্রোপোজাল, IoU 0.45)",
      "স্তর B + C: ওয়ার্কার Sobel কনট্যুর ও Gemini Vision চূড়ান্ত শ্রেণিবিন্যাস",
    ],
    tryItHint: "Inspect the expanded 3-layer architecture cards right inside the scanner.",
    tryItHintBn: "স্ক্যানারের ভেতরে খোলা ৩-স্তরের আর্কিটেকচার কার্ডগুলো দেখুন।",
  },
  {
    id: "pres-scan-report",
    mode: "presentation",
    section: "scanner",
    targetSelector: '[data-tour="scan-result-actions"]',
    fallbackSelectors: ['[data-tour="scanner-stage-3"]'],
    targetKind: "control",
    preferredPlacement: "left",
    chapter: "08 · Reports & History",
    chapterBn: "০৮ · রিপোর্ট ও ইতিহাস",
    title: "Generated Scan Report, Exports & Saved Scan Comparison",
    titleBn: "তৈরি হওয়া স্ক্যান রিপোর্ট, এক্সপোর্ট ও ইতিহাস তুলনা",
    description:
      "Every scan automatically compiles a portable, structured audit record containing metadata, scene summary, category counts, per-object disposal & prep steps, warnings, and user feedback. Preview the live report in Structured, Plain Text (.txt), or JSON views—export, copy, save to history, or compare two saved scans side-by-side.",
    descriptionBn:
      "প্রতিটি স্ক্যান থেকে মেটাডেটা, দৃশ্যের সারসংক্ষেপ, শ্রেণি গণনা, বস্তুভিত্তিক নিষ্পত্তি ও সতর্কতাসহ সম্পূর্ণ রিপোর্ট তৈরি হয়। সাজানো, .txt বা JSON আকারে প্রিভিউ ও এক্সপোর্ট করুন।",
    highlights: [
      "Live Report Preview renders the exact buildScanReportPayload & formatScanReportText output",
      "Real exports: JSON audit file, human-readable .txt report, clipboard copy & Saved Scans compare",
    ],
    highlightsBn: [
      "লাইভ রিপোর্ট প্রিভিউ সরাসরি প্রকৃত JSON ও .txt রিপোর্ট ডেটা প্রদর্শন করে",
      "JSON ডাউনলোড, .txt রিপোর্ট, কপি, সংরক্ষণ ও ২টি স্ক্যানের তুলনা",
    ],
    tryItHint: "Click 'Preview Live Report' below to inspect the real report from this scan.",
    tryItHintBn: "এই স্ক্যানের প্রকৃত রিপোর্ট দেখতে নিচের 'লাইভ রিপোর্ট প্রিভিউ' বাটনে ক্লিক করুন।",
  },
  {
    id: "pres-materials-guide",
    mode: "presentation",
    section: "materials",
    targetSelector: '[data-tour="materials-guide"]',
    targetKind: "panel",
    preferredPlacement: "bottom",
    chapter: "09 · Disposal Guide",
    chapterBn: "০৯ · নিষ্পত্তি নির্দেশিকা",
    title: "Connected 8-Stream Smart Disposal Guide",
    titleBn: "সংযুক্ত ৮-শ্রেণির স্মার্ট নিষ্পত্তি নির্দেশিকা",
    description:
      "Clicking 'Disposal Guide' on any scanned object lands directly on its matching waste stream here—detailing accepted items, common contaminants that spoil recycling batches, and actionable household preparation steps.",
    descriptionBn:
      "স্ক্যান করা যেকোনো বস্তু থেকে 'নির্দেশিকা' চাপলে সরাসরি সংশ্লিষ্ট বর্জ্য শ্রেণি এখানে খুলে যায়—যেখানে গ্রহণযোগ্য উপাদান ও প্রস্তুতি ধাপ রয়েছে।",
    highlights: [
      "Covers Plastic, Paper, Metal, Glass, E-Waste, Organic, Textile, and Hazardous streams",
      "Instant search and category tabs for quick household lookup even without scanning",
    ],
    highlightsBn: [
      "প্লাস্টিক, কাগজ, ধাতু, কাচ, ই-বর্জ্য, জৈব, বস্ত্র ও বিপজ্জনক—৮টি শ্রেণি",
      "স্ক্যান ছাড়াই তাৎক্ষণিক অনুসন্ধান ও শ্রেণি ফিল্টার সুবিধা",
    ],
  },
  {
    id: "pres-recycling-centres",
    mode: "presentation",
    section: "centres",
    targetSelector: '[data-tour="centres-locator"]',
    targetKind: "panel",
    preferredPlacement: "bottom",
    chapter: "10 · Local Drop-Offs",
    chapterBn: "১০ · স্থানীয় রিসাইক্লিং কেন্দ্র",
    title: "From Detection to Real-World Drop-Off Centres",
    titleBn: "শনাক্তকরণ থেকে বাস্তব রিসাইক্লিং কেন্দ্রে পৌঁছানো",
    description:
      "Detected waste categories automatically sync into Priority Drop-Offs here. Users can filter by stream, search by city, PIN code, or browser GPS, inspect facilities on the interactive Leaflet map, and launch Google Maps directions.",
    descriptionBn:
      "শনাক্ত হওয়া বর্জ্য শ্রেণিগুলো স্বয়ংক্রিয়ভাবে এখানে অগ্রাধিকার কেন্দ্রে যুক্ত হয়। শহর, পিন কোড বা জিপিএস, Leaflet ম্যাপ ও গুগল ম্যাপস দিকনির্দেশনা পাওয়া যায়।",
    highlights: [
      "Scanner-detected streams automatically highlight matching local recycling centres",
      "Live Leaflet map markers paired with one-click Google Maps search & directions",
    ],
    highlightsBn: [
      "স্ক্যানে শনাক্ত শ্রেণিগুলো স্বয়ংক্রিয়ভাবে উপযুক্ত কেন্দ্র হাইলাইট করে",
      "ইন্টারেক্টিভ Leaflet ম্যাপ ও গুগল ম্যাপস লিংক",
    ],
  },
  {
    id: "pres-dashboard-analytics",
    mode: "presentation",
    section: "dashboard",
    targetSelector: '[data-tour="dashboard-kpis"]',
    targetKind: "panel",
    preferredPlacement: "bottom",
    chapter: "11 · Impact Dashboard",
    chapterBn: "১১ · ইমপ্যাক্ট ড্যাশবোর্ড",
    title: "Real-Time Diversion Metrics & Personal Impact",
    titleBn: "রিয়েল-টাইম বর্জ্য বিভাজন মেট্রিক্স ও ব্যক্তিগত প্রভাব",
    description:
      "Every completed scan feeds this analytics dashboard—tracking total scanned objects, recycling diversion rate, estimated CO₂ saved, weekly activity trends, and category distribution charts.",
    descriptionBn:
      "প্রতিটি সম্পন্ন স্ক্যান এই ড্যাশবোর্ডকে আপডেট করে—মোট শনাক্ত বস্তু, রিসাইক্লিং হার, আনুমানিক CO₂ সাশ্রয় এবং সাপ্তাহিক প্রবণতা।",
    highlights: [
      "Updates automatically as you scan and save real waste scenes",
      "Visualizes category breakdown and weekly sorting consistency over time",
    ],
    highlightsBn: [
      "প্রতিটি প্রকৃত স্ক্যানের সাথে স্বয়ংক্রিয়ভাবে আপডেট হয়",
      "শ্রেণিভিত্তিক বণ্টন ও সাপ্তাহিক বাছাই ধারাবাহিকতা চার্ট",
    ],
  },
  {
    id: "pres-missions-summary",
    mode: "presentation",
    section: "mission",
    targetSelector: '[data-tour="mission-tabs"]',
    targetKind: "panel",
    preferredPlacement: "center",
    isSummaryStage: true,
    chapter: "12 · Missions & Complete Journey",
    chapterBn: "১২ · মিশন ও সম্পূর্ণ যাত্রা",
    title: "Sustainability Missions & End-to-End Waste Intelligence",
    titleBn: "টেকসই মিশন ও সম্পূর্ণ বর্জ্য ব্যবস্থাপনা যাত্রা",
    description:
      "EVO closes the loop with practical eco-missions, pledges, and FAQs—turning a single household photo into verified multi-object recognition, item-level disposal preparation, portable audit reports, and real drop-off action.",
    descriptionBn:
      "EVO একটি ছবি থেকেই মাল্টি-অবজেক্ট শনাক্তকরণ, বস্তুভিত্তিক প্রস্তুতি, এক্সপোর্টযোগ্য রিপোর্ট, স্থানীয় রিসাইক্লিং কেন্দ্র ও টেকসই মিশনকে এক সূত্রে যুক্ত করে।",
    highlights: [
      "Image → Multi-Object Detection → Object Intelligence → Disposal & Report → Local Recycling Action",
      "Return to the Live Scanner anytime to test your own photo or inspect Advanced CV layers",
    ],
    highlightsBn: [
      "ছবি → মাল্টি-অবজেক্ট শনাক্তকরণ → বস্তু বিশ্লেষণ → নিষ্পত্তি ও রিপোর্ট → স্থানীয় রিসাইক্লিং",
      "যেকোনো সময় লাইভ স্ক্যানারে ফিরে নিজের ছবি পরীক্ষা করুন",
    ],
  },
];

export const BATCH_SCANNING_STEPS: TourStep[] = [
  {
    id: "batch-step-1-upload",
    mode: "batch",
    section: "scanner",
    targetSelector: '[data-tour="batch-upload-zone"]',
    fallbackSelectors: ['[data-tour="scanner-input"]'],
    targetKind: "panel",
    preferredPlacement: "bottom",
    chapter: "ADVANCED BATCH SCANNING AND E-WASTE MANAGEMENT",
    chapterBn: "উন্নত ব্যাচ স্ক্যানিং ও ই-বর্জ্য ব্যবস্থাপনা",
    title: "STEP 1 – UPLOAD UP TO 6 IMAGES",
    titleBn: "ধাপ ১ – সর্বোচ্চ ৬টি ছবি আপলোড করুন",
    description:
      "Upload 1 to 6 waste photos at once right inside the Multi-Object Scanner. Track your exact slot capacity with the live counter (0/6 to 6/6 images selected) — uploading more than 6 photos is blocked with clear feedback without replacing your chosen images.",
    descriptionBn:
      "মাল্টি-অবজেক্ট স্ক্যানারে একসাথে ১ থেকে ৬টি বর্জ্যের ছবি আপলোড করুন। লাইভ কাউন্টারে (০/৬ থেকে ৬/৬) নির্বাচিত ছবির সংখ্যা দেখুন — ৬টির বেশি ছবি নির্বাচন করলে আগের ছবি না মুছেই স্পষ্ট সতর্কতা দেখানো হয়।",
    highlights: [
      "Supports single-image scanning or a multi-image batch of up to 6 photos (JPG, JPEG, PNG, WEBP)",
      "Load the bundled 6-Image Demo Batch (including an E-Waste desk sample) in one click",
    ],
    highlightsBn: [
      "একক ছবি অথবা সর্বোচ্চ ৬টি ছবির ব্যাচ সাপোর্ট করে (JPG, JPEG, PNG, WEBP)",
      "এক ক্লিকেই ৬-ছবির ডেমো ব্যাচ (ই-বর্জ্য নমুনাসহ) লোড করা যায়",
    ],
  },
  {
    id: "batch-step-2-quality",
    mode: "batch",
    section: "scanner",
    targetSelector: '[data-tour="batch-quality-warnings"]',
    fallbackSelectors: ['[data-tour="batch-counter-preview"]', '[data-tour="batch-upload-zone"]', '[data-tour="scanner-input"]'],
    targetKind: "panel",
    preferredPlacement: "bottom",
    chapter: "ADVANCED BATCH SCANNING AND E-WASTE MANAGEMENT",
    chapterBn: "উন্নত ব্যাচ স্ক্যানিং ও ই-বর্জ্য ব্যবস্থাপনা",
    title: "STEP 2 – UNDERSTAND IMAGE QUALITY WARNINGS",
    titleBn: "ধাপ ২ – ছবির মানের সতর্কতা বুঝুন",
    description:
      "Before AI scanning runs, EVO automatically inspects sharpness, edge contrast, and illumination on every photo. If an image appears hazy, blurry, or underexposed, you receive an inline warning with two clear choices: Continue Scanning or Remove Image.",
    descriptionBn:
      "এআই স্ক্যান শুরুর আগেই EVO প্রতিটি ছবির ঝাপসা ভাব, কনট্রাস্ট ও আলো পরীক্ষা করে। ছবি ঘোলা বা কম আলোর হলে সতর্কতার সাথে Continue Scanning অথবা Remove Image অপশন দেওয়া হয়।",
    highlights: [
      "Flags Hazy/Blurry, Low Lighting, or both before spending AI scan time — never blocks sharp images",
      "Remove only the flagged photo or approve Continue Scanning to proceed with the full AI pipeline",
    ],
    highlightsBn: [
      "ঝাপসা বা কম আলোর ছবি আগে থেকেই চিহ্নিত করে — পরিষ্কার ছবি কখনো আটকে দেয় না",
      "চাইলে শুধু সতর্কতাপ্রাপ্ত ছবি মুছে ফেলতে বা Continue Scanning দিয়ে চালিয়ে যেতে পারেন",
    ],
  },
  {
    id: "batch-step-3-cancel",
    mode: "batch",
    section: "scanner",
    targetSelector: '[data-tour="batch-stop-control"]',
    fallbackSelectors: ['[data-tour="batch-counter-preview"]', '[data-tour="batch-upload-zone"]'],
    targetKind: "control",
    preferredPlacement: "bottom",
    chapter: "ADVANCED BATCH SCANNING AND E-WASTE MANAGEMENT",
    chapterBn: "উন্নত ব্যাচ স্ক্যানিং ও ই-বর্জ্য ব্যবস্থাপনা",
    title: "STEP 3 – CONTROL INDIVIDUAL SCANS",
    titleBn: "ধাপ ৩ – প্রতিটি ছবির স্ক্যান নিয়ন্ত্রণ করুন",
    description:
      "Every actively scanning image displays its own Stop button backed by an independent per-image AbortController. Stopping one photo immediately cancels its request, discards incomplete results, and lets all other images in the batch finish uninterrupted.",
    descriptionBn:
      "চলমান প্রতিটি ছবির পাশে আলাদা Stop বাটন থাকে। কোনো একটি ছবি থামালে সাথে সাথে সেই ছবির অনুরোধ বাতিল হয় এবং অসম্পূর্ণ ফলাফল বাদ পড়ে — ব্যাচের বাকি ছবিগুলো স্বাভাবিকভাবে সম্পন্ন হয়।",
    highlights: [
      "Per-image Stop button aborts only that image without interrupting other active scans",
      "Cancelled images are clearly marked Cancelled and strictly excluded from combined totals",
    ],
    highlightsBn: [
      "একটি ছবি Stop করলে ব্যাচের অন্য ছবিগুলোর স্ক্যানিং থেমে যায় না",
      "বাতিলকৃত ছবি Cancelled হিসেবে চিহ্নিত হয় এবং সম্মিলিত রিপোর্টে যুক্ত হয় না",
    ],
  },
  {
    id: "batch-step-4-progress",
    mode: "batch",
    section: "scanner",
    targetSelector: '[data-tour="batch-progress-bar"]',
    fallbackSelectors: ['[data-tour="batch-counter-preview"]', '[data-tour="batch-analyse-btn"]', '[data-tour="batch-upload-zone"]'],
    targetKind: "panel",
    preferredPlacement: "bottom",
    chapter: "ADVANCED BATCH SCANNING AND E-WASTE MANAGEMENT",
    chapterBn: "উন্নত ব্যাচ স্ক্যানিং ও ই-বর্জ্য ব্যবস্থাপনা",
    title: "STEP 4 – TRACK BATCH PROGRESS",
    titleBn: "ধাপ ৪ – ব্যাচ অগ্রগতি পর্যবেক্ষণ করুন",
    description:
      "Monitor live overall batch progress alongside each photo's independent status: Awaiting Decision, Waiting, Scanning, Completed, Cancelled, or Failed. If any image fails, you can retry just that image without re-scanning completed photos.",
    descriptionBn:
      "পুরো ব্যাচের লাইভ অগ্রগতি এবং প্রতিটি ছবির নিজস্ব অবস্থা (Waiting, Scanning, Completed, Cancelled, Failed) একসাথে দেখুন। কোনো ছবি ব্যর্থ হলে শুধু সেটিই আবার চেষ্টা করা যায়।",
    highlights: [
      "Real-time progress across up to 6 concurrent images with isolated status per photo",
      "Retry only failed photos while keeping completed and cancelled states accurate",
    ],
    highlightsBn: [
      "সর্বোচ্চ ৬টি ছবির রিয়েল-টাইম অগ্রগতি ও আলাদা অবস্থা ট্র্যাকিং",
      "সম্পন্ন ছবি অক্ষত রেখে শুধু ব্যর্থ ছবি পুনরায় স্ক্যান করার সুবিধা",
    ],
  },
  {
    id: "batch-step-5-reports",
    mode: "batch",
    section: "scanner",
    targetSelector: '[data-tour="batch-combined-report"]',
    fallbackSelectors: ['[data-tour="batch-individual-reports"]', '[data-tour="batch-progress-bar"]', '[data-tour="batch-upload-zone"]'],
    targetKind: "panel",
    preferredPlacement: "top",
    chapter: "ADVANCED BATCH SCANNING AND E-WASTE MANAGEMENT",
    chapterBn: "উন্নত ব্যাচ স্ক্যানিং ও ই-বর্জ্য ব্যবস্থাপনা",
    title: "STEP 5 – VIEW INDIVIDUAL AND COMBINED REPORTS",
    titleBn: "ধাপ ৫ – একক ও সম্মিলিত রিপোর্ট দেখুন",
    description:
      "Switch between isolated Individual Image Reports — each with its own interactive bounding boxes, hover focus, and disposal guidance — and the Combined Batch Summary aggregating all 8 waste categories (excluding cancelled or failed scans), ready to export as JSON or .txt.",
    descriptionBn:
      "প্রতিটি সম্পন্ন ছবির আলাদা রিপোর্ট (নিজস্ব বাউন্ডিং বক্স ও নির্দেশনাসহ) এবং ৮টি বর্জ্য শ্রেণির সম্মিলিত ব্যাচ রিপোর্ট দেখুন — বাতিল বা ব্যর্থ ছবি বাদে সঠিক মোট সংখ্যা ও JSON/.txt এক্সপোর্টসহ।",
    highlights: [
      "Strict per-image isolation for bounding boxes, hover highlights, and object cards",
      "Combined totals reflect only successfully completed scans and flag any detected E-Waste",
    ],
    highlightsBn: [
      "প্রতিটি ছবির বক্স, হোভার ও ফলাফল সম্পূর্ণ আলাদা থাকে",
      "সম্মিলিত রিপোর্টে শুধু সফল স্ক্যানের যোগফল ও শনাক্ত ই-বর্জ্যের তথ্য দেখায়",
    ],
  },
  {
    id: "batch-step-6-ewaste-stream",
    mode: "batch",
    section: "ewaste",
    targetSelector: '[data-tour="sidebar-nav-ewaste"]',
    fallbackSelectors: ['[data-tour="ewaste-dashboard"]'],
    targetKind: "control",
    preferredPlacement: "right",
    chapter: "ADVANCED BATCH SCANNING AND E-WASTE MANAGEMENT",
    chapterBn: "উন্নত ব্যাচ স্ক্যানিং ও ই-বর্জ্য ব্যবস্থাপনা",
    title: "STEP 6 – EXPLORE THE E-WASTE STREAM",
    titleBn: "ধাপ ৬ – ই-বর্জ্য প্রবাহ অন্বেষণ করুন",
    description:
      "Validated electronic waste (such as smartphones, cables, headphones, circuit boards, and small appliances) from single or batch scans is automatically routed into the dedicated E-Waste section in the sidebar — keeping ordinary bottles, cans, and packaging cleanly separate.",
    descriptionBn:
      "একক বা ব্যাচ স্ক্যানে শনাক্ত ইলেকট্রনিক বর্জ্য (মোবাইল, কেবল, হেডফোন, সার্কিট বোর্ড ইত্যাদি) স্বয়ংক্রিয়ভাবে সাইডবারের আলাদা E-Waste বিভাগে যুক্ত হয় — সাধারণ প্লাস্টিক বা কাগজ এখানে মিশে না।",
    highlights: [
      "Preserves all 8 standard waste categories while adding a specialized E-Waste workflow",
      "Tracks total detected electronics, 7 subcategories, and awaiting vs. confirmed recycled items",
    ],
    highlightsBn: [
      "৮টি মূল বর্জ্য শ্রেণি অক্ষুণ্ণ রেখে আলাদা ই-বর্জ্য ব্যবস্থাপনা যুক্ত করে",
      "মোট ই-বর্জ্য, ৭টি উপশ্রেণি এবং ব্যবস্থাপনার অগ্রগতি একনজরে দেখায়",
    ],
  },
  {
    id: "batch-step-7-ewaste-manage",
    mode: "batch",
    section: "ewaste",
    targetSelector: '[data-tour="ewaste-centres"]',
    fallbackSelectors: ['[data-tour="ewaste-history-guidance"]', '[data-tour="ewaste-dashboard"]'],
    targetKind: "panel",
    preferredPlacement: "left",
    chapter: "ADVANCED BATCH SCANNING AND E-WASTE MANAGEMENT",
    chapterBn: "উন্নত ব্যাচ স্ক্যানিং ও ই-বর্জ্য ব্যবস্থাপনা",
    title: "STEP 7 – MANAGE ELECTRONIC WASTE",
    titleBn: "ধাপ ৭ – ইলেকট্রনিক বর্জ্য নিরাপদে ব্যবস্থাপনা করুন",
    description:
      "Review object-specific safe handling advice (Reuse, Repair, Refurbishment, Manufacturer Take-Back, Authorised Collection, and Certified Recycling — never DIY dismantling), confirm management status updates yourself, and locate nearby verified E-Waste collection centres by city or GPS.",
    descriptionBn:
      "প্রতিটি ইলেকট্রনিক পণ্যের জন্য নিরাপদ পুনর্ব্যবহার, মেরামত, টেক-ব্যাক ও অনুমোদিত রিসাইক্লিং নির্দেশনা দেখুন, নিজের নিশ্চিতকৃত অবস্থা আপডেট করুন এবং শহর বা GPS দিয়ে কাছের ই-বর্জ্য সংগ্রহ কেন্দ্র খুঁজুন।",
    highlights: [
      "User-confirmed management statuses — items are never marked Recycled automatically",
      "Real Google Maps lookup for nearby E-Waste collection centres with zero fabricated listings",
    ],
    highlightsBn: [
      "ব্যবহারকারীর নিশ্চিতকরণ ছাড়া কোনো আইটেম স্বয়ংক্রিয়ভাবে Recycled দেখায় না",
      "Google Maps-এর মাধ্যমে কাছের প্রকৃত ই-বর্জ্য সংগ্রহ কেন্দ্র খোঁজার সুবিধা",
    ],
  },
];

/** Backward-compatible alias for tests & existing callers */
export const GUIDED_TOUR_STEPS: TourStep[] = QUICK_TOUR_STEPS;

export function getTourStepsForMode(mode: TourMode): TourStep[] {
  if (mode === "presentation") return PRESENTATION_STAGES;
  if (mode === "batch") return BATCH_SCANNING_STEPS;
  return QUICK_TOUR_STEPS;
}

function normalizeOnboardingStatus(raw: unknown): OnboardingStatus {
  if (raw === "completed" || raw === "skipped" || raw === "unseen") return raw;
  return "unseen";
}

export function loadOnboardingState(
  storage?: Pick<Storage, "getItem"> | null
): OnboardingState {
  const target = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
  if (!target) return { ...DEFAULT_ONBOARDING_STATE };
  try {
    const raw = target.getItem(ONBOARDING_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ONBOARDING_STATE };
    const parsed = JSON.parse(raw) as Partial<OnboardingState>;
    return {
      welcomeStatus: normalizeOnboardingStatus(parsed.welcomeStatus),
      tourStatus: normalizeOnboardingStatus(parsed.tourStatus),
      quickTourStatus: normalizeOnboardingStatus(parsed.quickTourStatus),
      presentationStatus: normalizeOnboardingStatus(parsed.presentationStatus),
      scannerIntroDismissed: Boolean(parsed.scannerIntroDismissed),
      updatedAtIso:
        typeof parsed.updatedAtIso === "string" ? parsed.updatedAtIso : null,
    };
  } catch {
    return { ...DEFAULT_ONBOARDING_STATE };
  }
}

export function saveOnboardingState(
  storage: Pick<Storage, "setItem"> | null | undefined,
  state: OnboardingState
): OnboardingState {
  const next: OnboardingState = {
    welcomeStatus: normalizeOnboardingStatus(state.welcomeStatus),
    tourStatus: normalizeOnboardingStatus(state.tourStatus),
    quickTourStatus: normalizeOnboardingStatus(state.quickTourStatus),
    presentationStatus: normalizeOnboardingStatus(state.presentationStatus),
    scannerIntroDismissed: Boolean(state.scannerIntroDismissed),
    updatedAtIso: new Date().toISOString(),
  };
  const target = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
  if (target) {
    try {
      target.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }
  return next;
}

export function shouldShowWelcomeOnLoad(options: {
  state: OnboardingState;
  search?: string;
  hasPriorActivity?: boolean;
}): boolean {
  const search = options.search ?? "";
  if (search) {
    const params = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
    if (params.get("notour") === "1" || params.get("skipWelcome") === "1") {
      return false;
    }
    if (params.get("welcome") === "1" || params.get("tour") === "1") {
      return true;
    }
  }
  if (options.hasPriorActivity) {
    return false;
  }
  return options.state.welcomeStatus === "unseen";
}

export function clampTourStepIndex(index: number, totalSteps: number): number {
  if (totalSteps <= 0) return 0;
  return Math.max(0, Math.min(totalSteps - 1, Math.floor(index)));
}

export function getTourProgressPercent(stepIndex: number, totalSteps: number): number {
  if (totalSteps <= 0) return 0;
  const clamped = clampTourStepIndex(stepIndex, totalSteps);
  return Math.round(((clamped + 1) / totalSteps) * 100);
}

/**
 * Resolves the best active target selector for a stage given the live scanner state.
 * For example:
 * - On Stage 2 (Real Live Scan): spotlights the 5-Item Scene button before scanning,
 *   then glides to the live AI Vision Viewport once the scan is running or complete.
 * - On Stage 4 (Interactive Detection): spotlights the currently selected bounding box
 *   when visible, gracefully falling back to the full Vision Viewport.
 */
export function resolveDynamicTargetSelectors(
  step: TourStep,
  snapshot: ScannerPresentationSnapshot
): string[] {
  if (step.id === "pres-live-scan") {
    if (snapshot.isBusy || snapshot.hasImage) {
      return ['[data-tour="vision-viewport"]', '[data-tour="scanner-stage-2"]', step.targetSelector];
    }
    return [step.targetSelector, ...(step.fallbackSelectors ?? [])];
  }

  if (step.id === "pres-interactive-detection") {
    if (snapshot.hasImage && snapshot.totalObjects > 0 && snapshot.selectedObjectId) {
      return [
        '[data-tour="selected-bbox"]',
        '[data-tour="vision-viewport"]',
        '[data-tour="scanner-stage-2"]',
      ];
    }
    return ['[data-tour="vision-viewport"]', '[data-tour="scanner-input"]'];
  }

  if (step.id === "pres-advanced-mode") {
    if (snapshot.hasImage && snapshot.experienceMode === "advanced") {
      return [
        '[data-tour="vision-layer-toolbar"]',
        '[data-tour="vision-viewport"]',
        '[data-tour="scanner-mode-and-history"]',
      ];
    }
    return ['[data-tour="scanner-mode-and-history"]', '[data-tour="vision-viewport"]'];
  }

  if (step.id === "pres-technical-cv") {
    if (snapshot.experienceMode === "advanced") {
      return [
        '[data-tour="technical-pipeline"]',
        '[data-tour="vision-viewport"]',
        '[data-tour="scanner-mode-and-history"]',
      ];
    }
    return ['[data-tour="scanner-mode-and-history"]', '[data-tour="vision-viewport"]'];
  }

  if (step.id === "pres-scan-report") {
    if (snapshot.showHistoryTray) {
      return [
        '[data-tour="saved-scans-panel"]',
        '[data-tour="scan-result-actions"]',
        '[data-tour="scanner-stage-3"]',
      ];
    }
    if (snapshot.hasImage) {
      return [
        '[data-tour="scan-result-actions"]',
        '[data-tour="scanner-stage-3"]',
        '[data-tour="scanner-mode-and-history"]',
      ];
    }
    return ['[data-tour="scanner-mode-and-history"]', '[data-tour="scanner-input"]'];
  }

  if (step.id === "pres-normal-mode" || step.id === "pres-object-guidance") {
    if (!snapshot.hasImage) {
      return ['[data-tour="scanner-stage-3"]', '[data-tour="scanner-input"]'];
    }
  }

  return [step.targetSelector, ...(step.fallbackSelectors ?? [])];
}

export interface PresentationStatusFeedback {
  tone: "info" | "busy" | "success" | "warn";
  message: string;
}

/**
 * Generates live, truthful contextual feedback reflecting what is actually
 * happening inside the real EcoSort AI scanner during the presentation.
 */
export function getLivePresentationFeedback(
  step: TourStep,
  snapshot: ScannerPresentationSnapshot,
  language: Language
): PresentationStatusFeedback | null {
  if (step.mode !== "presentation") return null;
  const isBn = language === "bn";

  if (snapshot.hasError && snapshot.errorMessage) {
    return {
      tone: "warn",
      message: isBn
        ? `স্ক্যান সতর্কতা: ${snapshot.errorMessage} — নিচে থেকে আবার চেষ্টা করুন।`
        : `Live notice: ${snapshot.errorMessage} — retry directly below.`,
    };
  }

  if (snapshot.isBusy) {
    return {
      tone: "busy",
      message: isBn
        ? `প্রকৃত এআই বিশ্লেষণ চলছে: ${snapshot.pipelineLabel}…`
        : `Running live AI pipeline: ${snapshot.pipelineLabel}…`,
    };
  }

  if (step.id === "pres-live-scan") {
    if (snapshot.hasImage && snapshot.totalObjects > 0) {
      return {
        tone: "success",
        message: isBn
          ? `প্রকৃত স্ক্যান সম্পন্ন: ${snapshot.totalObjects}টি বস্তু ও ${snapshot.detectedCategoriesCount}টি বর্জ্য শ্রেণি শনাক্ত হয়েছে।`
          : `Live scan ready: ${snapshot.totalObjects} object${snapshot.totalObjects === 1 ? "" : "s"} detected across ${snapshot.detectedCategoriesCount} waste categor${snapshot.detectedCategoriesCount === 1 ? "y" : "ies"}.`,
      };
    }
    return {
      tone: "info",
      message: isBn
        ? "৫-বস্তুর দৃশ্য চালু করুন বা সংরক্ষিত স্ক্যান খুলুন—কোনো নকল ডেটা নয়।"
        : "Run the 5-Item Scene or reopen a saved scan—real inference runs live.",
    };
  }

  if (step.id === "pres-normal-mode") {
    if (snapshot.hasImage && snapshot.totalObjects > 0) {
      const confPart =
        snapshot.averageConfidencePct !== null
          ? isBn
            ? ` · গড় আত্মবিশ্বাস ${snapshot.averageConfidencePct}%`
            : ` · Avg confidence ${snapshot.averageConfidencePct}%`
          : "";
      return {
        tone: "success",
        message: isBn
          ? `নরমাল মোডে সক্রিয়: ${snapshot.totalObjects}টি বস্তু (${snapshot.detectedCategoriesCount} শ্রেণি)${confPart}।`
          : `Normal Mode active: ${snapshot.totalObjects} items across ${snapshot.detectedCategoriesCount} streams${confPart}.`,
      };
    }
    return {
      tone: "info",
      message: isBn
        ? "ফলাফল দেখতে একটি প্রকৃত স্ক্যান চালান।"
        : "Run the 5-Item Scene to populate live Normal Mode sorting cards.",
    };
  }

  if (step.id === "pres-interactive-detection") {
    if (snapshot.selectedObjectLabel) {
      return {
        tone: "success",
        message: isBn
          ? `নির্বাচিত বক্স: ${snapshot.selectedObjectLabel}${snapshot.selectedObjectCategory ? ` (${snapshot.selectedObjectCategory})` : ""}`
          : `Active selection: ${snapshot.selectedObjectLabel}${snapshot.selectedObjectCategory ? ` · ${snapshot.selectedObjectCategory}` : ""}`,
      };
    }
    return {
      tone: "info",
      message: isBn
        ? "ছবির যেকোনো বাউন্ডিং বক্সে ক্লিক করে সরাসরি পরীক্ষা করুন।"
        : "Click any bounding box on the live image to inspect synchronization.",
    };
  }

  if (step.id === "pres-object-guidance") {
    if (snapshot.selectedObjectLabel) {
      return {
        tone: "success",
        message: isBn
          ? `এখন দেখানো হচ্ছে: ${snapshot.selectedObjectLabel} — অবস্থা, প্রস্তুতি ও নিষ্পত্তি নির্দেশিকা।`
          : `Inspecting: ${snapshot.selectedObjectLabel} — condition, prep steps & disposal.`,
      };
    }
    return null;
  }

  if (step.id === "pres-advanced-mode") {
    const activeLayers: string[] = [];
    if (snapshot.showBoxes) activeLayers.push(isBn ? "বক্স" : "Boxes");
    if (snapshot.showMask) activeLayers.push(isBn ? "ONNX মাস্ক" : "ONNX Mask");
    if (snapshot.showEdges) activeLayers.push(isBn ? "Sobel এজ" : "Sobel Edges");
    return {
      tone: snapshot.experienceMode === "advanced" ? "success" : "info",
      message:
        snapshot.experienceMode === "advanced"
          ? isBn
            ? `অ্যাডভান্সড মোড সক্রিয় (${snapshot.totalObjects}টি বস্তু অক্ষুণ্ণ) · লেয়ার: ${activeLayers.join(" + ") || "শুধু ছবি"}`
            : `Advanced Mode active (${snapshot.totalObjects} items preserved, 0 re-scans) · Layers: ${activeLayers.join(" + ") || "Image only"}`
          : isBn
            ? "বর্তমানে নরমাল মোড চালু আছে — একই স্ক্যানে অ্যাডভান্সড মোডে সুইচ করুন।"
            : "Currently in Normal Mode — switch to Advanced Mode on the exact same scan.",
    };
  }

  if (step.id === "pres-technical-cv") {
    return {
      tone: snapshot.technicalExpanded ? "success" : "info",
      message: snapshot.technicalExpanded
        ? isBn
          ? "৩-স্তরের ONNX + Sobel + Gemini ফিউশন আর্কিটেকচার খোলা আছে।"
          : "3-Layer ONNX + Sobel + Gemini fusion architecture panel is expanded."
        : isBn
          ? "নিচের বাটনে ক্লিক করে ৩-স্তরের সিভি আর্কিটেকচার বিস্তারিত দেখুন।"
          : "Open the Technical Pipeline panel to inspect all 3 inference layers.",
    };
  }

  if (step.id === "pres-scan-report") {
    if (snapshot.reportPreviewOpen) {
      return {
        tone: "success",
        message: isBn
          ? "লাইভ স্ক্যান রিপোর্ট প্রিভিউ খোলা আছে — সাজানো, .txt ও JSON ট্যাব দেখুন।"
          : "Live Scan Report Preview is open — explore Structured, .txt & JSON tabs.",
      };
    }
    if (snapshot.hasImage) {
      return {
        tone: "success",
        message: isBn
          ? `সক্রিয় স্ক্যান (${snapshot.totalObjects}টি বস্তু) থেকে সম্পূর্ণ রিপোর্ট প্রস্তুত · সংরক্ষিত স্ক্যান: ${snapshot.savedCount}`
          : `Report ready from active scan (${snapshot.totalObjects} objects) · Saved Scans: ${snapshot.savedCount}`,
      };
    }
    return {
      tone: "info",
      message: isBn
        ? "রিপোর্ট প্রিভিউ দেখতে প্রথমে একটি স্ক্যান চালু করুন।"
        : "Run a scan first to inspect and export its live generated report.",
    };
  }

  return null;
}

export interface RectLike {
  top: number;
  left: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

export interface SpotlightVisualMetrics {
  top: number;
  left: number;
  width: number;
  height: number;
  borderRadius: number;
  padding: number;
}

/**
 * Safely parses the first numeric pixel value from a computed CSS borderRadius string.
 * Examples: "16px" -> 16, "12px 12px 0px 0px" -> 12, "9999px" -> 9999, "50%" -> 9999.
 */
export function parseCssBorderRadiusPx(raw: string | null | undefined, fallback = 14): number {
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const firstToken = trimmed.split(/\s+/)[0];
  if (!firstToken) return fallback;
  if (firstToken.endsWith("%")) {
    const pct = Number.parseFloat(firstToken);
    if (Number.isFinite(pct) && pct >= 45) return 9999;
    return fallback;
  }
  const parsed = Number.parseFloat(firstToken);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return parsed;
}

/**
 * Computes exact spotlight box metrics matching the target's real visual shape & radius,
 * clamped cleanly inside the viewport so edges never clip awkwardly.
 */
export function computeSpotlightVisualMetrics(
  targetRect: RectLike,
  computedBorderRadiusPx: number,
  targetKind: SpotlightTargetKind = "panel",
  viewportWidth = 1440,
  viewportHeight = 900
): SpotlightVisualMetrics {
  const padding =
    targetKind === "bbox"
      ? 5
      : targetKind === "control"
        ? 6
        : targetKind === "nav"
          ? 7
          : 9;

  const rawLeft = targetRect.left - padding;
  const rawTop = targetRect.top - padding;
  const rawRight = targetRect.right + padding;
  const rawBottom = targetRect.bottom + padding;

  const left = Math.max(6, Math.min(viewportWidth - 30, rawLeft));
  const top = Math.max(6, Math.min(viewportHeight - 30, rawTop));
  const right = Math.max(left + 24, Math.min(viewportWidth - 6, rawRight));
  const bottom = Math.max(top + 24, Math.min(viewportHeight - 6, rawBottom));
  const width = right - left;
  const height = bottom - top;

  // Outer ring radius should naturally echo inner element radius + padding,
  // capped at half the smaller dimension for pill/circular elements.
  const maxRadius = Math.floor(Math.min(width, height) / 2);
  const baseRadius =
    computedBorderRadiusPx >= 999
      ? maxRadius
      : computedBorderRadiusPx <= 2
        ? 8
        : Math.round(computedBorderRadiusPx + Math.min(padding * 0.65, 6));
  const borderRadius = Math.max(6, Math.min(maxRadius, baseRadius));

  return {
    top,
    left,
    width,
    height,
    borderRadius,
    padding,
  };
}

export interface CardPosition {
  top: number;
  left: number;
  placement: "right" | "left" | "bottom" | "top" | "center";
}

/**
 * Pure helper computing a viewport-safe coaching card position that minimizes
 * overlap with the highlighted real UI target.
 */
export function computeFloatingCardPosition(
  targetRect: RectLike | null,
  viewportWidth: number,
  viewportHeight: number,
  cardWidth: number,
  cardHeight: number,
  preferred: "right" | "left" | "bottom" | "top" | "center" = "bottom"
): CardPosition {
  const margin = 16;
  const gap = 16;

  const clampLeft = (x: number) =>
    Math.max(margin, Math.min(viewportWidth - cardWidth - margin, x));
  const clampTop = (y: number) =>
    Math.max(margin, Math.min(viewportHeight - cardHeight - margin, y));

  if (!targetRect || preferred === "center") {
    return {
      top: clampTop((viewportHeight - cardHeight) / 2),
      left: clampLeft((viewportWidth - cardWidth) / 2),
      placement: "center",
    };
  }

  // Mobile or narrow tablet: anchor cleanly at bottom unless target is exclusively at bottom
  if (viewportWidth < 768) {
    const targetIsLow = targetRect.top > viewportHeight * 0.56;
    return {
      top: targetIsLow
        ? margin
        : Math.max(margin, viewportHeight - cardHeight - margin),
      left: clampLeft((viewportWidth - cardWidth) / 2),
      placement: targetIsLow ? "top" : "bottom",
    };
  }

  const fitsRight = targetRect.right + gap + cardWidth + margin <= viewportWidth;
  const fitsLeft = targetRect.left - gap - cardWidth >= margin;
  const fitsBottom = targetRect.bottom + gap + cardHeight + margin <= viewportHeight;
  const fitsTop = targetRect.top - gap - cardHeight >= margin;

  const candidateOrder: Array<"right" | "left" | "bottom" | "top"> =
    preferred === "right"
      ? ["right", "left", "bottom", "top"]
      : preferred === "left"
        ? ["left", "right", "bottom", "top"]
        : preferred === "top"
          ? ["top", "bottom", "right", "left"]
          : ["bottom", "top", "right", "left"];

  for (const side of candidateOrder) {
    if (side === "right" && fitsRight) {
      return {
        top: clampTop(targetRect.top + Math.min(28, targetRect.height / 5)),
        left: clampLeft(targetRect.right + gap),
        placement: "right",
      };
    }
    if (side === "left" && fitsLeft) {
      return {
        top: clampTop(targetRect.top + Math.min(28, targetRect.height / 5)),
        left: clampLeft(targetRect.left - gap - cardWidth),
        placement: "left",
      };
    }
    if (side === "bottom" && fitsBottom) {
      return {
        top: clampTop(targetRect.bottom + gap),
        left: clampLeft(targetRect.left + (targetRect.width - cardWidth) / 2),
        placement: "bottom",
      };
    }
    if (side === "top" && fitsTop) {
      return {
        top: clampTop(targetRect.top - gap - cardHeight),
        left: clampLeft(targetRect.left + (targetRect.width - cardWidth) / 2),
        placement: "top",
      };
    }
  }

  // Fallback for tall/wide targets (like full viewport or Stage 3 panel):
  // Evaluate viewport-clamped candidates around edges & corners and select
  // the position with the minimum overlap area over the spotlighted target.
  const candidates: CardPosition[] = [
    {
      top: clampTop(viewportHeight - cardHeight - margin),
      left: clampLeft(viewportWidth - cardWidth - margin),
      placement: "bottom",
    },
    {
      top: clampTop(margin),
      left: clampLeft(viewportWidth - cardWidth - margin),
      placement: "top",
    },
    {
      top: clampTop(viewportHeight - cardHeight - margin),
      left: clampLeft(margin),
      placement: "bottom",
    },
    {
      top: clampTop(margin),
      left: clampLeft(margin),
      placement: "top",
    },
    {
      top: clampTop(targetRect.top + Math.min(28, targetRect.height / 5)),
      left: clampLeft(targetRect.right + gap),
      placement: "right",
    },
    {
      top: clampTop(targetRect.top + Math.min(28, targetRect.height / 5)),
      left: clampLeft(targetRect.left - gap - cardWidth),
      placement: "left",
    },
  ];

  const computeOverlapArea = (pos: CardPosition): number => {
    const xOverlap = Math.max(
      0,
      Math.min(pos.left + cardWidth, targetRect.right) - Math.max(pos.left, targetRect.left)
    );
    const yOverlap = Math.max(
      0,
      Math.min(pos.top + cardHeight, targetRect.bottom) - Math.max(pos.top, targetRect.top)
    );
    return xOverlap * yOverlap;
  };

  let best = candidates[0];
  let bestOverlap = computeOverlapArea(best);
  for (let i = 1; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const overlap = computeOverlapArea(candidate);
    if (
      overlap < bestOverlap - 1 ||
      (Math.abs(overlap - bestOverlap) <= 1 && candidate.placement === preferred)
    ) {
      best = candidate;
      bestOverlap = overlap;
    }
  }
  return best;
}
