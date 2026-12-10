import { ArrowUpRight, Clock, History, Layers, ScanLine, Trash2 } from "lucide-react";
import { MATERIAL_DATABASE } from "../data/wasteDatabase";
import type { Language } from "../types/eco";
import type { RecentVisitItem } from "../utils/commandSearch";
import { CategoryIcon } from "./CategoryIcon";

interface RecentlyVisitedStripProps {
  visits: readonly RecentVisitItem[];
  language: Language;
  onSelectVisit: (visit: RecentVisitItem) => void;
  onClearVisits?: () => void;
  variant?: "overview" | "sidebar" | "drawer";
}

export function RecentlyVisitedStrip({
  visits,
  language,
  onSelectVisit,
  onClearVisits,
  variant = "overview",
}: RecentlyVisitedStripProps) {
  if (visits.length === 0) return null;

  const isBn = language === "bn";

  if (variant === "sidebar" || variant === "drawer") {
    const visible = visits.slice(0, variant === "sidebar" ? 3 : 4);
    return (
      <div
        data-testid={`recently-visited-${variant}`}
        className="space-y-1 rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface)]/70 p-2"
      >
        <div className="flex items-center justify-between px-1.5 pb-0.5">
          <span className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-[var(--eco-ink-subtle)]">
            <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{isBn ? "সাম্প্রতিক" : "Recently Visited"}</span>
          </span>
          {onClearVisits && (
            <button
              type="button"
              onClick={onClearVisits}
              aria-label="Clear recently visited items"
              className="cursor-pointer rounded px-1 text-[10px] font-medium text-[var(--eco-ink-subtle)] hover:bg-[var(--eco-sage)] hover:text-[var(--eco-ink)]"
            >
              {isBn ? "মুছুন" : "Clear"}
            </button>
          )}
        </div>

        <div className="space-y-0.5">
          {visible.map((visit) => {
            const materialGuide = visit.materialCategory
              ? MATERIAL_DATABASE[visit.materialCategory]
              : null;

            return (
              <button
                key={visit.key}
                type="button"
                onClick={() => onSelectVisit(visit)}
                data-testid={`recent-visit-${variant}-${visit.key}`}
                className="group flex min-h-[32px] w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-xs transition-colors hover:bg-[var(--eco-sage)]/65"
              >
                <span className="flex min-w-0 items-center gap-2">
                  {materialGuide ? (
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: materialGuide.color }}
                      aria-hidden="true"
                    />
                  ) : visit.type === "scan" ? (
                    <ScanLine
                      className="h-3.5 w-3.5 shrink-0 text-[var(--eco-emerald-text)]"
                      aria-hidden="true"
                    />
                  ) : (
                    <History
                      className="h-3.5 w-3.5 shrink-0 text-[var(--eco-ink-subtle)]"
                      aria-hidden="true"
                    />
                  )}
                  <span className="truncate font-medium text-[var(--eco-ink)] group-hover:text-[var(--eco-emerald-text)]">
                    {visit.title}
                  </span>
                </span>
                <ArrowUpRight
                  className="h-3 w-3 shrink-0 text-[var(--eco-ink-subtle)] opacity-0 transition-opacity group-hover:opacity-100"
                  aria-hidden="true"
                />
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="recently-visited-overview"
      className="mt-6 border-t border-[var(--eco-border)] pt-5"
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Clock
            className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]"
            aria-hidden="true"
          />
          <h2 className="font-sans text-xs font-semibold tracking-wide text-[var(--eco-ink-muted)]">
            {isBn ? "সম্প্রতি দেখা হয়েছে" : "Recently Visited"}
          </h2>
        </div>

        {onClearVisits && (
          <button
            type="button"
            onClick={onClearVisits}
            data-testid="clear-recent-visits-btn"
            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[var(--eco-ink-subtle)] transition-colors hover:bg-[var(--eco-sage)] hover:text-[var(--eco-ink)]"
          >
            <Trash2 className="h-3 w-3" aria-hidden="true" />
            <span>{isBn ? "পরিষ্কার করুন" : "Clear history"}</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {visits.slice(0, 6).map((visit) => {
          const materialGuide = visit.materialCategory
            ? MATERIAL_DATABASE[visit.materialCategory]
            : null;

          return (
            <button
              key={visit.key}
              type="button"
              onClick={() => onSelectVisit(visit)}
              data-testid={`recent-visit-overview-${visit.key}`}
              className="eco-card-interactive group flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3.5 py-2.5 text-left hover:border-[var(--eco-emerald-text)] hover:bg-[var(--eco-sage)]/45"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                {materialGuide ? (
                  <span
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#06110C]"
                    style={{ backgroundColor: materialGuide.color }}
                  >
                    <CategoryIcon category={visit.materialCategory!} className="h-4 w-4" />
                  </span>
                ) : (
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-emerald-text)]">
                    {visit.type === "scan" ? (
                      <ScanLine className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Layers className="h-4 w-4" aria-hidden="true" />
                    )}
                  </span>
                )}
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-[var(--eco-ink)] group-hover:text-[var(--eco-emerald-text)]">
                    {visit.title}
                  </p>
                  <p className="truncate text-[11px] text-[var(--eco-ink-muted)]">
                    {visit.subtitle}
                  </p>
                </div>
              </div>

              <ArrowUpRight
                className="h-3.5 w-3.5 shrink-0 text-[var(--eco-ink-subtle)] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--eco-emerald-text)]"
                aria-hidden="true"
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}
