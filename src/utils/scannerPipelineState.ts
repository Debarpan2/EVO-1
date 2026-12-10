import type { Language } from "../types/eco";

export type ScannerPipelineStage =
  | "idle"
  | "preparing_image"
  | "running_local_cv"
  | "running_gemini"
  | "combining_results"
  | "finalizing_results"
  | "completed"
  | "error";

export const SCANNER_ACTIVE_STAGES: readonly ScannerPipelineStage[] = [
  "preparing_image",
  "running_local_cv",
  "running_gemini",
  "combining_results",
  "finalizing_results",
] as const;

export interface ScannerStageCopy {
  stage: ScannerPipelineStage;
  isActive: boolean;
  stepIndex: number; // 0 when idle/completed/error, 1..5 during active pipeline
  totalSteps: number;
  label: string;
  detail: string;
  shortSteps: readonly {
    id: ScannerPipelineStage;
    shortLabel: string;
  }[];
}

export interface StructuredErrorInfo {
  code: string;
  severity: "error" | "warning";
  whatHappened: string;
  why: string;
  whatToDoNext: string;
  technicalDetail?: string;
  retryable: boolean;
}

export function isPipelineStageActive(stage: ScannerPipelineStage): boolean {
  return (SCANNER_ACTIVE_STAGES as readonly string[]).includes(stage);
}

export function isStalePipelineRun(
  currentRunId: number,
  runId: number,
  aborted: boolean
): boolean {
  return aborted || currentRunId !== runId;
}

