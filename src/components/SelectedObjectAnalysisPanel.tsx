import { useEffect, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Flag,
  Leaf,
  Lightbulb,
  Loader2,
  MapPin,
  MessageSquare,
  Recycle,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { MATERIAL_DATABASE } from "../data/wasteDatabase";
import type { Language, WasteCategory } from "../types/eco";
import type { YoloDetectedObject } from "../types/yolo";
import { ECO_EASE } from "../utils/motionPresets";
import { isConfirmedClassifiedObject } from "../utils/hybridFusion";
import {
  formatConfidencePercent,
  formatDetectionSourceLabel,
  getEffectiveObjectCategory,
  type ScannerExperienceMode,
} from "../utils/scannerExperience";
import { CategoryIcon } from "./CategoryIcon";
import { BreadcrumbBar } from "./BreadcrumbBar";

interface SelectedObjectAnalysisPanelProps {
  language?: Language;
  object: YoloDetectedObject;
  scanLabel?: string;
  experienceMode?: ScannerExperienceMode;
  className?: string;
  onScrollToScanTop?: () => void;
  onResetScanner?: () => void;
  onFindCentersForCategory: (category: WasteCategory) => void;
  onOpenDisposalGuide?: (category: WasteCategory) => void;
  onAskEcoGuide: (object: YoloDetectedObject) => void;
  onReportPrediction?: (object: YoloDetectedObject) => void;
  onRetryAnalysis: () => void;
  isRetrying: boolean;
  expandAllSignal?: number;
}

export function SelectedObjectAnalysisPanel({
  language = "en",
  object,
  scanLabel,
  experienceMode = "advanced",
  className,
  onScrollToScanTop,
  onResetScanner,
  onFindCentersForCategory,
  onOpenDisposalGuide,
  onAskEcoGuide,
  onReportPrediction,
  onRetryAnalysis,
  isRetrying,
  expandAllSignal = 0,
}: SelectedObjectAnalysisPanelProps) {
  const isBn = language === "bn";
  const isAdvanced = experienceMode === "advanced";
  const isConfirmed = isConfirmedClassifiedObject(object);
  const analysis = object.analysis;
  const dashboardCat: WasteCategory = getEffectiveObjectCategory(object);
  const guide = MATERIAL_DATABASE[dashboardCat];
  const confidenceText = formatConfidencePercent(object);

  const [openGroups, setOpenGroups] = useState<{
    identification: boolean;
    disposal: boolean;
    impact: boolean;
  }>({
    identification: experienceMode === "advanced",
    disposal: true,
    impact: experienceMode === "advanced",
  });

  useEffect(() => {
    setOpenGroups({
      identification: experienceMode === "advanced",
      disposal: true,
      impact: experienceMode === "advanced",
    });
  }, [experienceMode]);

  useEffect(() => {
    if (expandAllSignal > 0) {
      setOpenGroups({
        identification: true,
        disposal: true,
        impact: true,
      });
    }
  }, [expandAllSignal]);

  const allExpanded =
    openGroups.identification && openGroups.disposal && openGroups.impact;

  const toggleGroup = (key: keyof typeof openGroups) => {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <section
      aria-label={`Detailed Gemini analysis for ${object.objectId}`}
      data-testid="selected-object-analysis-panel"
      data-tour="selected-object-analysis"
      className={
        className ??
        "scroll-mt-16 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5 lg:scroll-mt-0"
      }
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={object.objectId}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.24, ease: ECO_EASE }}
        >
          <BreadcrumbBar
            testId="selected-object-breadcrumb"
            className="mb-3"
            segments={[
              {
                id: "scanner",
                label: isBn ? "এআই স্ক্যানার" : "AI Scanner",
                onClick: onResetScanner,
              },
              ...(scanLabel
                ? [
                    {
                      id: "scan-session",
                      label: scanLabel,
                      onClick: onScrollToScanTop,
                    },
                  ]
                : []),
              {
                id: "object",
                label: isAdvanced
                  ? `${object.objectId} · ${analysis?.refinedTitle || object.displayLabel}`
                  : analysis?.refinedTitle || object.displayLabel,
                isCurrent: true,
              },
            ]}
          />

          {/* Panel Header */}
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--eco-border-subtle)] pb-4">
            <div className="flex min-w-0 items-start gap-3.5">
              <motion.span
                initial={{ scale: 0.88, rotate: -6 }}
                animate={{ scale: 1, rotate: 0 }}
                transition={{ duration: 0.25, ease: ECO_EASE }}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[#06110C]"
                style={{ backgroundColor: isConfirmed ? object.accentColor || guide.color : "#F59E0B" }}
              >
                {isConfirmed ? (
                  <CategoryIcon category={dashboardCat} className="h-5 w-5" />
                ) : (
                  <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                )}
              </motion.span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {isAdvanced && (
                    <>
                      <span className="font-mono font-semibold text-[var(--eco-ink)]">
                        {object.objectId}
                      </span>
                      <span className="text-[var(--eco-ink-subtle)]" aria-hidden="true">
                        ·
                      </span>
                    </>
                  )}
                  <span className="font-mono text-[var(--eco-ink-muted)]">
                    {isBn ? "শ্রেণি:" : "Category:"}{" "}
                    <strong className={isConfirmed ? "text-[var(--eco-ink)]" : "text-[var(--eco-warn-text)]"}>
                      {isConfirmed
                        ? isBn
                          ? guide.nameBn
                          : guide.name
                        : isBn
                          ? "অশ্রেণিবদ্ধ (এআই অপেক্ষমান)"
                          : "Unclassified (Pending AI)"}
                    </strong>
                  </span>
                  {isAdvanced && (
                    <>
                      <span className="text-[var(--eco-ink-subtle)]" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono text-[11px] text-[var(--eco-ink-muted)]">
                        {formatDetectionSourceLabel(object.detectionSource)}
                      </span>
                      {Array.isArray(object.box2d) && (
                        <>
                          <span className="text-[var(--eco-ink-subtle)]" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono text-[11px] text-[var(--eco-ink-muted)] tabular-nums">
                            box [{object.box2d.map((v) => Math.round(v)).join(", ")}]
                          </span>
                        </>
                      )}
                    </>
                  )}
                  {confidenceText !== null && (
                    <>
                      <span className="text-[var(--eco-ink-subtle)]" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-[var(--eco-emerald-text)]">
                        {confidenceText} {isBn ? "নিশ্চিততা" : "confidence"}
                      </span>
                    </>
                  )}
                  {object.userCorrectedCategory && (
                    <>
                      <span className="text-[var(--eco-ink-subtle)]" aria-hidden="true">
                        ·
                      </span>
                      <span className="rounded bg-[var(--eco-sage)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--eco-emerald-text)]">
                        {isBn ? "আপনার দ্বারা সংশোধিত" : "Corrected by you"}
                      </span>
                    </>
                  )}
                </div>
                <h4 className="mt-1 font-display text-xl font-medium text-[var(--eco-ink-deep)] sm:text-2xl">
                  {analysis?.refinedTitle || object.displayLabel}
                </h4>
                {object.conditionNotes && (
                  <p className="mt-1 text-xs text-[var(--eco-ink-muted)]">
                    <strong className="text-[var(--eco-ink)]">
                      {isBn ? "পর্যবেক্ষিত অবস্থা:" : "Observed Condition:"}
                    </strong>{" "}
                    {object.conditionNotes}
                  </p>
                )}
                {object.userCorrectionNote && (
                  <p className="mt-1 text-xs text-[var(--eco-ink-muted)]">
                    {isBn ? "নোট:" : "Note:"} {object.userCorrectionNote}
                  </p>
                )}
              </div>
            </div>

            <div
              data-tour="selected-object-actions"
              className="flex flex-wrap items-center gap-2"
            >
              {isConfirmed && (
                <button
                  type="button"
                  onClick={() => onFindCentersForCategory(dashboardCat)}
                  className="group eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
                >
                  <MapPin className="eco-icon-hover h-3.5 w-3.5" aria-hidden="true" />
                  {isBn
                    ? `${guide.nameBn} কেন্দ্র খুঁজুন`
                    : `Find ${guide.name} Centres`}
                </button>
              )}
              {isConfirmed && onOpenDisposalGuide && (
                <button
                  type="button"
                  onClick={() => onOpenDisposalGuide(dashboardCat)}
                  data-testid="panel-open-guide-btn"
                  className="group eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3.5 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
                >
                  <BookOpen className="eco-icon-hover h-3.5 w-3.5" aria-hidden="true" />
                  {isBn ? "বর্জ্য নির্দেশিকা" : "Disposal Guide"}
                </button>
              )}
              <button
                type="button"
                onClick={() => onAskEcoGuide(object)}
                className="group eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3.5 py-1.5 text-xs font-medium text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:bg-[var(--eco-sage)] hover:text-[var(--eco-emerald-text)]"
              >
                <MessageSquare className="eco-icon-hover h-3.5 w-3.5" aria-hidden="true" />
                {isBn ? "EvoGuide-কে জিজ্ঞাসা" : "Ask EvoGuide"}
              </button>
              {onReportPrediction && (
                <button
                  type="button"
                  onClick={() => onReportPrediction(object)}
                  data-testid="panel-report-prediction-btn"
                  className="group eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--eco-warn-text)] hover:bg-[var(--eco-warn-alt-bg)]"
                >
                  <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                  {isBn ? "ভুল রিপোর্ট" : "Report Prediction"}
                </button>
              )}
            </div>
          </div>

          {/* Loading State while AI prepares disposal steps */}
          {(object.analysisStatus === "loading" || object.analysisStatus === "pending") &&
            !analysis && (
              <div className="flex items-center gap-3 py-8 text-sm text-[var(--eco-ink-muted)]">
                <Loader2
                  className="h-4 w-4 animate-spin text-[var(--eco-emerald-text)]"
                  aria-hidden="true"
                />
                <span>
                  {isAdvanced ? (
                    isBn ? (
                      <>
                        স্থানীয়ভাবে শনাক্তকৃত{" "}
                        <strong className="text-[var(--eco-ink)]">{object.displayLabel}</strong>{" "}
                        বস্তুর উপাদান ও করণীয় Gemini বিশ্লেষণ করছে…
                      </>
                    ) : (
                      <>
                        Gemini is analysing this locally segmented{" "}
                        <strong className="text-[var(--eco-ink)]">{object.displayLabel}</strong> region
                        for material composition, disposal guidance, and environmental impact…
                      </>
                    )
                  ) : isBn ? (
                    <>
                      <strong className="text-[var(--eco-ink)]">{object.displayLabel}</strong>{" "}
                      এর প্রস্তুতি ও রিসাইক্লিং নির্দেশনা তৈরি হচ্ছে…
                    </>
                  ) : (
                    <>
                      Preparing disposal and recycling steps for{" "}
                      <strong className="text-[var(--eco-ink)]">{object.displayLabel}</strong>…
                    </>
                  )}
                </span>
              </div>
            )}

          {/* Error State — basic detection preserved while detailed advice failed */}
          {object.analysisStatus === "error" && !analysis && (
            <div
              className="mt-4 flex flex-wrap items-start justify-between gap-4 rounded-xl border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] p-4 text-xs text-[var(--eco-warn-text)]"
              role="alert"
            >
              <div className="flex max-w-2xl items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div>
                  <p className="font-semibold">
                    {isAdvanced
                      ? isBn
                        ? `${object.objectId}-এর বিস্তারিত Gemini বিশ্লেষণ আপাতত অনুপলব্ধ`
                        : `Detailed Gemini analysis is temporarily unavailable for ${object.objectId}`
                      : isBn
                        ? `${object.displayLabel}-এর বিস্তারিত নির্দেশনা আপাতত অনুপলব্ধ`
                        : `Detailed disposal guidance is temporarily unavailable for ${object.displayLabel}`}
                  </p>
                  <p className="mt-1 leading-relaxed">
                    {object.analysisError ||
                      (isAdvanced
                        ? isBn
                          ? "স্থানীয় YOLO ওয়ার্কার এই অঞ্চলটি চিহ্নিত করেছে, তবে Gemini শ্রেণিবিন্যাস সম্পন্ন করা যায়নি।"
                          : "The local YOLO worker localized this region, but Gemini Vision classification did not complete."
                        : isBn
                          ? "বস্তুটি চিহ্নিত হয়েছে, তবে শ্রেণিবিন্যাস ও নিষ্পত্তি নির্দেশনা লোড করা যায়নি।"
                          : "The region was localized, but AI classification and disposal tips could not be loaded right now.")}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onRetryAnalysis}
                disabled={isRetrying}
                data-testid="panel-retry-object-btn"
                className="eco-btn inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-warn-border)] bg-[var(--eco-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--eco-warn-text)] hover:bg-[var(--eco-warn-alt-bg)] disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isRetrying ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                {isRetrying
                  ? isBn
                    ? "পুনরায় চেষ্টা চলছে…"
                    : "Retrying…"
                  : isBn
                    ? "আবার চেষ্টা করুন"
                    : "Retry"}
              </button>
            </div>
          )}

          {/* Complete Guidance Layout (Clean plain-language cards in Normal Mode; full A-F inspector in Advanced Mode) */}
          {analysis && (
            <div className="mt-5 space-y-4">
              {(analysis.isUncertain || analysis.uncertaintyNote) && (
                <div
                  className="flex items-start gap-2.5 rounded-xl border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] p-3.5 text-xs text-[var(--eco-warn-text)]"
                  role="alert"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>
                    <strong className="font-semibold">
                      {analysis.isUncertain
                        ? isBn
                          ? "উপাদান নিশ্চিত নয়:"
                          : "Material identification uncertain:"
                        : isBn
                          ? "যাচাই নোট:"
                          : "Verification note:"}
                    </strong>{" "}
                    {analysis.uncertaintyNote ||
                      (isBn
                        ? "বর্জ্য ফেলার আগে বাস্তব চিহ্ন যাচাই করুন।"
                        : "Material identification uncertain. Inspect physical markings before sorting.")}
                  </div>
                </div>
              )}

              {analysis.hazardousWarning && (
                <div
                  className="flex items-start gap-2.5 rounded-xl border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] p-3.5 text-xs text-[var(--eco-danger-text)]"
                  role="alert"
                >
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>
                    <strong className="font-semibold">
                      {isBn ? "সতর্কতা:" : "Safety warning:"}
                    </strong>{" "}
                    {analysis.hazardousWarning}
                  </div>
                </div>
              )}

              {/* Quick Accordion Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <p className="text-[var(--eco-ink-muted)]">
                  {isAdvanced
                    ? isBn
                      ? "বস্তুর উপাদান, প্রস্তুতি এবং পরিবেশগত প্রভাব দেখতে নিচের অংশগুলো প্রসারিত করুন।"
                      : "Inspect expandable sections below for material traits, preparation, and sustainability impact."
                    : isBn
                      ? "প্রস্তুতি ও নিষ্পত্তির ধাপ নিচে দেখুন, অথবা অতিরিক্ত তথ্য প্রসারিত করুন।"
                      : "Follow the preparation and disposal steps below, or expand extra details anytime."}
                </p>
                <button
                  type="button"
                  data-testid="toggle-all-obj-sections-btn"
                  onClick={() =>
                    setOpenGroups({
                      identification: !allExpanded,
                      disposal: !allExpanded,
                      impact: !allExpanded,
                    })
                  }
                  className="eco-btn inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-2.5 py-1 font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)] hover:border-[var(--eco-emerald-text)]"
                >
                  {allExpanded
                    ? isBn
                      ? "সব অংশ বন্ধ করুন"
                      : "Collapse all"
                    : isAdvanced
                      ? isBn
                        ? "সব ৬টি অংশ দেখুন"
                        : "Expand all 6 sections"
                      : isBn
                        ? "সব বিবরণ দেখুন"
                        : "Expand all details"}
                </button>
              </div>

              {/* Group 1: Identification + Classification */}
              <div className="overflow-hidden rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)]">
                <button
                  type="button"
                  onClick={() => toggleGroup("identification")}
                  aria-expanded={openGroups.identification}
                  data-testid="toggle-obj-section-id"
                  className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--eco-sage)]/55"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                      {isAdvanced
                        ? isBn
                          ? "ক ও খ · শনাক্তকরণ ও শ্রেণিবিন্যাস"
                          : "A & B · IDENTIFICATION & CLASSIFICATION"
                        : isBn
                          ? "বস্তু ও উপাদানের ধরন"
                          : "Item & Material Details"}
                    </span>
                    <span className="text-xs text-[var(--eco-ink-muted)]">
                      {analysis.materialType} · {analysis.canBeRecycled}
                    </span>
                  </div>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-[var(--eco-ink-muted)] transition-transform duration-200 ${
                      openGroups.identification ? "rotate-180 text-[var(--eco-emerald-text)]" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                <AnimatePresence initial={false}>
                  {openGroups.identification && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.24, ease: ECO_EASE }}
                      className="overflow-hidden border-t border-[var(--eco-border-subtle)]"
                    >
                      <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-2">
                        <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] p-4">
                          <p className="font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                            {isAdvanced
                              ? isBn
                                ? "ক · বস্তুর শনাক্তকরণ"
                                : "A · OBJECT IDENTIFICATION"
                              : isBn
                                ? "বস্তুর পরিচিতি"
                                : "What Was Detected"}
                          </p>
                          <dl className="mt-3 space-y-2.5 text-xs">
                            <div className="flex flex-wrap justify-between gap-2 border-b border-[var(--eco-border-subtle)] pb-2">
                              <dt className="text-[var(--eco-ink-muted)]">
                                {isBn ? "শনাক্তকৃত বস্তু" : "Detected Item"}
                              </dt>
                              <dd className="font-semibold text-[var(--eco-ink)]">
                                {object.displayLabel}
                              </dd>
                            </div>
                            <div className="flex flex-wrap justify-between gap-2 border-b border-[var(--eco-border-subtle)] pb-2">
                              <dt className="text-[var(--eco-ink-muted)]">
                                {isBn ? "সম্ভাব্য উপাদান" : "Likely Material"}
                              </dt>
                              <dd
                                className={`font-semibold ${
                                  analysis.isUncertain
                                    ? "text-[var(--eco-warn-accent)]"
                                    : "text-[var(--eco-ink)]"
                                }`}
                              >
                                {analysis.materialType}
                              </dd>
                            </div>
                            <div className="flex flex-wrap justify-between gap-2 border-b border-[var(--eco-border-subtle)] pb-2">
                              <dt className="text-[var(--eco-ink-muted)]">
                                {isBn ? "উপাদান নিশ্চিততা" : "Material Confidence"}
                              </dt>
                              <dd
                                className={`font-semibold ${
                                  analysis.isUncertain
                                    ? "text-[var(--eco-warn-accent)]"
                                    : "text-[var(--eco-emerald-text)]"
                                }`}
                              >
                                {analysis.isUncertain
                                  ? isBn
                                    ? "অনিশ্চিত — হাতে যাচাই করুন"
                                    : "Uncertain — verify manually"
                                  : isBn
                                    ? "দৃঢ় ভিজ্যুয়াল মিল"
                                    : "Confident visual match"}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-[var(--eco-ink-muted)]">
                                {isBn ? "ভিজ্যুয়াল ব্যাখ্যা" : "Visual Explanation"}
                              </dt>
                              <dd className="mt-1 leading-relaxed text-[var(--eco-ink)]">
                                {analysis.materialDetails}
                              </dd>
                            </div>
                          </dl>
                        </div>

                        <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] p-4">
                          <p className="font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                            {isAdvanced
                              ? isBn
                                ? "খ · বর্জ্য শ্রেণিবিন্যাস"
                                : "B · WASTE CLASSIFICATION"
                              : isBn
                                ? "শ্রেণিবিন্যাস সারসংক্ষেপ"
                                : "Sorting Category"}
                          </p>
                          <dl className="mt-3 space-y-2.5 text-xs">
                            <div className="flex flex-wrap justify-between gap-2 border-b border-[var(--eco-border-subtle)] pb-2">
                              <dt className="text-[var(--eco-ink-muted)]">
                                {isBn ? "বর্জ্যের শ্রেণি" : "Waste Category"}
                              </dt>
                              <dd className="font-semibold text-[var(--eco-emerald-text)]">
                                {isBn ? guide.nameBn : guide.name}
                              </dd>
                            </div>
                            <div className="flex flex-wrap justify-between gap-2 border-b border-[var(--eco-border-subtle)] pb-2">
                              <dt className="text-[var(--eco-ink-muted)]">
                                {isBn ? "পুনর্ব্যবহারযোগ্য" : "Recyclable"}
                              </dt>
                              <dd className="font-semibold text-[var(--eco-ink)]">
                                {analysis.canBeRecycled}
                              </dd>
                            </div>
                            <div className="flex flex-wrap justify-between gap-2 border-b border-[var(--eco-border-subtle)] pb-2">
                              <dt className="text-[var(--eco-ink-muted)]">
                                {isBn ? "পুনঃব্যবহারযোগ্য" : "Reusable"}
                              </dt>
                              <dd className="font-medium text-[var(--eco-ink)]">
                                {analysis.canBeReused
                                  ? isBn
                                    ? "হ্যাঁ — ব্যবহারযোগ্য পুনঃব্যবহার আছে"
                                    : "Yes — practical reuse available"
                                  : isBn
                                    ? "না / সীমিত পুনঃব্যবহার"
                                    : "No / limited reuse"}
                              </dd>
                            </div>
                            <div className="flex flex-wrap justify-between gap-2">
                              <dt className="text-[var(--eco-ink-muted)]">
                                {isBn ? "বিশেষ নিষ্পত্তি" : "Special Disposal"}
                              </dt>
                              <dd className="font-medium text-[var(--eco-ink)]">
                                {analysis.specialCollectionRequired
                                  ? analysis.specialCollectionNote ||
                                    (isBn
                                      ? "প্রয়োজন — অনুমোদিত ড্রপ-অফ ব্যবহার করুন"
                                      : "Required — use authorised drop-off")
                                  : isBn
                                    ? "সাধারণ পৌর সংগ্রহ প্রবাহ"
                                    : "Standard municipal stream"}
                              </dd>
                            </div>
                          </dl>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Group 2: C · Disposal Instructions + D · Recycling & Reuse */}
              <div className="overflow-hidden rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)]">
                <button
                  type="button"
                  onClick={() => toggleGroup("disposal")}
                  aria-expanded={openGroups.disposal}
                  data-testid="toggle-obj-section-disposal"
                  className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--eco-sage)]/55"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                      {isAdvanced
                        ? isBn
                          ? "গ ও ঘ · নিষ্পত্তি ও পুনর্ব্যবহার ধাপ"
                          : "C & D · DISPOSAL & RECYCLING STEPS"
                        : isBn
                          ? "প্রস্তুতি ও সঠিক নিষ্পত্তি"
                          : "How to Prepare & Dispose"}
                    </span>
                    <span className="text-xs text-[var(--eco-ink-muted)]">
                      {isBn
                        ? `${analysis.preparationSteps.length}টি প্রস্তুতি ধাপ`
                        : `${analysis.preparationSteps.length} prep steps`}
                    </span>
                  </div>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-[var(--eco-ink-muted)] transition-transform duration-200 ${
                      openGroups.disposal ? "rotate-180 text-[var(--eco-emerald-text)]" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                <AnimatePresence initial={false}>
                  {openGroups.disposal && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.24, ease: ECO_EASE }}
                      className="overflow-hidden border-t border-[var(--eco-border-subtle)]"
                    >
                      <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-2">
                        <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] p-4">
                          <p className="font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                            {isAdvanced
                              ? isBn
                                ? "গ · নিষ্পত্তি নির্দেশিকা"
                                : "C · DISPOSAL INSTRUCTIONS"
                              : isBn
                                ? "প্রস্তুতি ও কোথায় ফেলবেন"
                                : "Preparation & Where to Dispose"}
                          </p>
                          <p className="mt-2.5 text-xs leading-relaxed text-[var(--eco-ink)]">
                            {analysis.disposalInstructions}
                          </p>
                          {analysis.preparationSteps.length > 0 && (
                            <ul className="mt-3 space-y-2">
                              {analysis.preparationSteps.map((step, idx) => (
                                <li
                                  key={idx}
                                  className="flex items-start gap-2 text-xs text-[var(--eco-ink-muted)]"
                                >
                                  <CheckCircle2
                                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--eco-emerald-text)]"
                                    aria-hidden="true"
                                  />
                                  <span>{step}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>

                        <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] p-4">
                          <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                            <Recycle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {isAdvanced
                                ? isBn
                                  ? "ঘ · পুনর্ব্যবহার ও পুনঃব্যবহার সম্ভাবনা"
                                  : "D · RECYCLING & REUSE POSSIBILITIES"
                                : isBn
                                  ? "রিসাইক্লিং ও পুনঃব্যবহার"
                                  : "Recycling & Reuse"}
                            </span>
                          </div>
                          <p className="mt-2.5 text-xs leading-relaxed text-[var(--eco-ink)]">
                            <strong>{isBn ? "যেভাবে রিসাইকেল করবেন:" : "How to recycle:"}</strong>{" "}
                            {analysis.howToRecycle}
                          </p>
                          <div className="mt-3 flex items-start gap-2 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] p-3 text-xs text-[var(--eco-ink-muted)]">
                            <Lightbulb
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--eco-lime-accent)]"
                              aria-hidden="true"
                            />
                            <span>
                              <strong className="text-[var(--eco-ink)]">
                                {analysis.canBeReused
                                  ? isBn
                                    ? "পুনঃব্যবহারযোগ্য:"
                                    : "Reusable:"
                                  : isBn
                                    ? "পুনঃব্যবহার নোট:"
                                    : "Reuse note:"}
                              </strong>{" "}
                              {analysis.reuseGuidance ||
                                (analysis.canBeReused
                                  ? isBn
                                    ? "রিসাইক্লিংয়ের আগে পরিষ্কার করে পুনরায় ব্যবহার করুন।"
                                    : "Clean and repurpose before recycling."
                                  : isBn
                                    ? "পুনঃব্যবহারের চেয়ে সঠিক রিসাইক্লিং বা নিষ্পত্তি বেশি উপযুক্ত।"
                                    : "Best directed to proper recycling or disposal rather than reuse.")}
                            </span>
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Group 3 (Expandable): E · Environmental Impact + F · Practical Recommendations */}
              <div className="overflow-hidden rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)]">
                <button
                  type="button"
                  onClick={() => toggleGroup("impact")}
                  aria-expanded={openGroups.impact}
                  data-testid="toggle-obj-section-impact"
                  className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--eco-sage)]/55"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                      {isAdvanced
                        ? isBn
                          ? "ঙ ও চ · পরিবেশগত প্রভাব ও পরামর্শ"
                          : "E & F · ENVIRONMENTAL IMPACT & RECOMMENDATIONS"
                        : isBn
                          ? "পরিবেশগত প্রভাব ও অতিরিক্ত টিপস"
                          : "Environmental Impact & Extra Tips"}
                    </span>
                    {!openGroups.impact && (
                      <span className="truncate text-xs text-[var(--eco-ink-muted)]">
                        {isBn
                          ? "পরিবেশগত প্রভাব ও কার্যকর পরামর্শ দেখতে ক্লিক করুন"
                          : "Click to view sustainability impact & practical sorting tips"}
                      </span>
                    )}
                  </div>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-[var(--eco-ink-muted)] transition-transform duration-200 ${
                      openGroups.impact ? "rotate-180 text-[var(--eco-emerald-text)]" : ""
                    }`}
                    aria-hidden="true"
                  />
                </button>

                <AnimatePresence initial={false}>
                  {openGroups.impact && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.24, ease: ECO_EASE }}
                      className="overflow-hidden border-t border-[var(--eco-border-subtle)]"
                    >
                      <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-2">
                        <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] p-4">
                          <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                            <Leaf className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {isAdvanced
                                ? isBn
                                  ? "ঙ · পরিবেশগত প্রভাব"
                                  : "E · ENVIRONMENTAL IMPACT"
                                : isBn
                                  ? "পরিবেশগত প্রভাব"
                                  : "Environmental Impact"}
                            </span>
                          </div>
                          <div className="mt-2.5 space-y-2 text-xs leading-relaxed text-[var(--eco-ink-muted)]">
                            <p>
                              <strong className="text-[var(--eco-ink)]">
                                {isBn ? "প্রভাব:" : "Impact:"}
                              </strong>{" "}
                              {analysis.environmentalImpact}
                            </p>
                            <p>
                              <strong className="text-[var(--eco-ink)]">
                                {isBn ? "সঠিক নিষ্পত্তি কেন জরুরি:" : "Why responsible disposal matters:"}
                              </strong>{" "}
                              {analysis.whyDisposalMatters}
                            </p>
                            <p>
                              <strong className="text-[var(--eco-ink)]">
                                {isBn ? "রিসাইক্লিং বা পুনঃব্যবহার কীভাবে সাহায্য করে:" : "How recycling or reuse helps:"}
                              </strong>{" "}
                              {analysis.howRecyclingHelps}
                            </p>
                          </div>
                        </div>

                        <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] p-4">
                          <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {isAdvanced
                                ? isBn
                                  ? "চ · বাস্তবিক পরামর্শ"
                                  : "F · PRACTICAL RECOMMENDATIONS"
                                : isBn
                                  ? "বাস্তবিক পরামর্শ"
                                  : "Practical Tips"}
                            </span>
                          </div>
                          <ul className="mt-2.5 space-y-2">
                            {(analysis.practicalRecommendations.length > 0
                              ? analysis.practicalRecommendations
                              : [analysis.disposalInstructions]
                            ).map((rec, idx) => (
                              <li
                                key={idx}
                                className="flex items-start gap-2.5 text-xs leading-relaxed text-[var(--eco-ink-muted)]"
                              >
                                <span className="mt-0.5 font-mono text-[10px] font-semibold text-[var(--eco-emerald-text)]">
                                  0{idx + 1}
                                </span>
                                <span>{rec}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </section>
  );
}

