import React, { useCallback, useEffect, useRef, useState } from "react";
import { Crosshair, Plus, Trash2 } from "lucide-react";
import type { NormalizedXywhBox, YoloTrainingAnnotation } from "../types/intelligence";
import {
  EVO_YOLO_CLASS_CATALOG,
  getEvoYoloClassById,
  pixelCornersToNormalizedXywh,
} from "../utils/intelligenceValidation";

const BOX_COLORS = [
  "#059669",
  "#2563EB",
  "#D97706",
  "#DC2626",
  "#7C3AED",
  "#0891B2",
  "#CA8A04",
  "#DB2777",
  "#16A34A",
];

function colorForClassId(classId: number): string {
  return BOX_COLORS[Math.abs(classId) % BOX_COLORS.length];
}

export interface ReferenceContextBox {
  id: string;
  label: string;
  bbox: NormalizedXywhBox;
}

interface SingleBoxProps {
  mode: "single";
  imageUrl: string | null;
  imageAlt: string;
  value: NormalizedXywhBox | null;
  onChange: (next: NormalizedXywhBox | null) => void;
  referenceBoxes?: ReferenceContextBox[];
  activeLabel?: string;
  onImageDimensions?: (dims: { width: number; height: number }) => void;
}

interface MultiBoxProps {
  mode: "multi";
  imageUrl: string | null;
  imageAlt: string;
  annotations: YoloTrainingAnnotation[];
  selectedIndex: number | null;
  onSelectIndex: (index: number | null) => void;
  onChangeAnnotations: (next: YoloTrainingAnnotation[]) => void;
  defaultClassId?: number;
  onImageDimensions?: (dims: { width: number; height: number }) => void;
}

type BoundingBoxEditorCanvasProps = SingleBoxProps | MultiBoxProps;