export function getScannerStageCopy(
  stage: ScannerPipelineStage,
  language: Language,
  mode: "beginner" | "advanced" = "advanced"
): ScannerStageCopy {
  const isBn = language === "bn";
  const isAdvanced = mode === "advanced";
  const shortSteps: readonly { id: ScannerPipelineStage; shortLabel: string }[] = isBn
    ? [
        { id: "preparing_image", shortLabel: "প্রস্তুতি" },
        {
          id: "running_local_cv",
          shortLabel: isAdvanced ? "স্থানীয় CV" : "বিশ্লেষণ",
        },
        { id: "running_gemini", shortLabel: "AI শনাক্তকরণ" },
        { id: "combining_results", shortLabel: "সমন্বয়" },
        { id: "finalizing_results", shortLabel: "ফলাফল" },
      ]
    : [
        { id: "preparing_image", shortLabel: "Preparing" },
        { id: "running_local_cv", shortLabel: isAdvanced ? "Local CV" : "Inspecting" },
        { id: "running_gemini", shortLabel: "AI Detection" },
        { id: "combining_results", shortLabel: "Combining" },
        { id: "finalizing_results", shortLabel: "Finalizing" },
      ];

  const activeIdx = SCANNER_ACTIVE_STAGES.indexOf(stage);
  const stepIndex = activeIdx >= 0 ? activeIdx + 1 : 0;

  switch (stage) {
    case "preparing_image":
      return {
        stage,
        isActive: true,
        stepIndex,
        totalSteps: SCANNER_ACTIVE_STAGES.length,
        label: isBn ? "ছবি প্রস্তুত করা হচ্ছে…" : "Preparing image…",
        detail: isAdvanced
          ? isBn
            ? "ছবির ফরম্যাট ও রেজোলিউশন যাচাই করে বিশ্লেষণের জন্য প্রস্তুত করা হচ্ছে।"
            : "Validating image dimensions and decoding pixel buffers in your browser."
          : isBn
            ? "স্ক্যান করার জন্য আপনার ছবিটি প্রস্তুত করা হচ্ছে।"
            : "Preparing your photo for item detection.",
        shortSteps,
      };
    case "running_local_cv":
      return {
        stage,
        isActive: true,
        stepIndex,
        totalSteps: SCANNER_ACTIVE_STAGES.length,
        label: isAdvanced
          ? isBn
            ? "স্থানীয় ইমেজ বিশ্লেষণ চলছে…"
            : "Running local image analysis…"
          : isBn
            ? "ছবি বিশ্লেষণ চলছে…"
            : "Inspecting photo…",
        detail: isAdvanced
          ? isBn
            ? "ব্রাউজারেই ONNX সেগমেন্টেশন, Sobel এজ এবং বস্তু আলাদা করার কাজ চলছে।"
            : "Running on-device ONNX segmentation, Sobel edge contours, and local bounding boxes."
          : isBn
            ? "ছবির ভেতরের বর্জ্য বস্তুগুলো প্রাথমিকভাবে চিহ্নিত করা হচ্ছে।"
            : "Scanning image patterns in your browser.",
        shortSteps,
      };
    case "running_gemini":
      return {
        stage,
        isActive: true,
        stepIndex,
        totalSteps: SCANNER_ACTIVE_STAGES.length,
        label: isBn ? "এআই অবজেক্ট শনাক্তকরণ চলছে…" : "Performing AI detection…",
        detail: isAdvanced
          ? isBn
            ? "ছবির প্রতিটি বর্জ্য বস্তু, উপাদান ও করণীয় নির্ণয়ের জন্য Gemini Vision বিশ্লেষণ চলছে।"
            : "Inspecting scene objects with Gemini Vision for material classification and prep steps."
          : isBn
            ? "প্রতিটি বর্জ্য বস্তু চিনে নিষ্পত্তি ও রিসাইক্লিং ধাপ তৈরি করা হচ্ছে।"
            : "Identifying waste items and preparing disposal and recycling instructions.",
        shortSteps,
      };
    case "combining_results":
      return {
        stage,
        isActive: true,
        stepIndex,
        totalSteps: SCANNER_ACTIVE_STAGES.length,
        label: isBn ? "শনাক্তকরণ ফলাফল সমন্বয় করা হচ্ছে…" : "Combining detection results…",
        detail: isAdvanced
          ? isBn
            ? "স্থানীয় বক্স ও এআই বক্সগুলো NMS (IoU 0.45) দিয়ে একত্র করা হচ্ছে।"
            : "Fusing local computer-vision boxes with Gemini spatial detections via NMS (IoU 0.45)."
          : isBn
            ? "সব শনাক্তকৃত বস্তু এবং তাদের বক্সগুলো সাজানো হচ্ছে।"
            : "Matching detected objects with waste categories.",
        shortSteps,
      };
    case "finalizing_results":
      return {
        stage,
        isActive: true,
        stepIndex,
        totalSteps: SCANNER_ACTIVE_STAGES.length,
        label: isBn ? "চূড়ান্ত ফলাফল প্রস্তুত করা হচ্ছে…" : "Preparing final results…",
        detail: isBn
          ? "শ্রেণিভিত্তিক সংখ্যা, থাম্বনেইল এবং রিসাইক্লিং নির্দেশিকা সাজানো হচ্ছে।"
          : "Organizing category counts, disposal steps, and recycling centre links.",
        shortSteps,
      };
    case "completed":
      return {
        stage,
        isActive: false,
        stepIndex: 0,
        totalSteps: SCANNER_ACTIVE_STAGES.length,
        label: isBn ? "স্ক্যান সম্পন্ন হয়েছে" : "Detection complete",
        detail: isBn
          ? "নিচে প্রতিটি শনাক্তকৃত বস্তুর বক্স ও করণীয় দেখুন।"
          : "Inspect bounding boxes, category counts, and disposal guidance below.",
        shortSteps,
      };
    case "error":
      return {
        stage,
        isActive: false,
        stepIndex: 0,
        totalSteps: SCANNER_ACTIVE_STAGES.length,
        label: isBn ? "বিশ্লেষণ সম্পূর্ণ হয়নি" : "Analysis interrupted",
        detail: isBn
          ? "আপনার ছবি সংরক্ষিত আছে—নিচের বার্তা দেখে পুনরায় চেষ্টা করুন।"
          : "Your uploaded image is preserved—review the recovery options below.",
        shortSteps,
      };
    default:
      return {
        stage: "idle",
        isActive: false,
        stepIndex: 0,
        totalSteps: SCANNER_ACTIVE_STAGES.length,
        label: isBn ? "স্ক্যানের জন্য প্রস্তুত" : "Ready to scan",
        detail: isBn
          ? "ছবি আপলোড করুন, ক্যামেরা ব্যবহার করুন অথবা একটি স্টুডিও নমুনা বেছে নিন।"
          : "Upload a waste photo, capture with your camera, or pick a studio sample.",
        shortSteps,
      };
  }
}

