import { useRef } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ImagePlus,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import type { Language } from "../types/eco";
import {
  MAX_BATCH_IMAGES,
  isBatchItemActive,
  isBatchItemRetryable,
  type BatchImageItem,
} from "../utils/batchScanner";

interface BatchUploadPanelProps {
  language: Language;
  items: BatchImageItem[];
  isRunning: boolean;
  validationMessage: string | null;
  onDismissValidation: () => void;
  onAddMoreClick: () => void;
  onRemoveItem: (id: string) => void;
  onReplaceItem: (id: string, file: File) => void;
  onRetryItem: (id: string) => void;
  onClearAll: () => void;
}

export function BatchUploadPanel({
  language,
  items,
  isRunning,
  validationMessage,
  onDismissValidation,
  onAddMoreClick,
  onRemoveItem,
  onReplaceItem,
  onRetryItem,
  onClearAll,
}: BatchUploadPanelProps) {
  const isBn = language === "bn";
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const replaceTargetIdRef = useRef<string | null>(null);

  const triggerReplaceFor = (id: string) => {
    replaceTargetIdRef.current = id;
    if (replaceInputRef.current) {
      replaceInputRef.current.value = "";
      replaceInputRef.current.click();
    }
  };

  const canAddMore = items.length < MAX_BATCH_IMAGES && !isRunning;

  return (
    <div
      data-testid="batch-upload-panel"
      data-tour="batch-counter-preview"
      className="mt-3 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] p-3"
    >
      {/* Hidden per-slot replace file picker */}
      <input
        ref={replaceInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        aria-label={isBn ? "ব্যাচ ছবি বদলান" : "Replace batch image"}
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          const targetId = replaceTargetIdRef.current;
          if (file && targetId) {
            onReplaceItem(targetId, file);
          }
          replaceTargetIdRef.current = null;
          e.target.value = "";
        }}
      />

      {/* Counter Header + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[var(--eco-border-subtle)]">
        <div className="flex items-center gap-2">
          <span
            data-testid="batch-image-counter"
            className="inline-flex items-center rounded-md bg-[var(--eco-sage)] px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--eco-emerald-text)]"
          >
            {isBn
              ? `${items.length}/${MAX_BATCH_IMAGES}টি ছবি নির্বাচিত`
              : `${items.length}/${MAX_BATCH_IMAGES} images selected`}
          </span>
          <span className="text-[11px] text-[var(--eco-ink-muted)]">
            {isBn ? `প্রতি ব্যাচে সর্বোচ্চ ${MAX_BATCH_IMAGES}টি` : `Up to ${MAX_BATCH_IMAGES} per batch`}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {canAddMore && (
            <button
              type="button"
              onClick={onAddMoreClick}
              data-testid="batch-add-more-btn"
              className="eco-btn inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2 py-1 text-[11px] font-semibold text-[var(--eco-emerald-text)] hover:border-[var(--eco-emerald-text)]"
            >
              <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isBn ? "আরও যোগ করুন" : "Add More"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClearAll}
            data-testid="batch-clear-all-btn"
            className="eco-btn inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2 py-1 text-[11px] font-medium text-[var(--eco-ink-muted)] hover:border-[var(--eco-danger-border)] hover:text-[var(--eco-danger-text)]"
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
            <span>{isBn ? "সব মুছুন" : "Clear All"}</span>
          </button>
        </div>
      </div>

      {/* Explicit Batch Limit / Validation Feedback */}
      {validationMessage && (
        <div
          role="alert"
          data-testid="batch-validation-alert"
          className="mt-2.5 flex items-start justify-between gap-2 rounded-lg border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] px-2.5 py-2 text-[11px] text-[var(--eco-warn-text)]"
        >
          <div className="flex items-start gap-1.5">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{validationMessage}</span>
          </div>
          <button
            type="button"
            aria-label="Dismiss validation notice"
            onClick={onDismissValidation}
            className="shrink-0 cursor-pointer rounded p-0.5 hover:opacity-75"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Selected Image Preview List */}
      <ul
        data-testid="batch-preview-list"
        className="mt-2.5 space-y-2"
      >
        {items.map((item, idx) => {
          const objectCount = item.session?.totalObjects ?? 0;
          const isActive = isBatchItemActive(item.status);
          const isRetrying = item.status === "retrying";
          const isCompleted = item.status === "completed";
          const isPartial = item.status === "partial";
          const isFailed = item.status === "failed";
          const canRetry = isBatchItemRetryable(item.status);

          return (
            <li
              key={item.id}
              data-testid={`batch-item-${idx + 1}`}
              data-batch-status={item.status}
              className={`rounded-lg border bg-[var(--eco-surface)] p-2 transition-colors ${
                isFailed
                  ? "border-[var(--eco-danger-border)]"
                  : isPartial
                    ? "border-[var(--eco-warn-border)]"
                    : isCompleted
                      ? "border-[var(--eco-emerald-text)]/40"
                      : isActive
                        ? "border-[var(--eco-emerald)]"
                        : "border-[var(--eco-border-subtle)]"
              }`}
            >
              <div className="flex items-center gap-2.5">
                {/* Thumbnail */}
                <div className="relative h-12 w-14 shrink-0 overflow-hidden rounded-md border border-[var(--eco-border-subtle)] bg-[#0A1D15]">
                  <img
                    src={item.previewUrl}
                    alt={item.label}
                    className="h-full w-full object-cover"
                  />
                  <span className="absolute left-1 top-1 rounded bg-[#0C231A]/85 px-1 font-mono text-[9px] font-semibold text-white">
                    #{idx + 1}
                  </span>
                </div>

                {/* Filename + Live Status */}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-[var(--eco-ink)]">
                    {item.label}
                  </p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                    {item.status === "waiting" && (
                      <span className="inline-flex items-center gap-1 font-medium text-[var(--eco-ink-muted)]">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        {isBn ? "অপেক্ষমান" : "Waiting"}
                      </span>
                    )}
                    {isActive && (
                      <span className="inline-flex items-center gap-1 font-semibold text-[var(--eco-emerald-text)]">
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        {isRetrying
                          ? item.stageLabel || (isBn ? "পুনরায় চেষ্টা চলছে…" : "Retrying…")
                          : item.stageLabel || (isBn ? "প্রক্রিয়াধীন…" : "Processing…")}
                      </span>
                    )}
                    {isCompleted && (
                      <span className="inline-flex items-center gap-1 font-semibold text-[var(--eco-emerald-text)]">
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        {isBn
                          ? `সম্পন্ন · ${objectCount}টি বস্তু`
                          : `Completed · ${objectCount} ${
                              objectCount === 1 ? "object" : "objects"
                            }`}
                      </span>
                    )}
                    {isPartial && (
                      <span
                        title={item.error || "Partially completed"}
                        className="inline-flex items-center gap-1 font-semibold text-[var(--eco-warn-text)]"
                      >
                        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{isBn ? "আংশিক সম্পন্ন" : "Partially completed"}</span>
                      </span>
                    )}
                    {isFailed && (
                      <span
                        title={item.error || "Scan failed"}
                        className="inline-flex items-center gap-1 font-semibold text-[var(--eco-danger-text)]"
                      >
                        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{isBn ? "ব্যর্থ হয়েছে" : "Failed"}</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Replace & Remove controls */}
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={isActive}
                    onClick={() => triggerReplaceFor(item.id)}
                    data-testid={`batch-replace-${idx + 1}`}
                    title={isBn ? "এই ছবি বদলান" : "Replace this image"}
                    className="eco-btn inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={isActive}
                    onClick={() => onRemoveItem(item.id)}
                    data-testid={`batch-remove-${idx + 1}`}
                    aria-label={`Remove ${item.label}`}
                    title={isBn ? "এই ছবি সরান" : "Remove this image"}
                    className="eco-btn inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-ink-muted)] hover:border-[var(--eco-danger-border)] hover:text-[var(--eco-danger-text)] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {(isFailed || isPartial) && (
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--eco-border-subtle)] pt-1.5">
                  {item.error && (
                    <p
                      data-testid={`batch-item-error-${idx + 1}`}
                      className={`min-w-0 flex-1 text-[10.5px] leading-snug ${
                        isFailed
                          ? "text-[var(--eco-danger-text)]"
                          : "text-[var(--eco-warn-text)]"
                      }`}
                    >
                      {item.error}
                    </p>
                  )}
                  {canRetry && (
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() => onRetryItem(item.id)}
                      data-testid={`batch-retry-${idx + 1}`}
                      title={isBn ? "শুধু এই ছবি আবার স্ক্যান করুন" : "Retry only this image"}
                      className={`eco-btn inline-flex min-h-[26px] shrink-0 cursor-pointer items-center gap-1 rounded border px-2 py-0.5 text-[10.5px] font-semibold hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${
                        isPartial
                          ? "border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] text-[var(--eco-warn-text)]"
                          : "border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] text-[var(--eco-danger-text)]"
                      }`}
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      <span>{isBn ? "আবার স্ক্যান" : "Retry Scan"}</span>
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
