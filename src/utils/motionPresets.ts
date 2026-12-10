export const ECO_EASE = [0.16, 1, 0.3, 1] as const;
export const ECO_EASE_CSS = "cubic-bezier(0.16, 1, 0.3, 1)";

export const ECO_SPRING = {
  type: "spring",
  stiffness: 380,
  damping: 32,
  mass: 0.9,
} as const;

export const ECO_NAV_SPRING = {
  type: "spring",
  stiffness: 440,
  damping: 36,
} as const;

export const ECO_VIEWPORT = {
  once: true,
  amount: 0.05,
} as const;

/**
 * Computes a bounded stagger delay in seconds so long grids or object lists
 * feel crisp rather than sluggish.
 */
export function computeStaggerDelay(
  index: number,
  baseDelay = 0.03,
  step = 0.045,
  maxDelay = 0.36
): number {
  const safeIdx = Math.max(0, Number.isFinite(index) ? index : 0);
  const safeBase = Math.max(0, Number.isFinite(baseDelay) ? baseDelay : 0);
  const safeStep = Math.max(0, Number.isFinite(step) ? step : 0);
  const safeMax = Math.max(safeBase, Number.isFinite(maxDelay) ? maxDelay : safeBase);
  const raw = safeBase + safeIdx * safeStep;
  return Math.min(safeMax, Number(raw.toFixed(4)));
}

/**
 * Returns the circumference of an SVG circle of a given radius.
 */
export function computeCircumference(radius: number): number {
  if (!Number.isFinite(radius) || radius <= 0) return 0;
  return Number((2 * Math.PI * radius).toFixed(3));
}

/**
 * Computes the SVG `strokeDashoffset` for an arc fraction in [0, 1].
 */
export function computeArcDashOffset(
  fraction: number,
  circumference: number
): number {
  if (!Number.isFinite(circumference) || circumference <= 0) return 0;
  const clamped = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  return Number((circumference * (1 - clamped)).toFixed(3));
}

export function resolveSectionRevealVariants(reducedMotion = false) {
  if (reducedMotion) {
    return {
      hidden: { opacity: 1, y: 0 },
      visible: { opacity: 1, y: 0 },
    };
  }
  return {
    hidden: { opacity: 0, y: 18 },
    visible: {
      opacity: 1,
      y: 0,
      transition: {
        duration: 0.48,
        ease: ECO_EASE,
      },
    },
  };
}