export function classifyScannerError(
  input: {
    code?: string;
    httpStatus?: number;
    rawMessage?: string;
    fileSizeBytes?: number;
    fileName?: string;
  },
  language: Language,
  isOffline = false
): StructuredErrorInfo {
  const isBn = language === "bn";
  const raw = (input.rawMessage ?? "").trim();
  const lower = raw.toLowerCase();
  const code = (input.code ?? "").toUpperCase();

  if (
    code === "UNSUPPORTED_FORMAT" ||
    lower.includes("valid image file") ||
    lower.includes("unsupported")
  ) {
    return {
      code: "UNSUPPORTED_FORMAT",
      severity: "error",
      whatHappened: isBn
        ? "এই ফাইলের ফরম্যাটটি স্ক্যান করা যাচ্ছে না"
        : "This file format cannot be scanned as an image",
      why: isBn
        ? `${input.fileName ? `"${input.fileName}" ` : ""}ফাইলটি JPG, PNG বা WEBP ছবির ফরম্যাটে নেই।`
        : `${input.fileName ? `"${input.fileName}" ` : "The selected file "}is not a supported image type (JPG, PNG, WEBP, GIF, HEIC, or AVIF).`,
      whatToDoNext: isBn
        ? "দয়া করে একটি বৈধ JPG, PNG বা WEBP ছবি বেছে নিন অথবা ক্যামেরা ব্যবহার করুন।"
        : "Choose a valid JPG, PNG, or WEBP waste photo, capture with your camera, or try a studio sample.",
      technicalDetail: raw || undefined,
      retryable: false,
    };
  }

  if (code === "FILE_TOO_LARGE" || lower.includes("10 mb") || lower.includes("exceeds")) {
    const sizeMb =
      typeof input.fileSizeBytes === "number" && input.fileSizeBytes > 0
        ? ` (${(input.fileSizeBytes / (1024 * 1024)).toFixed(1)} MB)`
        : "";
    return {
      code: "FILE_TOO_LARGE",
      severity: "error",
      whatHappened: isBn
        ? `ছবির আকার ১০ এমবি সীমা ছাড়িয়ে গেছে${sizeMb}`
        : `Selected image exceeds the 10 MB limit${sizeMb}`,
      why: isBn
        ? "অতিরিক্ত বড় ছবি ব্রাউজারের মেমোরি ও এআই বিশ্লেষণকে ধীর করে বা ব্যর্থ করে।"
        : "Files larger than 10 MB exceed browser upload limits for fast local segmentation and vision upload.",
      whatToDoNext: isBn
        ? "ছবিটি রিসাইজ/কম্প্রেস করে আবার আপলোড করুন অথবা ১০ এমবি-র কম একটি ছবি বেছে নিন।"
        : "Select a smaller or compressed photo under 10 MB, or capture a fresh photo with your camera.",
      technicalDetail: raw || undefined,
      retryable: false,
    };
  }

  if (
    code === "CORRUPT_IMAGE" ||
    code === "EMPTY_FILE" ||
    lower.includes("decode") ||
    lower.includes("corrupted") ||
    lower.includes("empty")
  ) {
    return {
      code: code || "CORRUPT_IMAGE",
      severity: "error",
      whatHappened: isBn
        ? "ছবিটি পড়া বা ডিকোড করা যায়নি"
        : "Unable to decode this image file",
      why: isBn
        ? "ফাইলটি খালি, ক্ষতিগ্রস্ত বা ছবির এক্সটেনশনযুক্ত অন্য কোনো ফাইল হতে পারে।"
        : "The file may be empty, partially downloaded, or not a valid pixel image.",
      whatToDoNext: isBn
        ? "অন্য একটি পরিষ্কার JPG বা PNG ছবি বেছে নিন।"
        : "Choose a different JPG, PNG, or WEBP photo from your device.",
      technicalDetail: raw || undefined,
      retryable: false,
    };
  }

  if (isOffline || code === "OFFLINE") {
    return {
      code: "OFFLINE",
      severity: "warning",
      whatHappened: isBn
        ? "আপনার ইন্টারনেট সংযোগ বিচ্ছিন্ন (Offline)"
        : "You appear to be offline — cloud AI detection paused",
      why: isBn
        ? "অফলাইনে থাকার কারণে Gemini Vision সার্ভারে পৌঁছানো যাচ্ছে না, তবে ব্রাউজারের স্থানীয় CV চালু আছে।"
        : "Cloud Gemini Vision requires an internet connection, while your local ONNX segmentation, Sobel edges, and uploaded photo remain available.",
      whatToDoNext: isBn
        ? "ইন্টারনেট সংযোগ ফিরলে 'পুনরায় চেষ্টা করুন' বোতামে ক্লিক করুন। স্থানীয় ফলাফল ইতোমধ্যে দেখানো হচ্ছে।"
        : "Reconnect to the internet and click Retry to run cloud AI fusion, or inspect the local CV detections already shown.",
      technicalDetail: raw || "navigator.onLine === false",
      retryable: true,
    };
  }

  if (code === "TIMEOUT" || input.httpStatus === 504 || lower.includes("timed out")) {
    return {
      code: "TIMEOUT",
      severity: "warning",
      whatHappened: isBn
        ? "এআই বিশ্লেষণে নির্ধারিত সময়ের চেয়ে বেশি দেরি হয়েছে"
        : "Cloud AI analysis timed out",
      why: isBn
        ? "সার্ভার বা নেটওয়ার্ক ধীর থাকায় নির্ধারিত সময়ের মধ্যে উত্তর পাওয়া যায়নি। আপনার ছবি ও স্থানীয় CV অক্ষত আছে।"
        : "The vision API did not finish within the request window. Your photo and local CV overlays were preserved.",
      whatToDoNext: isBn
        ? "ছবি আবার আপলোড না করেই 'পুনরায় চেষ্টা করুন' বোতামে ক্লিক করুন।"
        : "Click Retry below to re-run Gemini Vision without re-uploading your photo.",
      technicalDetail: raw || "HTTP 504 / Request timeout",
      retryable: true,
    };
  }

  if (
    code === "QUOTA_EXHAUSTED" ||
    lower.includes("daily quota") ||
    lower.includes("free-tier daily") ||
    lower.includes("free_tier_requests") ||
    lower.includes("perday")
  ) {
    return {
      code: "QUOTA_EXHAUSTED",
      severity: "warning",
      whatHappened: isBn
        ? "Gemini API ফ্রি-টিয়ার দৈনিক কোটা পূর্ণ হয়েছে (429)"
        : "Gemini API daily quota reached (429)",
      why: isBn
        ? "সক্রিয় ফ্রি-টিয়ার Gemini API কী-টির দৈনিক অনুরোধ সীমা পূর্ণ হয়েছে। আপনার স্থানীয় ONNX, YOLO ও Sobel বিশ্লেষণ এখনো সচল রয়েছে।"
        : "The active free-tier Gemini API key reached its daily request limit. Local YOLO localization proposals and Sobel edges remain active.",
      whatToDoNext: isBn
        ? "বেশি কোটার জন্য Settings > Secrets থেকে বিলিং-সক্রিয় Gemini API কী নির্বাচন করুন, অথবা স্থানীয় CV ফলাফল দেখুন।"
        : "Select a billing-enabled Gemini API key in Settings > Secrets to increase your quota, or review the local CV detections below and retry after the daily reset.",
      technicalDetail: raw || "HTTP 429 QUOTA_EXHAUSTED",
      retryable: true,
    };
  }

  if (code === "RATE_LIMIT" || input.httpStatus === 429 || lower.includes("rate limit") || lower.includes("quota")) {
    return {
      code: "RATE_LIMIT",
      severity: "warning",
      whatHappened: isBn
        ? "সাময়িক এআই অনুরোধ সীমা পূর্ণ হয়েছে (429)"
        : "Temporary AI rate limit reached",
      why: isBn
        ? "অল্প সময়ে একাধিক অনুরোধ যাওয়ায় Gemini এপিআই সাময়িক বিরতি দিয়েছে।"
        : "Too many AI vision requests occurred in a short window. Local YOLO localization proposals and Sobel edges remain active.",
      whatToDoNext: isBn
        ? "কয়েক সেকেন্ড অপেক্ষা করে আবার 'পুনরায় চেষ্টা করুন' ক্লিক করুন।"
        : "Wait a few seconds, then click Retry below while keeping your current photo.",
      technicalDetail: raw || "HTTP 429 RATE_LIMIT",
      retryable: true,
    };
  }

  if (
    code === "AI_NOT_CONFIGURED" ||
    lower.includes("not configured") ||
    lower.includes("settings > secrets") ||
    input.httpStatus === 503
  ) {
    const isNotConfigured =
      code === "AI_NOT_CONFIGURED" ||
      lower.includes("not configured") ||
      lower.includes("settings > secrets");
    return {
      code: isNotConfigured ? "AI_NOT_CONFIGURED" : "SERVER_UNAVAILABLE",
      severity: "warning",
      whatHappened: isNotConfigured
        ? isBn
          ? "ক্লাউড এআই এপিআই কী সেট করা নেই — স্থানীয় CV সক্রিয়"
          : "Cloud AI service is not configured — Local CV active"
        : isBn
          ? "ক্লাউড এআই সার্ভিস সাময়িকভাবে অনুপলব্ধ"
          : "Cloud AI service is temporarily unavailable",
      why: isNotConfigured
        ? isBn
          ? "এই পরিবেশে GEMINI_API_KEY কনফিগার করা না থাকায় শুধু ব্রাউজার-ভিত্তিক ONNX ও Sobel বিশ্লেষণ চলছে।"
          : "Cloud Gemini credentials are unavailable in this runtime, so EVO falls back to on-device ONNX + Sobel analysis."
        : isBn
          ? "সার্ভার অস্থায়ীভাবে সাড়া দিতে পারেনি (5xx), তবে আপনার স্থানীয় বিশ্লেষণ সংরক্ষিত আছে।"
          : "The upstream vision server returned a temporary error. Local YOLO localization proposals and your uploaded image remain intact.",
      whatToDoNext: isNotConfigured
        ? isBn
          ? "স্থানীয় ফলাফল দেখুন অথবা পরিবেশের সেটিংসে Gemini key যুক্ত করে পুনরায় চেষ্টা করুন।"
          : "Review the local CV detections below, or retry once server AI credentials are active."
        : isBn
          ? "কিছুক্ষণ পর 'পুনরায় চেষ্টা করুন' ক্লিক করে আবার বিশ্লেষণ চালান।"
          : "Click Retry below in a moment to re-run cloud AI detection on your preserved image.",
      technicalDetail: raw || (input.httpStatus ? `HTTP ${input.httpStatus}` : undefined),
      retryable: true,
    };
  }

  if (code === "NETWORK_ERROR" || lower.includes("reach") || lower.includes("network") || lower.includes("fetch")) {
    return {
      code: "NETWORK_ERROR",
      severity: "warning",
      whatHappened: isBn
        ? "নেটওয়ার্ক সমস্যার কারণে এআই সার্ভারে পৌঁছানো যায়নি"
        : "Could not reach the AI vision service",
      why: isBn
        ? "সংযোগ বিঘ্নিত হওয়ায় সার্ভারের সাথে যোগাযোগ সম্পূর্ণ হয়নি। আপনার ছবি ও স্থানীয় CV নিরাপদ আছে।"
        : "A network interruption prevented the AI detection request from finishing. Your image and local CV layers remain active.",
      whatToDoNext: isBn
        ? "আপনার নেটওয়ার্ক যাচাই করে 'পুনরায় চেষ্টা করুন' বোতামে ক্লিক করুন।"
        : "Check your connection and click Retry to re-run Gemini Vision on this photo.",
      technicalDetail: raw || "NETWORK_ERROR",
      retryable: true,
    };
  }

  if (code === "DASHBOARD_STORAGE_CORRUPTED" || code === "DASHBOARD_STORAGE_UNAVAILABLE") {
    const isCorrupted = code === "DASHBOARD_STORAGE_CORRUPTED";
    return {
      code,
      severity: isCorrupted ? "error" : "warning",
      whatHappened: isCorrupted
        ? isBn
          ? "সংরক্ষিত ড্যাশবোর্ড ডেটা সঠিকভাবে পড়া যায়নি"
          : "Saved dashboard data could not be loaded cleanly"
        : isBn
          ? "ব্রাউজার স্টোরেজ বর্তমানে অ্যাক্সেসযোগ্য নয়"
          : "Browser storage is currently unavailable",
      why: isCorrupted
        ? isBn
          ? "ব্রাউজারে সংরক্ষিত পুরনো JSON রেকর্ড ক্ষতিগ্রস্ত বা অসম্পূর্ণ অবস্থায় রয়েছে।"
          : "Stored analytics or saved-session records in localStorage appear malformed or corrupted."
        : isBn
          ? "প্রাইভেট ব্রাউজিং বা ব্রাউজার নীতিমালার কারণে localStorage বন্ধ থাকতে পারে।"
          : "Private browsing mode or browser storage restrictions prevented reading local records.",
      whatToDoNext: isCorrupted
        ? isBn
          ? "'পুনরায় চেষ্টা করুন' ক্লিক করুন অথবা ড্যাশবোর্ডে নতুন করে পরিষ্কারভাবে শুরু করতে ক্ষতিগ্রস্ত রেকর্ড রিসেট করুন।"
          : "Click Retry to re-check storage, or reset the corrupted browser record to start cleanly without losing app functionality."
        : isBn
          ? "সাধারণ ব্রাউজিং উইন্ডোতে চেষ্টা করুন অথবা স্ক্যানার থেকে JSON রিপোর্ট ডাউনলোড করুন।"
          : "Allow browser site storage or export your scan reports as JSON / .txt directly from the scanner.",
      technicalDetail: raw || code,
      retryable: true,
    };
  }

  if (code === "EXPORT_FAILED") {
    return {
      code: "EXPORT_FAILED",
      severity: "error",
      whatHappened: isBn
        ? "রিপোর্ট ফাইল ডাউনলোড তৈরি করা যায়নি"
        : "Could not export the scan report file",
      why: isBn
        ? "ব্রাউজারের ডাউনলোড অনুমতি সীমাবদ্ধ বা ফাইল তৈরি করার সময় অস্থায়ী সমস্যা হয়েছে।"
        : "Your browser blocked the automatic file download or could not serialize the report blob.",
      whatToDoNext: isBn
        ? "আবার 'পুনরায় চেষ্টা করুন' ক্লিক করুন অথবা বিকল্প হিসেবে 'রিপোর্ট কপি করুন' ব্যবহার করুন।"
        : "Click Retry to trigger the download again, or use Copy Report to copy the full summary to your clipboard.",
      technicalDetail: raw || "EXPORT_BLOB_ERROR",
      retryable: true,
    };
  }

  if (code === "CLIPBOARD_FAILED") {
    return {
      code: "CLIPBOARD_FAILED",
      severity: "warning",
      whatHappened: isBn
        ? "ক্লিপবোর্ডে রিপোর্ট কপি করা যায়নি"
        : "Clipboard access was blocked for this report",
      why: isBn
        ? "ব্রাউজার বা এমবেডেড ফ্রেম স্বয়ংক্রিয় ক্লিপবোর্ড লেখা সীমাবদ্ধ করেছে।"
        : "Browser permissions or embedded frame restrictions prevented writing directly to the system clipboard.",
      whatToDoNext: isBn
        ? "পুনরায় চেষ্টা করুন অথবা 'রিপোর্ট (.txt)' ডাউনলোড করে ফাইলটি ব্যবহার করুন।"
        : "Click Retry after focusing the page, or click Export Report (.txt) to save a copy locally.",
      technicalDetail: raw || "CLIPBOARD_PERMISSION_ERROR",
      retryable: true,
    };
  }

  if (code === "EMPTY_DETECTIONS") {
    return {
      code: "EMPTY_DETECTIONS",
      severity: "warning",
      whatHappened: isBn
        ? "এই ছবিতে কোনো স্পষ্ট বর্জ্য বস্তু শনাক্ত হয়নি"
        : "No recyclable or waste objects were detected in this image",
      why: isBn
        ? "আলো কম, বস্তু অতিরিক্ত অস্পষ্ট বা ফ্রেমে খুব দূরে থাকায় শনাক্তকরণ সীমার নিচে পড়েছে।"
        : "Low lighting, motion blur, heavy clutter, or distant framing prevented high-confidence detections.",
      whatToDoNext: isBn
        ? "উপাদানগুলো আলাদা রেখে উজ্জ্বল আলোয় আরেকটি ছবি তুলুন বা স্থানীয় CV / এআই পুনরায় চালান।"
        : "Retry detection, run Re-run Local CV, or upload a brighter, closer photo with separated items.",
      technicalDetail: raw || "ZERO_OBJECTS_FOUND",
      retryable: true,
    };
  }

  if (code === "STORAGE_WRITE_FAILED") {
    return {
      code: "STORAGE_WRITE_FAILED",
      severity: "error",
      whatHappened: isBn
        ? "ব্রাউজারে স্ক্যানটি সংরক্ষণ করা যায়নি"
        : "Could not save scan to browser storage",
      why: isBn
        ? "ব্রাউজারের localStorage পূর্ণ বা প্রাইভেট মোডে সীমাবদ্ধ থাকতে পারে।"
        : "Your browser's local storage quota may be full or restricted in this browsing mode.",
      whatToDoNext: isBn
        ? "পুরনো সংরক্ষিত স্ক্যান মুছে জায়গা খালি করুন অথবা 'Export JSON' / 'Export Report (.txt)' দিয়ে রিপোর্ট ডাউনলোড করুন।"
        : "Delete older entries in Saved Scans or export your results as JSON / .txt so nothing is lost.",
      technicalDetail: raw || "QuotaExceededError / Storage unavailable",
      retryable: true,
    };
  }

  return {
    code: code || (input.httpStatus ? `HTTP_${input.httpStatus}` : "ANALYSIS_ERROR"),
    severity: "warning",
    whatHappened: isBn
      ? "ক্লাউড এআই বিশ্লেষণ সম্পন্ন করা যায়নি"
      : "Cloud AI analysis could not be completed",
    why:
      raw ||
      (isBn
        ? "অপ্রত্যাশিত সার্ভার প্রতিক্রিয়ার কারণে বিশ্লেষণ থেমে গেছে; আপনার স্থানীয় CV স্তর ও ছবি সংরক্ষিত আছে।"
        : "An unexpected response interrupted cloud detection. Your uploaded photo and local CV results remain intact."),
    whatToDoNext: isBn
      ? "'পুনরায় চেষ্টা করুন' ক্লিক করে আবার বিশ্লেষণ করুন অথবা স্থানীয় শনাক্তকরণ দেখুন।"
      : "Click Retry below to run AI detection again, or inspect your local CV detections.",
    technicalDetail:
      raw || (input.httpStatus ? `HTTP status ${input.httpStatus}` : undefined),
    retryable: true,
  };
}
