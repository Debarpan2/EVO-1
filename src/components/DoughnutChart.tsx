import { useMemo, useState } from "react";
import { ScanLine } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { CategoryDistributionItem, Language, WasteCategory } from "../types/eco";
import { MATERIAL_DATABASE } from "../data/wasteDatabase";
import {
  ECO_EASE,
  ECO_SPRING,
  ECO_VIEWPORT,
  computeArcDashOffset,
  computeCircumference,
  computeStaggerDelay,
} from "../utils/motionPresets";

interface DoughnutChartProps {
  language?: Language;
  total: number;
  items: CategoryDistributionItem[];
  selectedCategory: WasteCategory | null;
  onSelectCategory: (cat: WasteCategory | null) => void;
  onStartScan: () => void;
}

interface ArcSegment extends CategoryDistributionItem {
  startAngle: number;
  endAngle: number;
  midAngle: number;
  popX: number;
  popY: number;
}

function polarToCartesian(cx: number, cy: number, radius: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + radius * Math.cos(rad),
    y: cy + radius * Math.sin(rad),
  };
}

function describeAnnularWedge(
  cx: number,
  cy: number,
  innerR: number,
  outerR: number,
  startAngle: number,
  endAngle: number
): string {
  const sweep = Math.min(359.95, Math.max(0.5, endAngle - startAngle));
  const safeEnd = startAngle + sweep;
  const largeArc = sweep > 180 ? 1 : 0;

  const outerStart = polarToCartesian(cx, cy, outerR, startAngle);
  const outerEnd = polarToCartesian(cx, cy, outerR, safeEnd);
  const innerEnd = polarToCartesian(cx, cy, innerR, safeEnd);
  const innerStart = polarToCartesian(cx, cy, innerR, startAngle);

  return [
    `M ${outerStart.x.toFixed(2)} ${outerStart.y.toFixed(2)}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${outerEnd.x.toFixed(2)} ${outerEnd.y.toFixed(2)}`,
    `L ${innerEnd.x.toFixed(2)} ${innerEnd.y.toFixed(2)}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${innerStart.x.toFixed(2)} ${innerStart.y.toFixed(2)}`,
    "Z",
  ].join(" ");
}