export const BoundingBoxEditorCanvas: React.FC<BoundingBoxEditorCanvasProps> = (props) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const [imgDims, setImgDims] = useState<{ width: number; height: number } | null>(null);
  const [drawStart, setDrawStart] = useState<{ x: number; y: number } | null>(null);
  const [drawCurrent, setDrawCurrent] = useState<{ x: number; y: number } | null>(null);
  const [isDrawingMode, setIsDrawingMode] = useState<boolean>(props.mode === "single");

  useEffect(() => {
    if (props.mode === "single") {
      setIsDrawingMode(true);
    }
  }, [props.mode]);

  const handleImageLoad = useCallback(() => {
    const img = imgRef.current;
    if (!img || !img.naturalWidth || !img.naturalHeight) return;
    const dims = { width: img.naturalWidth, height: img.naturalHeight };
    setImgDims(dims);
    props.onImageDimensions?.(dims);
  }, [props]);

  const getRelativePoint = useCallback((clientX: number, clientY: number) => {
    const el = imgRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(rect.width, clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, clientY - rect.top));
    return { x, y, width: rect.width, height: rect.height };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDrawingMode) return;
    const pt = getRelativePoint(e.clientX, e.clientY);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrawStart({ x: pt.x, y: pt.y });
    setDrawCurrent({ x: pt.x, y: pt.y });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drawStart) return;
    const pt = getRelativePoint(e.clientX, e.clientY);
    if (!pt) return;
    setDrawCurrent({ x: pt.x, y: pt.y });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drawStart || !drawCurrent) return;
    const pt = getRelativePoint(e.clientX, e.clientY);
    const end = pt ? { x: pt.x, y: pt.y } : drawCurrent;
    const width = pt?.width ?? imgRef.current?.getBoundingClientRect().width ?? 0;
    const height = pt?.height ?? imgRef.current?.getBoundingClientRect().height ?? 0;

    setDrawStart(null);
    setDrawCurrent(null);

    if (width <= 0 || height <= 0) return;
    const nextBox = pixelCornersToNormalizedXywh(
      drawStart.x,
      drawStart.y,
      end.x,
      end.y,
      width,
      height
    );
    if (!nextBox) return;

    if (props.mode === "single") {
      props.onChange(nextBox);
    } else {
      const selectedIdx = props.selectedIndex;
      if (selectedIdx !== null && selectedIdx >= 0 && selectedIdx < props.annotations.length) {
        // Redrawing selected box
        const updated = props.annotations.map((ann, idx) =>
          idx === selectedIdx ? { ...ann, bbox: nextBox } : ann
        );
        props.onChangeAnnotations(updated);
        setIsDrawingMode(false);
      } else {
        // Adding a new box for a missed object
        const cls =
          getEvoYoloClassById(props.defaultClassId ?? 6) ?? EVO_YOLO_CLASS_CATALOG[6];
        const nextList: YoloTrainingAnnotation[] = [
          ...props.annotations,
          {
            class_id: cls.class_id,
            class_name: cls.class_name,
            bbox: nextBox,
            sourceObjectId: `ADMIN-${props.annotations.length + 1}`,
          },
        ];
        props.onChangeAnnotations(nextList);
        props.onSelectIndex(nextList.length - 1);
        setIsDrawingMode(false);
      }
    }
  };

  const renderDraftBox = () => {
    if (!drawStart || !drawCurrent || !imgRef.current) return null;
    const rect = imgRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const leftPct = (Math.min(drawStart.x, drawCurrent.x) / rect.width) * 100;
    const topPct = (Math.min(drawStart.y, drawCurrent.y) / rect.height) * 100;
    const widthPct = (Math.abs(drawCurrent.x - drawStart.x) / rect.width) * 100;
    const heightPct = (Math.abs(drawCurrent.y - drawStart.y) / rect.height) * 100;

    return (
      <div
        className="pointer-events-none absolute border-2 border-dashed border-[#34D399] bg-[#10B981]/20"
        style={{
          left: `${leftPct}%`,
          top: `${topPct}%`,
          width: `${widthPct}%`,
          height: `${heightPct}%`,
        }}
      />
    );
  };

  const toStyleRect = (bbox: NormalizedXywhBox) => {
    const left = Math.max(0, (bbox.x_center - bbox.width / 2) * 100);
    const top = Math.max(0, (bbox.y_center - bbox.height / 2) * 100);
    const width = Math.min(100 - left, bbox.width * 100);
    const height = Math.min(100 - top, bbox.height * 100);
    return {
      left: `${left}%`,
      top: `${top}%`,
      width: `${width}%`,
      height: `${height}%`,
    };
  };

  return (
    <div className="space-y-2.5">
      {/* Canvas Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-[var(--eco-ink-muted)]">
          <Crosshair className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
          <span>
            {props.mode === "single"
              ? "Click and drag on the image to draw or adjust the bounding box."
              : isDrawingMode
                ? props.selectedIndex !== null
                  ? `Drawing new bounds for annotation #${props.selectedIndex + 1} — click and drag.`
                  : "Adding new object — click and drag on the untouched original image."
                : "Select a box to edit its class/position, or add a missing object."}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {imgDims && (
            <span className="font-mono text-[11px] tabular-nums text-[var(--eco-ink-muted)]">
              {imgDims.width}×{imgDims.height}px
            </span>
          )}

          {props.mode === "multi" && (
            <>
              <button
                type="button"
                onClick={() => {
                  props.onSelectIndex(null);
                  setIsDrawingMode((prev) => !prev);
                }}
                data-testid="bbox-editor-add-box"
                className={`inline-flex min-h-[28px] cursor-pointer items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  isDrawingMode && props.selectedIndex === null
                    ? "border-[var(--eco-emerald)] bg-[var(--eco-emerald)] text-white"
                    : "border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)]"
                }`}
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                {isDrawingMode && props.selectedIndex === null ? "Drawing New Box…" : "Add Box"}
              </button>

              {props.selectedIndex !== null && (
                <>
                  <button
                    type="button"
                    onClick={() => setIsDrawingMode((prev) => !prev)}
                    data-testid="bbox-editor-redraw-selected"
                    className={`inline-flex min-h-[28px] cursor-pointer items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      isDrawingMode
                        ? "border-[var(--eco-emerald)] bg-[var(--eco-emerald)] text-white"
                        : "border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)]"
                    }`}
                  >
                    <Crosshair className="h-3 w-3" aria-hidden="true" />
                    {isDrawingMode ? "Redrawing…" : "Redraw Selected"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const idx = props.selectedIndex;
                      if (idx === null) return;
                      const next = props.annotations.filter((_, i) => i !== idx);
                      props.onChangeAnnotations(next);
                      props.onSelectIndex(null);
                      setIsDrawingMode(false);
                    }}
                    data-testid="bbox-editor-remove-selected"
                    className="inline-flex min-h-[28px] cursor-pointer items-center gap-1 rounded-md border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--eco-danger-text)] hover:opacity-90"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    Remove
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* Interactive Image Stage */}
      <div
        ref={containerRef}
        className="relative flex min-h-[220px] items-center justify-center overflow-hidden rounded-xl border border-[var(--eco-border)] bg-[#0A1D15] select-none"
      >
        {props.imageUrl ? (
          <div
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            className={`relative inline-block max-h-[380px] max-w-full touch-none ${
              isDrawingMode ? "cursor-crosshair" : "cursor-default"
            }`}
          >
            <img
              ref={imgRef}
              src={props.imageUrl}
              alt={props.imageAlt}
              onLoad={handleImageLoad}
              draggable={false}
              referrerPolicy="no-referrer"
              className="block max-h-[380px] max-w-full object-contain"
            />

            {/* Reference context boxes in single mode */}
            {props.mode === "single" &&
              props.referenceBoxes?.map((refBox) => (
                <div
                  key={refBox.id}
                  className="pointer-events-none absolute border border-white/55 bg-white/5"
                  style={toStyleRect(refBox.bbox)}
                >
                  <span className="absolute -top-4 left-0 bg-black/75 px-1 font-mono text-[9px] text-white/80">
                    {refBox.label}
                  </span>
                </div>
              ))}

            {/* Active single edited/drawn box */}
            {props.mode === "single" && props.value && (
              <div
                data-testid="single-edited-bbox"
                className="pointer-events-none absolute border-2 border-[#34D399] bg-[#10B981]/15"
                style={toStyleRect(props.value)}
              >
                <span className="absolute -top-5 left-0 rounded-t bg-[#059669] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                  {props.activeLabel || "Suggested Box"}
                </span>
              </div>
            )}

            {/* Multi-box admin annotation overlays */}
            {props.mode === "multi" &&
              props.annotations.map((ann, idx) => {
                const isSelected = props.selectedIndex === idx;
                const color = colorForClassId(ann.class_id);
                return (
                  <button
                    key={`${ann.class_id}-${idx}`}
                    type="button"
                    onClick={(ev) => {
                      if (isDrawingMode) return;
                      ev.stopPropagation();
                      props.onSelectIndex(idx);
                    }}
                    className={`absolute text-left transition-shadow ${
                      isDrawingMode ? "pointer-events-none" : "cursor-pointer"
                    }`}
                    style={{
                      ...toStyleRect(ann.bbox),
                      border: `${isSelected ? 3 : 2}px solid ${color}`,
                      backgroundColor: isSelected ? `${color}30` : `${color}12`,
                    }}
                    title={`#${idx + 1} ${ann.class_name} (ID ${ann.class_id})`}
                  >
                    <span
                      className="absolute -top-5 left-0 whitespace-nowrap rounded-t px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white"
                      style={{ backgroundColor: color }}
                    >
                      #{idx + 1} {ann.class_name}
                    </span>
                  </button>
                );
              })}

            {renderDraftBox()}
          </div>
        ) : (
          <p className="px-4 py-8 text-xs text-[#A6BEB0]">
            Original image preview is unavailable. Refresh signed URL or verify private bucket access.
          </p>
        )}
      </div>

      {/* Numeric Normalized Coordinates Readout for precision & accessibility */}
      {props.mode === "single" && props.value && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-3 py-2 font-mono text-[11px] tabular-nums text-[var(--eco-ink-muted)]">
          <span>
            evo-normalized-xywh-v1: cx={props.value.x_center.toFixed(4)} · cy=
            {props.value.y_center.toFixed(4)} · w={props.value.width.toFixed(4)} · h=
            {props.value.height.toFixed(4)}
          </span>
          <button
            type="button"
            onClick={() => props.onChange(null)}
            className="cursor-pointer font-sans text-[11px] font-semibold text-[var(--eco-danger-text)] hover:underline"
          >
            Clear box
          </button>
        </div>
      )}
    </div>
  );
};
