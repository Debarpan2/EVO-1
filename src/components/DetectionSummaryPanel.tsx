import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Layers,
  Loader2,
  MapPin,
  MessageSquare,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { MATERIAL_DATABASE } from "../data/wasteDatabase";
import type { Language, WasteCategory } from "../types/eco";
import type { YoloDetectedObject } from "../types/yolo";
import { isConfirmedClassifiedObject } from "../utils/hybridFusion";
import {
  buildDetectionSummaryData,
  formatConfidencePercent,
  formatDetectionSourceLabel,
  getEffectiveObjectCategory,
  type PipelineStatusPresentation,
  type ScannerExperienceMode,
} from "../utils/scannerExperience";
import { CategoryBreakdownPanel } from "./CategoryBreakdownPanel";

interface DetectionSummaryPanelProps {
  language?: Language;
  objects: YoloDetectedObject[];
  categoryCounts?: Record<WasteCategory, number>;
  categoryAreaPct?: Record<WasteCategory, number>;
  selectedObjectId: string | null;
  hoveredObjectId: string | null;
  activeCategoryFilter: WasteCategory | null;
  pipelineStatus: PipelineStatusPresentation;
  experienceMode?: ScannerExperienceMode;
  isBusy: boolean;
  onSelectCategory: (category: WasteCategory | null) => void;
  onSelectObject: (objectId: string) => void;
  onInspectObjectDetails?: (objectId: string) => void;
  onHoverObject: (objectId: string | null) => void;
  onFindCentersForCategory?: (category: WasteCategory) => void;
  onAskEcoGuide?: (object: YoloDetectedObject) => void;
  onRetryGemini: () => void;
  onRetryLocalCv: () => void;
}

