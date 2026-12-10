/**
 * Complete scroll-locking utilities for Presentation Mode.
 * Pure helpers are separated from DOM controllers so boundary checks and
 * keyboard scroll-blocking rules can be verified cleanly in unit tests.
 */

export interface ScrollableCardMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

const SCROLL_LOCK_BLOCK_KEYS = new Set([
  "PageUp",
  "PageDown",
  "Home",
  "End",
]);

const ARROW_SCROLL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
]);

export function isEditableFormElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return (el as HTMLElement).isContentEditable === true;
}

export function isButtonOrActivatableControl(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === "BUTTON" || tag === "A" || tag === "SUMMARY") return true;
  const role = el.getAttribute("role");
  return (
    role === "button" ||
    role === "tab" ||
    role === "menuitem" ||
    role === "checkbox" ||
    role === "switch" ||
    role === "radio" ||
    role === "option"
  );
}

/**
 * Determines whether a wheel/touch scroll inside the presentation card's scrollable body
 * can move the card itself without chaining to the locked page underneath.
 */
export function shouldAllowWheelScrollInCard(
  metrics: ScrollableCardMetrics,
  deltaY: number
): boolean {
  const maxScroll = metrics.scrollHeight - metrics.clientHeight;
  if (maxScroll <= 1) return false;
  if (Math.abs(deltaY) < 0.01) return true;
  if (deltaY > 0) {
    return metrics.scrollTop < maxScroll - 1;
  }
  return metrics.scrollTop > 1;
}

/**
 * Determines whether a keydown event should be blocked from scrolling the background page
 * while Presentation Mode is active.
 */
export function shouldBlockScrollKey(params: {
  key: string;
  targetIsEditable: boolean;
  targetIsActivatableControl: boolean;
  targetIsSlider: boolean;
  targetIsBbox: boolean;
  targetInsideCardScroll: boolean;
  cardHasOverflow: boolean;
}): boolean {
  const {
    key,
    targetIsEditable,
    targetIsActivatableControl,
    targetIsSlider,
    targetIsBbox,
    targetInsideCardScroll,
    cardHasOverflow,
  } = params;

  if (targetIsEditable || targetIsSlider) {
    return false;
  }

  if (key === " ") {
    // Allow Space to activate focused buttons/controls, otherwise block page scroll
    return !targetIsActivatableControl;
  }

  if (SCROLL_LOCK_BLOCK_KEYS.has(key)) {
    if (targetInsideCardScroll && cardHasOverflow) {
      return false;
    }
    return true;
  }

  if (ARROW_SCROLL_KEYS.has(key)) {
    if (targetIsBbox) return false;
    if (targetInsideCardScroll && cardHasOverflow) return false;
    return true;
  }

  return false;
}

export interface PresentationScrollLockController {
  beginProgrammaticScroll: () => void;
  endProgrammaticScroll: () => void;
  syncCurrentPositions: () => void;
  getInitialScroll: () => { x: number; y: number };
  destroy: (opts?: { restoreInitialScroll?: boolean }) => void;
}

interface ScrollSnapshotEntry {
  el: HTMLElement;
  top: number;
  left: number;
}

/**
 * Attaches a comprehensive scroll lock across window, document, sidebar,
 * and nested scrollable containers while keeping `[data-tour-card-scroll="true"]`
 * independently scrollable when overflowing, and supporting programmatic
 * `beginProgrammaticScroll()` / `endProgrammaticScroll()` transitions.
 * Saves original scroll positions & scroll configuration on start and restores on destroy.
 */
