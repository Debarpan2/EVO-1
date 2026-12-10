import { ChevronRight } from "lucide-react";

export interface BreadcrumbSegment {
  id: string;
  label: string;
  onClick?: () => void;
  isCurrent?: boolean;
}

interface BreadcrumbBarProps {
  segments: readonly BreadcrumbSegment[];
  className?: string;
  testId?: string;
}

export function BreadcrumbBar({
  segments,
  className = "",
  testId = "breadcrumb-bar",
}: BreadcrumbBarProps) {
  if (segments.length === 0) return null;

  return (
    <nav
      aria-label="Breadcrumb"
      data-testid={testId}
      className={`flex min-w-0 items-center gap-1 text-xs ${className}`}
    >
      <ol className="flex min-w-0 flex-wrap items-center gap-1 sm:flex-nowrap">
        {segments.map((segment, index) => {
          const isLast = index === segments.length - 1 || segment.isCurrent;
          return (
            <li
              key={segment.id}
              className={`flex items-center gap-1 ${isLast ? "min-w-0" : "shrink-0"}`}
            >
              {index > 0 && (
                <ChevronRight
                  className="h-3.5 w-3.5 shrink-0 text-[var(--eco-ink-subtle)]"
                  aria-hidden="true"
                />
              )}
              {segment.onClick && !isLast ? (
                <button
                  type="button"
                  onClick={segment.onClick}
                  data-testid={`${testId}-item-${segment.id}`}
                  className="max-w-[160px] cursor-pointer truncate whitespace-nowrap rounded-md px-1.5 py-0.5 font-medium text-[var(--eco-ink-muted)] transition-colors hover:bg-[var(--eco-sage)] hover:text-[var(--eco-ink)]"
                >
                  {segment.label}
                </button>
              ) : (
                <span
                  aria-current={isLast ? "page" : undefined}
                  data-testid={`${testId}-item-${segment.id}`}
                  className={`max-w-[260px] truncate whitespace-nowrap px-1 py-0.5 ${
                    isLast
                      ? "font-semibold text-[var(--eco-ink)]"
                      : "font-medium text-[var(--eco-ink-muted)]"
                  }`}
                >
                  {segment.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
