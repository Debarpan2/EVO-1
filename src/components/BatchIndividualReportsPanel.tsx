import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  LayoutGrid,
  List,
  Loader2,
  RotateCcw,
} from "lucide-react";
import { MATERIAL_DATABASE, WASTE_CATEGORIES } from "../data/wasteDatabase";
import type { Language, WasteCategory } from "../types/eco";
import type { YoloDetectedObject } from "../types/yolo";
import {
  isBatchItemActive,
  isBatchItemRetryable,
  type BatchImageItem,
} from "../utils/batchScanner";
import {
  classifyAiPipelineStatus,
  getEffectiveObjectCategory,
  type ScannerExperienceMode,
} from "../utils/scannerExperience";
import { DetectionSummaryPanel } from "./DetectionSummaryPanel";
import { MultiLayerVisionViewport } from "./MultiLayerVisionViewport";
import { SelectedObjectAnalysisPanel } from "./SelectedObjectAnalysisPanel";

interface BatchIndividualReportsPanelProps {
  language: Language;
  items: BatchImageItem[];
  experienceMode: ScannerExperienceMode;
  focusedImageId: string | null;
  isBatchRunning: boolean;
  onRetryImage: (id: string) => void;
  onFindCentersForCategory: (category: WasteCategory) => void;
  onOpenDisposalGuide?: (category: WasteCategory) => void;
  onAskEcoGuideAboutObject: (obj: YoloDetectedObject) => void;
}

interface SingleImageReportCardProps {
  language: Language;
  item: BatchImageItem;
  index: number;
  totalCount: number;
  expanded: boolean;
  collapsible?: boolean;
  onToggleExpand?: () => void;
  onPrevImage?: () => void;
  onNextImage?: () => void;
  experienceMode: ScannerExperienceMode;
  isBatchRunning: boolean;
  onRetryImage: (id: string) => void;
  onFindCentersForCategory: (category: WasteCategory) => void;
  onOpenDisposalGuide?: (category: WasteCategory) => void;
  onAskEcoGuideAboutObject: (obj: YoloDetectedObject) => void;
}