export function DoughnutChart({
  language = "en",
  total,
  items,
  selectedCategory,
  onSelectCategory,
  onStartScan,
}: DoughnutChartProps) {
  const isBn = language === "bn";
  const [hoveredCategory, setHoveredCategory] = useState<WasteCategory | null>(null);

  const size = 240;
  const center = size / 2;
  const outerRadius = 98;
  const innerRadius = 68;
  const ringRadius = outerRadius + 9;
  const ringCircumference = computeCircumference(ringRadius);

  const nonZeroItems = useMemo(() => items.filter((item) => item.count > 0), [items]);

  const segments: ArcSegment[] = useMemo(() => {
    if (total === 0) return [];
    const gapDeg = nonZeroItems.length > 1 ? 2.2 : 0;
    let cursor = 0;

    return nonZeroItems.map((item) => {
      const span = (item.count / total) * 360;
      const startAngle = cursor + gapDeg / 2;
      const endAngle = cursor + span - gapDeg / 2;
      const midAngle = cursor + span / 2;
      cursor += span;

      const midRad = ((midAngle - 90) * Math.PI) / 180;
      return {
        ...item,
        startAngle,
        endAngle: Math.max(startAngle + 1, endAngle),
        midAngle,
        popX: Math.cos(midRad) * 6,
        popY: Math.sin(midRad) * 6,
      };
    });
  }, [nonZeroItems, total]);

  const focusedCategory = hoveredCategory ?? selectedCategory;
  const focusedItem = focusedCategory
    ? items.find((i) => i.category === focusedCategory) ?? null
    : null;

  if (total === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-8 text-center">
        <div className="relative flex h-44 w-44 items-center justify-center">
          <svg viewBox="0 0 180 180" className="h-full w-full" aria-hidden="true">
            <circle
              cx="90"
              cy="90"
              r="68"
              fill="none"
              stroke="var(--eco-chart-track)"
              strokeWidth="22"
              strokeDasharray="6 6"
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="font-mono text-2xl font-semibold text-[var(--eco-ink)]">0</span>
            <span className="text-[11px] font-medium text-[var(--eco-ink-muted)]">
              {isBn ? "মোট স্ক্যান" : "Total Scans"}
            </span>
          </div>
        </div>
        <p className="mt-4 max-w-xs text-sm font-semibold text-[var(--eco-ink)]">
          {isBn ? "এখনো কোনো বর্জ্য শ্রেণিবিন্যাস লগ করা হয়নি" : "No classifications logged yet"}
        </p>
        <p className="mt-1 max-w-xs text-xs leading-relaxed text-[var(--eco-ink-muted)]">
          {isBn
            ? "স্ক্যানার ব্যবহার করার সাথে সাথে আপনার বিশ্লেষণ এখানে প্রদর্শিত হবে।"
            : "Your analytics will appear here as you use the scanner."}
        </p>
        <button
          type="button"
          onClick={onStartScan}
          className="eco-btn group mt-4 inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg bg-[var(--eco-emerald)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
        >
          <ScanLine className="eco-icon-hover h-3.5 w-3.5" aria-hidden="true" />
          <span>{isBn ? "প্রথম স্ক্যান শুরু করুন" : "Scan First Item"}</span>
        </button>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 items-center gap-6 sm:grid-cols-12">
      {/* Interactive SVG Annular Doughnut */}
      <div className="relative mx-auto flex items-center justify-center sm:col-span-6">
        <svg
          viewBox={`0 0 ${size} ${size}`}
          className="h-60 w-60 overflow-visible"
          role="img"
          aria-label={`Waste distribution doughnut chart showing ${total} total classifications`}
          data-testid="category-doughnut-chart"
        >
          {/* Subtle animated outer track & progress sweep ring */}
          <circle
            cx={center}
            cy={center}
            r={ringRadius}
            fill="none"
            stroke="var(--eco-border-subtle)"
            strokeWidth="1.5"
          />
          <motion.circle
            cx={center}
            cy={center}
            r={ringRadius}
            fill="none"
            stroke="var(--eco-emerald-text)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={ringCircumference}
            initial={{ strokeDashoffset: ringCircumference, opacity: 0.2 }}
            whileInView={{
              strokeDashoffset: computeArcDashOffset(1, ringCircumference),
              opacity: 0.45,
            }}
            viewport={ECO_VIEWPORT}
            transition={{ duration: 0.75, ease: ECO_EASE }}
            transform={`rotate(-90 ${center} ${center})`}
          />

          {segments.map((seg, idx) => {
            const isSelected = selectedCategory === seg.category;
            const isFocused = focusedCategory === seg.category;
            const isDimmed = focusedCategory !== null && !isFocused;
            const pathD = describeAnnularWedge(
              center,
              center,
              innerRadius,
              isFocused ? outerRadius + 5 : outerRadius,
              seg.startAngle,
              seg.endAngle
            );

            return (
              <motion.path
                key={seg.category}
                d={pathD}
                fill={seg.color}
                stroke={isSelected ? "var(--eco-surface)" : "transparent"}
                strokeWidth={isSelected ? 2.5 : 0}
                initial={{ opacity: 0, scale: 0.85 }}
                whileInView={{
                  opacity: isDimmed ? 0.3 : 1,
                  scale: isFocused ? 1.025 : 1,
                  x: isFocused ? seg.popX : 0,
                  y: isFocused ? seg.popY : 0,
                }}
                viewport={ECO_VIEWPORT}
                transition={{
                  duration: 0.34,
                  delay: focusedCategory ? 0 : computeStaggerDelay(idx, 0.04, 0.055, 0.32),
                  ease: ECO_EASE,
                }}
                style={{ transformOrigin: `${center}px ${center}px` }}
                role="button"
                tabIndex={0}
                data-testid={`doughnut-slice-${seg.category}`}
                aria-label={`${MATERIAL_DATABASE[seg.category].name} slice: ${seg.count} items (${seg.percentage}%)`}
                aria-pressed={isSelected}
                onMouseEnter={() => setHoveredCategory(seg.category)}
                onMouseLeave={() => setHoveredCategory(null)}
                onFocus={() => setHoveredCategory(seg.category)}
                onBlur={() => setHoveredCategory(null)}
                onClick={() =>
                  onSelectCategory(
                    selectedCategory === seg.category ? null : seg.category
                  )
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectCategory(
                      selectedCategory === seg.category ? null : seg.category
                    );
                  }
                }}
                className="cursor-pointer focus:outline-none"
              />
            );
          })}
        </svg>

        {/* Central Dynamic Numerical Readout */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-10 text-center">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={focusedItem ? focusedItem.category : "total"}
              initial={{ opacity: 0, y: 4, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4, scale: 0.96 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="flex flex-col items-center"
            >
              <span
                className="font-mono text-3xl font-semibold tabular-nums text-[var(--eco-ink)]"
                data-testid="doughnut-center-value"
              >
                {focusedItem ? focusedItem.count : total}
              </span>
              <span className="mt-0.5 max-w-[110px] truncate text-xs font-semibold text-[var(--eco-ink)]">
                {focusedItem
                  ? isBn
                    ? MATERIAL_DATABASE[focusedItem.category].nameBn
                    : MATERIAL_DATABASE[focusedItem.category].name
                  : isBn
                    ? "মোট স্ক্যান"
                    : "Total Scans"}
              </span>
              <span className="mt-0.5 max-w-[104px] truncate font-mono text-[10px] font-medium tabular-nums text-[var(--eco-ink-muted)]">
                {focusedItem
                  ? isBn
                    ? `${focusedItem.percentage}% অংশ`
                    : `${focusedItem.percentage}% share`
                  : isBn
                    ? "একটি অংশ বাছাই করুন"
                    : "Select a slice"}
              </span>
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Smooth Live Floating Hover/Selection Tooltip */}
        <AnimatePresence>
          {focusedItem && (
            <motion.div
              key={focusedItem.category}
              initial={{ opacity: 0, y: 6, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.95 }}
              transition={ECO_SPRING}
              data-testid="doughnut-tooltip"
              className="pointer-events-none absolute -top-2 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--eco-focus-card-border)] bg-[var(--eco-focus-card)] px-3 py-1.5 text-xs text-white shadow-lg"
              role="status"
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: focusedItem.color }}
                aria-hidden="true"
              />
              <span className="font-semibold">
                {isBn
                  ? MATERIAL_DATABASE[focusedItem.category].nameBn
                  : MATERIAL_DATABASE[focusedItem.category].name}
              </span>
              <span className="mx-1 opacity-50">·</span>
              <span className="font-mono tabular-nums text-[#A3E635]">
                {focusedItem.count} ({focusedItem.percentage}%)
              </span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Interactive Synchronized Legend */}
      <div className="space-y-1.5 sm:col-span-6">
        <div className="mb-2 flex items-center justify-between text-xs text-[var(--eco-ink-muted)]">
          <span>{isBn ? "ইতিহাস ফিল্টার করতে শ্রেণি বাছাই করুন" : "Click a category to filter history"}</span>
          {selectedCategory && (
            <button
              type="button"
              onClick={() => onSelectCategory(null)}
              className="cursor-pointer font-semibold text-[var(--eco-emerald-text)] hover:underline"
            >
              {isBn ? "সব দেখুন" : "Show all"}
            </button>
          )}
        </div>

        {items.map((item, idx) => {
          const isSelected = selectedCategory === item.category;
          const isHovered = hoveredCategory === item.category;
          const isEmpty = item.count === 0;

          return (
            <motion.button
              key={item.category}
              type="button"
              initial={{ opacity: 0, x: 8 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={ECO_VIEWPORT}
              transition={{
                duration: 0.26,
                delay: computeStaggerDelay(idx, 0.03, 0.035, 0.28),
                ease: ECO_EASE,
              }}
              onMouseEnter={() => !isEmpty && setHoveredCategory(item.category)}
              onMouseLeave={() => setHoveredCategory(null)}
              onFocus={() => !isEmpty && setHoveredCategory(item.category)}
              onBlur={() => setHoveredCategory(null)}
              onClick={() => {
                if (isEmpty) return;
                onSelectCategory(isSelected ? null : item.category);
              }}
              disabled={isEmpty}
              aria-pressed={isSelected}
              data-testid={`doughnut-legend-${item.category}`}
              className={`group flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-all duration-150 active:scale-[0.99] ${
                isEmpty
                  ? "cursor-default opacity-45"
                  : isSelected
                    ? "cursor-pointer bg-[var(--eco-sage)] text-[var(--eco-ink)] ring-1 ring-[var(--eco-emerald-text)]/40"
                    : isHovered
                      ? "cursor-pointer translate-x-0.5 bg-[var(--eco-sage)]/70 text-[var(--eco-ink)]"
                      : "cursor-pointer text-[var(--eco-ink-muted)] hover:bg-[var(--eco-surface-alt)] hover:text-[var(--eco-ink)]"
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span
                  className={`h-2.5 w-2.5 shrink-0 rounded-[3px] transition-transform duration-150 ${
                    isSelected || isHovered ? "scale-125" : ""
                  }`}
                  style={{ backgroundColor: item.color }}
                  aria-hidden="true"
                />
                <span className="truncate font-semibold text-[var(--eco-ink)]">
                  {isBn ? MATERIAL_DATABASE[item.category].nameBn : MATERIAL_DATABASE[item.category].name}
                </span>
              </span>

              <span className="flex items-center gap-3 font-mono tabular-nums">
                <span className="text-[var(--eco-ink-muted)]">{item.percentage}%</span>
                <span className="w-6 text-right font-semibold text-[var(--eco-ink)]">
                  {item.count}
                </span>
              </span>
            </motion.button>
          );
        })}
      </div>
    </div>
  );
}
