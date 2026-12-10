import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { Language, WeeklyActivityPoint } from "../types/eco";
import { ECO_EASE, ECO_VIEWPORT, computeStaggerDelay } from "../utils/motionPresets";

interface WeeklyActivityChartProps {
  language?: Language;
  points: WeeklyActivityPoint[];
}

export function WeeklyActivityChart({ language = "en", points }: WeeklyActivityChartProps) {
  const isBn = language === "bn";
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const maxCount = Math.max(1, ...points.map((p) => p.count));
  const totalWeek = points.reduce((sum, p) => sum + p.count, 0);

  return (
    <div className="flex flex-1 flex-col justify-between">
      <div className="flex items-baseline justify-between">
        <p className="text-xs text-[var(--eco-ink-muted)]">
          {isBn ? "গত ৭ দিন · প্রকৃত লগ করা স্ক্যান" : "Last 7 days · Genuine logged scans"}
        </p>
        <p className="font-mono text-xs font-semibold tabular-nums text-[var(--eco-ink)]">
          {isBn
            ? `এই সপ্তাহে ${totalWeek}টি স্ক্যান`
            : `${totalWeek} ${totalWeek === 1 ? "scan" : "scans"} this week`}
        </p>
      </div>

      <div className="mt-4 flex flex-1 flex-col justify-end">
        <div
          className="grid h-44 grid-cols-7 items-end gap-2.5 border-b border-[var(--eco-border)] pb-2"
          role="img"
          aria-label={`Weekly activity chart showing ${totalWeek} classifications over the last 7 days`}
        >
          {points.map((point, idx) => {
            const heightRatio = point.count > 0 ? Math.max(0.12, point.count / maxCount) : 0.05;
            const isHovered = hoveredIdx === idx;
            const isToday = idx === points.length - 1;

            return (
              <div
                key={point.dayKey}
                tabIndex={0}
                aria-label={`${point.fullDate}: ${point.count} ${point.count === 1 ? "scan" : "scans"}`}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                onFocus={() => setHoveredIdx(idx)}
                onBlur={() => setHoveredIdx(null)}
                className="relative flex h-full cursor-pointer flex-col items-center justify-end rounded-md focus:outline-none"
              >
                <span
                  className={`mb-1.5 font-mono text-[11px] font-semibold tabular-nums transition-opacity duration-150 ${
                    isHovered || point.count > 0
                      ? "text-[var(--eco-ink)] opacity-100"
                      : "opacity-0"
                  }`}
                >
                  {point.count}
                </span>

                <div className="flex h-32 w-full items-end justify-center">
                  <motion.div
                    initial={{ scaleY: 0 }}
                    whileInView={{ scaleY: heightRatio }}
                    viewport={ECO_VIEWPORT}
                    transition={{
                      duration: 0.48,
                      delay: computeStaggerDelay(idx, 0.04, 0.045, 0.32),
                      ease: ECO_EASE,
                    }}
                    style={{ transformOrigin: "bottom" }}
                    className={`h-full w-full max-w-[32px] rounded-t-md transition-colors duration-150 ${
                      point.count === 0
                        ? isHovered
                          ? "bg-[var(--eco-border-strong)]"
                          : "bg-[var(--eco-chart-track)]"
                        : isHovered
                          ? "bg-[var(--eco-lime-accent)]"
                          : isToday
                            ? "bg-[var(--eco-emerald)]"
                            : "bg-[#10B981]"
                    }`}
                  />
                </div>

                <AnimatePresence>
                  {isHovered && (
                    <motion.div
                      initial={{ opacity: 0, y: 4, scale: 0.95 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 4, scale: 0.95 }}
                      transition={{ duration: 0.14 }}
                      className="pointer-events-none absolute -top-8 z-10 whitespace-nowrap rounded-md border border-[var(--eco-focus-card-border)] bg-[var(--eco-focus-card)] px-2 py-1 text-[11px] font-medium text-white shadow-md"
                    >
                      {point.fullDate}: <span className="font-mono text-[#A3E635]">{point.count}</span>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>

        {/* X-Axis Day Labels */}
        <div
          className="mt-2.5 grid grid-cols-7 gap-2.5 text-center"
          data-testid="weekly-activity-labels"
        >
          {points.map((point, idx) => {
            const isToday = idx === points.length - 1;
            const isHovered = hoveredIdx === idx;
            return (
              <span
                key={point.dayKey}
                className={`font-mono text-[11px] transition-colors ${
                  isHovered || isToday
                    ? "font-semibold text-[var(--eco-emerald-text)]"
                    : "text-[var(--eco-ink-muted)]"
                }`}
              >
                {point.label}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}