function getItemCategorySummary(item: BatchImageItem): Array<{ cat: WasteCategory; count: number }> {
  const counts = item.session?.categoryCounts;
  if (!counts) return [];
  return WASTE_CATEGORIES.map((cat) => ({
    cat,
    count: counts[cat] ?? 0,
  }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count);
}

/**
 * Completely isolated individual image report card.
 * Owns its own `selectedObjectId`, `hoveredObjectId`, `activeCategoryFilter`, and
 * overlay toggles so hovering or clicking inside Image A NEVER leaks into Image B.
 */
function BatchSingleImageReportCard({
  language,
  item,
  index,
  totalCount,
  expanded,
  collapsible = true,
  onToggleExpand,
  onPrevImage,
  onNextImage,
  experienceMode,
  isBatchRunning,
  onRetryImage,
  onFindCentersForCategory,
  onOpenDisposalGuide,
  onAskEcoGuideAboutObject,
}: SingleImageReportCardProps) {
  const isBn = language === "bn";

  // Strictly image-scoped interactive state (zero cross-image contamination)
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const [hoveredObjectId, setHoveredObjectId] = useState<string | null>(null);
  const [activeCategoryFilter, setActiveCategoryFilter] = useState<WasteCategory | null>(null);
  const [showOverlays, setShowOverlays] = useState(true);
  const [showEdges, setShowEdges] = useState(true);
  const [showBoxes, setShowBoxes] = useState(true);
  const [edgeThreshold, setEdgeThreshold] = useState(42);
  const [soundMuted, setSoundMuted] = useState(true);

  const allObjects = item.session?.objects ?? [];
  const categorySummary = useMemo(() => getItemCategorySummary(item), [item]);

  // Default selection to first detected object whenever this image's session updates
  useEffect(() => {
    if (allObjects.length > 0) {
      setSelectedObjectId((prev) =>
        prev && allObjects.some((o) => o.objectId === prev)
          ? prev
          : allObjects[0].objectId
      );
    } else {
      setSelectedObjectId(null);
    }
    setHoveredObjectId(null);
  }, [item.session?.id, allObjects.length]);

  const displayedObjects = useMemo(() => {
    if (!activeCategoryFilter) return allObjects;
    return allObjects.filter(
      (obj) => getEffectiveObjectCategory(obj) === activeCategoryFilter
    );
  }, [activeCategoryFilter, allObjects]);

  const selectedObject =
    allObjects.find((o) => o.objectId === selectedObjectId) ?? allObjects[0] ?? null;

  const isActive = isBatchItemActive(item.status);
  const canRetry = isBatchItemRetryable(item.status);

  const pipelineStatus = useMemo(
    () =>
      classifyAiPipelineStatus({
        onnxStatus: item.yoloResult ? "ready" : isActive ? "loading" : "idle",
        geminiStatus: isActive
          ? "analyzing"
          : item.status === "failed" || item.status === "partial"
            ? "error"
            : item.session?.geminiStatus ?? "idle",
        geminiError: item.error ?? item.session?.geminiError ?? null,
        aiConfigured: true,
        objectCount: allObjects.length,
        modelUsed: item.session?.modelUsed,
      }),
    [allObjects.length, isActive, item.error, item.session, item.status, item.yoloResult]
  );

  const headerContent = (
    <>
      <div className="h-11 w-14 shrink-0 overflow-hidden rounded-lg border border-[var(--eco-border)] bg-[#0A1D15]">
        <img
          src={item.previewUrl}
          alt={item.label}
          className="h-full w-full object-cover"
        />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-[var(--eco-sage)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--eco-emerald-text)]">
            {isBn ? `ছবি #${index + 1}/${totalCount}` : `Image #${index + 1} of ${totalCount}`}
          </span>
          <h3 className="truncate text-sm font-semibold text-[var(--eco-ink-deep)]">
            {item.label}
          </h3>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--eco-ink-muted)]">
          {item.status === "waiting" && (
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3 w-3" aria-hidden="true" />
              {isBn ? "অপেক্ষমান" : "Waiting in batch queue"}
            </span>
          )}
          {isActive && (
            <span className="inline-flex items-center gap-1 font-semibold text-[var(--eco-emerald-text)]">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              {item.stageLabel ||
                (item.status === "retrying"
                  ? isBn
                    ? "পুনরায় চেষ্টা চলছে…"
                    : "Retrying scan…"
                  : isBn
                    ? "বিশ্লেষণ চলছে…"
                    : "Processing image…")}
            </span>
          )}
          {item.status === "completed" && (
            <>
              <span className="inline-flex items-center gap-1 font-semibold text-[var(--eco-emerald-text)]">
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                {isBn
                  ? `${allObjects.length}টি বর্জ্য বস্তু`
                  : `${allObjects.length} ${allObjects.length === 1 ? "object" : "objects"}`}
              </span>
              {categorySummary.slice(0, 4).map(({ cat, count }) => {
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
                    <span className="font-mono font-semibold tabular-nums">{count}</span>
                  </span>
                );
              })}
            </>
          )}
          {item.status === "partial" && (
            <span className="inline-flex items-center gap-1 font-semibold text-[var(--eco-warn-text)]">
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              {isBn ? "আংশিক সম্পন্ন" : "Partially completed"}
              {item.error ? ` — ${item.error}` : ""}
            </span>
          )}
          {item.status === "failed" && (
            <span className="inline-flex items-center gap-1 font-semibold text-[var(--eco-danger-text)]">
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              {item.error || (isBn ? "স্ক্যান ব্যর্থ হয়েছে" : "Scan failed")}
            </span>
          )}
        </div>
      </div>
    </>
  );

  return (
    <article
      id={`batch-report-${item.id}`}
      data-testid={`batch-individual-report-${index + 1}`}
      data-image-id={item.id}
      className="scroll-mt-24 overflow-hidden rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)]"
    >
      {/* Card Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--eco-surface-alt)] px-4 py-3">
        {collapsible && onToggleExpand ? (
          <button
            type="button"
            onClick={onToggleExpand}
            aria-expanded={expanded}
            data-testid={`batch-report-toggle-${index + 1}`}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
          >
            {headerContent}
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-[var(--eco-ink-muted)] transition-transform duration-150 ${
                expanded ? "rotate-180 text-[var(--eco-emerald-text)]" : ""
              }`}
              aria-hidden="true"
            />
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-3">{headerContent}</div>
        )}

        <div className="flex shrink-0 items-center gap-1.5">
          {!collapsible && totalCount > 1 && onPrevImage && onNextImage && (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={onPrevImage}
                disabled={index === 0}
                data-testid="batch-prev-image-btn"
                aria-label={isBn ? "আগের ছবি" : "Previous image"}
                className="eco-btn inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">{isBn ? "আগের" : "Prev"}</span>
              </button>
              <button
                type="button"
                onClick={onNextImage}
                disabled={index >= totalCount - 1}
                data-testid="batch-next-image-btn"
                aria-label={isBn ? "পরের ছবি" : "Next image"}
                className="eco-btn inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <span className="hidden sm:inline">{isBn ? "পরের" : "Next"}</span>
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {canRetry && (
            <button
              type="button"
              disabled={isBatchRunning}
              onClick={() => onRetryImage(item.id)}
              data-testid={`batch-report-retry-${index + 1}`}
              className={`eco-btn inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold hover:opacity-90 disabled:opacity-50 ${
                item.status === "partial"
                  ? "border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] text-[var(--eco-warn-text)]"
                  : "border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] text-[var(--eco-danger-text)]"
              }`}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isBn ? "আবার স্ক্যান করুন" : "Retry Scan"}</span>
            </button>
          )}
        </div>
      </div>

      {/* Expanded Individual Full Report Body */}
      {expanded && (
        <div className="space-y-4 border-t border-[var(--eco-border-subtle)] p-4 sm:p-5">
          {item.status === "waiting" && (
            <div className="rounded-xl border border-dashed border-[var(--eco-border)] bg-[var(--eco-surface-alt)] p-4 text-xs text-[var(--eco-ink-muted)]">
              {isBn
                ? "এই ছবিটি এখনো স্ক্যান করা হয়নি। উপরের 'ব্যাচ বিশ্লেষণ' বাটনে ক্লিক করে সব ছবির স্ক্যান শুরু করুন।"
                : "This image is staged and ready. Click the Analyse Batch button to scan all selected images."}
            </div>
          )}

          {isActive && (
            <div className="flex items-center gap-3 rounded-xl border border-[var(--eco-emerald-text)]/35 bg-[var(--eco-sage)]/55 p-4 text-xs text-[var(--eco-ink)]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--eco-emerald-text)]" aria-hidden="true" />
              <div>
                <p className="font-semibold">
                  {item.stageLabel ||
                    (item.status === "retrying"
                      ? isBn
                        ? "ছবিটি পুনরায় বিশ্লেষণ হচ্ছে…"
                        : "Retrying AI classification…"
                      : isBn
                        ? "এআই বিশ্লেষণ চলছে…"
                        : "Running worker CV + Gemini Vision pipeline…")}
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--eco-ink-muted)]">
                  {isBn
                    ? "অফ-মেইন-থ্রেড YOLO লোকালাইজেশন, Sobel এজ ও Gemini Vision স্বাধীনভাবে চলছে।"
                    : "Running off-main-thread YOLO localization, Sobel edges, and Gemini Vision independently for this image."}
                </p>
              </div>
            </div>
          )}

          {item.status === "failed" && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] p-4 text-xs text-[var(--eco-danger-text)]">
              <div className="space-y-1">
                <p className="font-semibold">
                  {isBn ? "এই ছবির স্ক্যান ব্যর্থ হয়েছে" : "Scan failed for this image"}
                </p>
                <p className="text-[11px] opacity-90">
                  {item.error ||
                    "An error occurred while analysing this image. Other images in the batch were unaffected."}
                </p>
              </div>
              <button
                type="button"
                disabled={isBatchRunning}
                onClick={() => onRetryImage(item.id)}
                className="eco-btn inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isBn ? "শুধু এই ছবি আবার স্ক্যান করুন" : "Retry Scan"}</span>
              </button>
            </div>
          )}

          {item.status === "partial" && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] p-4 text-xs text-[var(--eco-warn-text)]">
              <div className="space-y-1">
                <p className="font-semibold">
                  {isBn
                    ? "আংশিক সম্পন্ন — এআই শ্রেণিবিন্যাস সম্পন্ন হয়নি"
                    : "Partially completed — AI classification did not complete"}
                </p>
                <p className="text-[11px] opacity-90">
                  {item.error ||
                    "Local YOLO candidate regions are shown below as unclassified boxes and are excluded from confirmed totals."}
                </p>
              </div>
              <button
                type="button"
                disabled={isBatchRunning}
                onClick={() => onRetryImage(item.id)}
                className="eco-btn inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isBn ? "শুধু এই ছবি আবার স্ক্যান করুন" : "Retry Scan"}</span>
              </button>
            </div>
          )}

          {(item.status === "completed" || item.status === "partial") && item.session && (
            <>
              {item.session.sceneSummary && (
                <p className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--eco-ink)]">
                  <strong className="text-[var(--eco-emerald-text)]">
                    {isBn ? "ছবির সারসংক্ষেপ:" : "Scene Summary:"}
                  </strong>{" "}
                  {item.session.sceneSummary}
                </p>
              )}

              <MultiLayerVisionViewport
                language={language}
                isPipelineBusy={false}
                previewUrl={item.previewUrl}
                imageAlt={item.label}
                onnxStatus={item.yoloResult ? "ready" : "idle"}
                yoloProposalCount={item.yoloResult?.proposals.length ?? 0}
                onnxError={null}
                isGeminiAnalyzing={false}
                sobelMap={item.sobelMap}
                objects={displayedObjects}
                allObjects={allObjects}
                selectedObjectId={selectedObjectId}
                hoveredObjectId={hoveredObjectId}
                activeCategoryFilter={activeCategoryFilter}
                showOverlays={showOverlays}
                showEdges={showEdges}
                showBoxes={showBoxes}
                edgeThreshold={edgeThreshold}
                soundMuted={soundMuted}
                experienceMode={experienceMode}
                onToggleOverlays={() => setShowOverlays((prev) => !prev)}
                onToggleEdges={() => setShowEdges((prev) => !prev)}
                onToggleBoxes={() => setShowBoxes((prev) => !prev)}
                onEdgeThresholdChange={setEdgeThreshold}
                onToggleSound={() => setSoundMuted((prev) => !prev)}
                onSelectObject={setSelectedObjectId}
                onHoverObject={setHoveredObjectId}
                onSelectCategoryFilter={setActiveCategoryFilter}
                onRetryOnnx={() => onRetryImage(item.id)}
              />

              <DetectionSummaryPanel
                language={language}
                objects={allObjects}
                categoryCounts={item.session.categoryCounts}
                categoryAreaPct={item.session.categoryAreaPct}
                selectedObjectId={selectedObjectId}
                hoveredObjectId={hoveredObjectId}
                activeCategoryFilter={activeCategoryFilter}
                pipelineStatus={pipelineStatus}
                experienceMode={experienceMode}
                isBusy={isBatchRunning}
                onSelectCategory={setActiveCategoryFilter}
                onSelectObject={setSelectedObjectId}
                onHoverObject={setHoveredObjectId}
                onFindCentersForCategory={onFindCentersForCategory}
                onAskEcoGuide={onAskEcoGuideAboutObject}
                onRetryGemini={() => onRetryImage(item.id)}
                onRetryLocalCv={() => onRetryImage(item.id)}
              />

              {selectedObject && (
                <SelectedObjectAnalysisPanel
                  language={language}
                  object={selectedObject}
                  scanLabel={item.label}
                  experienceMode={experienceMode}
                  onFindCentersForCategory={onFindCentersForCategory}
                  onOpenDisposalGuide={onOpenDisposalGuide}
                  onAskEcoGuide={onAskEcoGuideAboutObject}
                  onRetryAnalysis={() => onRetryImage(item.id)}
                  isRetrying={isBatchRunning}
                />
              )}
            </>
          )}
        </div>
      )}
    </article>
  );
}

