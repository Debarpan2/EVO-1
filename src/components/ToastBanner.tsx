import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { ECO_SPRING } from "../utils/motionPresets";
import type { ToastNotification } from "../utils/notifications";

export type { ToastNotification, ToastInput, ToastType } from "../utils/notifications";

interface ToastBannerProps {
  toasts: ToastNotification[];
  onDismiss: (id: number) => void;
  onPauseChange?: (id: number, paused: boolean) => void;
}

export function ToastBanner({
  toasts,
  onDismiss,
  onPauseChange,
}: ToastBannerProps) {
  return (
    <div
      className="pointer-events-none fixed top-16 right-4 left-4 z-[55] flex flex-col items-end gap-2.5 sm:left-auto lg:top-[4.25rem] lg:right-6"
      aria-live="polite"
      aria-atomic="false"
    >
      <AnimatePresence initial={false} mode="popLayout">
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            layout
            role={toast.type === "error" || toast.type === "warning" ? "alert" : "status"}
            data-testid="ecosort-toast"
            data-toast-type={toast.type}
            initial={{ opacity: 0, y: -12, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, x: 22, scale: 0.94 }}
            transition={ECO_SPRING}
            onMouseEnter={() => onPauseChange?.(toast.id, true)}
            onMouseLeave={() => onPauseChange?.(toast.id, false)}
            onFocusCapture={() => onPauseChange?.(toast.id, true)}
            onBlurCapture={() => onPauseChange?.(toast.id, false)}
            className={`group pointer-events-auto relative w-full max-w-sm overflow-hidden rounded-xl border shadow-lg backdrop-blur-md ${
              toast.type === "error"
                ? "border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] text-[var(--eco-danger-text)]"
                : toast.type === "warning"
                  ? "border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] text-[var(--eco-warn-text)]"
                  : toast.type === "success"
                    ? "border-[var(--eco-toast-success-border)] bg-[var(--eco-toast-success-bg)] text-[var(--eco-toast-success-text)]"
                    : "border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink)]"
            }`}
          >
            <div className="flex items-start gap-3 p-3.5">
              {toast.type === "error" ? (
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--eco-danger-icon)]"
                  aria-hidden="true"
                />
              ) : toast.type === "warning" ? (
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--eco-warn-accent)]"
                  aria-hidden="true"
                />
              ) : toast.type === "success" ? (
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0 text-[#34D399]"
                  aria-hidden="true"
                />
              ) : (
                <Info
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--eco-emerald-text)]"
                  aria-hidden="true"
                />
              )}

              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold leading-snug">{toast.title}</p>
                {toast.message && (
                  <p
                    className={`mt-0.5 text-[11px] leading-relaxed ${
                      toast.type === "success"
                        ? "text-[var(--eco-toast-success-muted)]"
                        : toast.type === "error"
                          ? "text-[var(--eco-danger-text)] opacity-90"
                          : toast.type === "warning"
                            ? "text-[var(--eco-warn-text)] opacity-90"
                            : "text-[var(--eco-ink-muted)]"
                    }`}
                  >
                    {toast.message}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                data-testid={`dismiss-toast-${toast.id}`}
                aria-label={`Dismiss notification: ${toast.title}`}
                className={`eco-btn flex h-9 w-9 sm:h-7 sm:w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg ${
                  toast.type === "success"
                    ? "text-[#A6BEB0] hover:bg-[#193B2D] hover:text-white"
                    : toast.type === "warning"
                      ? "text-[var(--eco-warn-text)] hover:bg-[var(--eco-warn-alt-bg)]"
                      : "text-[var(--eco-ink-muted)] hover:bg-[var(--eco-sage)] hover:text-[var(--eco-ink)]"
                }`}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {/* Auto-dismiss progress strip (pauses while hovered or focused) */}
            <div
              aria-hidden="true"
              className="h-[2px] w-full bg-black/10 dark:bg-white/10"
            >
              <div
                className={`eco-toast-progress h-full w-full ${
                  toast.type === "error"
                    ? "bg-[var(--eco-danger-icon)]"
                    : toast.type === "warning"
                      ? "bg-[var(--eco-warn-accent)]"
                      : toast.type === "success"
                        ? "bg-[#34D399]"
                        : "bg-[var(--eco-emerald-text)]"
                }`}
                style={{
                  animationDuration: `${toast.durationMs}ms`,
                  animationPlayState: "running",
                }}
              />
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
