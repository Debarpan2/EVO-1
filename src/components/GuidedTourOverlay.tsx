import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Download,
  Eye,
  FileText,
  History,
  Layers,
  Loader2,
  MousePointerClick,
  Pause,
  Play,
  RotateCcw,
  ScanLine,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import type { Language, WasteCategory } from "../types/eco";
import type { AppSectionId } from "../utils/navigation";
import { ECO_EASE } from "../utils/motionPresets";
import {
  clampTourStepIndex,
  computeFloatingCardPosition,
  computeSpotlightVisualMetrics,
  EMPTY_SCANNER_PRESENTATION_SNAPSHOT,
  getLivePresentationFeedback,
  getTourProgressPercent,
  getTourStepsForMode,
  parseCssBorderRadiusPx,
  PresentationScannerAction,
  RectLike,
  resolveDynamicTargetSelectors,
  ScannerPresentationSnapshot,
  SpotlightVisualMetrics,
  TourMode,
} from "../utils/onboarding";
import {
  createPresentationScrollLock,
  isEditableFormElement,
  type PresentationScrollLockController,
} from "../utils/presentationLock";

export type { PresentationScannerAction };

interface GuidedTourOverlayProps {
  open: boolean;
  mode: TourMode;
  stepIndex: number;
  language: Language;
  activeSection: AppSectionId;
  selectedMaterial?: WasteCategory;
  centerCategory?: WasteCategory;
  scannerSnapshot?: ScannerPresentationSnapshot | null;
  onNavigateSection: (section: AppSectionId) => void;
  onTriggerScannerAction: (action: PresentationScannerAction) => void;
  onStepChange: (nextIndex: number) => void;
  onRestart: () => void;
  onFinish: () => void;
  onSkip: () => void;
}

const DEFAULT_CARD_WIDTH = 408;
const DEFAULT_CARD_HEIGHT = 340;
const SUMMARY_CARD_WIDTH = 560;
const SUMMARY_CARD_HEIGHT = 430;

interface MeasuredTarget {
  el: HTMLElement | null;
  rect: RectLike | null;
  spotlight: SpotlightVisualMetrics | null;
}

function measureElementRectAndSpotlight(
  candidate: HTMLElement,
  targetKind: "panel" | "viewport" | "control" | "bbox" | "nav" = "panel"
): MeasuredTarget {
  const r = candidate.getBoundingClientRect();
  if (r.width < 10 || r.height < 10) {
    return { el: null, rect: null, spotlight: null };
  }
  const rect: RectLike = {
    top: r.top,
    left: r.left,
    width: r.width,
    height: r.height,
    right: r.right,
    bottom: r.bottom,
  };
  const style = window.getComputedStyle(candidate);
  const radiusPx = parseCssBorderRadiusPx(
    style.borderRadius,
    targetKind === "bbox" ? 6 : 14
  );
  const spotlight = computeSpotlightVisualMetrics(
    rect,
    radiusPx,
    targetKind,
    window.innerWidth,
    window.innerHeight
  );
  return { el: candidate, rect, spotlight };
}

function readTargetElementAndMetrics(
  selectors: string[],
  targetKind: "panel" | "viewport" | "control" | "bbox" | "nav" = "panel"
): MeasuredTarget {
  if (typeof document === "undefined") {
    return { el: null, rect: null, spotlight: null };
  }
  for (const sel of selectors) {
    const candidate = document.querySelector(sel) as HTMLElement | null;
    if (!candidate) continue;
    const measured = measureElementRectAndSpotlight(candidate, targetKind);
    if (measured.el) return measured;
  }
  return { el: null, rect: null, spotlight: null };
}

function isRectComfortablyInView(rect: RectLike, viewportHeight: number): boolean {
  const topSafe = 76;
  const bottomSafe = viewportHeight - 36;
  if (rect.height <= bottomSafe - topSafe) {
    return rect.top >= topSafe && rect.bottom <= bottomSafe;
  }
  return rect.top >= topSafe && rect.top <= viewportHeight * 0.45 && rect.bottom >= topSafe + 180;
}

function areRectsClose(a: RectLike | null, b: RectLike | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a.top - b.top) < 1 &&
    Math.abs(a.left - b.left) < 1 &&
    Math.abs(a.width - b.width) < 1 &&
    Math.abs(a.height - b.height) < 1
  );
}

function areSpotlightsClose(
  a: SpotlightVisualMetrics | null,
  b: SpotlightVisualMetrics | null
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a.top - b.top) < 1 &&
    Math.abs(a.left - b.left) < 1 &&
    Math.abs(a.width - b.width) < 1 &&
    Math.abs(a.height - b.height) < 1 &&
    Math.abs(a.borderRadius - b.borderRadius) < 1
  );
}

function readCardAnchorRectForStep(
  stepId: string | undefined,
  primaryRect: RectLike | null
): RectLike | null {
  if (
    (stepId === "pres-interactive-detection" || stepId === "pres-advanced-mode") &&
    typeof document !== "undefined"
  ) {
    const vp = document.querySelector('[data-tour="vision-viewport"]') as HTMLElement | null;
    if (vp) {
      const r = vp.getBoundingClientRect();
      if (r.width >= 40 && r.height >= 40) {
        return {
          top: r.top,
          left: r.left,
          width: r.width,
          height: r.height,
          right: r.right,
          bottom: r.bottom,
        };
      }
    }
  }
  return primaryRect;
}