export function BatchIndividualReportsPanel({
  language,
  items,
  experienceMode,
  focusedImageId,
  isBatchRunning,
  onRetryImage,
  onFindCentersForCategory,
  onOpenDisposalGuide,
  onAskEcoGuideAboutObject,
}: BatchIndividualReportsPanelProps) {
  const isBn = language === "bn";
  const [viewMode, setViewMode] = useState<"focused" | "stacked">("focused");
  const [activeImageId, setActiveImageId] = useState<string | null>(items[0]?.id ?? null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  // Sync active tab or expanded card whenever user clicks "View Report" in the Combined Report
  useEffect(() => {
    if (!focusedImageId) return;
    if (items.some((it) => it.id === focusedImageId)) {
      setActiveImageId(focusedImageId);
      setExpandedIds((prev) => ({ ...prev, [focusedImageId]: true }));
      window.requestAnimationFrame(() => {
        const el =
          document.getElementById(`batch-report-${focusedImageId}`) ??
          document.getElementById("batch-individual-reports-anchor");
        el?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }, [focusedImageId, items]);

  // Keep activeImageId valid if items change or an image is removed
  useEffect(() => {
    if (items.length === 0) {
      setActiveImageId(null);
      return;
    }
    setActiveImageId((prev) =>
      prev && items.some((it) => it.id === prev) ? prev : items[0].id
    );
    setExpandedIds((prev) => {
      const hasAnyExpanded = items.some((it) => prev[it.id]);
      if (hasAnyExpanded) return prev;
      return { ...prev, [items[0].id]: true };
    });
  }, [items]);

  const activeIndex = Math.max(
    0,
    items.findIndex((it) => it.id === activeImageId)
  );
  const activeItem = items[activeIndex] ?? items[0] ?? null;

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleShowAllStacked = () => {
    const next: Record<string, boolean> = {};
    items.forEach((it) => {
      next[it.id] = true;
    });
    setExpandedIds(next);
    setViewMode("stacked");
  };

  const handleCollapseAll = () => {
    setExpandedIds({});
    setViewMode("stacked");
  };

  const handleSelectImageTab = (id: string) => {
    setActiveImageId(id);
    setExpandedIds((prev) => ({ ...prev, [id]: true }));
    if (viewMode === "stacked") {
      window.requestAnimationFrame(() => {
        const el = document.getElementById(`batch-report-${id}`);
        el?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  };

  return (
    <section
      id="batch-individual-reports-anchor"
      aria-label="Individual Batch Image Reports"
      data-testid="batch-individual-reports"
      data-tour="batch-individual-reports"
      className="scroll-mt-24 space-y-3.5"
    >
      {/* Header + View Mode Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--eco-emerald-text)]">
            {isBn ? "প্রতিটি ছবির পৃথক রিপোর্ট" : "Individual Image Reports"}
          </p>
          <h2 className="text-sm font-semibold text-[var(--eco-ink-deep)]">
            {isBn
              ? `${items.length}টি ছবির আলাদা বিশ্লেষণ ও বাউন্ডিং বক্স`
              : `Independent Results for ${items.length} Images`}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div
            role="group"
            aria-label={isBn ? "ফলাফল দেখার ধরন" : "Multi-image display mode"}
            className="inline-flex rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] p-0.5"
          >
            <button
              type="button"
              onClick={() => setViewMode("focused")}
              data-testid="batch-view-focused-btn"
              aria-pressed={viewMode === "focused"}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                viewMode === "focused"
                  ? "bg-[var(--eco-emerald)] text-white"
                  : "text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
              }`}
            >
              <LayoutGrid className="h-3 w-3" aria-hidden="true" />
              <span>{isBn ? "ফোকাসড ভিউ" : "Focused View"}</span>
            </button>
            <button
              type="button"
              onClick={handleShowAllStacked}
              data-testid="batch-expand-all-btn"
              aria-pressed={viewMode === "stacked"}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                viewMode === "stacked"
                  ? "bg-[var(--eco-emerald)] text-white"
                  : "text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
              }`}
            >
              <List className="h-3 w-3" aria-hidden="true" />
              <span>{isBn ? "সব একসাথে" : "Show All"}</span>
            </button>
          </div>

          {viewMode === "stacked" && (
            <button
              type="button"
              onClick={handleCollapseAll}
              data-testid="batch-collapse-all-btn"
              className="eco-btn cursor-pointer rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-ink)]"
            >
              {isBn ? "সব বন্ধ করুন" : "Collapse All"}
            </button>
          )}
        </div>
      </div>

      {/* Interactive Image Selector Strip */}
      <div
        role="tablist"
        aria-label={isBn ? "ব্যাচের ছবি নির্বাচন করুন" : "Select scanned image report"}
        data-testid="batch-image-selector-strip"
        className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-6"
      >
        {items.map((item, idx) => {
          const isActive = item.id === activeItem?.id;
          const objCount = item.session?.totalObjects ?? 0;
          const cats = getItemCategorySummary(item);

          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-testid={`batch-tab-${idx + 1}`}
              onClick={() => handleSelectImageTab(item.id)}
              className={`group flex cursor-pointer flex-col overflow-hidden rounded-xl border text-left transition-all ${
                isActive
                  ? "border-[var(--eco-emerald-text)] bg-[var(--eco-sage)]/45 ring-1 ring-[var(--eco-emerald-text)]/35"
                  : "border-[var(--eco-border)] bg-[var(--eco-surface)] hover:border-[var(--eco-border-strong)] hover:bg-[var(--eco-surface-alt)]"
              }`}
            >
              <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#0A1D15]">
                <img
                  src={item.previewUrl}
                  alt={item.label}
                  className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                />
                <span className="absolute left-1.5 top-1.5 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                  #{idx + 1}
                </span>
                <span className="absolute right-1.5 top-1.5 inline-flex items-center rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  {isBatchItemActive(item.status) ? (
                    <Loader2 className="h-3 w-3 animate-spin text-emerald-300" aria-hidden="true" />
                  ) : item.status === "completed" ? (
                    <span className="font-mono tabular-nums text-emerald-300">
                      {objCount} {isBn ? "বস্তু" : objCount === 1 ? "obj" : "objs"}
                    </span>
                  ) : item.status === "partial" ? (
                    <AlertTriangle className="h-3 w-3 text-amber-300" aria-hidden="true" />
                  ) : item.status === "failed" ? (
                    <AlertTriangle className="h-3 w-3 text-rose-300" aria-hidden="true" />
                  ) : (
                    <Clock className="h-3 w-3 text-slate-300" aria-hidden="true" />
                  )}
                </span>
              </div>

              <div className="flex flex-1 flex-col justify-between gap-1 px-2.5 py-2">
                <p
                  className={`truncate text-[11px] font-semibold ${
                    isActive ? "text-[var(--eco-emerald-text)]" : "text-[var(--eco-ink-deep)]"
                  }`}
                >
                  {item.label}
                </p>
                <div className="flex items-center gap-1">
                  {item.status === "completed" && cats.length > 0 ? (
                    cats.slice(0, 5).map(({ cat }) => (
                      <span
                        key={cat}
                        title={MATERIAL_DATABASE[cat].name}
                        className="h-2 w-2 rounded-[2px]"
                        style={{ backgroundColor: MATERIAL_DATABASE[cat].color }}
                        aria-hidden="true"
                      />
                    ))
                  ) : (
                    <span className="text-[10px] capitalize text-[var(--eco-ink-muted)]">
                      {item.status === "completed"
                        ? isBn
                          ? "০ বস্তু"
                          : "0 items"
                        : item.status}
                    </span>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Focused Single-Image Report View (Clean Default) */}
      {viewMode === "focused" && activeItem && (
        <BatchSingleImageReportCard
          key={activeItem.id}
          language={language}
          item={activeItem}
          index={activeIndex}
          totalCount={items.length}
          expanded={true}
          collapsible={false}
          onPrevImage={() => {
            if (activeIndex > 0) {
              setActiveImageId(items[activeIndex - 1].id);
            }
          }}
          onNextImage={() => {
            if (activeIndex < items.length - 1) {
              setActiveImageId(items[activeIndex + 1].id);
            }
          }}
          experienceMode={experienceMode}
          isBatchRunning={isBatchRunning}
          onRetryImage={onRetryImage}
          onFindCentersForCategory={onFindCentersForCategory}
          onOpenDisposalGuide={onOpenDisposalGuide}
          onAskEcoGuideAboutObject={onAskEcoGuideAboutObject}
        />
      )}

      {/* Optional All-Stacked View */}
      {viewMode === "stacked" && (
        <div className="space-y-3.5">
          {items.map((item, idx) => (
            <BatchSingleImageReportCard
              key={item.id}
              language={language}
              item={item}
              index={idx}
              totalCount={items.length}
              expanded={Boolean(expandedIds[item.id])}
              collapsible={true}
              onToggleExpand={() => toggleExpand(item.id)}
              experienceMode={experienceMode}
              isBatchRunning={isBatchRunning}
              onRetryImage={onRetryImage}
              onFindCentersForCategory={onFindCentersForCategory}
              onOpenDisposalGuide={onOpenDisposalGuide}
              onAskEcoGuideAboutObject={onAskEcoGuideAboutObject}
            />
          ))}
        </div>
      )}
    </section>
  );
}
