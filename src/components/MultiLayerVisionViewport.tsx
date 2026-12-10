import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  BoxSelect,
  Eye,
  EyeOff,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
  Scan,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { MATERIAL_DATABASE } from "../data/wasteDatabase";
import type { Language, WasteCategory } from "../types/eco";
import type { YoloDetectedObject } from "../types/yolo";
import { isConfirmedClassifiedObject } from "../utils/hybridFusion";
import { ECO_EASE, ECO_SPRING, computeStaggerDelay } from "../utils/motionPresets";
import {
  buildDetectionSummaryData,
  computeContainedImageRect,
  formatConfidencePercent,
  getEffectiveObjectCategory,
  hasValidBoundingBox,
  type ContainedImageRect,
  type ScannerExperienceMode,
} from "../utils/scannerExperience";
import {
  renderSobelEdgesToRgba,
  type SobelGradientMap,
} from "../utils/sobelEdgeDetector";
import { computeYoloLabelPlacements } from "../utils/yoloPipeline";
import { getBoundingBoxVisualStyle } from "../utils/hoverHighlight";
import { InfoTooltip } from "./InfoTooltip";

interface MultiLayerVisionViewportProps {
  language?: Language;
  isPipelineBusy?: boolean;
  previewUrl: string;
  imageAlt: string;
  onnxStatus: "idle" | "loading" | "ready" | "error";
  yoloProposalCount?: number;
  onnxError: string | null;
  isGeminiAnalyzing?: boolean;
  sobelMap: SobelGradientMap | null;
  objects: YoloDetectedObject[];
  allObjects?: YoloDetectedObject[];
  selectedObjectId: string | null;
  hoveredObjectId: string | null;
  activeCategoryFilter?: WasteCategory | null;
  showOverlays?: boolean;
  showEdges: boolean;
  showBoxes: boolean;
  edgeThreshold: number;
  soundMuted: boolean;
  experienceMode?: ScannerExperienceMode;
  onToggleOverlays?: () => void;
  onToggleEdges: () => void;
  onToggleBoxes: () => void;
  onEdgeThresholdChange: (value: number) => void;
  onToggleSound: () => void;
  onSelectObject: (objectId: string) => void;
  onHoverObject: (objectId: string | null) => void;
  onSelectCategoryFilter?: (cat: WasteCategory | null) => void;
  onRetryOnnx: () => void;
}