export function createPresentationScrollLock(options: {
  getCardScrollEl: () => HTMLElement | null;
  isLockActive: () => boolean;
}): PresentationScrollLockController {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return {
      beginProgrammaticScroll: () => {},
      endProgrammaticScroll: () => {},
      syncCurrentPositions: () => {},
      getInitialScroll: () => ({ x: 0, y: 0 }),
      destroy: () => {},
    };
  }

  let programmaticDepth = 0;
  let lastTouchY: number | null = null;
  const initialWindowX = window.scrollX;
  const initialWindowY = window.scrollY;
  let lockedWindowX = initialWindowX;
  let lockedWindowY = initialWindowY;
  const lockedContainers = new Map<HTMLElement, { top: number; left: number }>();

  const htmlEl = document.documentElement;
  const bodyEl = document.body;
  const prevHtmlOverscroll = htmlEl.style.overscrollBehavior;
  const prevBodyOverscroll = bodyEl.style.overscrollBehavior;
  const prevHtmlScrollBehavior = htmlEl.style.scrollBehavior;
  const prevBodyScrollBehavior = bodyEl.style.scrollBehavior;
  const initialSnapshots: ScrollSnapshotEntry[] = [];

  htmlEl.style.overscrollBehavior = "none";
  bodyEl.style.overscrollBehavior = "none";

  const captureScrollableContainers = (recordInitial: boolean) => {
    const all = document.querySelectorAll<HTMLElement>("*");
    for (const el of all) {
      if (el.closest('[data-testid="guided-tour-overlay"]')) continue;
      if (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) {
        const style = window.getComputedStyle(el);
        const overflowY = style.overflowY;
        const overflowX = style.overflowX;
        if (
          overflowY === "auto" ||
          overflowY === "scroll" ||
          overflowX === "auto" ||
          overflowX === "scroll"
        ) {
          lockedContainers.set(el, { top: el.scrollTop, left: el.scrollLeft });
          if (recordInitial) {
            initialSnapshots.push({ el, top: el.scrollTop, left: el.scrollLeft });
          }
        }
      }
    }
  };

  captureScrollableContainers(true);

  const syncCurrentPositions = () => {
    lockedWindowX = window.scrollX;
    lockedWindowY = window.scrollY;
    lockedContainers.clear();
    captureScrollableContainers(false);
  };

  const handleWheel = (e: WheelEvent) => {
    if (!options.isLockActive()) return;
    if (programmaticDepth > 0) return;

    const target = e.target instanceof Element ? e.target : null;
    const cardScrollEl = options.getCardScrollEl();
    if (target && cardScrollEl && cardScrollEl.contains(target)) {
      const allow = shouldAllowWheelScrollInCard(
        {
          scrollTop: cardScrollEl.scrollTop,
          scrollHeight: cardScrollEl.scrollHeight,
          clientHeight: cardScrollEl.clientHeight,
        },
        e.deltaY
      );
      if (allow && Math.abs(e.deltaX) < 1) {
        return;
      }
    }

    e.preventDefault();
  };

  const handleTouchStart = (e: TouchEvent) => {
    if (e.touches.length > 0) {
      lastTouchY = e.touches[0].clientY;
    }
  };

  const handleTouchMove = (e: TouchEvent) => {
    if (!options.isLockActive()) return;
    if (programmaticDepth > 0) return;

    const currentY = e.touches.length > 0 ? e.touches[0].clientY : null;
    const deltaY = lastTouchY !== null && currentY !== null ? lastTouchY - currentY : 0;
    if (currentY !== null) {
      lastTouchY = currentY;
    }

    const target = e.target instanceof Element ? e.target : null;
    const cardScrollEl = options.getCardScrollEl();
    if (target && cardScrollEl && cardScrollEl.contains(target)) {
      const allow = shouldAllowWheelScrollInCard(
        {
          scrollTop: cardScrollEl.scrollTop,
          scrollHeight: cardScrollEl.scrollHeight,
          clientHeight: cardScrollEl.clientHeight,
        },
        deltaY
      );
      if (allow) {
        return;
      }
    }

    e.preventDefault();
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (!options.isLockActive()) return;
    if (programmaticDepth > 0) return;

    const target = e.target instanceof Element ? e.target : null;
    const cardScrollEl = options.getCardScrollEl();
    const targetInsideCardScroll = Boolean(
      target && cardScrollEl && cardScrollEl.contains(target)
    );
    const cardHasOverflow = Boolean(
      cardScrollEl && cardScrollEl.scrollHeight > cardScrollEl.clientHeight + 1
    );
    const targetIsBbox = Boolean(target && target.closest('[data-testid^="bbox-"]'));
    const targetIsSlider = Boolean(
      target &&
        ((target.tagName === "INPUT" && (target as HTMLInputElement).type === "range") ||
          target.getAttribute("role") === "slider")
    );

    if (
      shouldBlockScrollKey({
        key: e.key,
        targetIsEditable: isEditableFormElement(target),
        targetIsActivatableControl: isButtonOrActivatableControl(target),
        targetIsSlider,
        targetIsBbox,
        targetInsideCardScroll,
        cardHasOverflow,
      })
    ) {
      e.preventDefault();
    }
  };

  const handleAnyScroll = (e: Event) => {
    if (!options.isLockActive()) return;
    if (programmaticDepth > 0) return;

    const target = e.target;
    if (target === document || target === window || target === htmlEl) {
      if (
        Math.abs(window.scrollX - lockedWindowX) > 1 ||
        Math.abs(window.scrollY - lockedWindowY) > 1
      ) {
        window.scrollTo({
          left: lockedWindowX,
          top: lockedWindowY,
          behavior: "instant" as ScrollBehavior,
        });
      }
      return;
    }

    if (target instanceof HTMLElement) {
      const cardScrollEl = options.getCardScrollEl();
      if (cardScrollEl && (target === cardScrollEl || cardScrollEl.contains(target))) {
        return;
      }
      if (target.closest('[data-testid="guided-tour-overlay"]')) {
        return;
      }
      const saved = lockedContainers.get(target);
      if (saved) {
        if (
          Math.abs(target.scrollTop - saved.top) > 1 ||
          Math.abs(target.scrollLeft - saved.left) > 1
        ) {
          target.scrollTop = saved.top;
          target.scrollLeft = saved.left;
        }
      } else {
        lockedContainers.set(target, { top: target.scrollTop, left: target.scrollLeft });
      }
    }
  };

  window.addEventListener("wheel", handleWheel, { passive: false, capture: true });
  window.addEventListener("touchstart", handleTouchStart, { passive: true, capture: true });
  window.addEventListener("touchmove", handleTouchMove, { passive: false, capture: true });
  window.addEventListener("keydown", handleKeyDown, { capture: true });
  window.addEventListener("scroll", handleAnyScroll, { capture: true });

  return {
    beginProgrammaticScroll: () => {
      programmaticDepth += 1;
    },
    endProgrammaticScroll: () => {
      programmaticDepth = Math.max(0, programmaticDepth - 1);
      if (programmaticDepth === 0) {
        syncCurrentPositions();
      }
    },
    syncCurrentPositions,
    getInitialScroll: () => ({ x: initialWindowX, y: initialWindowY }),
    destroy: (opts) => {
      window.removeEventListener("wheel", handleWheel, { capture: true });
      window.removeEventListener("touchstart", handleTouchStart, { capture: true });
      window.removeEventListener("touchmove", handleTouchMove, { capture: true });
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
      window.removeEventListener("scroll", handleAnyScroll, { capture: true });
      htmlEl.style.overscrollBehavior = prevHtmlOverscroll;
      bodyEl.style.overscrollBehavior = prevBodyOverscroll;
      htmlEl.style.scrollBehavior = prevHtmlScrollBehavior;
      bodyEl.style.scrollBehavior = prevBodyScrollBehavior;
      if (opts?.restoreInitialScroll) {
        window.scrollTo({
          left: initialWindowX,
          top: initialWindowY,
          behavior: "instant" as ScrollBehavior,
        });
        for (const snap of initialSnapshots) {
          if (snap.el.isConnected) {
            snap.el.scrollTop = snap.top;
            snap.el.scrollLeft = snap.left;
          }
        }
      }
      lockedContainers.clear();
      initialSnapshots.length = 0;
    },
  };
}