export const GuidedTourOverlay: React.FC<GuidedTourOverlayProps> = ({
  open: active,
  mode,
  stepIndex,
  language,
  activeSection,
  scannerSnapshot: incomingSnapshot,
  onNavigateSection,
  onTriggerScannerAction: onScannerAction,
  onStepChange,
  onRestart,
  onFinish: onComplete,
  onSkip,
}) => {
  const scannerSnapshot = incomingSnapshot ?? EMPTY_SCANNER_PRESENTATION_SNAPSHOT;
  const isBn = language === "bn";
  const shouldReduceMotion = useReducedMotion();
  const rawMaskId = useId();
  const maskId = useMemo(
    () => `evo-spotlight-mask-${rawMaskId.replace(/[^a-zA-Z0-9_-]/g, "")}`,
    [rawMaskId]
  );
  const [paused, setPaused] = useState(false);

  const steps = useMemo(() => getTourStepsForMode(mode), [mode]);
  const safeIndex = clampTourStepIndex(stepIndex, steps.length);
  const step = steps[safeIndex];
  const isPresentation = mode === "presentation";
  const isSummaryStage = Boolean(step?.isSummaryStage);

  const cardRef = useRef<HTMLDivElement | null>(null);
  const [cardEl, setCardEl] = useState<HTMLDivElement | null>(null);
  const setCardNode = useCallback((node: HTMLDivElement | null) => {
    cardRef.current = node;
    setCardEl(node);
  }, []);
  const cardScrollRef = useRef<HTMLDivElement | null>(null);
  const observedTargetElRef = useRef<HTMLElement | null>(null);
  const targetResizeObserverRef = useRef<ResizeObserver | null>(null);
  const scrollLockRef = useRef<PresentationScrollLockController | null>(null);

  const [targetRect, setTargetRect] = useState<RectLike | null>(null);
  const [cardAnchorRect, setCardAnchorRect] = useState<RectLike | null>(null);
  const [spotlight, setSpotlight] = useState<SpotlightVisualMetrics | null>(null);
  const [panelVisible, setPanelVisible] = useState(true);
  const [viewport, setViewport] = useState({
    width: typeof window !== "undefined" ? window.innerWidth : 1440,
    height: typeof window !== "undefined" ? window.innerHeight : 900,
  });
  const [cardDims, setCardDims] = useState({
    width: DEFAULT_CARD_WIDTH,
    height: DEFAULT_CARD_HEIGHT,
  });

  // Track last stage-entry auto-action to avoid loops
  const stageEntryHandledRef = useRef<string | null>(null);
  const transitionRunIdRef = useRef(0);

  const modalYieldActive =
    active &&
    !paused &&
    (scannerSnapshot.reportPreviewOpen || scannerSnapshot.feedbackModalOpen);

  // Latest lock-active flag read dynamically by scroll lock listeners without resetting saved scroll positions
  const lockActiveRef = useRef(false);
  lockActiveRef.current = active && isPresentation && !paused && !modalYieldActive;

  const onTogglePause = useCallback(() => {
    setPaused((prev) => !prev);
  }, []);

  const handleRestartTour = useCallback(() => {
    setPaused(false);
    stageEntryHandledRef.current = null;
    onRestart();
  }, [onRestart]);

  useEffect(() => {
    if (!active) {
      setPaused(false);
    }
  }, [active, mode]);

  const dynamicSelectors = useMemo(() => {
    if (!step) return [];
    return resolveDynamicTargetSelectors(step, scannerSnapshot);
  }, [step, scannerSnapshot]);

  const commitMeasuredGeometry = useCallback(
    (
      nextTargetRect: RectLike | null,
      nextAnchorRect: RectLike | null,
      nextSpotlight: SpotlightVisualMetrics | null
    ) => {
      setTargetRect((prev) => (areRectsClose(prev, nextTargetRect) ? prev : nextTargetRect));
      setCardAnchorRect((prev) => (areRectsClose(prev, nextAnchorRect) ? prev : nextAnchorRect));
      setSpotlight((prev) => (areSpotlightsClose(prev, nextSpotlight) ? prev : nextSpotlight));
    },
    []
  );

  const syncObservedElement = useCallback((primaryEl: HTMLElement | null) => {
    const ro = targetResizeObserverRef.current;
    if (!ro) return;
    if (observedTargetElRef.current !== primaryEl) {
      if (observedTargetElRef.current) ro.unobserve(observedTargetElRef.current);
      if (primaryEl) ro.observe(primaryEl);
      observedTargetElRef.current = primaryEl;
    }
  }, []);

  const measureCurrentTarget = useCallback(() => {
    if (!active || paused || modalYieldActive || !step || isSummaryStage) {
      commitMeasuredGeometry(null, null, null);
      syncObservedElement(null);
      return null;
    }
    const resolved = readTargetElementAndMetrics(dynamicSelectors, step.targetKind ?? "panel");
    const anchor = readCardAnchorRectForStep(step.id, resolved.rect);
    commitMeasuredGeometry(resolved.rect, anchor, resolved.spotlight);
    syncObservedElement(resolved.el);
    return resolved;
  }, [
    active,
    paused,
    modalYieldActive,
    step,
    isSummaryStage,
    dynamicSelectors,
    commitMeasuredGeometry,
    syncObservedElement,
  ]);

  // Complete Scroll Lock Controller for Presentation Mode:
  // Saves initial scroll offsets & scroll configuration on start, blocks manual scroll
  // while active, keeps card body independently scrollable, allows programmatic step
  // transitions, and restores original scroll positions cleanly on exit.
  useEffect(() => {
    if (!active || !isPresentation) {
      scrollLockRef.current?.destroy({ restoreInitialScroll: false });
      scrollLockRef.current = null;
      return;
    }

    const controller = createPresentationScrollLock({
      getCardScrollEl: () => cardScrollRef.current,
      isLockActive: () => lockActiveRef.current,
    });
    scrollLockRef.current = controller;

    return () => {
      controller.destroy({ restoreInitialScroll: true });
      if (scrollLockRef.current === controller) {
        scrollLockRef.current = null;
      }
    };
  }, [active, isPresentation]);

  // Reset stage-entry tracking when overlay closes or restarts
  useEffect(() => {
    if (!active) {
      stageEntryHandledRef.current = null;
      commitMeasuredGeometry(null, null, null);
      setPanelVisible(true);
    }
  }, [active, commitMeasuredGeometry]);

  // Stage-entry mode sync (never fakes data, never re-runs AI on Normal -> Advanced switch)
  useEffect(() => {
    if (!active || paused || !step || !isPresentation) return;
    const runKey = `${mode}:${step.id}:${safeIndex}`;
    if (stageEntryHandledRef.current === runKey) return;
    stageEntryHandledRef.current = runKey;

    if (step.id === "pres-live-scan") {
      if (scannerSnapshot.experienceMode === "advanced" && !scannerSnapshot.hasImage) {
        onScannerAction("switch-to-normal");
      }
      return;
    }

    if (step.id === "pres-normal-mode") {
      if (scannerSnapshot.experienceMode !== "beginner") {
        onScannerAction("switch-to-normal");
      }
      return;
    }

    if (step.id === "pres-advanced-mode") {
      if (scannerSnapshot.experienceMode !== "advanced") {
        onScannerAction("switch-to-advanced");
      }
      return;
    }

    if (step.id === "pres-technical-cv") {
      if (!scannerSnapshot.technicalExpanded || scannerSnapshot.experienceMode !== "advanced") {
        onScannerAction("open-technical-deep-dive");
      }
      return;
    }

    if (step.id === "pres-scan-report" && scannerSnapshot.technicalExpanded) {
      onScannerAction("close-technical-deep-dive");
    }
  }, [
    active,
    paused,
    step,
    isPresentation,
    mode,
    safeIndex,
    scannerSnapshot.experienceMode,
    scannerSnapshot.hasImage,
    scannerSnapshot.technicalExpanded,
    onScannerAction,
  ]);

  // Coordinated Stage Transition Sequence with explicit programmatic-scroll windows
  useEffect(() => {
    if (!active || paused || modalYieldActive || !step) return;

    const runId = ++transitionRunIdRef.current;
    const isStale = () => transitionRunIdRef.current !== runId;

    const timers: number[] = [];
    const cleanups: Array<() => void> = [];
    let rafId = 0;

    const waitMs = (ms: number) =>
      new Promise<void>((resolve) => {
        const id = window.setTimeout(resolve, ms);
        timers.push(id);
      });

    const waitForTargetElement = (
      selectors: string[],
      targetKind: "panel" | "viewport" | "control" | "bbox" | "nav",
      maxWaitMs = 2000
    ) =>
      new Promise<MeasuredTarget>((resolve) => {
        const initial = readTargetElementAndMetrics(selectors, targetKind);
        if (initial.el || isStale()) {
          resolve(initial);
          return;
        }
        let settled = false;
        let obs: MutationObserver | null = null;
        let intervalId = 0;
        let timeoutId = 0;

        const finish = (result: MeasuredTarget) => {
          if (settled) return;
          settled = true;
          obs?.disconnect();
          if (intervalId) window.clearInterval(intervalId);
          if (timeoutId) window.clearTimeout(timeoutId);
          resolve(result);
        };

        const check = () => {
          if (isStale()) {
            finish({ el: null, rect: null, spotlight: null });
            return;
          }
          const hit = readTargetElementAndMetrics(selectors, targetKind);
          if (hit.el) {
            finish(hit);
          }
        };

        obs = new MutationObserver(check);
        obs.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["class", "style", "data-tour"],
        });
        intervalId = window.setInterval(check, 50);
        timeoutId = window.setTimeout(() => {
          finish(readTargetElementAndMetrics(selectors, targetKind));
        }, maxWaitMs);

        cleanups.push(() => {
          if (!settled) {
            settled = true;
            obs?.disconnect();
            if (intervalId) window.clearInterval(intervalId);
            if (timeoutId) window.clearTimeout(timeoutId);
          }
        });
      });

    const waitForScrollSettle = (el: HTMLElement | null) =>
      new Promise<void>((resolve) => {
        if (shouldReduceMotion || !el) {
          resolve();
          return;
        }
        const startedAt = performance.now();
        const initialScrollY = window.scrollY;
        const initialTop = el.getBoundingClientRect().top;
        let lastScrollY = initialScrollY;
        let lastTop = initialTop;
        let hasMoved = false;
        let stableFrames = 0;

        const tick = () => {
          if (isStale()) {
            resolve();
            return;
          }
          const now = performance.now();
          const elapsed = now - startedAt;
          const nowScrollY = window.scrollY;
          const nowTop = el.getBoundingClientRect().top;

          if (
            Math.abs(nowScrollY - initialScrollY) > 1.5 ||
            Math.abs(nowTop - initialTop) > 1.5
          ) {
            hasMoved = true;
          }

          if (hasMoved || elapsed >= 150) {
            if (Math.abs(nowScrollY - lastScrollY) < 0.75 && Math.abs(nowTop - lastTop) < 0.75) {
              stableFrames += 1;
            } else {
              stableFrames = 0;
            }
          }
          lastScrollY = nowScrollY;
          lastTop = nowTop;

          if ((hasMoved && stableFrames >= 3) || (!hasMoved && elapsed >= 220) || elapsed >= 750) {
            resolve();
            return;
          }
          rafId = window.requestAnimationFrame(tick);
        };
        rafId = window.requestAnimationFrame(tick);
      });

    const runCoordinatedTransition = async () => {
      if (cardScrollRef.current) {
        cardScrollRef.current.scrollTop = 0;
      }

      // Phase 1: Fade current coaching panel out gently
      if (!shouldReduceMotion) {
        setPanelVisible(false);
        await waitMs(110);
        if (isStale()) return;
      }

      // Phase 2: Switch section if target lives in another workspace view
      if (step.section !== activeSection) {
        scrollLockRef.current?.beginProgrammaticScroll();
        try {
          onNavigateSection(step.section);
          await waitMs(shouldReduceMotion ? 30 : 200);
        } finally {
          scrollLockRef.current?.endProgrammaticScroll();
        }
        if (isStale()) return;
      }

      if (step.isSummaryStage) {
        commitMeasuredGeometry(null, null, null);
        syncObservedElement(null);
        setPanelVisible(true);
        return;
      }

      // Phase 3: Locate target (waiting smoothly for lazy Suspense sections or mode expansion)
      if (
        (step.id === "pres-advanced-mode" && scannerSnapshot.experienceMode !== "advanced") ||
        (step.id === "pres-technical-cv" &&
          (scannerSnapshot.experienceMode !== "advanced" || !scannerSnapshot.technicalExpanded))
      ) {
        await waitMs(shouldReduceMotion ? 40 : 190);
        if (isStale()) return;
      }

      const activeSelectors =
        step.id === "pres-advanced-mode" && scannerSnapshot.hasImage
          ? [
              '[data-tour="vision-layer-toolbar"]',
              '[data-tour="vision-viewport"]',
              '[data-tour="scanner-mode-and-history"]',
            ]
          : step.id === "pres-technical-cv"
            ? [
                '[data-tour="technical-pipeline"]',
                '[data-tour="vision-viewport"]',
                '[data-tour="scanner-mode-and-history"]',
              ]
            : dynamicSelectors;

      const found = await waitForTargetElement(
        activeSelectors,
        step.targetKind ?? "panel",
        2000
      );
      if (isStale()) return;

      // Phase 4: Controlled programmatic scroll to frame the target cleanly without card overlap
      const estimatedCardH = Math.min(
        cardDims.height || DEFAULT_CARD_HEIGHT,
        Math.max(220, window.innerHeight - 28)
      );
      const needsRoomBelow =
        Boolean(found.el && found.rect) &&
        step.preferredPlacement === "bottom" &&
        found.rect!.width > window.innerWidth * 0.45 &&
        found.rect!.height < window.innerHeight * 0.45 &&
        found.rect!.top > 115 &&
        found.rect!.bottom + 16 + estimatedCardH > window.innerHeight - 16;

      if (
        found.el &&
        found.rect &&
        (!isRectComfortablyInView(found.rect, window.innerHeight) || needsRoomBelow)
      ) {
        const blockMode: ScrollLogicalPosition = needsRoomBelow
          ? "start"
          : step.targetKind === "bbox" ||
              step.targetKind === "control" ||
              step.id === "pres-advanced-mode" ||
              step.id === "pres-technical-cv"
            ? "center"
            : "nearest";
        scrollLockRef.current?.beginProgrammaticScroll();
        try {
          if (needsRoomBelow) {
            const targetTopDelta = found.rect.top - 92;
            window.scrollBy({
              top: targetTopDelta,
              behavior: (shouldReduceMotion ? "instant" : "smooth") as ScrollBehavior,
            });
          } else {
            found.el.scrollIntoView({
              behavior: (shouldReduceMotion ? "instant" : "smooth") as ScrollBehavior,
              block: blockMode,
            });
          }
          await waitForScrollSettle(found.el);

          // Safety guarantee: if CSS/smooth scroll didn't finish framing the target cleanly, snap inside programmatic window
          if (!isStale() && !needsRoomBelow) {
            const postRect = found.el.getBoundingClientRect();
            const postLike: RectLike = {
              top: postRect.top,
              left: postRect.left,
              width: postRect.width,
              height: postRect.height,
              right: postRect.right,
              bottom: postRect.bottom,
            };
            if (!isRectComfortablyInView(postLike, window.innerHeight)) {
              const desiredTop =
                postLike.height <= window.innerHeight - 160
                  ? (window.innerHeight - postLike.height) / 2
                  : 88;
              window.scrollBy({
                top: postLike.top - desiredTop,
                behavior: "instant" as ScrollBehavior,
              });
              await waitMs(24);
            }
          }
        } finally {
          scrollLockRef.current?.endProgrammaticScroll();
        }
        if (isStale()) return;
      } else {
        scrollLockRef.current?.syncCurrentPositions();
      }

      // Phase 5: Re-measure exact target rect & real borderRadius -> glide spotlight smoothly
      const finalMeasured = readTargetElementAndMetrics(
        activeSelectors,
        step.targetKind ?? "panel"
      );
      const finalAnchor = readCardAnchorRectForStep(step.id, finalMeasured.rect);
      commitMeasuredGeometry(finalMeasured.rect, finalAnchor, finalMeasured.spotlight);
      syncObservedElement(finalMeasured.el);

      if (!shouldReduceMotion) {
        await waitMs(85);
        if (isStale()) return;
      }

      // Phase 6: Reveal next coaching panel smoothly
      setPanelVisible(true);
    };

    void runCoordinatedTransition();

    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      cleanups.forEach((fn) => fn());
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [active, paused, modalYieldActive, step?.id, safeIndex, mode, shouldReduceMotion]);

  // Continuous live spotlight tracking across resize, visualViewport zoom, ResizeObserver on target, and DOM mutations
  useEffect(() => {
    if (!active || paused || modalYieldActive || !step || isSummaryStage) return;

    let rafId = 0;
    const scheduleMeasure = () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        const nextW = window.innerWidth;
        const nextH = window.innerHeight;
        setViewport((prev) =>
          prev.width === nextW && prev.height === nextH
            ? prev
            : { width: nextW, height: nextH }
        );
        measureCurrentTarget();
      });
    };

    if (typeof ResizeObserver !== "undefined") {
      targetResizeObserverRef.current = new ResizeObserver(scheduleMeasure);
    }

    scheduleMeasure();

    window.addEventListener("resize", scheduleMeasure);
    window.addEventListener("scroll", scheduleMeasure, true);
    window.visualViewport?.addEventListener("resize", scheduleMeasure);
    window.visualViewport?.addEventListener("scroll", scheduleMeasure);

    const observer = new MutationObserver((records) => {
      const hasExternalMutation = records.some((record) => {
        const node = record.target;
        const el =
          node.nodeType === Node.ELEMENT_NODE
            ? (node as Element)
            : node.parentElement;
        return !el || !el.closest('[data-testid="guided-tour-overlay"]');
      });
      if (hasExternalMutation) {
        scheduleMeasure();
      }
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "style", "data-tour", "aria-expanded"],
    });

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", scheduleMeasure);
      window.removeEventListener("scroll", scheduleMeasure, true);
      window.visualViewport?.removeEventListener("resize", scheduleMeasure);
      window.visualViewport?.removeEventListener("scroll", scheduleMeasure);
      observer.disconnect();
      targetResizeObserverRef.current?.disconnect();
      targetResizeObserverRef.current = null;
      observedTargetElRef.current = null;
    };
  }, [
    active,
    paused,
    modalYieldActive,
    step,
    isSummaryStage,
    activeSection,
    measureCurrentTarget,
    scannerSnapshot.hasImage,
    scannerSnapshot.isBusy,
    scannerSnapshot.totalObjects,
    scannerSnapshot.selectedObjectId,
    scannerSnapshot.experienceMode,
    scannerSnapshot.showHistoryTray,
    scannerSnapshot.technicalExpanded,
  ]);

  // Track rendered coaching panel dimensions continuously via ResizeObserver so tall cards never clip
  useLayoutEffect(() => {
    if (!active || paused || modalYieldActive || !panelVisible) return;
    const el = cardEl ?? cardRef.current;
    if (!el) return;

    const syncCardSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setCardDims((prev) =>
          Math.abs(prev.width - rect.width) > 2 || Math.abs(prev.height - rect.height) > 2
            ? { width: rect.width, height: rect.height }
            : prev
        );
      }
    };

    syncCardSize();

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(syncCardSize);
      ro.observe(el);
      return () => ro.disconnect();
    }
  }, [
    cardEl,
    active,
    paused,
    modalYieldActive,
    safeIndex,
    panelVisible,
    scannerSnapshot.totalObjects,
    isSummaryStage,
  ]);

  // Keyboard shortcuts: Left / Right / Escape (strictly conflict-free)
  useEffect(() => {
    if (!active || modalYieldActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }
      const target = e.target as Element | null;
      if (isEditableFormElement(target)) {
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        onSkip();
        return;
      }

      if (paused) return;

      // Preserve bounding-box / slider / external tablist arrow navigation
      if (
        target &&
        (target.closest('[data-testid^="bbox-"]') ||
          target.getAttribute("role") === "slider" ||
          (target.getAttribute("role") === "tab" && !cardRef.current?.contains(target)))
      ) {
        return;
      }

      if (e.key === "ArrowRight") {
        e.preventDefault();
        if (safeIndex >= steps.length - 1) {
          onComplete();
        } else {
          onStepChange(safeIndex + 1);
        }
      } else if (e.key === "ArrowLeft" && safeIndex > 0) {
        e.preventDefault();
        onStepChange(safeIndex - 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    active,
    paused,
    modalYieldActive,
    safeIndex,
    steps.length,
    onStepChange,
    onComplete,
    onSkip,
  ]);

  if (!active || !step) return null;

  const progressPct = getTourProgressPercent(safeIndex, steps.length);
  const isFirst = safeIndex === 0;
  const isLast = safeIndex === steps.length - 1;
  const liveFeedback = getLivePresentationFeedback(step, scannerSnapshot, language);

  // Paused floating status pill (preserves exact original Pause UX)
  if (paused) {
    return (
      <motion.div
        initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 8 }}
        transition={shouldReduceMotion ? { duration: 0.01 } : { duration: 0.2, ease: ECO_EASE }}
        role="region"
        aria-label={isBn ? "প্রেজেন্টেশন বিরত আছে" : "Presentation paused"}
        data-testid="guided-tour-paused-bar"
        className="fixed bottom-4 right-4 z-[90] flex max-w-[calc(100vw-2rem)] flex-wrap items-center gap-2.5 rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] px-4 py-2.5 shadow-2xl"
      >
        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--eco-emerald-text)]">
          <Pause className="h-3.5 w-3.5" aria-hidden="true" />
          {isBn
            ? `বিরত (${safeIndex + 1}/${steps.length})`
            : `Paused (${safeIndex + 1}/${steps.length})`}
        </span>

        <button
          type="button"
          onClick={onTogglePause}
          data-testid="tour-resume-btn"
          className="eco-btn inline-flex min-h-[32px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3 py-1 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
        >
          <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
          {isBn ? "পুনরায় শুরু" : "Resume"}
        </button>

        <button
          type="button"
          onClick={handleRestartTour}
          data-testid="tour-paused-restart-btn"
          className="eco-btn inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-2.5 py-1 text-xs font-medium text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)]"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          {isBn ? "রিস্টার্ট" : "Restart"}
        </button>

        <button
          type="button"
          onClick={onSkip}
          data-testid="tour-paused-exit-btn"
          aria-label={isBn ? "প্রেজেন্টেশন বন্ধ করুন" : "Exit presentation"}
          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--eco-ink-muted)] hover:bg-[var(--eco-surface-alt)] hover:text-[var(--eco-ink)]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </motion.div>
    );
  }

  // Non-blocking Companion Strip when Scan Report Preview or Feedback Modal is open
  if (modalYieldActive) {
    return (
      <div
        data-testid="tour-modal-companion"
        role="region"
        aria-label={isBn ? "প্রেজেন্টেশন সহায়ক বার" : "Presentation companion bar"}
        className="fixed bottom-4 right-4 z-[98] flex max-w-[calc(100vw-2rem)] flex-wrap items-center gap-2.5 rounded-xl border border-[#10B981]/50 bg-[#0C231A]/96 px-3.5 py-2.5 text-white shadow-2xl"
      >
        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[#6EE7B7]">
          <FileText className="h-3.5 w-3.5" aria-hidden="true" />
          {scannerSnapshot.reportPreviewOpen
            ? isBn
              ? `ধাপ ${safeIndex + 1}/${steps.length} · লাইভ রিপোর্ট প্রিভিউ`
              : `Stage ${safeIndex + 1}/${steps.length} · Inspecting Live Report`
            : isBn
              ? `ধাপ ${safeIndex + 1}/${steps.length} · মতামত ফর্ম`
              : `Stage ${safeIndex + 1}/${steps.length} · Feedback Modal Open`}
        </span>

        {scannerSnapshot.reportPreviewOpen && (
          <button
            type="button"
            onClick={() => onScannerAction("close-report-preview")}
            data-testid="companion-close-report-btn"
            className="eco-btn inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg bg-[#059669] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#047857]"
          >
            {isBn ? "রিপোর্ট বন্ধ করে চালিয়ে যান" : "Close Report & Continue"}
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            if (scannerSnapshot.reportPreviewOpen) {
              onScannerAction("close-report-preview");
            }
            if (isLast) onComplete();
            else onStepChange(safeIndex + 1);
          }}
          data-testid="companion-next-stage-btn"
          className="eco-btn inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-white/20 bg-white/10 px-2.5 py-1 text-xs font-semibold text-white hover:bg-white/18"
        >
          {isBn ? "পরবর্তী ধাপ" : "Next Stage"}
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    );
  }

  const desiredCardWidth = isSummaryStage
    ? Math.min(SUMMARY_CARD_WIDTH, Math.max(280, viewport.width - 24))
    : Math.min(DEFAULT_CARD_WIDTH, Math.max(280, viewport.width - 24));
  const maxAllowedCardHeight = Math.max(220, viewport.height - 28);
  const desiredCardHeight = isSummaryStage
    ? Math.min(SUMMARY_CARD_HEIGHT, maxAllowedCardHeight)
    : Math.min(cardDims.height || DEFAULT_CARD_HEIGHT, maxAllowedCardHeight);

  const cardPos = computeFloatingCardPosition(
    isSummaryStage ? null : (cardAnchorRect ?? targetRect),
    viewport.width,
    viewport.height,
    desiredCardWidth,
    desiredCardHeight,
    step.preferredPlacement
  );

  const stageActions = (() => {
    if (mode === "batch") {
      if (step.id === "batch-step-1-upload" || step.id === "batch-step-2-quality") {
        return (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onScannerAction("load-demo-batch")}
              data-testid="tour-action-load-demo-batch"
              className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--eco-emerald)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              {isBn ? "৬-ছবির ডেমো ব্যাচ লোড করুন" : "Load 6-Image Demo Batch"}
            </button>
          </div>
        );
      }
      if (step.id === "batch-step-3-cancel" || step.id === "batch-step-4-progress") {
        return (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onScannerAction("run-demo-batch")}
              data-testid="tour-action-run-demo-batch"
              className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--eco-emerald)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
            >
              <ScanLine className="h-3.5 w-3.5" aria-hidden="true" />
              {isBn ? "৬-ছবির ব্যাচ স্ক্যান চালান" : "Start 6-Image Batch Scan"}
            </button>
          </div>
        );
      }
      return null;
    }

    if (!isPresentation) return null;

    if (step.id === "pres-live-scan") {
      return (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={scannerSnapshot.isBusy}
            onClick={() => onScannerAction("run-multi-sample")}
            data-testid="tour-action-run-demo-scan"
            className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--eco-emerald)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] disabled:cursor-not-allowed disabled:opacity-55"
          >
            {scannerSnapshot.isBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <ScanLine className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {scannerSnapshot.isBusy
              ? isBn
                ? "এআই স্ক্যান চলছে…"
                : "Running Live Scan…"
              : scannerSnapshot.hasImage
                ? isBn
                  ? "আবার ৫-বস্তুর স্ক্যান চালান"
                  : "Re-run 5-Item Scene"
                : isBn
                  ? "৫-বস্তুর ডেমো স্ক্যান চালান"
                  : "Run 5-Item Scene"}
          </button>

          {scannerSnapshot.savedCount > 0 && (
            <button
              type="button"
              disabled={scannerSnapshot.isBusy}
              onClick={() => onScannerAction("open-latest-saved-scan")}
              data-testid="tour-action-open-saved"
              className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <History className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
              {isBn
                ? `সংরক্ষিত স্ক্যান খুলুন (${scannerSnapshot.savedCount})`
                : `Open Saved Scan (${scannerSnapshot.savedCount})`}
            </button>
          )}

          {scannerSnapshot.hasError && (
            <button
              type="button"
              disabled={scannerSnapshot.isBusy}
              onClick={() => onScannerAction("retry-scan")}
              data-testid="tour-action-retry-scan"
              className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--eco-warn-text)] disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              {isBn ? "পুনরায় চেষ্টা" : "Retry Scan"}
            </button>
          )}
        </div>
      );
    }

    if (step.id === "pres-normal-mode") {
      return (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {!scannerSnapshot.hasImage ? (
            <button
              type="button"
              disabled={scannerSnapshot.isBusy}
              onClick={() => onScannerAction("run-multi-sample")}
              data-testid="tour-action-run-demo-scan"
              className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--eco-emerald)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] disabled:opacity-50"
            >
              <ScanLine className="h-3.5 w-3.5" aria-hidden="true" />
              {isBn ? "৫-বস্তুর স্ক্যান চালান" : "Run 5-Item Scene"}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onScannerAction("select-next-object")}
              data-testid="tour-action-next-object"
              className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
            >
              <MousePointerClick className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
              {isBn ? "অন্য বস্তু নির্বাচন করুন" : "Select Next Object"}
            </button>
          )}
        </div>
      );
    }

    if (step.id === "pres-interactive-detection") {
      return (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {scannerSnapshot.totalObjects > 0 ? (
            <button
              type="button"
              onClick={() => onScannerAction("select-next-object")}
              data-testid="tour-action-next-object"
              className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--eco-emerald)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
            >
              <MousePointerClick className="h-3.5 w-3.5" aria-hidden="true" />
              {isBn ? "পরবর্তী বক্স ও বস্তু দেখুন" : "Select Next Detected Object"}
            </button>
          ) : (
            <button
              type="button"
              disabled={scannerSnapshot.isBusy}
              onClick={() => onScannerAction("run-multi-sample")}
              data-testid="tour-action-run-demo-scan"
              className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--eco-emerald)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] disabled:opacity-50"
            >
              <ScanLine className="h-3.5 w-3.5" aria-hidden="true" />
              {isBn ? "৫-বস্তুর স্ক্যান চালান" : "Run 5-Item Scene"}
            </button>
          )}
        </div>
      );
    }

    if (step.id === "pres-object-guidance") {
      return (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {scannerSnapshot.totalObjects > 0 && (
            <>
              <button
                type="button"
                onClick={() => onScannerAction("expand-object-sections")}
                data-testid="tour-action-expand-guidance"
                className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--eco-emerald)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
              >
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                {isBn ? "সব নির্দেশিকা খুলুন" : "Expand All Guidance"}
              </button>
              <button
                type="button"
                onClick={() => onScannerAction("select-next-object")}
                data-testid="tour-action-next-object"
                className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
              >
                <MousePointerClick className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                {isBn ? "পরবর্তী বস্তু" : "Next Object"}
              </button>
            </>
          )}
        </div>
      );
    }

    if (step.id === "pres-advanced-mode") {
      return (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onScannerAction("toggle-mask-edges")}
            data-testid="tour-action-toggle-layers"
            className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--eco-emerald)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
          >
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            {isBn ? "মাস্ক ও Sobel এজ পরিবর্তন" : "Cycle Mask & Sobel Edges"}
          </button>

          <button
            type="button"
            onClick={() => onScannerAction("toggle-experience-mode")}
            data-testid="tour-action-toggle-mode"
            className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
            {scannerSnapshot.experienceMode === "advanced"
              ? isBn
                ? "নরমাল মোডে তুলনা"
                : "Compare Normal Mode"
              : isBn
                ? "অ্যাডভান্সড মোড চালু"
                : "Enable Advanced Mode"}
          </button>
        </div>
      );
    }

    if (step.id === "pres-technical-cv") {
      return (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              onScannerAction(
                scannerSnapshot.technicalExpanded
                  ? "close-technical-deep-dive"
                  : "open-technical-deep-dive"
              )
            }
            data-testid="tour-action-toggle-technical"
            className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
          >
            <Cpu className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
            {scannerSnapshot.technicalExpanded
              ? isBn
                ? "আর্কিটেকচার প্যানেল সংকুচিত করুন"
                : "Collapse Pipeline Panel"
              : isBn
                ? "৩-স্তরের পাইপলাইন খুলুন"
                : "Expand 3-Layer Pipeline"}
          </button>
        </div>
      );
    }

    if (step.id === "pres-scan-report") {
      return (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {scannerSnapshot.hasImage ? (
            <>
              <button
                type="button"
                onClick={() => onScannerAction("open-report-preview")}
                data-testid="tour-action-preview-report"
                className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--eco-emerald)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
              >
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                {isBn ? "লাইভ রিপোর্ট প্রিভিউ" : "Preview Live Report"}
              </button>

              <button
                type="button"
                onClick={() => onScannerAction("export-json")}
                data-testid="tour-action-export-json"
                className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-2.5 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
              >
                <Download className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                JSON
              </button>

              <button
                type="button"
                onClick={() => onScannerAction("export-txt")}
                data-testid="tour-action-export-txt"
                className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-2.5 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
              >
                <FileText className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                .txt
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={scannerSnapshot.isBusy}
              onClick={() => onScannerAction("run-multi-sample")}
              data-testid="tour-action-run-demo-scan"
              className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--eco-emerald)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] disabled:opacity-50"
            >
              <ScanLine className="h-3.5 w-3.5" aria-hidden="true" />
              {isBn ? "রিপোর্টের জন্য স্ক্যান চালান" : "Run Scan for Report"}
            </button>
          )}

          <button
            type="button"
            onClick={() => onScannerAction("toggle-history-tray")}
            data-testid="tour-action-toggle-history"
            className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-2.5 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
          >
            <History className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
            {isBn
              ? `সংরক্ষিত (${scannerSnapshot.savedCount})`
              : `Saved (${scannerSnapshot.savedCount})`}
          </button>
        </div>
      );
    }

    return null;
  })();

  const spotlightTransition = shouldReduceMotion
    ? "none"
    : "all 320ms cubic-bezier(0.22, 1, 0.36, 1)";

  const liveAnnouncement = isSummaryStage
    ? isBn
      ? `প্রেজেন্টেশন সম্পন্ন · ${step.titleBn}`
      : `Presentation completed · ${step.title}`
    : isBn
      ? `ধাপ ${safeIndex + 1} / ${steps.length}: ${step.titleBn}`
      : `Step ${safeIndex + 1} of ${steps.length}: ${step.title}`;

  return (
    <div
      data-testid="guided-tour-overlay"
      data-tour-mode={mode}
      data-tour-step-id={step.id}
      className="pointer-events-none fixed inset-0 z-[85]"
    >
      {/* Screen-reader live region announcing step transitions */}
      <div
        data-testid="tour-sr-announcer"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {liveAnnouncement}
      </div>

      {/* Full-screen Cinematic Dark Spotlight Backdrop with 1:1 Transparent SVG Cutout */}
      <svg
        aria-hidden="true"
        data-testid="tour-backdrop-svg"
        className="pointer-events-none fixed inset-0 z-[84] h-full w-full"
        width={viewport.width}
        height={viewport.height}
      >
        <defs>
          <mask
            id={maskId}
            maskUnits="userSpaceOnUse"
            x="0"
            y="0"
            width={viewport.width}
            height={viewport.height}
          >
            <rect width="100%" height="100%" fill="white" />
            {spotlight && !isSummaryStage && (
              <rect
                x={spotlight.left}
                y={spotlight.top}
                width={spotlight.width}
                height={spotlight.height}
                rx={spotlight.borderRadius}
                ry={spotlight.borderRadius}
                fill="black"
                style={{ transition: spotlightTransition }}
              />
            )}
          </mask>
        </defs>
        <rect
          width="100%"
          height="100%"
          fill={isSummaryStage || !spotlight ? "rgba(4, 16, 11, 0.74)" : "rgba(4, 16, 11, 0.72)"}
          mask={`url(#${maskId})`}
        />
      </svg>

      {/* Prominent Emerald Border & Subtle Green Glow matching target dimensions & corner radius 1:1 */}
      {spotlight && !isSummaryStage && (
        <div
          aria-hidden="true"
          data-testid="tour-spotlight-ring"
          style={{
            top: spotlight.top,
            left: spotlight.left,
            width: spotlight.width,
            height: spotlight.height,
            borderRadius: spotlight.borderRadius,
            border: "2px solid rgba(16, 185, 129, 0.96)",
            boxShadow:
              "0 0 0 4px rgba(16, 185, 129, 0.22), 0 0 28px rgba(16, 185, 129, 0.35)",
            transition: spotlightTransition,
          }}
          className="pointer-events-none fixed z-[85]"
        />
      )}

      {/* Floating Interactive Presentation Card */}
      <AnimatePresence mode="wait">
        {panelVisible && (
          <motion.div
            key={`${mode}-${step.id}`}
            ref={setCardNode}
            tabIndex={-1}
            initial={
              shouldReduceMotion
                ? { opacity: 1 }
                : { opacity: 0, y: 10, scale: 0.985 }
            }
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={
              shouldReduceMotion
                ? { opacity: 0 }
                : { opacity: 0, y: -6, scale: 0.985 }
            }
            transition={
              shouldReduceMotion
                ? { duration: 0.01 }
                : { duration: 0.22, ease: ECO_EASE }
            }
            role="dialog"
            aria-modal="false"
            aria-labelledby="guided-tour-step-title"
            data-testid="guided-tour-card"
            data-tour-mode={mode}
            style={{
              top: cardPos.top,
              left: cardPos.left,
              width: desiredCardWidth,
              maxHeight: "calc(100vh - 28px)",
            }}
            className="pointer-events-auto fixed z-[86] flex flex-col overflow-hidden rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] shadow-[0_24px_60px_-16px_rgba(4,20,14,0.58)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#10B981]"
          >
            {/* Top precision progress bar */}
            <div className="h-1 w-full shrink-0 bg-[var(--eco-surface-alt)]">
              <div
                style={{ width: `${progressPct}%` }}
                className="h-full bg-gradient-to-r from-[#059669] to-[#10B981] transition-[width] duration-300 ease-out"
              />
            </div>

            <div
              ref={cardScrollRef}
              data-tour-card-scroll="true"
              className="overflow-y-auto overscroll-contain p-4 sm:p-5"
            >
              {/* Header: Chapter label + Pause/Restart/Close */}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--eco-emerald-text)]">
                    <span className="inline-flex items-center gap-1">
                      <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                      {isBn ? step.chapterBn : step.chapter}
                    </span>
                    <span className="text-[var(--eco-border)]" aria-hidden="true">·</span>
                    <span className="tabular-nums text-[var(--eco-ink-muted)]">
                      {safeIndex + 1} / {steps.length}
                    </span>
                  </div>
                  <h2
                    id="guided-tour-step-title"
                    className="font-display mt-1.5 text-[18px] font-semibold leading-snug tracking-tight text-[var(--eco-ink)]"
                  >
                    {isBn ? step.titleBn : step.title}
                  </h2>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={onTogglePause}
                    data-testid="tour-pause-btn"
                    title={isBn ? "প্রেজেন্টেশন বিরত রাখুন" : "Pause & explore freely"}
                    aria-label={isBn ? "বিরতি দিন" : "Pause walkthrough"}
                    className="eco-btn inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-ink)]"
                  >
                    <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={handleRestartTour}
                    data-testid="tour-restart-btn"
                    title={isBn ? "শুরু থেকে চালান" : "Restart presentation"}
                    aria-label={isBn ? "শুরু থেকে চালান" : "Restart presentation"}
                    className="eco-btn inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-ink)]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={onSkip}
                    data-testid="tour-close-btn"
                    title={isBn ? "প্রেজেন্টেশন বন্ধ করুন" : "Exit presentation"}
                    aria-label={isBn ? "বন্ধ করুন" : "Exit presentation"}
                    className="eco-btn inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-ink)]"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Description */}
              <p className="mt-2.5 text-[13px] leading-relaxed text-[var(--eco-ink-muted)]">
                {isBn ? step.descriptionBn : step.description}
              </p>

              {/* Concise real-feature highlights */}
              {step.highlights && step.highlights.length > 0 && !isSummaryStage && (
                <ul className="mt-3 space-y-1.5 border-t border-[var(--eco-border-subtle)] pt-2.5 text-xs text-[var(--eco-ink)]">
                  {(isBn && step.highlightsBn ? step.highlightsBn : step.highlights).map(
                    (item, idx) => (
                      <li key={idx} className="flex items-start gap-2 leading-relaxed">
                        <CheckCircle2
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--eco-emerald-text)]"
                          aria-hidden="true"
                        />
                        <span>{item}</span>
                      </li>
                    )
                  )}
                </ul>
              )}

              {/* Live status feedback from real scanner state */}
              {liveFeedback && !isSummaryStage && (
                <div
                  data-testid="tour-live-feedback"
                  className={`mt-3 flex items-start gap-2 rounded-xl border px-3 py-2 text-xs leading-snug ${
                    liveFeedback.tone === "warn"
                      ? "border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] text-[var(--eco-warn-text)]"
                      : liveFeedback.tone === "success"
                        ? "border-[var(--eco-emerald-text)]/30 bg-[var(--eco-sage)]/65 text-[var(--eco-ink)]"
                        : "border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] text-[var(--eco-ink-muted)]"
                  }`}
                >
                  {liveFeedback.tone === "busy" ? (
                    <Loader2
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-[var(--eco-emerald-text)]"
                      aria-hidden="true"
                    />
                  ) : liveFeedback.tone === "warn" ? (
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <CheckCircle2
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--eco-emerald-text)]"
                      aria-hidden="true"
                    />
                  )}
                  <span className="font-medium">{liveFeedback.message}</span>
                </div>
              )}

              {/* Live contextual action buttons */}
              {stageActions}

              {/* Try-it interactive hint */}
              {step.tryItHint && !isSummaryStage && (
                <p className="mt-2.5 text-[11px] font-medium text-[var(--eco-emerald-text)]">
                  {isBn ? step.tryItHintBn ?? step.tryItHint : step.tryItHint}
                </p>
              )}

              {/* Stage 12 End-to-End Journey Summary Block */}
              {isSummaryStage && (
                <div className="mt-4 space-y-3" data-testid="tour-journey-summary">
                  <div className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] p-3.5">
                    <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--eco-emerald-text)]">
                      {isBn ? "সম্পূর্ণ এন্ড-টু-এন্ড প্রবাহ" : "End-to-End Product Flow"}
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] font-semibold text-[var(--eco-ink)]">
                      {(isBn
                        ? [
                            "ছবি ইনপুট",
                            "মাল্টি-অবজেক্ট শনাক্তকরণ",
                            "বস্তু বিশ্লেষণ",
                            "নিষ্পত্তি ও রিপোর্ট",
                            "রিসাইক্লিং ও মিশন",
                          ]
                        : [
                            "IMAGE",
                            "MULTI-OBJECT DETECTION",
                            "OBJECT INFORMATION",
                            "DISPOSAL GUIDANCE",
                            "PRACTICAL WASTE MANAGEMENT",
                          ]
                      ).map((node, idx, arr) => (
                        <React.Fragment key={node}>
                          <span className="rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2 py-1">
                            {node}
                          </span>
                          {idx < arr.length - 1 && (
                            <ArrowRight
                              className="h-3 w-3 shrink-0 text-[var(--eco-emerald-text)]"
                              aria-hidden="true"
                            />
                          )}
                        </React.Fragment>
                      ))}
                    </div>
                  </div>

                  {/* Live verified session stats */}
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-2.5">
                      <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--eco-ink-muted)]">
                        {isBn ? "শনাক্ত বস্তু" : "Detected Items"}
                      </p>
                      <p className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[var(--eco-ink)]">
                        {scannerSnapshot.totalObjects}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-2.5">
                      <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--eco-ink-muted)]">
                        {isBn ? "বর্জ্য শ্রেণি" : "Waste Streams"}
                      </p>
                      <p className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[var(--eco-ink)]">
                        {scannerSnapshot.detectedCategoriesCount}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-2.5">
                      <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--eco-ink-muted)]">
                        {isBn ? "সংরক্ষিত স্ক্যান" : "Saved Scans"}
                      </p>
                      <p className="mt-0.5 font-mono text-lg font-bold tabular-nums text-[var(--eco-emerald-text)]">
                        {scannerSnapshot.savedCount}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onNavigateSection("scanner");
                        onComplete();
                      }}
                      data-testid="tour-summary-return-scanner-btn"
                      className="eco-btn inline-flex min-h-[36px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--eco-emerald)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
                    >
                      <ScanLine className="h-3.5 w-3.5" aria-hidden="true" />
                      {isBn ? "লাইভ স্ক্যানারে ফিরুন" : "Return to Live Scanner"}
                    </button>
                    <button
                      type="button"
                      onClick={handleRestartTour}
                      data-testid="tour-summary-restart-btn"
                      className="eco-btn inline-flex min-h-[36px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)]"
                    >
                      <RotateCcw className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                      {isBn ? "আবার শুরু করুন" : "Restart Presentation"}
                    </button>
                  </div>
                </div>
              )}

              {/* Clickable Stage Progress Indicator */}
              <div
                className="mt-4 flex items-center gap-1"
                role="tablist"
                aria-label={isBn ? "প্রেজেন্টেশন ধাপসমূহ" : "Walkthrough stages"}
              >
                {steps.map((s, idx) => {
                  const isCurrent = idx === safeIndex;
                  const isDone = idx < safeIndex;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      role="tab"
                      aria-selected={isCurrent}
                      aria-label={`${idx + 1}. ${isBn ? s.titleBn : s.title}`}
                      title={`${idx + 1}. ${isBn ? s.titleBn : s.title}`}
                      data-testid={`tour-progress-dot-${idx}`}
                      onClick={() => onStepChange(idx)}
                      className={`h-1.5 flex-1 cursor-pointer rounded-full transition-all ${
                        isCurrent
                          ? "bg-[var(--eco-emerald)]"
                          : isDone
                            ? "bg-[var(--eco-emerald)]/45 hover:bg-[var(--eco-emerald)]/75"
                            : "bg-[var(--eco-border)] hover:bg-[var(--eco-ink-muted)]/45"
                      }`}
                    />
                  );
                })}
              </div>

              {/* Navigation Footer: Previous, Skip, Exit, Next / Finish */}
              <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--eco-border-subtle)] pt-3">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onStepChange(safeIndex - 1)}
                    disabled={isFirst}
                    data-testid="tour-prev-btn"
                    className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-2.5 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    {isBn ? "পূর্ববর্তী" : "Previous"}
                  </button>

                  {!isLast && (
                    <button
                      type="button"
                      onClick={() => onStepChange(safeIndex + 1)}
                      data-testid="tour-skip-stage-btn"
                      title={isBn ? "এই ধাপ এড়িয়ে যান" : "Skip this stage"}
                      className="inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-xs font-medium text-[var(--eco-ink-muted)] hover:bg-[var(--eco-surface-alt)] hover:text-[var(--eco-ink)]"
                    >
                      <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                      {isBn ? "এড়িয়ে যান" : "Skip"}
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onSkip}
                    data-testid="tour-exit-btn"
                    className="inline-flex min-h-[34px] shrink-0 cursor-pointer items-center whitespace-nowrap px-2 py-1.5 text-xs font-medium text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                  >
                    {isBn ? "বের হন" : "Exit"}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (isLast) onComplete();
                      else onStepChange(safeIndex + 1);
                    }}
                    data-testid="tour-next-btn"
                    className="eco-btn inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--eco-emerald)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
                  >
                    <span>
                      {isLast
                        ? isBn
                          ? "সম্পন্ন করুন"
                          : "Finish"
                        : isBn
                          ? "পরবর্তী"
                          : "Next"}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