export function MultiLayerVisionViewport({
  language = "en",
  isPipelineBusy = false,
  previewUrl,
  imageAlt,
  onnxStatus,
  yoloProposalCount = 0,
  onnxError,
  isGeminiAnalyzing = false,
  sobelMap,
  objects,
  allObjects,
  selectedObjectId,
  hoveredObjectId,
  activeCategoryFilter = null,
  showOverlays = true,
  showEdges,
  showBoxes,
  edgeThreshold,
  soundMuted,
  experienceMode = "advanced",
  onToggleOverlays,
  onToggleEdges,
  onToggleBoxes,
  onEdgeThresholdChange,
  onToggleSound,
  onSelectObject,
  onHoverObject,
  onSelectCategoryFilter,
  onRetryOnnx,
}: MultiLayerVisionViewportProps) {
  const isBn = language === "bn";
  const isAdvanced = experienceMode === "advanced";
  const isBusy = isPipelineBusy || onnxStatus === "loading" || isGeminiAnalyzing;
  const edgeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastRenderedSobelRef = useRef<{
    canvas: HTMLCanvasElement;
    sobelMap: SobelGradientMap;
    edgeThreshold: number;
  } | null>(null);
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const baseImageRef = useRef<HTMLImageElement | null>(null);
  const [expandedViewport, setExpandedViewport] = useState(false);
  const [overlayRect, setOverlayRect] = useState<ContainedImageRect | null>(null);
  const [showSlidersDrawer, setShowSlidersDrawer] = useState(
    experienceMode === "advanced"
  );

  useEffect(() => {
    setShowSlidersDrawer(experienceMode === "advanced");
  }, [experienceMode]);

  // Hover and selection are tracked strictly separately so temporary hover never alters selection.

  const boxableObjects = useMemo(
    () => objects.filter((obj) => hasValidBoundingBox(obj.box2d)),
    [objects]
  );

  const legendSummary = useMemo(
    () => buildDetectionSummaryData(allObjects ?? objects),
    [allObjects, objects]
  );

  const measureOverlayRect = useCallback(() => {
    const stage = stageContainerRef.current;
    const img = baseImageRef.current;
    if (!stage || !img) return;
    const cw = stage.clientWidth;
    const ch = stage.clientHeight;
    if (cw <= 0 || ch <= 0) return;

    const nw = img.naturalWidth || cw;
    const nh = img.naturalHeight || ch;
    const rect = computeContainedImageRect(cw, ch, nw, nh);
    setOverlayRect((prev) => {
      if (
        prev &&
        Math.abs(prev.left - rect.left) < 0.5 &&
        Math.abs(prev.top - rect.top) < 0.5 &&
        Math.abs(prev.width - rect.width) < 0.5 &&
        Math.abs(prev.height - rect.height) < 0.5
      ) {
        return prev;
      }
      return rect;
    });
  }, []);

  useEffect(() => {
    const stage = stageContainerRef.current;
    if (!stage || typeof ResizeObserver === "undefined") {
      measureOverlayRect();
      return;
    }
    const observer = new ResizeObserver(() => {
      measureOverlayRect();
    });
    observer.observe(stage);
    window.addEventListener("resize", measureOverlayRect);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measureOverlayRect);
    };
  }, [measureOverlayRect, expandedViewport, previewUrl]);

  useEffect(() => {
    const canvas = edgeCanvasRef.current;
    if (!canvas || !sobelMap || !isAdvanced || !showOverlays || !showEdges) return;

    const cached = lastRenderedSobelRef.current;
    if (
      cached &&
      cached.canvas === canvas &&
      cached.sobelMap === sobelMap &&
      cached.edgeThreshold === edgeThreshold
    ) {
      return;
    }

    const rafId = window.requestAnimationFrame(() => {
      const currentCanvas = edgeCanvasRef.current;
      if (!currentCanvas) return;

      if (
        currentCanvas.width !== sobelMap.width ||
        currentCanvas.height !== sobelMap.height
      ) {
        currentCanvas.width = sobelMap.width;
        currentCanvas.height = sobelMap.height;
      }

      const ctx = currentCanvas.getContext("2d");
      if (!ctx) return;

      const { rgba } = renderSobelEdgesToRgba(sobelMap, edgeThreshold);
      const imgData = ctx.createImageData(sobelMap.width, sobelMap.height);
      imgData.data.set(rgba);
      ctx.putImageData(imgData, 0, 0);

      lastRenderedSobelRef.current = {
        canvas: currentCanvas,
        sobelMap,
        edgeThreshold,
      };
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [sobelMap, edgeThreshold, isAdvanced, showEdges, showOverlays]);

  const labelPlacements = useMemo(
    () => computeYoloLabelPlacements(boxableObjects),
    [boxableObjects]
  );

  const stageHeightClass = expandedViewport
    ? "h-[340px] sm:h-[490px] lg:h-[550px]"
    : "h-[250px] sm:h-[330px] lg:h-[385px]";

  const effectiveShowEdges = isAdvanced && showOverlays && showEdges;
  const effectiveShowBoxes = isAdvanced ? showOverlays && showBoxes : showBoxes;

  return (
    <div
      className="w-full space-y-2.5 text-left"
      data-testid="vision-viewport"
      data-tour="vision-viewport"
    >
      {/* Crisp Layer Toggle Toolbar */}
      <div
        data-tour="vision-layer-toolbar"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-sage)] px-3 py-2"
      >
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label={isAdvanced ? "Computer vision visual layers" : "Detected object labels"}
        >
          {isAdvanced && onToggleOverlays && (
            <button
              type="button"
              onClick={onToggleOverlays}
              aria-pressed={showOverlays}
              title="Toggle all visual detection overlays on or off"
              data-testid="toggle-all-overlays-btn"
              className={`group eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-semibold sm:min-h-[34px] ${
                showOverlays
                  ? "border-[var(--eco-emerald)] bg-[var(--eco-pill-bg)] text-[var(--eco-pill-text)]"
                  : "border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-ink)]"
              }`}
            >
              {showOverlays ? (
                <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <EyeOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              {showOverlays ? (isBn ? "ওভারলে চালু" : "Overlays On") : isBn ? "ওভারলে বন্ধ" : "Overlays Hidden"}
            </button>
          )}

          {isAdvanced && (
            <button
              type="button"
              onClick={onToggleEdges}
              aria-pressed={effectiveShowEdges}
              disabled={!showOverlays}
              title="Show or hide Layer B Sobel edge contours"
              data-testid="toggle-edges-btn"
              className={`group eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-semibold disabled:opacity-45 sm:min-h-[34px] ${
                effectiveShowEdges
                  ? "border-[var(--eco-focus-card-border)] bg-[var(--eco-focus-card)] text-[#67E8F9] shadow-xs"
                  : "border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-ink)]"
              }`}
            >
              <Scan className="eco-icon-hover h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {isBn ? "এজ" : "Edges"}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleBoxes}
            aria-pressed={effectiveShowBoxes}
            disabled={isAdvanced && !showOverlays}
            title={
              isAdvanced
                ? "Show or hide interactive multi-object bounding boxes"
                : "Show or hide detected item boxes on the photo"
            }
            data-testid="toggle-boxes-btn"
            className={`group eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-semibold disabled:opacity-45 sm:min-h-[34px] ${
              effectiveShowBoxes
                ? "border-[var(--eco-lime-tint-border)] bg-[var(--eco-lime-tint-bg)] text-[var(--eco-lime-tint-text)] shadow-xs"
                : "border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-ink)]"
            }`}
          >
            <BoxSelect className="eco-icon-hover h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {isAdvanced
              ? isBn
                ? `বক্স (${boxableObjects.length})`
                : `Boxes (${boxableObjects.length})`
              : isBn
                ? `শনাক্ত বক্স (${boxableObjects.length})`
                : `Item Boxes (${boxableObjects.length})`}
          </button>

          {isAdvanced && (
            <InfoTooltip
              label={isBn ? "ভিজ্যুয়াল শনাক্তকরণ ওভারলে ব্যাখ্যা" : "Explain visual detection overlays"}
              title={isBn ? "ভিজ্যুয়াল ওভারলে ও বাউন্ডিং বক্স" : "Visual Overlays & Bounding Boxes"}
              body={
                isBn
                  ? "এজ বস্তুর সীমারেখা দেখায় এবং বক্স প্রতিটি শনাক্তকৃত বস্তু ঘিরে রাখে। যেকোনো বক্সে ক্লিক করলে বিস্তারিত করণীয় দেখা যাবে।"
                  : "Edges trace object outlines via off-main-thread Sobel filters, and Boxes frame each detected item. Click any box or label to inspect its disposal steps."
              }
              align="left"
              testId="tooltip-vision-overlays"
            />
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setExpandedViewport((prev) => !prev)}
            aria-pressed={expandedViewport}
            data-testid="toggle-viewport-zoom-btn"
            title={expandedViewport ? "Compact viewport height" : "Expand viewport height"}
            className="eco-btn inline-flex h-[38px] cursor-pointer items-center gap-1 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2.5 text-xs font-medium text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-ink)] sm:h-[34px]"
          >
            {expandedViewport ? (
              <>
                <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">{isBn ? "মানানসই" : "Fit"}</span>
              </>
            ) : (
              <>
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">{isBn ? "বড় করুন" : "Expand"}</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onToggleSound}
            aria-label={soundMuted ? "Unmute scan completion ping" : "Mute scan completion ping"}
            aria-pressed={!soundMuted}
            data-testid="toggle-sound-btn"
            title={soundMuted ? "Scan ping muted" : "Scan ping enabled"}
            className="group eco-btn inline-flex h-[38px] w-[38px] cursor-pointer items-center justify-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)] sm:h-[34px] sm:w-[34px]"
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={soundMuted ? "muted" : "sound"}
                initial={{ opacity: 0, scale: 0.75 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.75 }}
                transition={{ duration: 0.14 }}
                className="flex items-center justify-center"
              >
                {soundMuted ? (
                  <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                )}
              </motion.span>
            </AnimatePresence>
          </button>

          {isAdvanced && (
            <button
              type="button"
              onClick={onRetryOnnx}
              disabled={isBusy}
              aria-busy={onnxStatus === "loading"}
              aria-label={isBn ? "স্থানীয় ONNX সেগমেন্টেশন পুনরায় চালান" : "Re-run local ONNX segmentation"}
              data-testid="rerun-local-cv-btn"
              className="group eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[34px]"
            >
              {onnxStatus === "loading" ? (
                <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--eco-emerald-text)]" aria-hidden="true" />
              ) : (
                <RefreshCw className="eco-icon-hover h-3 w-3 shrink-0" aria-hidden="true" />
              )}
              {onnxStatus === "loading"
                ? isBn
                  ? "স্থানীয় CV চলছে…"
                  : "Running Local CV…"
                : isBn
                  ? "স্থানীয় CV পুনরায়"
                  : "Re-run Local CV"}
            </button>
          )}
        </div>
      </div>

      {/* Main Pixel-Locked Stacked Multi-Layer Deep Forest Viewport */}
      <motion.div
        key={previewUrl}
        initial={{ opacity: 0, scale: 0.985 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.3, ease: ECO_EASE }}
        className="relative overflow-hidden rounded-xl border border-[var(--eco-focus-card-border)] bg-[#0A1D15] p-3"
      >
        <div
          ref={stageContainerRef}
          data-testid="vision-stage-container"
          className={`relative mx-auto flex w-full items-center justify-center overflow-hidden rounded-lg ${stageHeightClass}`}
        >
          {/* Base Photo */}
          <img
            ref={baseImageRef}
            src={previewUrl}
            alt={imageAlt}
            onLoad={measureOverlayRect}
            referrerPolicy="no-referrer"
            data-testid="vision-base-image"
            className="block h-full w-full select-none object-contain"
          />

          {/* Pixel-locked Overlay Stage strictly matching rendered object-contain image dimensions */}
          {overlayRect && overlayRect.width > 0 && overlayRect.height > 0 && (
            <div
              data-testid="vision-overlay-stage"
              style={{
                left: `${overlayRect.left}px`,
                top: `${overlayRect.top}px`,
                width: `${overlayRect.width}px`,
                height: `${overlayRect.height}px`,
              }}
              className="absolute"
            >
              {/* Layer B: Off-Main-Thread Sobel Gradient Wireframe Edge Canvas */}
              {sobelMap && effectiveShowEdges && (
                <canvas
                  ref={edgeCanvasRef}
                  aria-label="Sobel edge contour overlay"
                  data-testid="layer-edge-canvas"
                  className="pointer-events-none absolute inset-0 h-full w-full transition-opacity duration-200"
                />
              )}

              {/* Layer C (Geometry): Interactive Bounding Boxes SVG */}
              {effectiveShowBoxes && boxableObjects.length > 0 && (
                <svg
                  viewBox="0 0 1000 1000"
                  preserveAspectRatio="none"
                  aria-label="Multi-object waste detection bounding boxes"
                  data-testid="layer-bounding-boxes"
                  className="absolute inset-0 h-full w-full"
                >
                  {boxableObjects.map((obj, idx) => {
                    const [ymin, xmin, ymax, xmax] = obj.box2d;
                    const w = Math.max(8, xmax - xmin);
                    const h = Math.max(8, ymax - ymin);
                    const isConfirmed = isConfirmedClassifiedObject(obj);
                    const cat = isConfirmed ? getEffectiveObjectCategory(obj) : null;
                    const guide = cat ? MATERIAL_DATABASE[cat] : null;
                    const color = !isConfirmed
                      ? "#F59E0B"
                      : obj.accentColor || guide?.color || "#10B981";
                    const isSelected = selectedObjectId === obj.objectId;
                    const isHovered = hoveredObjectId === obj.objectId;
                    const hasAnyHovered = hoveredObjectId !== null;
                    const boxStyle = getBoundingBoxVisualStyle({
                      baseColor: color,
                      isHovered,
                      isSelected,
                      hasAnyHovered,
                    });
                    const cornerLen = Math.min(28, w * 0.24, h * 0.24);
                    const confText = formatConfidencePercent(obj);
                    const polygonPoints =
                      Array.isArray(obj.polygon) && obj.polygon.length >= 3
                        ? obj.polygon.map(([px, py]) => `${px},${py}`).join(" ")
                        : null;

                    return (
                      <g
                        key={obj.objectId}
                        tabIndex={0}
                        role="button"
                        aria-pressed={isSelected}
                        aria-label={`Highlight ${obj.displayLabel} (${
                          guide ? guide.name : "Unclassified region"
                        }${confText ? `, ${confText} confidence` : ""})`}
                        data-testid={`bbox-${obj.objectId}`}
                        data-tour={isSelected ? "selected-bbox" : undefined}
                        data-highlighted={isSelected || isHovered ? "true" : "false"}
                        data-hovered={isHovered ? "true" : "false"}
                        data-selected={isSelected ? "true" : "false"}
                        data-stroke={boxStyle.stroke}
                        data-provisional={!isConfirmed ? "true" : "false"}
                        className="cursor-pointer focus:outline-none"
                        style={{
                          opacity: boxStyle.boxOpacity,
                          transition: "opacity 150ms ease",
                        }}
                        onMouseEnter={() => onHoverObject(obj.objectId)}
                        onMouseLeave={() => onHoverObject(null)}
                        onFocus={() => onHoverObject(obj.objectId)}
                        onBlur={() => onHoverObject(null)}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectObject(obj.objectId);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onSelectObject(obj.objectId);
                          } else if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                            e.preventDefault();
                            const nextObj =
                              boxableObjects[(idx + 1) % boxableObjects.length];
                            if (nextObj) onSelectObject(nextObj.objectId);
                          } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                            e.preventDefault();
                            const prevObj =
                              boxableObjects[
                                (idx - 1 + boxableObjects.length) %
                                  boxableObjects.length
                              ];
                            if (prevObj) onSelectObject(prevObj.objectId);
                          }
                        }}
                      >
                        <rect
                          x={xmin}
                          y={ymin}
                          width={w}
                          height={h}
                          rx={8}
                          fill="transparent"
                          fillOpacity={0}
                          stroke={boxStyle.stroke}
                          strokeWidth={boxStyle.strokeWidth}
                          strokeDasharray={!isConfirmed ? "7 5" : undefined}
                          vectorEffect="non-scaling-stroke"
                          data-testid={`bbox-rect-${obj.objectId}`}
                          style={{
                            transition: "stroke 120ms ease, stroke-width 120ms ease",
                          }}
                        />

                        {polygonPoints && (
                          <polygon
                            points={polygonPoints}
                            fill="transparent"
                            fillOpacity={0}
                            stroke={boxStyle.stroke}
                            strokeWidth={isHovered ? 3.2 : 1.8}
                            vectorEffect="non-scaling-stroke"
                            pointerEvents="none"
                            style={{
                              transition: "stroke 120ms ease, stroke-width 120ms ease",
                            }}
                          />
                        )}

                        {isSelected && (
                          <path
                            d={`
                              M ${xmin} ${ymin + cornerLen} L ${xmin} ${ymin} L ${xmin + cornerLen} ${ymin}
                              M ${xmax - cornerLen} ${ymin} L ${xmax} ${ymin} L ${xmax} ${ymin + cornerLen}
                              M ${xmax} ${ymax - cornerLen} L ${xmax} ${ymax} L ${xmax - cornerLen} ${ymax}
                              M ${xmin + cornerLen} ${ymax} L ${xmin} ${ymax} L ${xmin} ${ymax - cornerLen}
                            `}
                            fill="none"
                            stroke={boxStyle.stroke}
                            strokeWidth={3.2}
                            strokeLinecap="round"
                            vectorEffect="non-scaling-stroke"
                            pointerEvents="none"
                          />
                        )}
                      </g>
                    );
                  })}
                </svg>
              )}

              {/* Layer C (Crisp Unclipped HTML Labels): Non-distorting interactive badge overlays */}
              {effectiveShowBoxes && boxableObjects.length > 0 && (
                <div className="pointer-events-none absolute inset-0">
                  {boxableObjects.map((obj, idx) => {
                    const isConfirmed = isConfirmedClassifiedObject(obj);
                    const cat = isConfirmed ? getEffectiveObjectCategory(obj) : null;
                    const guide = cat ? MATERIAL_DATABASE[cat] : null;
                    const color = !isConfirmed
                      ? "#F59E0B"
                      : obj.accentColor || guide?.color || "#10B981";
                    const isSelected = selectedObjectId === obj.objectId;
                    const isHovered = hoveredObjectId === obj.objectId;
                    const hasAnyHovered = hoveredObjectId !== null;
                    const boxStyle = getBoundingBoxVisualStyle({
                      baseColor: color,
                      isHovered,
                      isSelected,
                      hasAnyHovered,
                    });
                    const confText = formatConfidencePercent(obj);

                    const placement = labelPlacements[obj.objectId] ?? {
                      x: obj.box2d[1],
                      y: Math.max(8, obj.box2d[0] - 42),
                    };

                    const useRightAnchor = placement.x > 520;
                    const leftPct = Math.max(1, Math.min(54, placement.x / 10));
                    const rightPct = Math.max(
                      1,
                      Math.min(54, 100 - obj.box2d[3] / 10)
                    );
                    const topPct = Math.min(88, Math.max(1, placement.y / 10));
                    const shortLabel =
                      obj.displayLabel.length > 15
                        ? `${obj.displayLabel.slice(0, 14)}…`
                        : obj.displayLabel;

                    return (
                      <motion.div
                        key={obj.objectId}
                        initial={{ opacity: 0, y: -6, scale: 0.96 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        transition={{
                          duration: 0.2,
                          delay: computeStaggerDelay(idx, 0.02, 0.04, 0.25),
                          ease: ECO_EASE,
                        }}
                        style={{
                          ...(useRightAnchor
                            ? { right: `${rightPct}%` }
                            : { left: `${leftPct}%` }),
                          top: `${topPct}%`,
                        }}
                        className={`pointer-events-none absolute max-w-[48%] ${
                          isHovered || isSelected ? "z-20" : "z-10"
                        }`}
                      >
                        <button
                          type="button"
                          aria-pressed={isSelected}
                          data-testid={`bbox-label-${obj.objectId}`}
                          data-hovered={isHovered ? "true" : "false"}
                          onMouseEnter={() => onHoverObject(obj.objectId)}
                          onMouseLeave={() => onHoverObject(null)}
                          onFocus={() => onHoverObject(obj.objectId)}
                          onBlur={() => onHoverObject(null)}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectObject(obj.objectId);
                          }}
                          style={{
                            borderColor: boxStyle.stroke,
                            opacity: boxStyle.labelOpacity,
                            transition: "opacity 150ms ease, border-color 120ms ease",
                          }}
                          className={`pointer-events-auto inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-md border-2 bg-[#0C231A]/94 px-2 py-0.5 font-mono text-[11px] font-semibold leading-tight text-white shadow-sm ${
                            isSelected ? "ring-1 ring-white/80" : ""
                          }`}
                        >
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: boxStyle.stroke }}
                            aria-hidden="true"
                          />
                          <span className="truncate">
                            {String(obj.index).padStart(2, "0")} {shortLabel}
                          </span>
                          {confText !== null && (
                            <span className="shrink-0 text-[#A3E635] tabular-nums">
                              {confText}
                            </span>
                          )}
                        </button>
                      </motion.div>
                    );
                  })}
                </div>
              )}

              {/* Active Multi-Object AI Laser Sweep + Corner Reticle */}
              <AnimatePresence>
                {(onnxStatus === "loading" || isGeminiAnalyzing) && (
                  <motion.div
                    key="scanner-active-sweep"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.18 }}
                    data-testid="scanner-active-reticle"
                    className="pointer-events-none absolute inset-0 overflow-hidden"
                  >
                    <div className="eco-reticle-lock absolute inset-2.5">
                      <span className="absolute left-0 top-0 h-5 w-5 border-l-2 border-t-2 border-[#A3E635]" />
                      <span className="absolute right-0 top-0 h-5 w-5 border-r-2 border-t-2 border-[#A3E635]" />
                      <span className="absolute bottom-0 left-0 h-5 w-5 border-b-2 border-l-2 border-[#A3E635]" />
                      <span className="absolute bottom-0 right-0 h-5 w-5 border-b-2 border-r-2 border-[#A3E635]" />
                    </div>
                    <div className="animate-scan-laser absolute inset-x-0 top-0 h-full">
                      <div className="h-0.5 w-full bg-[#A3E635] shadow-[0_0_12px_2px_rgba(163,230,53,0.75)]" />
                      <div className="h-14 w-full bg-gradient-to-b from-[#10B981]/24 to-transparent" />
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {/* Local Analysis Loading Overlay */}
          <AnimatePresence>
            {onnxStatus === "loading" && (
              <motion.div
                key="onnx-loading"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                data-testid="onnx-loading-overlay"
                className="absolute inset-0 flex items-center justify-center bg-[#0C231A]/65"
              >
                <motion.div
                  initial={{ scale: 0.94, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.94, opacity: 0 }}
                  transition={ECO_SPRING}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#244E3D] bg-[#0C231A]/95 px-3.5 py-2 text-xs font-medium text-white shadow-md"
                >
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#A3E635]" aria-hidden="true" />
                  {isAdvanced
                    ? isBn
                      ? "ওয়ার্কারে YOLO লোকালাইজেশন ও Sobel এজ বিশ্লেষণ চলছে…"
                      : "Running background YOLO localization & Sobel edges…"
                    : isBn
                      ? "আপনার ছবি স্ক্যান করা হচ্ছে…"
                      : "Scanning your image…"}
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Non-blocking AI Detection Indicator */}
          <AnimatePresence>
            {onnxStatus !== "loading" && isGeminiAnalyzing && (
              <motion.div
                key="gemini-analyzing"
                initial={{ opacity: 0, y: -6, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -4, scale: 0.95 }}
                transition={{ duration: 0.18, ease: ECO_EASE }}
                data-testid="gemini-scanning-badge"
                className="pointer-events-none absolute right-2.5 top-2.5 inline-flex items-center gap-2 rounded-lg border border-[#2A5945] bg-[#0C231A]/92 px-3 py-1.5 text-[11px] font-semibold text-white shadow-md"
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#A3E635]" aria-hidden="true" />
                <span>
                  {isAdvanced
                    ? isBn
                      ? "এআই শনাক্তকরণ ও সমন্বয় চলছে…"
                      : "Performing AI detection…"
                    : isBn
                      ? "বস্তু ও শ্রেণি শনাক্ত করা হচ্ছে…"
                      : "Identifying items…"}
                </span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </motion.div>

      {/* Interactive Category Legend */}
      {legendSummary.categories.length > 0 && (
        <div
          data-testid="viewport-category-legend"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-3 py-2 text-xs"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 font-mono text-[11px] font-semibold text-[var(--eco-ink-muted)]">
              {isBn ? "সূচক:" : "Legend:"}
            </span>
            {legendSummary.categories.map((entry) => {
              const isSelectedCat = activeCategoryFilter === entry.category;
              const guide = MATERIAL_DATABASE[entry.category];
              return (
                <button
                  key={entry.category}
                  type="button"
                  onClick={() =>
                    onSelectCategoryFilter?.(isSelectedCat ? null : entry.category)
                  }
                  aria-pressed={isSelectedCat}
                  data-testid={`legend-cat-${entry.category}`}
                  className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors sm:min-h-0 sm:px-2 sm:py-0.5 ${
                    isSelectedCat
                      ? "border-[var(--eco-emerald-text)] bg-[var(--eco-sage)] font-semibold text-[var(--eco-ink)]"
                      : "border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-ink)]"
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
                    style={{ backgroundColor: entry.color }}
                    aria-hidden="true"
                  />
                  <span>{isBn ? guide.nameBn : entry.name}</span>
                  <span className="font-mono tabular-nums text-[var(--eco-emerald-text)]">
                    {entry.count}
                  </span>
                </button>
              );
            })}
          </div>

          {activeCategoryFilter && onSelectCategoryFilter && (
            <button
              type="button"
              onClick={() => onSelectCategoryFilter(null)}
              className="inline-flex min-h-[36px] cursor-pointer items-center px-1 text-[11px] font-semibold text-[var(--eco-emerald-text)] hover:underline sm:min-h-0 sm:px-0"
            >
              {isBn ? "ফিল্টার রিসেট" : "Reset filter"}
            </button>
          )}
        </div>
      )}

      {/* Interactive Layer Controls (Exposed only in Advanced Mode) */}
      {isAdvanced && (
        <div className="overflow-hidden rounded-xl border border-[var(--eco-border)] bg-[var(--eco-sage)] text-xs text-[var(--eco-ink-muted)]">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowSlidersDrawer((prev) => !prev)}
                aria-expanded={showSlidersDrawer}
                data-testid="toggle-cv-sliders-btn"
                className="inline-flex min-h-[38px] cursor-pointer items-center gap-2 font-semibold text-[var(--eco-ink)] hover:text-[var(--eco-emerald-text)] sm:min-h-0"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                <span>
                  {isBn
                    ? "CV ওভারলে টিউনিং (Sobel এজ থ্রেশহোল্ড)"
                    : "CV Overlay Tuning (Sobel Edge Threshold)"}
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-[var(--eco-ink-muted)] transition-transform duration-200 ${
                    showSlidersDrawer ? "rotate-180" : ""
                  }`}
                  aria-hidden="true"
                />
              </button>
              <InfoTooltip
                label={isBn ? "CV ওভারলে স্লাইডার ব্যাখ্যা" : "Explain CV overlay sliders"}
                title={isBn ? "ভিজ্যুয়াল ফাইন-টিউনিং" : "Optional Visual Fine-Tuning"}
                body={
                  isBn
                    ? "এজ থ্রেশহোল্ড পটভূমির হালকা রেখা ফিল্টার করে বস্তুর প্রান্ত স্পষ্টভাবে দেখায়।"
                    : "Edge Threshold filters faint background lines from the off-main-thread Sobel gradient map—defaults work great for most photos."
                }
                align="left"
                testId="tooltip-cv-sliders"
              />
            </div>

            {onnxStatus === "ready" && (
              <span className="whitespace-nowrap font-mono text-[11px] font-medium tabular-nums text-[var(--eco-ink-muted)]">
                YOLO 256×256 ({yoloProposalCount} loc) · Sobel{" "}
                {sobelMap ? `${sobelMap.width}×${sobelMap.height}` : isBn ? "প্রস্তুত" : "ready"}
              </span>
            )}
          </div>

          {showSlidersDrawer && (
            <div
              data-testid="cv-layer-sliders-panel"
              className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3.5 py-2.5"
            >
              <div className="flex flex-wrap items-center gap-5">
                <label className="flex min-h-[36px] items-center gap-2.5 sm:min-h-0">
                  <span className="whitespace-nowrap font-semibold text-[var(--eco-ink)]">
                    {isBn ? "এজ থ্রেশহোল্ড" : "Edge Threshold"}
                  </span>
                  <input
                    type="range"
                    min={15}
                    max={120}
                    step={3}
                    value={edgeThreshold}
                    onChange={(e) => onEdgeThresholdChange(Number(e.target.value))}
                    disabled={!effectiveShowEdges}
                    aria-label="Sobel edge detection threshold"
                    data-testid="edge-threshold-slider"
                    className="h-6 w-28 cursor-pointer accent-[#10B981] disabled:opacity-40 sm:h-1.5 sm:w-24"
                  />
                  <span className="w-7 font-mono text-[11px] font-semibold tabular-nums text-[var(--eco-ink)]">
                    {edgeThreshold}
                  </span>
                </label>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Non-blocking local CV error notice (Advanced Mode only) */}
      {isAdvanced && onnxStatus === "error" && onnxError && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] px-3.5 py-2.5 text-xs text-[var(--eco-warn-text)]"
          role="alert"
        >
          <span>
            {isBn
              ? `স্থানীয় YOLO লোকালাইজেশন ত্রুটি: ${onnxError}`
              : `Local YOLO localization error: ${onnxError}`}
          </span>
          <button
            type="button"
            onClick={onRetryOnnx}
            disabled={isBusy}
            className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1 rounded-lg border border-[var(--eco-warn-border)] bg-[var(--eco-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--eco-warn-text)] hover:bg-[var(--eco-warn-alt-bg)] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-0"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            {isBn ? "পুনরায় চেষ্টা" : "Retry"}
          </button>
        </div>
      )}
    </div>
  );
}