export function DetectionSummaryPanel({
  language = "en",
  objects,
  categoryCounts,
  categoryAreaPct,
  selectedObjectId,
  hoveredObjectId,
  activeCategoryFilter,
  pipelineStatus,
  experienceMode = "advanced",
  isBusy,
  onSelectCategory,
  onSelectObject,
  onInspectObjectDetails,
  onHoverObject,
  onFindCentersForCategory,
  onAskEcoGuide,
  onRetryGemini,
  onRetryLocalCv,
}: DetectionSummaryPanelProps) {
  const isBn = language === "bn";
  const isAdvanced = experienceMode === "advanced";
  const summary = buildDetectionSummaryData(objects);
  const [showFullBreakdown, setShowFullBreakdown] = useState(
    experienceMode === "advanced"
  );

  useEffect(() => {
    setShowFullBreakdown(experienceMode === "advanced");
  }, [experienceMode]);

  const visibleObjects = activeCategoryFilter
    ? objects.filter((obj) => getEffectiveObjectCategory(obj) === activeCategoryFilter)
    : objects;

  const displayHeadline = (() => {
    if (isAdvanced) return pipelineStatus.headline;
    if (pipelineStatus.state === "processing") {
      return isBn ? "আপনার ছবি স্ক্যান করা হচ্ছে…" : "Scanning your image…";
    }
    if (pipelineStatus.state === "completed") {
      if (summary.totalObjects === 0) {
        return isBn ? "কোনো বর্জ্য বস্তু শনাক্ত হয়নি" : "No waste items detected";
      }
      return isBn
        ? `${summary.totalObjects}টি বর্জ্য বস্তু শনাক্ত হয়েছে`
        : `Found ${summary.totalObjects} waste ${summary.totalObjects === 1 ? "item" : "items"}`;
    }
    if (pipelineStatus.state === "local-only" || pipelineStatus.state === "unavailable") {
      return isBn ? "প্রাথমিক শনাক্তকরণ প্রস্তুত" : "Basic detection ready";
    }
    if (pipelineStatus.state === "failed") {
      return isBn ? "স্ক্যান সম্পন্ন করা যায়নি" : "Scan could not finish";
    }
    return isBn ? "স্ক্যানের জন্য প্রস্তুত" : "Ready to scan";
  })();

  const displayDetail = (() => {
    if (isAdvanced) return pipelineStatus.detail;
    if (pipelineStatus.state === "processing") {
      return isBn
        ? "বস্তু যাচাই করে নিষ্পত্তি ও রিসাইক্লিং নির্দেশনা তৈরি হচ্ছে।"
        : "Checking items and preparing disposal and recycling steps.";
    }
    if (pipelineStatus.state === "completed") {
      return isBn
        ? "প্রতিটি বস্তুর প্রস্তুতি ও রিসাইক্লিং নির্দেশনা নিচে দেখুন।"
        : "Select any item below to view preparation steps, safety tips, and nearby centres.";
    }
    if (pipelineStatus.state === "local-only" || pipelineStatus.state === "unavailable") {
      return isBn
        ? "প্রাথমিক বর্জ্য শ্রেণি শনাক্ত হয়েছে। বিস্তারিত নির্দেশনার জন্য অনলাইনে আবার স্ক্যান করুন।"
        : "Basic waste sorting is ready. Retry when connected for detailed step-by-step advice.";
    }
    if (pipelineStatus.state === "failed") {
      return isBn
        ? "আপনার ছবিটি সংরক্ষিত আছে—আবার চেষ্টা করতে 'পুনরায় স্ক্যান' চাপুন।"
        : "Your photo is saved—tap Retry Scan to try again.";
    }
    return isBn
      ? "একটি বর্জ্যের ছবি আপলোড করুন অথবা নমুনা ছবি নির্বাচন করুন।"
      : "Upload a waste photo or choose a sample image to get started.";
  })();

  const statusToneClasses =
    pipelineStatus.state === "completed"
      ? "border-[var(--eco-emerald-text)]/35 bg-[var(--eco-sage)] text-[var(--eco-emerald-text)]"
      : pipelineStatus.state === "processing"
        ? "border-[var(--eco-border-strong)] bg-[var(--eco-surface-alt)] text-[var(--eco-ink)]"
        : pipelineStatus.state === "failed"
          ? "border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] text-[var(--eco-danger-text)]"
          : pipelineStatus.state === "local-only" || pipelineStatus.state === "unavailable"
            ? "border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] text-[var(--eco-warn-text)]"
            : "border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-ink-muted)]";

  const hasTaxonomyProps = Boolean(categoryCounts && categoryAreaPct);

  return (
    <section
      aria-label="Multi-object detection summary"
      data-testid="detection-summary-panel"
      data-tour="detection-summary"
      className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4"
    >
      {/* AI Pipeline Status Header */}
      <div
        data-testid="ai-pipeline-status-banner"
        data-pipeline-state={pipelineStatus.state}
        role="status"
        aria-live="polite"
        className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs ${statusToneClasses}`}
      >
        <div className="flex min-w-0 items-start gap-2.5">
          {pipelineStatus.state === "processing" ? (
            <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-[var(--eco-emerald-text)]" aria-hidden="true" />
          ) : pipelineStatus.state === "completed" ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--eco-emerald-text)]" aria-hidden="true" />
          ) : pipelineStatus.state === "failed" ? (
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          ) : pipelineStatus.state === "local-only" || pipelineStatus.state === "unavailable" ? (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <div className="min-w-0">
            <p className="font-semibold text-[var(--eco-ink)]">{displayHeadline}</p>
            <p className="mt-0.5 text-[11px] leading-snug text-[var(--eco-ink-muted)]">
              {displayDetail}
            </p>
          </div>
        </div>

        {(pipelineStatus.canRetryGemini || (isAdvanced && pipelineStatus.canRetryLocalCv)) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {pipelineStatus.canRetryGemini && (
              <button
                type="button"
                disabled={isBusy}
                onClick={onRetryGemini}
                data-testid="summary-retry-gemini-btn"
                className="eco-btn inline-flex min-h-[38px] sm:min-h-[30px] cursor-pointer items-center gap-1 rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)] disabled:cursor-not-allowed disabled:opacity-55"
              >
                <RefreshCw
                  className={`h-3 w-3 ${isBusy ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                {isBusy
                  ? isBn
                    ? "স্ক্যান চলছে…"
                    : "Scanning…"
                  : isAdvanced
                    ? pipelineStatus.state === "completed"
                      ? isBn
                        ? "আবার Gemini চালান"
                        : "Re-run Gemini"
                      : isBn
                        ? "আবার চেষ্টা করুন (Gemini)"
                        : "Retry Gemini"
                    : pipelineStatus.state === "completed"
                      ? isBn
                        ? "আবার স্ক্যান"
                        : "Re-scan"
                      : isBn
                        ? "পুনরায় স্ক্যান"
                        : "Retry Scan"}
              </button>
            )}
            {isAdvanced && pipelineStatus.canRetryLocalCv && (
              <button
                type="button"
                disabled={isBusy}
                onClick={onRetryLocalCv}
                data-testid="summary-retry-local-btn"
                className="eco-btn inline-flex min-h-[38px] sm:min-h-[30px] cursor-pointer items-center gap-1 rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-ink)] disabled:cursor-not-allowed disabled:opacity-55"
              >
                <Cpu className="h-3 w-3" aria-hidden="true" />
                {isBn ? "আবার স্থানীয় CV চালান" : "Re-run Local CV"}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Compact Summary KPI Strip */}
      <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-3 py-2">
          <p className="text-[11px] font-medium text-[var(--eco-ink-muted)]">
            {isBn ? "মোট শনাক্তকৃত বস্তু" : "Total Objects Detected"}
          </p>
          <p
            data-testid="summary-total-objects"
            className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[var(--eco-ink-deep)]"
          >
            {summary.totalObjects}
            {summary.unclassifiedCount > 0 && (
              <span className="ml-1.5 text-[11px] font-normal text-[var(--eco-warn-text)]">
                ({summary.unclassifiedCount} {isBn ? "অশ্রেণিবদ্ধ" : "unclassified"})
              </span>
            )}
          </p>
        </div>

        <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-3 py-2">
          <p className="text-[11px] font-medium text-[var(--eco-ink-muted)]">
            {isBn ? "বর্জ্যের শ্রেণি সংখ্যা" : "Waste Categories Found"}
          </p>
          <p
            data-testid="summary-categories-count"
            className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[var(--eco-ink-deep)]"
          >
            {summary.categories.length}{" "}
            <span className="text-xs font-normal text-[var(--eco-ink-muted)]">
              {isAdvanced
                ? isBn
                  ? "/ ৮ ধরন"
                  : "/ 8 streams"
                : isBn
                  ? "ধরন"
                  : summary.categories.length === 1
                    ? "category"
                    : "categories"}
            </span>
          </p>
        </div>

        <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-3 py-2">
          <p className="text-[11px] font-medium text-[var(--eco-ink-muted)]">
            {isAdvanced
              ? isBn
                ? "এআই নিশ্চিততা (প্রদত্ত)"
                : "AI Confidence (Reported)"
              : isBn
                ? "এআই নিশ্চিততা"
                : "Confidence"}
          </p>
          <p
            data-testid="summary-avg-confidence"
            className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[var(--eco-ink-deep)]"
          >
            {summary.avgConfidencePct !== null ? (
              <>
                {summary.avgConfidencePct}%
                {isAdvanced && (
                  <span className="ml-1.5 text-[11px] font-normal text-[var(--eco-ink-muted)]">
                    ({summary.providedConfidenceCount}/{summary.totalObjects}{" "}
                    {isBn ? "স্কোরড" : "scored"})
                  </span>
                )}
              </>
            ) : (
              <span className="text-xs font-medium text-[var(--eco-ink-muted)]">
                {isBn ? "প্রদান করা হয়নি" : "Not provided"}
              </span>
            )}
          </p>
        </div>
      </div>

      {/* Category-Wise Object Counts + Optional Full 8-Category Breakdown (Advanced Mode only) */}
      {(summary.categories.length > 0 || (isAdvanced && hasTaxonomyProps)) && (
        <div className="mt-3 border-t border-[var(--eco-border-subtle)] pt-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--eco-ink)]">
              <Layers className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
              {isBn ? "শ্রেণি অনুযায়ী বস্তুর সংখ্যা" : "Category-wise Object Counts"}
            </span>

            <div className="flex items-center gap-3">
              {activeCategoryFilter && (
                <button
                  type="button"
                  onClick={() => onSelectCategory(null)}
                  className="inline-flex min-h-[36px] sm:min-h-0 cursor-pointer items-center text-[11px] font-semibold text-[var(--eco-emerald-text)] hover:underline"
                >
                  {isBn
                    ? `সব দেখুন (${summary.totalObjects})`
                    : `Show all (${summary.totalObjects})`}
                </button>
              )}
              {isAdvanced && hasTaxonomyProps && (
                <button
                  type="button"
                  onClick={() => setShowFullBreakdown((prev) => !prev)}
                  aria-expanded={showFullBreakdown}
                  data-testid="toggle-8cat-breakdown-btn"
                  className="inline-flex min-h-[36px] sm:min-h-0 cursor-pointer items-center gap-1 text-[11px] font-semibold text-[var(--eco-emerald-text)] hover:underline"
                >
                  <span>
                    {showFullBreakdown
                      ? isBn
                        ? "৮-শ্রেণি গ্রিড লুকান"
                        : "Hide 8-stream grid"
                      : isBn
                        ? "সব ৮টি শ্রেণি ও %"
                        : "All 8 streams & % area"}
                  </span>
                  <ChevronDown
                    className={`h-3 w-3 transition-transform duration-200 ${
                      showFullBreakdown ? "rotate-180" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>
              )}
            </div>
          </div>

          {summary.categories.length > 0 && (
            <div
              className="flex flex-wrap gap-1.5"
              role="group"
              aria-label={isBn ? "শ্রেণি অনুযায়ী শনাক্ত বস্তু বাছাই" : "Filter detected objects by category"}
              data-testid="summary-category-counts"
            >
              <button
                type="button"
                onClick={() => onSelectCategory(null)}
                aria-pressed={activeCategoryFilter === null}
                className={`eco-btn inline-flex min-h-[38px] sm:min-h-[30px] cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold ${
                  activeCategoryFilter === null
                    ? "border-[var(--eco-emerald)] bg-[var(--eco-pill-bg)] text-[var(--eco-pill-text)]"
                    : "border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-ink)]"
                }`}
              >
                <span>{isBn ? "সব" : "All"}</span>
                <span className="font-mono tabular-nums">{summary.totalObjects}</span>
              </button>

              {summary.categories.map((entry) => {
                const isActive = activeCategoryFilter === entry.category;
                const guide = MATERIAL_DATABASE[entry.category];
                return (
                  <button
                    key={entry.category}
                    type="button"
                    onClick={() =>
                      onSelectCategory(isActive ? null : entry.category)
                    }
                    aria-pressed={isActive}
                    data-testid={`summary-cat-${entry.category}`}
                    className={`eco-btn inline-flex min-h-[38px] sm:min-h-[30px] cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium ${
                      isActive
                        ? "border-[var(--eco-emerald-text)] bg-[var(--eco-sage)] font-semibold text-[var(--eco-ink)] ring-1 ring-[var(--eco-emerald-text)]/35"
                        : "border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)]"
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
                      style={{ backgroundColor: entry.color }}
                      aria-hidden="true"
                    />
                    <span>{isBn ? guide.nameBn : entry.name}</span>
                    <span className="font-mono font-semibold tabular-nums text-[var(--eco-emerald-text)]">
                      {entry.count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {isAdvanced && showFullBreakdown && categoryCounts && categoryAreaPct && (
            <div className="mt-3">
              <CategoryBreakdownPanel
                categoryCounts={categoryCounts}
                categoryAreaPct={categoryAreaPct}
                activeCategoryFilter={activeCategoryFilter}
                onSelectCategory={(cat) =>
                  onSelectCategory(activeCategoryFilter === cat ? null : cat)
                }
              />
            </div>
          )}
        </div>
      )}

      {/* Unified Scrollable Individual Detected Objects Selector */}
      {visibleObjects.length > 0 && (
        <div className="mt-3.5 border-t border-[var(--eco-border-subtle)] pt-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--eco-ink-muted)]">
            <span className="font-semibold text-[var(--eco-ink)]">
              {isBn
                ? `শনাক্তকৃত বর্জ্য বস্তু (${visibleObjects.length}${
                    activeCategoryFilter
                      ? ` · ${MATERIAL_DATABASE[activeCategoryFilter].nameBn}`
                      : ""
                  })`
                : `Detected Waste Items (${visibleObjects.length}${
                    activeCategoryFilter
                      ? ` in ${MATERIAL_DATABASE[activeCategoryFilter].name}`
                      : ""
                  })`}
            </span>
            <span>
              {isBn
                ? "বক্স হাইলাইট ও করণীয় দেখতে যেকোনো বস্তুতে ক্লিক করুন"
                : "Click any item to highlight box & read disposal steps"}
            </span>
          </div>

          <ul
            className="max-h-[360px] space-y-2 overflow-y-auto pr-1"
            data-testid="summary-object-list"
          >
            {visibleObjects.map((obj) => {
              const isConfirmed = isConfirmedClassifiedObject(obj);
              const cat = getEffectiveObjectCategory(obj);
              const guide = MATERIAL_DATABASE[cat];
              const confText = formatConfidencePercent(obj);
              const isSelected = selectedObjectId === obj.objectId;
              const isHovered = hoveredObjectId === obj.objectId;
              const isDimmedByOtherHover = hoveredObjectId !== null && !isHovered;
              const analysis = obj.analysis;
              const prepSnippet = isConfirmed
                ? obj.conditionNotes || analysis?.materialDetails || guide.summary
                : obj.analysisError ||
                  obj.conditionNotes ||
                  "Localized locally without AI material classification. Retry scan to classify.";
              const disposalSnippet = isConfirmed
                ? analysis?.disposalInstructions || guide.instructions[0]
                : "Retry scan to run Gemini Vision classification and receive disposal instructions.";

              return (
                <li
                  key={obj.objectId}
                  data-testid={`object-card-${obj.objectId}`}
                  data-selected={isSelected ? "true" : "false"}
                  data-hovered={isHovered ? "true" : "false"}
                  data-provisional={isConfirmed ? "false" : "true"}
                  onMouseEnter={() => onHoverObject(obj.objectId)}
                  onMouseLeave={() => onHoverObject(null)}
                  className={`rounded-lg border p-2.5 text-xs transition-all duration-150 ${
                    isDimmedByOtherHover ? "opacity-45" : "opacity-100"
                  } ${
                    isSelected
                      ? isHovered
                        ? "border-[var(--eco-ink-deep)] bg-[var(--eco-sage)] ring-1 ring-[var(--eco-emerald-text)]/45"
                        : "border-[var(--eco-emerald-text)] bg-[var(--eco-sage)] ring-1 ring-[var(--eco-emerald-text)]/35"
                      : isHovered
                        ? "border-[var(--eco-ink-deep)] bg-[var(--eco-surface-alt)]"
                        : "border-[var(--eco-border-subtle)] bg-[var(--eco-surface-muted)] hover:border-[var(--eco-ink-deep)]"
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <button
                      type="button"
                      data-testid={`summary-object-${obj.objectId}`}
                      aria-pressed={isSelected}
                      onFocus={() => onHoverObject(obj.objectId)}
                      onBlur={() => onHoverObject(null)}
                      onClick={() => onSelectObject(obj.objectId)}
                      className="flex min-w-[200px] flex-1 cursor-pointer items-start gap-2.5 text-left"
                    >
                      <span
                        className="mt-1 h-2.5 w-2.5 shrink-0 rounded-[3px]"
                        style={{ backgroundColor: isConfirmed ? guide.color : "#F59E0B" }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-mono text-[11px] font-semibold text-[var(--eco-ink-muted)]">
                            {String(obj.index).padStart(2, "0")}
                          </span>
                          <span className="truncate font-semibold text-[var(--eco-ink)]">
                            {analysis?.refinedTitle || obj.displayLabel}
                          </span>
                          <span className="text-[var(--eco-ink-subtle)]" aria-hidden="true">
                            ·
                          </span>
                          {isConfirmed ? (
                            <span className="font-semibold text-[var(--eco-emerald-text)]">
                              {isBn ? guide.nameBn : guide.name}
                            </span>
                          ) : (
                            <span className="rounded bg-[var(--eco-warn-bg)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--eco-warn-text)]">
                              {isBn ? "অশ্রেণিবদ্ধ" : "Unclassified"}
                            </span>
                          )}
                          {isAdvanced && (
                            <>
                              <span className="text-[var(--eco-ink-subtle)]" aria-hidden="true">
                                ·
                              </span>
                              <span className="text-[11px] text-[var(--eco-ink-muted)]">
                                {formatDetectionSourceLabel(obj.detectionSource)}
                              </span>
                            </>
                          )}
                          {obj.userCorrectedCategory && (
                            <span className="rounded bg-[var(--eco-surface)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--eco-emerald-text)]">
                              {isBn ? "সংশোধিত" : "Corrected"}
                            </span>
                          )}
                        </div>

                        <p className="mt-1 line-clamp-1 text-[11px] text-[var(--eco-ink-muted)]">
                          <strong className="text-[var(--eco-ink)]">
                            {isConfirmed
                              ? isBn
                                ? "অবস্থা:"
                                : "Condition:"
                              : isBn
                                ? "কারণ:"
                                : "Status:"}
                          </strong>{" "}
                          {prepSnippet}
                        </p>
                        <p className="mt-0.5 line-clamp-1 text-[11px] text-[var(--eco-ink-muted)]">
                          <strong className="text-[var(--eco-ink)]">
                            {isConfirmed
                              ? isBn
                                ? "নিষ্পত্তি:"
                                : "Disposal:"
                              : isBn
                                ? "পরবর্তী ধাপ:"
                                : "Next step:"}
                          </strong>{" "}
                          {disposalSnippet}
                        </p>

                        {analysis?.hazardousWarning && (
                          <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--eco-danger-text)]">
                            <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span className="line-clamp-1">{analysis.hazardousWarning}</span>
                          </p>
                        )}
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {confText !== null && (
                        <span
                          title="Model-reported confidence score"
                          className="font-mono text-[11px] font-semibold tabular-nums text-[var(--eco-ink)]"
                        >
                          {confText}
                        </span>
                      )}

                      {onInspectObjectDetails && (
                        <button
                          type="button"
                          onClick={() => onInspectObjectDetails(obj.objectId)}
                          className={`eco-btn inline-flex min-h-[36px] sm:min-h-[28px] cursor-pointer items-center gap-1 rounded-md border px-2.5 sm:px-2 py-1 text-[11px] font-semibold ${
                            isSelected
                              ? "border-[var(--eco-pill-bg)] bg-[var(--eco-pill-bg)] text-[var(--eco-pill-text)]"
                              : "border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
                          }`}
                        >
                          <span>
                            {isSelected
                              ? isBn
                                ? "দেখছেন"
                                : "Inspecting"
                              : isBn
                                ? "বিস্তারিত"
                                : "Details"}
                          </span>
                          <ChevronRight className="h-3 w-3" aria-hidden="true" />
                        </button>
                      )}

                      {isConfirmed && onFindCentersForCategory && (
                        <button
                          type="button"
                          title={`Find ${guide.name} recycling centres`}
                          aria-label={`Find ${guide.name} centres for ${analysis?.refinedTitle || obj.displayLabel}`}
                          onClick={() => onFindCentersForCategory(cat)}
                          className="eco-btn inline-flex h-9 w-9 sm:h-[28px] sm:w-[28px] cursor-pointer items-center justify-center rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-emerald-text)] hover:border-[var(--eco-emerald-text)] hover:bg-[var(--eco-sage)]"
                        >
                          <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}

                      {onAskEcoGuide && (
                        <button
                          type="button"
                          title="Ask EvoGuide about this item"
                          aria-label={`Ask EvoGuide about ${analysis?.refinedTitle || obj.displayLabel}`}
                          onClick={() => onAskEcoGuide(obj)}
                          className="eco-btn inline-flex h-9 w-9 sm:h-[28px] sm:w-[28px] cursor-pointer items-center justify-center rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
                        >
                          <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
