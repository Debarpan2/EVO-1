import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  FileJson,
  FileText,
  Layers,
  Loader2,
  RotateCcw,
} from "lucide-react";
import { MATERIAL_DATABASE, WASTE_CATEGORIES } from "../data/wasteDatabase";
import type { Language } from "../types/eco";
import {
  buildCombinedBatchReport,
  computeBatchProgress,
  formatCombinedBatchReportText,
  isBatchItemActive,
  type BatchImageItem,
} from "../utils/batchScanner";

interface CombinedBatchReportPanelProps {
  language: Language;
  items: BatchImageItem[];
  isRunning: boolean;
  onFocusImageReport: (id: string) => void;
  onRetryImage: (id: string) => void;
  onExportDownload: (filename: string, content: string, mime: string) => void;
}

export function CombinedBatchReportPanel({
  language,
  items,
  isRunning,
  onFocusImageReport,
  onRetryImage,
  onExportDownload,
}: CombinedBatchReportPanelProps) {
  const isBn = language === "bn";
  const progress = computeBatchProgress(items);
  const report = buildCombinedBatchReport(items);

  const handleExportCombinedJson = () => {
    const payload = {
      ...report,
      images: items.map((item, idx) => ({
        index: idx + 1,
        id: item.id,
        label: item.label,
        status: item.status,
        error: item.error ?? null,
        totalObjects: item.session?.totalObjects ?? 0,
        categoryCounts: item.session?.categoryCounts ?? null,
        sceneSummary: item.session?.sceneSummary ?? null,
        objects: (item.session?.objects ?? []).map((obj) => ({
          objectId: obj.objectId,
          label: obj.analysis?.refinedTitle || obj.displayLabel,
          category: obj.category ?? obj.detectedClass,
          confidence: obj.confidence,
          box2d: obj.box2d,
          disposalInstructions: obj.analysis?.disposalInstructions ?? "",
        })),
      })),
    };
    onExportDownload(
      `evo-batch-report-${Date.now()}.json`,
      JSON.stringify(payload, null, 2),
      "application/json"
    );
  };

  const handleExportCombinedTxt = () => {
    const text = formatCombinedBatchReportText(report);
    onExportDownload(
      `evo-batch-report-${Date.now()}.txt`,
      text,
      "text/plain;charset=utf-8"
    );
  };

  return (
    <div className="space-y-4">
      {/* Live Overall Batch Progress Bar */}
      <section
        aria-label="Batch scanning progress"
        data-testid="batch-progress-panel"
        data-tour="batch-progress-bar"
        className="rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {progress.isRunning || isRunning ? (
              <Loader2
                className="h-4 w-4 animate-spin text-[var(--eco-emerald-text)]"
                aria-hidden="true"
              />
            ) : progress.completed === progress.total && progress.total > 0 ? (
              <CheckCircle2
                className="h-4 w-4 text-[var(--eco-emerald-text)]"
                aria-hidden="true"
              />
            ) : (
              <Clock className="h-4 w-4 text-[var(--eco-ink-muted)]" aria-hidden="true" />
            )}
            <h2 className="text-sm font-semibold text-[var(--eco-ink)]">
              {isBn
                ? `ব্যাচ অগ্রগতি: ${progress.completed}/${progress.total} সম্পন্ন`
                : `Batch progress: ${progress.completed}/${progress.total} completed`}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-[var(--eco-ink-muted)]">
            {progress.scanning > 0 && (
              <span className="font-semibold text-[var(--eco-emerald-text)]">
                {progress.scanning} {progress.retrying > 0 ? (isBn ? "পুনরায় চলছে" : "retrying") : (isBn ? "প্রক্রিয়াধীন" : "processing")}
              </span>
            )}
            {progress.waiting > 0 && (
              <span>
                {progress.waiting} {isBn ? "অপেক্ষমান" : "waiting"}
              </span>
            )}
            {progress.partial > 0 && (
              <span className="font-semibold text-[var(--eco-warn-text)]">
                {progress.partial} {isBn ? "আংশিক" : "partial"}
              </span>
            )}
            {progress.failed > 0 && (
              <span className="font-semibold text-[var(--eco-danger-text)]">
                {progress.failed} {isBn ? "ব্যর্থ" : "failed"}
              </span>
            )}
            <span className="font-semibold text-[var(--eco-ink)]">
              {progress.percentComplete}%
            </span>
          </div>
        </div>

        {/* Deterministic Progress Bar */}
        <div
          role="progressbar"
          aria-valuenow={progress.percentComplete}
          aria-valuemin={0}
          aria-valuemax={100}
          className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[var(--eco-surface-alt)]"
        >
          <div
            className="h-full rounded-full bg-[var(--eco-emerald)] transition-all duration-300"
            style={{ width: `${progress.percentComplete}%` }}
          />
        </div>

        {/* Per-Image Status Strip */}
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-6">
          {items.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onFocusImageReport(item.id)}
              className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1.5 text-left text-[11px] transition-colors ${
                item.status === "failed"
                  ? "border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] text-[var(--eco-danger-text)]"
                  : item.status === "partial"
                    ? "border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] text-[var(--eco-warn-text)]"
                    : item.status === "completed"
                      ? "border-[var(--eco-emerald-text)]/35 bg-[var(--eco-sage)]/55 text-[var(--eco-ink)]"
                      : isBatchItemActive(item.status)
                        ? "border-[var(--eco-emerald)] bg-[var(--eco-surface-alt)] text-[var(--eco-emerald-text)]"
                        : "border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] text-[var(--eco-ink-muted)]"
              }`}
            >
              {isBatchItemActive(item.status) ? (
                <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
              ) : item.status === "completed" ? (
                <CheckCircle2
                  className="h-3 w-3 shrink-0 text-[var(--eco-emerald-text)]"
                  aria-hidden="true"
                />
              ) : item.status === "failed" || item.status === "partial" ? (
                <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
              ) : (
                <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
              )}
              <span className="truncate font-medium">
                #{idx + 1} {item.label}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Combined Batch Summary Report */}
      <section
        aria-label="Combined Batch Summary Report"
        data-testid="combined-batch-report"
        data-tour="batch-combined-report"
        className="rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--eco-border-subtle)] pb-3.5">
          <div>
            <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--eco-emerald-text)]">
              {isBn ? "সমন্বিত ব্যাচ সারসংক্ষেপ" : "Combined Batch Summary Report"}
            </p>
            <h2 className="mt-0.5 text-base font-semibold text-[var(--eco-ink-deep)]">
              {isBn
                ? `${report.totalImagesSubmitted}টি ছবির একত্রিত ফলাফল`
                : `Aggregated Waste Analysis (${report.totalImagesSubmitted} Images)`}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={report.successfulScans === 0}
              onClick={handleExportCombinedJson}
              data-testid="export-combined-json-btn"
              className="eco-btn inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-2.5 py-1 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isBn ? "JSON এক্সপোর্ট" : "Export JSON"}</span>
            </button>
            <button
              type="button"
              disabled={report.successfulScans === 0}
              onClick={handleExportCombinedTxt}
              data-testid="export-combined-txt-btn"
              className="eco-btn inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-2.5 py-1 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isBn ? "রিপোর্ট (.txt)" : "Export (.txt)"}</span>
              <Download className="h-3 w-3 opacity-70" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Summary KPI Grid */}
        <div className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-3 py-2.5">
            <p className="text-[11px] font-medium text-[var(--eco-ink-muted)]">
              {isBn ? "মোট জমা ছবি" : "Images Submitted"}
            </p>
            <p
              data-testid="combined-images-submitted"
              className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-[var(--eco-ink-deep)]"
            >
              {report.totalImagesSubmitted}
            </p>
          </div>

          <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-3 py-2.5">
            <p className="text-[11px] font-medium text-[var(--eco-ink-muted)]">
              {isBn ? "সফল স্ক্যান" : "Successful Scans"}
            </p>
            <p
              data-testid="combined-successful-scans"
              className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-[var(--eco-emerald-text)]"
            >
              {report.successfulScans}
            </p>
          </div>

          <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-3 py-2.5">
            <p className="text-[11px] font-medium text-[var(--eco-ink-muted)]">
              {report.partialScans > 0
                ? isBn
                  ? "অসম্পূর্ণ / ব্যর্থ"
                  : "Incomplete / Failed"
                : isBn
                  ? "ব্যর্থ স্ক্যান"
                  : "Failed Scans"}
            </p>
            <p
              data-testid="combined-failed-scans"
              className={`mt-0.5 font-mono text-xl font-semibold tabular-nums ${
                report.failedScans > 0
                  ? "text-[var(--eco-danger-text)]"
                  : report.partialScans > 0
                    ? "text-[var(--eco-warn-text)]"
                    : "text-[var(--eco-ink-deep)]"
              }`}
            >
              {report.failedScans + report.partialScans}
              {report.partialScans > 0 && (
                <span className="ml-1.5 text-[10px] font-normal text-[var(--eco-warn-text)]">
                  ({report.partialScans} partial)
                </span>
              )}
            </p>
          </div>

          <div className="rounded-lg border border-[var(--eco-emerald-text)]/35 bg-[var(--eco-sage)]/55 px-3 py-2.5">
            <p className="text-[11px] font-medium text-[var(--eco-emerald-text)]">
              {isBn ? "মোট শনাক্ত বস্তু" : "Total Detected Objects"}
            </p>
            <p
              data-testid="combined-total-objects"
              className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-[var(--eco-ink-deep)]"
            >
              {report.totalDetectedObjects}
            </p>
          </div>
        </div>

        {/* Dynamic Overall Summary Text */}
        <p
          data-testid="combined-summary-text"
          className="mt-3 rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--eco-ink)]"
        >
          {report.overallSummaryText}
        </p>

        {/* Combined 8-Category Distribution */}
        <div className="mt-4">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[var(--eco-ink)]">
            <Layers className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
            <span>
              {isBn
                ? "৮টি বর্জ্য শ্রেণির সমন্বিত বণ্টন"
                : "Combined 8-Category Distribution"}
            </span>
          </div>

          <div
            data-testid="combined-category-grid"
            className="grid grid-cols-2 gap-2 sm:grid-cols-4"
          >
            {WASTE_CATEGORIES.map((cat) => {
              const guide = MATERIAL_DATABASE[cat];
              const count = report.categoryCounts[cat];
              const pct = report.categoryPercentages[cat];
              return (
                <div
                  key={cat}
                  data-testid={`combined-cat-${cat}`}
                  className={`rounded-lg border p-2.5 ${
                    count > 0
                      ? "border-[var(--eco-border-strong)] bg-[var(--eco-surface-alt)]"
                      : "border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] opacity-75"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--eco-ink)]">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
                        style={{ backgroundColor: guide.color }}
                        aria-hidden="true"
                      />
                      <span className="truncate">{isBn ? guide.nameBn : guide.name}</span>
                    </span>
                    <span className="font-mono text-xs font-semibold tabular-nums text-[var(--eco-ink-deep)]">
                      {count}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--eco-surface)]">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: guide.color,
                      }}
                    />
                  </div>
                  <p className="mt-1 text-right font-mono text-[10px] tabular-nums text-[var(--eco-ink-muted)]">
                    {pct}%
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Per-Image Breakdown */}
        <div className="mt-4 border-t border-[var(--eco-border-subtle)] pt-3.5">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[var(--eco-ink)]">
              {isBn ? "প্রতিটি ছবির বস্তু ও শ্রেণি সারসংক্ষেপ" : "Per-Image Breakdown"}
            </p>
            <span className="font-mono text-[10px] text-[var(--eco-ink-muted)]">
              {isBn
                ? "বিস্তারিত দেখতে যেকোনো ছবিতে ক্লিক করুন"
                : "Select any image to inspect detections & boxes"}
            </span>
          </div>
          <div className="space-y-2">
            {report.perImageCounts.map((entry) => {
              const sourceItem = items.find((it) => it.id === entry.id);
              const counts = sourceItem?.session?.categoryCounts;
              const categoryBreakdown = counts
                ? WASTE_CATEGORIES.map((cat) => ({
                    cat,
                    count: counts[cat] ?? 0,
                  }))
                    .filter((c) => c.count > 0)
                    .sort((a, b) => b.count - a.count)
                : [];

              return (
                <div
                  key={entry.id}
                  data-testid={`combined-image-row-${entry.index}`}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-3 py-2.5 text-xs transition-colors hover:border-[var(--eco-border-strong)]"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    {sourceItem?.previewUrl && (
                      <div className="relative h-11 w-14 shrink-0 overflow-hidden rounded-lg border border-[var(--eco-border)] bg-[#0A1D15]">
                        <img
                          src={sourceItem.previewUrl}
                          alt={entry.label}
                          className="h-full w-full object-cover"
                        />
                        <span className="absolute left-1 top-1 rounded bg-black/75 px-1 py-0.5 font-mono text-[9px] font-semibold leading-none text-white">
                          #{entry.index}
                        </span>
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {!sourceItem?.previewUrl && (
                          <span className="font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                            #{entry.index}
                          </span>
                        )}
                        <span className="truncate font-semibold text-[var(--eco-ink-deep)]">
                          {entry.label}
                        </span>
                      </div>

                      {entry.status === "completed" && categoryBreakdown.length > 0 && (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          {categoryBreakdown.map(({ cat, count }) => {
                            const guide = MATERIAL_DATABASE[cat];
                            return (
                              <span
                                key={cat}
                                className="inline-flex items-center gap-1 rounded border border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--eco-ink)]"
                              >
                                <span
                                  className="h-2 w-2 shrink-0 rounded-[2px]"
                                  style={{ backgroundColor: guide.color }}
                                  aria-hidden="true"
                                />
                                <span>{isBn ? guide.nameBn : guide.name}</span>
                                <span className="font-mono font-semibold tabular-nums text-[var(--eco-ink-deep)]">
                                  {count}
                                </span>
                              </span>
                            );
                          })}
                        </div>
                      )}

                      {entry.status === "completed" && categoryBreakdown.length === 0 && (
                        <p className="mt-0.5 text-[11px] text-[var(--eco-ink-muted)]">
                          {isBn ? "কোনো বর্জ্য বস্তু শনাক্ত হয়নি" : "No foreground waste items detected"}
                        </p>
                      )}

                      {entry.status === "partial" && (
                        <p className="mt-0.5 truncate text-[11px] text-[var(--eco-warn-text)]">
                          {isBn ? "আংশিক সম্পন্ন" : "Partially completed"}
                          {entry.provisionalCount > 0
                            ? ` (${entry.provisionalCount} unclassified)`
                            : ""}
                          {sourceItem?.error ? ` — ${sourceItem.error}` : ""}
                        </p>
                      )}

                      {entry.status === "failed" && sourceItem?.error && (
                        <p className="mt-0.5 truncate text-[11px] text-[var(--eco-danger-text)]">
                          {sourceItem.error}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {entry.status === "completed" ? (
                      <>
                        <span className="rounded-md bg-[var(--eco-surface)] px-2 py-1 font-mono text-[11px] font-semibold tabular-nums text-[var(--eco-ink-deep)]">
                          {entry.objectCount}{" "}
                          {isBn
                            ? "টি বস্তু"
                            : entry.objectCount === 1
                              ? "object"
                              : "objects"}
                        </span>
                        <button
                          type="button"
                          onClick={() => onFocusImageReport(entry.id)}
                          className="eco-btn cursor-pointer rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--eco-emerald-text)] hover:border-[var(--eco-emerald-text)] hover:bg-[var(--eco-sage)]/45"
                        >
                          {isBn ? "রিপোর্ট দেখুন" : "View Report"}
                        </button>
                      </>
                    ) : entry.status === "partial" ? (
                      <>
                        <button
                          type="button"
                          onClick={() => onFocusImageReport(entry.id)}
                          className="eco-btn cursor-pointer rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--eco-ink)] hover:border-[var(--eco-warn-border)]"
                        >
                          {isBn ? "বক্স দেখুন" : "Inspect"}
                        </button>
                        <button
                          type="button"
                          disabled={isRunning}
                          onClick={() => onRetryImage(entry.id)}
                          data-testid={`combined-retry-${entry.index}`}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--eco-warn-text)] disabled:opacity-50"
                        >
                          <RotateCcw className="h-3 w-3" aria-hidden="true" />
                          {isBn ? "আবার স্ক্যান" : "Retry Scan"}
                        </button>
                      </>
                    ) : entry.status === "failed" ? (
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => onRetryImage(entry.id)}
                        data-testid={`combined-retry-${entry.index}`}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--eco-danger-text)] disabled:opacity-50"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        {isBn ? "আবার স্ক্যান" : "Retry Scan"}
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-md bg-[var(--eco-surface)] px-2 py-1 text-[11px] capitalize text-[var(--eco-ink-muted)]">
                        {isBatchItemActive(entry.status) && (
                          <Loader2 className="h-3 w-3 animate-spin text-[var(--eco-emerald-text)]" aria-hidden="true" />
                        )}
                        {entry.status === "scanning"
                          ? isBn
                            ? "প্রক্রিয়াধীন"
                            : "Processing"
                          : entry.status === "retrying"
                            ? isBn
                              ? "পুনরায় চেষ্টা"
                              : "Retrying"
                            : entry.status}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
