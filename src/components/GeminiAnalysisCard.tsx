import {
  CheckCircle2,
  ChevronRight,
  Loader2,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { MATERIAL_DATABASE } from "../data/wasteDatabase";
import type { Language, WasteCategory } from "../types/eco";
import type { SessionGeminiStatus, YoloDetectedObject } from "../types/yolo";
import { ECO_EASE, computeStaggerDelay } from "../utils/motionPresets";
import {
  formatConfidencePercent,
  getEffectiveObjectCategory,
  type ScannerExperienceMode,
} from "../utils/scannerExperience";
import { classifyScannerError } from "../utils/scannerPipelineState";
import { StructuredErrorCard } from "./StructuredErrorCard";

interface GeminiAnalysisCardProps {
  language?: Language;
  isOffline?: boolean;
  experienceMode?: ScannerExperienceMode;
  geminiStatus: SessionGeminiStatus;
  sceneSummary: string | null;
  geminiError: string | null;
  geminiErrorMeta?: { httpStatus?: number; code?: string } | null;
  objects: YoloDetectedObject[];
  selectedObjectId: string | null;
  hoveredObjectId: string | null;
  isAnalyzing: boolean;
  hideObjectList?: boolean;
  showTechnicalMeta?: boolean;
  onSelectObject: (objectId: string) => void;
  onHoverObject: (objectId: string | null) => void;
  onReanalyze: () => void;
}

function sourceLabel(source: YoloDetectedObject["detectionSource"]): string {
  if (source === "fused") return "ONNX + Gemini";
  if (source === "gemini") return "Gemini Vision";
  return "Local ONNX";
}

export function GeminiAnalysisCard({
  language = "en",
  isOffline = false,
  experienceMode = "advanced",
  geminiStatus,
  sceneSummary,
  geminiError,
  geminiErrorMeta,
  objects,
  selectedObjectId,
  hoveredObjectId,
  isAnalyzing,
  hideObjectList = false,
  showTechnicalMeta = true,
  onSelectObject,
  onHoverObject,
  onReanalyze,
}: GeminiAnalysisCardProps) {
  const isBn = language === "bn";
  const isAdvanced = experienceMode === "advanced";
  const showStructuredWarning =
    (geminiStatus === "error" || geminiStatus === "partial") && Boolean(geminiError);

  const structuredError = showStructuredWarning
    ? classifyScannerError(
        {
          code: geminiErrorMeta?.code,
          httpStatus: geminiErrorMeta?.httpStatus,
          rawMessage: geminiError ?? undefined,
        },
        language,
        isOffline
      )
    : null;

  return (
    <div
      data-testid="gemini-analysis-card"
      className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--eco-border-subtle)] pb-3">
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles className="h-4 w-4 shrink-0 text-[var(--eco-emerald-text)]" aria-hidden="true" />
          <h4 className="text-sm font-semibold text-[var(--eco-ink)]">
            {isAdvanced
              ? isBn
                ? "Gemini AI ভিশন বিশ্লেষণ"
                : "Gemini AI Vision Analysis"
              : isBn
                ? "এআই বর্জ্য শনাক্তকরণ"
                : "AI Waste Detection"}
          </h4>
          {geminiStatus === "analyzing" && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--eco-ink-muted)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--eco-emerald-text)]" aria-hidden="true" />
              {isAdvanced
                ? isBn
                  ? "এআই শনাক্তকরণ সমন্বয় চলছে…"
                  : "Fusing spatial detections…"
                : isBn
                  ? "ছবি বিশ্লেষণ চলছে…"
                  : "Analyzing items…"}
            </span>
          )}
          {geminiStatus === "complete" && (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--eco-emerald-text)]">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              {isBn ? "প্রস্তুত" : "Ready"}
            </span>
          )}
          {isAdvanced && showTechnicalMeta && (
            <span className="hidden font-mono text-[10px] text-[var(--eco-ink-muted)] sm:inline">
              · NMS IoU 0.45
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onReanalyze}
          disabled={isAnalyzing}
          aria-busy={isAnalyzing}
          data-testid="reanalyze-gemini-btn"
          className="group eco-btn inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:bg-[var(--eco-sage)] hover:text-[var(--eco-emerald-text)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw
            className={`eco-icon-hover h-3.5 w-3.5 shrink-0 ${isAnalyzing ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          {isAnalyzing
            ? isBn
              ? "বিশ্লেষণ চলছে…"
              : "Scanning…"
            : isAdvanced
              ? isBn
                ? "Gemini দিয়ে পুনরায় বিশ্লেষণ"
                : "Re-analyze with Gemini"
              : isBn
                ? "আবার স্ক্যান করুন"
                : "Re-scan"}
        </button>
      </div>

      {/* Structured Non-Blocking Recovery Card (Preserves uploaded photo & overlays) */}
      <AnimatePresence>
        {structuredError && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="mt-3"
          >
            <StructuredErrorCard
              error={structuredError}
              language={language}
              testId="gemini-warning-badge"
              retryTestId="gemini-warning-retry-btn"
              isRetrying={isAnalyzing}
              onRetry={onReanalyze}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Scene Summary (Backward-compatible for older Saved Scans; omitted on new compact scans) */}
      {(geminiStatus === "analyzing" && !sceneSummary) ||
      Boolean(sceneSummary) ||
      (geminiStatus === "complete" && objects.length === 0) ||
      (geminiStatus !== "complete" && geminiStatus !== "analyzing") ? (
        <div className="mt-3">
          {geminiStatus === "analyzing" && !sceneSummary ? (
            <div data-testid="gemini-loading-state" className="space-y-2 py-1" aria-busy="true">
              <div className="eco-shimmer h-3.5 w-11/12 rounded bg-[var(--eco-sage)]" />
              <div className="eco-shimmer h-3.5 w-8/12 rounded bg-[var(--eco-sage)]" />
            </div>
          ) : sceneSummary ? (
            <motion.p
              key={sceneSummary}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, ease: ECO_EASE }}
              data-testid="gemini-scene-summary"
              className="text-xs leading-relaxed text-[var(--eco-ink-muted)]"
            >
              {sceneSummary}
            </motion.p>
          ) : geminiStatus === "complete" && objects.length === 0 ? (
            <p
              data-testid="gemini-scene-summary"
              className="text-xs leading-relaxed text-[var(--eco-ink-muted)]"
            >
              {isBn
                ? "এই ছবিতে কোনো স্পষ্ট বর্জ্য বস্তু শনাক্ত হয়নি।"
                : "No distinct foreground waste items were detected in this frame."}
            </p>
          ) : (
            <motion.p
              key={`local-${objects.length}`}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, ease: ECO_EASE }}
              data-testid="gemini-scene-summary"
              className="text-xs leading-relaxed text-[var(--eco-ink-muted)]"
            >
              {objects.length > 0
                ? isAdvanced
                  ? isBn
                    ? `স্থানীয় YOLO লোকালাইজেশন ${objects.length}টি শ্রেণিবিহীন অঞ্চল প্রস্তাব করেছে। বস্তু শ্রেণিবিন্যাস ও করণীয় জানতে 'Gemini দিয়ে পুনরায় বিশ্লেষণ' ক্লিক করুন।`
                    : `Local YOLO localization proposed ${objects.length} unclassified ${
                        objects.length === 1 ? "region" : "regions"
                      }. Click Re-analyze with Gemini for authoritative classification and disposal notes.`
                  : isBn
                    ? `প্রাথমিকভাবে ${objects.length}টি সম্ভাব্য বর্জ্য বস্তু চিহ্নিত হয়েছে। বিস্তারিত নির্দেশনার জন্য 'আবার স্ক্যান করুন' চাপুন।`
                    : `Initial scan spotted ${objects.length} candidate waste ${
                        objects.length === 1 ? "item" : "items"
                      }. Click Re-scan to refresh full disposal guidance.`
                : isBn
                  ? "বর্জ্যের বস্তু ও নিষ্পত্তির নির্দেশনা দেখতে যেকোনো ছবি আপলোড বা ক্যাপচার করুন।"
                  : "Upload or capture any waste photo to see detected items and tailored disposal guidance."}
            </motion.p>
          )}
        </div>
      ) : null}

      {/* Clickable Detected Items List (Synchronized with Canvas Bounding Boxes) */}
      {!hideObjectList && objects.length > 0 && (
        <div className="mt-3.5 border-t border-[var(--eco-border-subtle)] pt-3">
          <div className="mb-2 flex items-center justify-between text-[11px] text-[var(--eco-ink-muted)]">
            <span className="font-semibold text-[var(--eco-ink)]">
              {isBn
                ? `শনাক্তকৃত বস্তু (${objects.length}) — বক্স হাইলাইট করতে ক্লিক করুন`
                : `Detected Items (${objects.length}) — Click to highlight box`}
            </span>
            {isAdvanced && <span className="font-mono text-[10px]">NMS IoU 0.45</span>}
          </div>

          <ul className="space-y-1.5" data-testid="gemini-detected-items-list">
            {objects.map((obj, idx) => {
              const cat: WasteCategory = getEffectiveObjectCategory(obj);
              const guide = MATERIAL_DATABASE[cat];
              const isSelected = selectedObjectId === obj.objectId;
              const isHovered = hoveredObjectId === obj.objectId;
              const confText = formatConfidencePercent(obj);

              return (
                <motion.li
                  key={obj.objectId}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: 0.24,
                    delay: computeStaggerDelay(idx, 0.02, 0.045, 0.28),
                    ease: ECO_EASE,
                  }}
                >
                  <button
                    type="button"
                    data-testid={`gemini-item-${obj.objectId}`}
                    aria-pressed={isSelected}
                    onMouseEnter={() => onHoverObject(obj.objectId)}
                    onMouseLeave={() => onHoverObject(null)}
                    onFocus={() => onHoverObject(obj.objectId)}
                    onBlur={() => onHoverObject(null)}
                    onClick={() => onSelectObject(obj.objectId)}
                    className={`group eco-card-interactive flex w-full cursor-pointer items-start justify-between gap-3 rounded-lg border px-3 py-2 text-left ${
                      isSelected
                        ? "border-[var(--eco-emerald-text)] bg-[var(--eco-sage)] ring-2 ring-[var(--eco-emerald-text)]/30"
                        : isHovered
                          ? "border-[var(--eco-border-strong)] bg-[var(--eco-surface-alt)]"
                          : "border-[var(--eco-border-subtle)] bg-[var(--eco-surface-muted)] hover:border-[var(--eco-border-strong)]"
                    }`}
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span
                        className="eco-icon-hover mt-1 h-2.5 w-2.5 shrink-0 rounded-[3px]"
                        style={{ backgroundColor: guide.color }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span className="font-mono text-[11px] font-semibold text-[var(--eco-ink-muted)]">
                            {String(obj.index).padStart(2, "0")}
                          </span>
                          <span className="font-semibold text-[var(--eco-ink)]">
                            {obj.analysis?.refinedTitle || obj.displayLabel}
                          </span>
                          <span className="text-[var(--eco-ink-subtle)]" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-semibold text-[var(--eco-emerald-text)]">
                            {isBn ? guide.nameBn : guide.name}
                          </span>
                          {isAdvanced && (
                            <>
                              <span className="text-[var(--eco-ink-subtle)]" aria-hidden="true">
                                ·
                              </span>
                              <span className="text-[11px] text-[var(--eco-ink-muted)]">
                                {sourceLabel(obj.detectionSource)}
                              </span>
                            </>
                          )}
                        </div>
                        {(obj.conditionNotes || obj.analysis?.materialDetails) && (
                          <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[var(--eco-ink-muted)]">
                            {obj.conditionNotes || obj.analysis?.materialDetails}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {confText !== null && (
                        <span className="font-mono text-xs font-semibold tabular-nums text-[var(--eco-ink)]">
                          {confText}
                        </span>
                      )}
                      <ChevronRight
                        className={`eco-arrow-hover h-3.5 w-3.5 ${
                          isSelected
                            ? "text-[var(--eco-emerald-text)]"
                            : "text-[var(--eco-ink-subtle)]"
                        }`}
                        aria-hidden="true"
                      />
                    </div>
                  </button>
                </motion.li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
