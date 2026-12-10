import { AlertCircle, AlertTriangle, ChevronDown, RefreshCw, X } from "lucide-react";
import type { Language } from "../types/eco";
import type { StructuredErrorInfo } from "../utils/scannerPipelineState";

interface StructuredErrorCardProps {
  error: StructuredErrorInfo;
  language?: Language;
  testId?: string;
  retryTestId?: string;
  isRetrying?: boolean;
  retryLabel?: string;
  secondaryLabel?: string;
  onRetry?: () => void;
  onSecondaryAction?: () => void;
  onDismiss?: () => void;
  className?: string;
}

export function StructuredErrorCard({
  error,
  language = "en",
  testId = "structured-error-card",
  retryTestId,
  isRetrying = false,
  retryLabel,
  secondaryLabel,
  onRetry,
  onSecondaryAction,
  onDismiss,
  className = "",
}: StructuredErrorCardProps) {
  const isBn = language === "bn";
  const isDanger = error.severity === "error";

  const containerClasses = isDanger
    ? "border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] text-[var(--eco-danger-text)]"
    : "border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] text-[var(--eco-warn-text)]";

  const buttonBorderClasses = isDanger
    ? "border-[var(--eco-danger-border)] text-[var(--eco-danger-text)] hover:bg-[var(--eco-danger-hover)]"
    : "border-[var(--eco-warn-border)] text-[var(--eco-warn-text)] hover:bg-[var(--eco-warn-alt-bg)]";

  return (
    <div
      role="alert"
      data-testid={testId}
      data-error-code={error.code}
      className={`rounded-xl border p-3.5 text-xs ${containerClasses} ${className}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          {isDanger ? (
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--eco-danger-icon)]"
              aria-hidden="true"
            />
          ) : (
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--eco-warn-accent)]"
              aria-hidden="true"
            />
          )}
          <div className="min-w-0 space-y-1.5 leading-relaxed">
            <p className="text-[13px] font-semibold leading-snug">
              {error.whatHappened}
            </p>
            <p className="opacity-95">
              <strong className="font-semibold">
                {isBn ? "কেন হয়েছে:" : "Why:"}
              </strong>{" "}
              {error.why}
            </p>
            <p className="opacity-95">
              <strong className="font-semibold">
                {isBn ? "করণীয়:" : "What to do next:"}
              </strong>{" "}
              {error.whatToDoNext}
            </p>
          </div>
        </div>

        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label={isBn ? "ত্রুটি বার্তা বন্ধ করুন" : "Dismiss error"}
            className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg opacity-80 hover:bg-black/10 hover:opacity-100 sm:h-7 sm:w-7"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {(onRetry || onSecondaryAction || error.technicalDetail) && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-current/15 pt-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                disabled={isRetrying}
                data-testid={retryTestId || `${testId}-retry-btn`}
                className={`eco-btn inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border bg-[var(--eco-surface)] px-3 py-1 text-[11px] font-semibold disabled:opacity-55 sm:min-h-[30px] ${buttonBorderClasses}`}
              >
                <RefreshCw
                  className={`h-3 w-3 ${isRetrying ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>
                  {retryLabel || (isBn ? "পুনরায় চেষ্টা করুন" : "Retry")}
                </span>
              </button>
            )}
            {onSecondaryAction && secondaryLabel && (
              <button
                type="button"
                onClick={onSecondaryAction}
                data-testid={`${testId}-secondary-btn`}
                className={`eco-btn inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border bg-[var(--eco-surface)] px-3 py-1 text-[11px] font-semibold sm:min-h-[30px] ${buttonBorderClasses}`}
              >
                {secondaryLabel}
              </button>
            )}
          </div>

          {error.technicalDetail && (
            <details className="group text-[11px] opacity-85">
              <summary className="inline-flex cursor-pointer list-none items-center gap-1 font-mono text-[10.5px] font-medium hover:underline">
                <span>{isBn ? "প্রযুক্তিগত বিবরণ" : "Technical diagnostics"}</span>
                <ChevronDown className="h-3 w-3 transition-transform group-open:rotate-180" aria-hidden="true" />
              </summary>
              <p className="mt-1.5 max-w-md break-words rounded-md bg-[var(--eco-surface)]/80 px-2.5 py-1.5 font-mono text-[10px] text-[var(--eco-ink)]">
                [{error.code}] {error.technicalDetail}
              </p>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
