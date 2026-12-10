import { CheckCircle2, X } from "lucide-react";
import { motion } from "motion/react";
import { MATERIAL_DATABASE, WASTE_CATEGORIES } from "../data/wasteDatabase";
import type { WasteCategory } from "../types/eco";
import { ECO_EASE, ECO_VIEWPORT, computeStaggerDelay } from "../utils/motionPresets";

interface CategoryBreakdownPanelProps {
  categoryCounts: Record<WasteCategory, number>;
  categoryAreaPct: Record<WasteCategory, number>;
  activeCategoryFilter: WasteCategory | null;
  onSelectCategory?: (category: WasteCategory) => void;
}

export function CategoryBreakdownPanel({
  categoryCounts,
  categoryAreaPct,
  activeCategoryFilter,
  onSelectCategory,
}: CategoryBreakdownPanelProps) {
  const totalObjects = WASTE_CATEGORIES.reduce(
    (sum, cat) => sum + (categoryCounts[cat] ?? 0),
    0
  );

  return (
    <div
      data-testid="category-breakdown-panel"
      className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--eco-border)] pb-3">
        <div>
          <h4 className="text-sm font-semibold text-[var(--eco-ink)]">
            8-Category Taxonomy Breakdown
          </h4>
          <p className="mt-0.5 text-[11px] text-[var(--eco-ink-muted)]">
            Strict mapping across EVO&apos;s 8 waste streams · Click any stream to filter objects
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          {activeCategoryFilter && onSelectCategory && (
            <button
              type="button"
              onClick={() => onSelectCategory(activeCategoryFilter)}
              data-testid="breakdown-clear-filter-btn"
              className="eco-btn inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--eco-emerald-text)]/35 bg-[var(--eco-sage)] px-2 py-0.5 text-[11px] font-semibold text-[var(--eco-emerald-text)] hover:border-[var(--eco-emerald-text)]"
            >
              <span>Filter: {MATERIAL_DATABASE[activeCategoryFilter].name}</span>
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
          <span className="font-mono text-xs font-semibold tabular-nums text-[var(--eco-emerald-text)]">
            {totalObjects} {totalObjects === 1 ? "object" : "objects"} detected
          </span>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {WASTE_CATEGORIES.map((cat, idx) => {
          const guide = MATERIAL_DATABASE[cat];
          const count = categoryCounts[cat] ?? 0;
          const areaPct = categoryAreaPct[cat] ?? 0;
          const isPresent = count > 0 || areaPct > 0;
          const isSelected = activeCategoryFilter === cat;
          const barFraction = Math.min(1, Math.max(areaPct > 0 ? 0.06 : 0, areaPct / 100));

          return (
            <motion.button
              key={cat}
              type="button"
              initial={{ opacity: 0, y: 10 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={ECO_VIEWPORT}
              transition={{
                duration: 0.3,
                delay: computeStaggerDelay(idx, 0.02, 0.03, 0.24),
                ease: ECO_EASE,
              }}
              disabled={!onSelectCategory}
              aria-pressed={onSelectCategory ? isSelected : undefined}
              onClick={() => onSelectCategory?.(cat)}
              data-testid={`breakdown-cat-${cat}`}
              className={`group eco-card-interactive flex flex-col justify-between rounded-xl border p-3 text-left ${
                onSelectCategory ? "cursor-pointer" : "cursor-default"
              } ${
                isSelected
                  ? "border-[var(--eco-emerald-text)] bg-[var(--eco-sage)] ring-2 ring-[var(--eco-emerald-text)]/30"
                  : isPresent
                    ? "border-[var(--eco-border-strong)] bg-[var(--eco-surface)] hover:border-[var(--eco-emerald-text)]"
                    : "border-[var(--eco-border-subtle)] bg-[var(--eco-surface-muted)] opacity-85 hover:border-[var(--eco-border-strong)] hover:opacity-100"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="eco-icon-hover h-2.5 w-2.5 shrink-0 rounded-[3px]"
                    style={{ backgroundColor: guide.color }}
                    aria-hidden="true"
                  />
                  <span className="truncate text-xs font-semibold text-[var(--eco-ink)]">
                    {guide.name}
                  </span>
                </span>
                <span
                  className={`inline-flex shrink-0 items-center gap-1 font-mono text-xs font-semibold tabular-nums ${
                    count > 0 || isSelected
                      ? "text-[var(--eco-emerald-text)]"
                      : "text-[var(--eco-ink-subtle)]"
                  }`}
                >
                  {isSelected && <CheckCircle2 className="h-3 w-3" aria-hidden="true" />}
                  {count}
                </span>
              </div>

              <div className="mt-2.5">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--eco-sage-strong)]">
                  <motion.div
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: barFraction }}
                    transition={{ duration: 0.45, ease: ECO_EASE }}
                    className="h-full w-full rounded-full"
                    style={{
                      transformOrigin: "left",
                      backgroundColor: guide.color,
                    }}
                  />
                </div>
                <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] tabular-nums text-[var(--eco-ink-muted)]">
                  <span>{count === 1 ? "1 item" : `${count} items`}</span>
                  <span>{areaPct > 0 && areaPct < 0.1 ? "<0.1%" : `${areaPct.toFixed(1)}%`}</span>
                </div>
              </div>
            </motion.button>
          );
        })}
      </div>
    </div>
  );
}

