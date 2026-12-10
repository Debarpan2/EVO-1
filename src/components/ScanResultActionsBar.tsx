import {
  AlertCircle,
  Bookmark,
  BookmarkCheck,
  Check,
  Copy,
  Download,
  Eye,
  FileText,
  Flag,
  Loader2,
  RefreshCw,
} from "lucide-react";
import type { Language } from "../types/eco";

export type ActionButtonStatus = "idle" | "busy" | "done" | "error";

interface ScanResultActionsBarProps {
  language?: Language;
  hasSession: boolean;
  isSaved: boolean;
  isBusy: boolean;
  feedbackCount: number;
  copiedSummary: boolean;
  saveStatus?: ActionButtonStatus;
  exportJsonStatus?: ActionButtonStatus;
  exportTxtStatus?: ActionButtonStatus;
  copyStatus?: ActionButtonStatus;
  onScanAnother: () => void;
  onSaveScanResults: () => void;
  onOpenReportPreview?: () => void;
  onExportJson: () => void;
  onExportText: () => void;
  onCopySummary: () => void;
  onOpenFeedbackModal: () => void;
}

export function ScanResultActionsBar({
  language = "en",
  hasSession,
  isSaved,
  isBusy,
  feedbackCount,
  copiedSummary,
  saveStatus = "idle",
  exportJsonStatus = "idle",
  exportTxtStatus = "idle",
  copyStatus = "idle",
  onScanAnother,
  onSaveScanResults,
  onOpenReportPreview,
  onExportJson,
  onExportText,
  onCopySummary,
  onOpenFeedbackModal,
}: ScanResultActionsBarProps) {
  const isBn = language === "bn";
  const isSaving = saveStatus === "busy";
  const isSaveError = saveStatus === "error";
  const isExportingJson = exportJsonStatus === "busy";
  const isJsonError = exportJsonStatus === "error";
  const isExportingTxt = exportTxtStatus === "busy";
  const isTxtError = exportTxtStatus === "error";
  const isCopying = copyStatus === "busy";
  const isCopyError = copyStatus === "error";
  const isCopied = copiedSummary || copyStatus === "done";

  return (
    <div
      data-testid="scan-result-actions-bar"
      data-tour="scan-result-actions"
      className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3.5 py-2.5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onScanAnother}
          data-testid="action-scan-another-btn"
          className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          {isBn ? "আরেকটি ছবি স্ক্যান করুন" : "Scan Another Image"}
        </button>

        <button
          type="button"
          onClick={onSaveScanResults}
          disabled={!hasSession || isBusy || isSaving}
          aria-busy={isSaving}
          data-testid="action-save-scan-btn"
          className={`eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
            isSaveError
              ? "border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] text-[var(--eco-danger-text)]"
              : isSaved
                ? "border-[var(--eco-emerald-text)]/40 bg-[var(--eco-sage)] text-[var(--eco-emerald-text)] hover:border-[var(--eco-emerald-text)]"
                : "border-[var(--eco-emerald)] bg-[var(--eco-emerald)] text-white hover:bg-[var(--eco-emerald-hover)]"
          }`}
        >
          {isSaving ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              {isBn ? "সংরক্ষণ হচ্ছে…" : "Saving…"}
            </>
          ) : isSaveError ? (
            <>
              <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
              {isBn ? "সংরক্ষণ ব্যর্থ · পুনরায় চেষ্টা" : "Save Failed · Retry"}
            </>
          ) : isSaved ? (
            <>
              <BookmarkCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {isBn ? "হিস্ট্রিতে সংরক্ষিত" : "Saved to History"}
            </>
          ) : (
            <>
              <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
              {isBn ? "স্ক্যান সংরক্ষণ করুন" : "Save Scan Results"}
            </>
          )}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {onOpenReportPreview && (
          <button
            type="button"
            onClick={onOpenReportPreview}
            disabled={!hasSession || isBusy}
            data-testid="action-preview-report-btn"
            className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-emerald-text)]/40 bg-[var(--eco-sage)] px-3 py-1.5 text-xs font-semibold text-[var(--eco-emerald-text)] hover:border-[var(--eco-emerald-text)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            {isBn ? "রিপোর্ট প্রিভিউ" : "Preview Report"}
          </button>
        )}

        <button
          type="button"
          onClick={onExportJson}
          disabled={!hasSession || isBusy || isExportingJson}
          aria-busy={isExportingJson}
          data-testid="action-export-json-btn"
          className={`eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50 ${
            isJsonError
              ? "border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] text-[var(--eco-danger-text)]"
              : "border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
          }`}
        >
          {isExportingJson ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--eco-emerald-text)]" aria-hidden="true" />
          ) : isJsonError ? (
            <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
          ) : exportJsonStatus === "done" ? (
            <Check className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
          ) : (
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {isJsonError
            ? isBn
              ? "JSON ব্যর্থ · পুনরায়"
              : "JSON Failed · Retry"
            : exportJsonStatus === "done"
              ? isBn
                ? "এক্সপোর্ট সম্পন্ন"
                : "JSON Exported"
              : isBn
                ? "JSON এক্সপোর্ট"
                : "Export JSON"}
        </button>

        <button
          type="button"
          onClick={onExportText}
          disabled={!hasSession || isBusy || isExportingTxt}
          aria-busy={isExportingTxt}
          data-testid="action-export-txt-btn"
          className={`eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50 ${
            isTxtError
              ? "border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] text-[var(--eco-danger-text)]"
              : "border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
          }`}
        >
          {isExportingTxt ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--eco-emerald-text)]" aria-hidden="true" />
          ) : isTxtError ? (
            <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
          ) : exportTxtStatus === "done" ? (
            <Check className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
          ) : (
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {isTxtError
            ? isBn
              ? "রিপোর্ট ব্যর্থ · পুনরায়"
              : "Export Failed · Retry"
            : exportTxtStatus === "done"
              ? isBn
                ? "রিপোর্ট সংরক্ষিত"
                : "Report Saved"
              : isBn
                ? "রিপোর্ট (.txt)"
                : "Export Report (.txt)"}
        </button>

        <button
          type="button"
          onClick={onCopySummary}
          disabled={!hasSession || isBusy || isCopying}
          aria-busy={isCopying}
          data-testid="action-copy-report-btn"
          className={`eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50 ${
            isCopyError
              ? "border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] text-[var(--eco-danger-text)]"
              : "border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
          }`}
        >
          {isCopying ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--eco-emerald-text)]" aria-hidden="true" />
              {isBn ? "কপি হচ্ছে…" : "Copying…"}
            </>
          ) : isCopyError ? (
            <>
              <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
              {isBn ? "কপি ব্যর্থ · পুনরায়" : "Copy Failed · Retry"}
            </>
          ) : isCopied ? (
            <>
              <Check className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
              {isBn ? "কপি হয়েছে" : "Copied"}
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              {isBn ? "রিপোর্ট কপি" : "Copy Report"}
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onOpenFeedbackModal}
          disabled={!hasSession || isBusy}
          data-testid="action-report-prediction-btn"
          className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] px-2.5 py-1.5 text-xs font-semibold text-[var(--eco-warn-text)] hover:bg-[var(--eco-warn-alt-bg)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Flag className="h-3.5 w-3.5" aria-hidden="true" />
          {isBn ? "ভুল ফলাফল জানান" : "Report Incorrect Prediction"}
          {feedbackCount > 0 && (
            <span className="ml-0.5 rounded bg-[var(--eco-surface)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--eco-ink)]">
              {feedbackCount}
            </span>
          )}
        </button>
      </div>
    </div>
  );
}
