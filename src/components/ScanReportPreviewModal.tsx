import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileCode2,
  FileText,
  Layers,
  Recycle,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import { MATERIAL_DATABASE } from "../data/wasteDatabase";
import { Language } from "../types/eco";
import { YoloScanSession } from "../types/yolo";
import { ECO_EASE, ECO_SPRING } from "../utils/motionPresets";
import {
  buildScanReportPayload,
  formatScanReportText,
  getEffectiveObjectCategory,
  type PredictionFeedbackReport,
} from "../utils/scannerExperience";
import type { ActionButtonStatus } from "./ScanResultActionsBar";

type ReportPreviewTab = "formatted" | "text" | "json";

interface ScanReportPreviewModalProps {
  open: boolean;
  language: Language;
  session: YoloScanSession | null;
  feedbackReports: PredictionFeedbackReport[];
  copiedSummary: boolean;
  exportJsonStatus: ActionButtonStatus;
  exportTxtStatus: ActionButtonStatus;
  onClose: () => void;
  onExportJson: () => void;
  onExportText: () => void;
  onCopySummary: () => void;
}

export const ScanReportPreviewModal: React.FC<ScanReportPreviewModalProps> = ({
  open,
  language,
  session,
  feedbackReports,
  copiedSummary,
  exportJsonStatus,
  exportTxtStatus,
  onClose,
  onExportJson,
  onExportText,
  onCopySummary,
}) => {
  const isBn = language === "bn";
  const shouldReduceMotion = useReducedMotion();
  const [activeTab, setActiveTab] = useState<ReportPreviewTab>("formatted");

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const payload = useMemo(() => {
    if (!session) return null;
    return buildScanReportPayload(session, feedbackReports);
  }, [session, feedbackReports]);

  const plainTextReport = useMemo(() => {
    if (!session) return "";
    return formatScanReportText(session, feedbackReports);
  }, [session, feedbackReports]);

  const formattedJson = useMemo(() => {
    if (!payload) return "";
    return JSON.stringify(payload, null, 2);
  }, [payload]);

  const categoryEntries = useMemo(() => {
    if (!payload) return [];
    return Object.entries(payload.scan.categoryCounts).filter(([, count]) => count > 0);
  }, [payload]);

  return (
    <AnimatePresence>
      {open && session && payload && (
        <motion.div
          key="scan-report-preview-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: shouldReduceMotion ? 0.01 : 0.2 }}
          data-testid="scan-report-preview-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="scan-report-preview-title"
          className="fixed inset-0 z-[92] flex items-center justify-center bg-[#06150F]/76 p-3 sm:p-5"
          onClick={onClose}
        >
          <motion.div
            initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 14, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.985 }}
            transition={shouldReduceMotion ? { duration: 0.01 } : ECO_SPRING}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] shadow-2xl"
          >
            {/* Header */}
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-5 py-4">
              <div className="min-w-0">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--eco-emerald-text)]">
                  {isBn
                    ? `EVO স্ক্যান রিপোর্ট · সংস্করণ ${payload.reportVersion}`
                    : `EVO Generated Scan Report · v${payload.reportVersion}`}
                </p>
                <h2
                  id="scan-report-preview-title"
                  className="font-display mt-1 truncate text-lg font-semibold tracking-tight text-[var(--eco-ink)] sm:text-xl"
                >
                  {payload.scan.imageLabel}
                </h2>
                <p className="mt-0.5 font-mono text-[11px] text-[var(--eco-ink-muted)] tabular-nums">
                  {payload.scan.scannedAtLabel} · {payload.scan.dimensions.width}×
                  {payload.scan.dimensions.height}px · {payload.scan.totalObjects}{" "}
                  {isBn ? "শনাক্ত বস্তু" : payload.scan.totalObjects === 1 ? "object" : "objects"}
                  {payload.scan.averageConfidencePct !== null
                    ? ` · ${isBn ? "গড় আত্মবিশ্বাস" : "Avg confidence"} ${payload.scan.averageConfidencePct}%`
                    : ""}
                </p>
              </div>

              <button
                type="button"
                onClick={onClose}
                data-testid="close-report-preview-btn"
                aria-label={isBn ? "রিপোর্ট প্রিভিউ বন্ধ করুন" : "Close report preview"}
                className="eco-btn inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-ink)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {/* Format tabs + direct export actions */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] px-5 py-2.5">
              <div
                role="tablist"
                aria-label={isBn ? "রিপোর্ট ফরম্যাট" : "Report format"}
                className="inline-flex rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] p-0.5"
              >
                {(
                  [
                    {
                      id: "formatted" as const,
                      label: isBn ? "সাজানো রিপোর্ট" : "Structured Report",
                      icon: Layers,
                    },
                    {
                      id: "text" as const,
                      label: isBn ? "টেক্সট (.txt)" : "Plain Text (.txt)",
                      icon: FileText,
                    },
                    {
                      id: "json" as const,
                      label: "JSON",
                      icon: FileCode2,
                    },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      data-testid={`report-tab-${tab.id}`}
                      onClick={() => setActiveTab(tab.id)}
                      className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                        active
                          ? "bg-[var(--eco-emerald)] text-white shadow-xs"
                          : "text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={onExportJson}
                  data-testid="report-modal-export-json-btn"
                  className="eco-btn inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
                >
                  {exportJsonStatus === "done" ? (
                    <Check className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                  ) : (
                    <Download className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                  )}
                  {exportJsonStatus === "done"
                    ? isBn
                      ? "JSON ডাউনলোড হয়েছে"
                      : "JSON Exported"
                    : isBn
                      ? "JSON ডাউনলোড"
                      : "Export JSON"}
                </button>

                <button
                  type="button"
                  onClick={onExportText}
                  data-testid="report-modal-export-txt-btn"
                  className="eco-btn inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
                >
                  {exportTxtStatus === "done" ? (
                    <Check className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                  ) : (
                    <FileText className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                  )}
                  {exportTxtStatus === "done"
                    ? isBn
                      ? "রিপোর্ট (.txt) ডাউনলোড হয়েছে"
                      : "Report Exported"
                    : isBn
                      ? "রিপোর্ট (.txt)"
                      : "Export Report (.txt)"}
                </button>

                <button
                  type="button"
                  onClick={onCopySummary}
                  data-testid="report-modal-copy-btn"
                  className="eco-btn inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--eco-emerald)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
                >
                  {copiedSummary ? (
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {copiedSummary
                    ? isBn
                      ? "কপি সম্পন্ন"
                      : "Copied"
                    : isBn
                      ? "রিপোর্ট কপি করুন"
                      : "Copy Report"}
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-5 py-4">
              {activeTab === "formatted" && (
                <motion.div
                  key="formatted"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: shouldReduceMotion ? 0.01 : 0.16, ease: ECO_EASE }}
                  className="space-y-4"
                >
                  {/* Summary Metrics */}
                  <div className="grid gap-3 sm:grid-cols-4">
                    <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-3">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--eco-ink-muted)]">
                        {isBn ? "শনাক্ত বস্তু" : "Detected Objects"}
                      </p>
                      <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[var(--eco-ink)]">
                        {payload.scan.totalObjects}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-3">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--eco-ink-muted)]">
                        {isBn ? "বর্জ্য শ্রেণি" : "Waste Categories"}
                      </p>
                      <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[var(--eco-ink)]">
                        {categoryEntries.length}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-3">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--eco-ink-muted)]">
                        {isBn ? "গড় আত্মবিশ্বাস" : "Reported Confidence"}
                      </p>
                      <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[var(--eco-emerald-text)]">
                        {payload.scan.averageConfidencePct !== null
                          ? `${payload.scan.averageConfidencePct}%`
                          : isBn
                            ? "উল্লেখ নেই"
                            : "Not reported"}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-3">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--eco-ink-muted)]">
                        {isBn ? "বিশ্লেষণ অবস্থা" : "Pipeline Status"}
                      </p>
                      <p className="mt-1 truncate font-mono text-xs font-semibold text-[var(--eco-ink)]">
                        {payload.scan.aiStatus}
                      </p>
                      {payload.scan.modelUsed && (
                        <p className="mt-0.5 truncate font-mono text-[10px] text-[var(--eco-ink-muted)]">
                          {payload.scan.modelUsed}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Scene Summary */}
                  {payload.scan.sceneSummary && (
                    <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-sage)]/55 p-3.5">
                      <p className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--eco-emerald-text)]">
                        <Sparkles className="h-3 w-3" aria-hidden="true" />
                        {isBn ? "দৃশ্যের সারসংক্ষেপ" : "Scene Summary"}
                      </p>
                      <p className="mt-1.5 text-sm leading-relaxed text-[var(--eco-ink)]">
                        {payload.scan.sceneSummary}
                      </p>
                    </div>
                  )}

                  {/* Category Counts */}
                  {categoryEntries.length > 0 && (
                    <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-3.5">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--eco-ink-muted)]">
                        {isBn ? "শ্রেণিভিত্তিক গণনা" : "Category Breakdown"}
                      </p>
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {categoryEntries.map(([catKey, count]) => {
                          const guide =
                            MATERIAL_DATABASE[catKey as keyof typeof MATERIAL_DATABASE];
                          return (
                            <div
                              key={catKey}
                              className="inline-flex items-center gap-2 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2.5 py-1.5 text-xs"
                            >
                              <span
                                className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
                                style={{ backgroundColor: guide?.color ?? "#059669" }}
                                aria-hidden="true"
                              />
                              <span className="font-semibold text-[var(--eco-ink)]">
                                {isBn && guide ? guide.nameBn : catKey}
                              </span>
                              <span className="font-mono font-bold tabular-nums text-[var(--eco-emerald-text)]">
                                {count}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Object-by-Object Guidance Table */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--eco-ink-muted)]">
                        {isBn
                          ? `বস্তুভিত্তিক নিষ্পত্তি রেকর্ড (${payload.objects.length})`
                          : `Object-Wise Disposal Records (${payload.objects.length})`}
                      </p>
                      <span className="font-mono text-[10px] text-[var(--eco-ink-muted)]">
                        {isBn
                          ? "সরাসরি সক্রিয় স্ক্যান থেকে তৈরি"
                          : "Generated directly from active scan data"}
                      </span>
                    </div>

                    {payload.objects.length === 0 ? (
                      <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-4 text-xs text-[var(--eco-ink-muted)]">
                        {isBn
                          ? "এই স্ক্যানে কোনো বস্তু রেকর্ড হয়নি।"
                          : "No detected objects are recorded in this scan."}
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {payload.objects.map((item) => {
                          const effectiveCategory =
                            item.userCorrectedCategory ?? item.category;
                          const guide =
                            MATERIAL_DATABASE[
                              effectiveCategory as keyof typeof MATERIAL_DATABASE
                            ];
                          const rawObj = session.objects.find(
                            (o) => o.objectId === item.objectId
                          );
                          const effectiveCatFromHelper = rawObj
                            ? getEffectiveObjectCategory(rawObj)
                            : effectiveCategory;
                          return (
                            <article
                              key={item.objectId}
                              data-testid={`report-object-${item.objectId}`}
                              className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-3.5"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="flex items-center gap-2.5">
                                  <span
                                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md font-mono text-[11px] font-bold text-white"
                                    style={{ backgroundColor: guide?.color ?? "#059669" }}
                                  >
                                    {String(item.index).padStart(2, "0")}
                                  </span>
                                  <div>
                                    <h3 className="text-sm font-semibold text-[var(--eco-ink)]">
                                      {item.label}
                                    </h3>
                                    <p className="font-mono text-[11px] text-[var(--eco-ink-muted)]">
                                      {isBn && guide ? guide.nameBn : effectiveCatFromHelper} ·{" "}
                                      {item.detectionSource}
                                      {item.confidencePct !== null
                                        ? ` · ${item.confidencePct}%`
                                        : ""}
                                      {item.canBeRecycled
                                        ? ` · ${isBn ? "রিসাইকেলযোগ্য" : "Recyclable"}`
                                        : ""}
                                    </p>
                                  </div>
                                </div>

                                {item.box2d && (
                                  <span className="font-mono text-[10px] tabular-nums text-[var(--eco-ink-muted)]">
                                    [{item.box2d.join(", ")}]
                                  </span>
                                )}
                              </div>

                              <div className="mt-2.5 grid gap-2 text-xs text-[var(--eco-ink-muted)] sm:grid-cols-2">
                                {item.conditionNotes && (
                                  <p>
                                    <strong className="text-[var(--eco-ink)]">
                                      {isBn ? "অবস্থা:" : "Condition:"}
                                    </strong>{" "}
                                    {item.conditionNotes}
                                  </p>
                                )}
                                {item.disposalInstructions && (
                                  <p>
                                    <strong className="text-[var(--eco-ink)]">
                                      {isBn ? "নিষ্পত্তি নির্দেশিকা:" : "Disposal:"}
                                    </strong>{" "}
                                    {item.disposalInstructions}
                                  </p>
                                )}
                              </div>

                              {item.preparationSteps.length > 0 && (
                                <div className="mt-2 flex flex-wrap items-start gap-x-2 gap-y-1 text-[11px] text-[var(--eco-ink-muted)]">
                                  <span className="inline-flex items-center gap-1 font-semibold text-[var(--eco-emerald-text)]">
                                    <Recycle className="h-3 w-3" aria-hidden="true" />
                                    {isBn ? "প্রস্তুতি:" : "Preparation:"}
                                  </span>
                                  <span>{item.preparationSteps.join(" · ")}</span>
                                </div>
                              )}

                              {item.hazardousWarning && (
                                <p className="mt-2 inline-flex items-start gap-1.5 rounded-lg border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] px-2.5 py-1.5 text-[11px] text-[var(--eco-warn-text)]">
                                  <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                  <span>{item.hazardousWarning}</span>
                                </p>
                              )}

                              {item.userCorrectedCategory && (
                                <p className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--eco-emerald-text)]">
                                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                  {isBn
                                    ? `ব্যবহারকারীর সংশোধিত শ্রেণি: ${item.userCorrectedCategory}`
                                    : `User-corrected category: ${item.userCorrectedCategory}`}
                                  {item.userCorrectionNote ? ` — ${item.userCorrectionNote}` : ""}
                                </p>
                              )}
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Prediction feedback records if present */}
                  {payload.predictionFeedback.length > 0 && (
                    <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-3.5">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--eco-ink-muted)]">
                        {isBn
                          ? `ব্যবহারকারীর মতামত ও সংশোধন (${payload.predictionFeedback.length})`
                          : `Logged Prediction Feedback (${payload.predictionFeedback.length})`}
                      </p>
                      <ul className="mt-2 space-y-1.5 text-xs text-[var(--eco-ink-muted)]">
                        {payload.predictionFeedback.map((fb) => (
                          <li key={fb.id} className="leading-relaxed">
                            <strong className="text-[var(--eco-ink)]">{fb.originalLabel}</strong>:{" "}
                            {fb.predictedCategory}
                            {fb.correctedCategory ? ` → ${fb.correctedCategory}` : ""}
                            {fb.note ? ` (${fb.note})` : ""}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </motion.div>
              )}

              {activeTab === "text" && (
                <pre
                  data-testid="report-preview-text-content"
                  className="overflow-x-auto whitespace-pre-wrap rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] p-4 font-mono text-xs leading-relaxed text-[var(--eco-ink)]"
                >
                  {plainTextReport}
                </pre>
              )}

              {activeTab === "json" && (
                <pre
                  data-testid="report-preview-json-content"
                  className="overflow-x-auto whitespace-pre rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] p-4 font-mono text-[11px] leading-relaxed text-[var(--eco-ink)]"
                >
                  {formattedJson}
                </pre>
              )}
            </div>

            {/* Footer note */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-5 py-2.5 text-[11px] text-[var(--eco-ink-muted)]">
              <span>
                {isBn
                  ? "এই প্রিভিউটি JSON এবং .txt ডাউনলোডে ব্যবহৃত প্রকৃত রিপোর্ট ডেটা প্রদর্শন করে।"
                  : "This preview renders the exact structured payload used for JSON download, .txt export, and clipboard sharing."}
              </span>
              <button
                type="button"
                onClick={onClose}
                className="cursor-pointer font-semibold text-[var(--eco-emerald-text)] hover:underline"
              >
                {isBn ? "বন্ধ করুন" : "Done"}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
