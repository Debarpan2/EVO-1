export type ToastType = "success" | "warning" | "error" | "info";

export interface ToastInput {
  type: ToastType;
  title: string;
  message?: string;
  durationMs?: number;
}

export interface ToastNotification extends ToastInput {
  id: number;
  createdAt: number;
  durationMs: number;
}

export const DEFAULT_TOAST_DURATION_MS = 4500;
export const MAX_VISIBLE_TOASTS = 3;

export function resolveToastDuration(input: ToastInput): number {
  if (typeof input.durationMs === "number" && input.durationMs > 0) {
    return input.durationMs;
  }
  if (input.type === "error") return 6000;
  if (input.type === "warning") return 5200;
  return DEFAULT_TOAST_DURATION_MS;
}

export function createToastRecord(
  input: ToastInput,
  id: number,
  now = Date.now()
): ToastNotification {
  return {
    id,
    type: input.type,
    title: input.title,
    message: input.message,
    createdAt: now,
    durationMs: resolveToastDuration(input),
  };
}

/**
 * Adds a notification to the front of the active stack, deduplicating an identical
 * active notice (same type + title + message) and bounding the stack to MAX_VISIBLE_TOASTS.
 */
export function enqueueToast(
  current: readonly ToastNotification[],
  next: ToastNotification,
  maxVisible = MAX_VISIBLE_TOASTS
): ToastNotification[] {
  const deduped = current.filter(
    (item) =>
      !(
        item.type === next.type &&
        item.title === next.title &&
        (item.message ?? "") === (next.message ?? "")
      )
  );
  return [next, ...deduped].slice(0, Math.max(1, maxVisible));
}

export function dismissToastById(
  current: readonly ToastNotification[],
  id: number
): ToastNotification[] {
  return current.filter((item) => item.id !== id);
}
