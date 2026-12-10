import type { Language } from "../types/eco";

interface SkeletonBlockProps {
  className?: string;
}

function ShimmerBar({ className = "" }: SkeletonBlockProps) {
  return (
    <div
      aria-hidden="true"
      className={`eco-shimmer rounded-md bg-[var(--eco-sage)] ${className}`}
    />
  );
}

export function DetectionResultsSkeleton({ label }: { label?: string }) {
  return (
    <div
      data-testid="detection-results-skeleton"
      aria-busy="true"
      aria-label={label || "Loading detection results"}
      className="space-y-4"
    >
      {/* Status Banner + KPI Summary Strip Skeleton */}
      <div className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4">
        <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-3.5 py-3">
          <div className="flex items-center gap-2.5">
            <ShimmerBar className="h-4 w-4 rounded-full" />
            <div className="space-y-1.5">
              <ShimmerBar className="h-3.5 w-48" />
              <ShimmerBar className="h-2.5 w-64 max-w-[60vw]" />
            </div>
          </div>
          <ShimmerBar className="hidden h-7 w-24 sm:block" />
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-3 py-2.5"
            >
              <ShimmerBar className="h-2.5 w-24" />
              <ShimmerBar className="mt-2 h-6 w-14" />
            </div>
          ))}
        </div>

        {/* Category Counts Row */}
        <div className="mt-3.5 border-t border-[var(--eco-border-subtle)] pt-3">
          <ShimmerBar className="h-3 w-36" />
          <div className="mt-2.5 flex flex-wrap gap-2">
            <ShimmerBar className="h-8 w-16 rounded-md" />
            <ShimmerBar className="h-8 w-24 rounded-md" />
            <ShimmerBar className="h-8 w-20 rounded-md" />
            <ShimmerBar className="h-8 w-24 rounded-md" />
          </div>
        </div>

        {/* Individual Object Item Placeholders */}
        <div className="mt-3.5 space-y-2 border-t border-[var(--eco-border-subtle)] pt-3">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="flex items-center justify-between gap-3 rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-muted)] p-3"
            >
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <ShimmerBar className="mt-1 h-2.5 w-2.5 shrink-0 rounded-xs" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <ShimmerBar className="h-3.5 w-44 max-w-[70%]" />
                  <ShimmerBar className="h-2.5 w-full max-w-md" />
                  <ShimmerBar className="h-2.5 w-4/5 max-w-sm" />
                </div>
              </div>
              <ShimmerBar className="h-7 w-20 shrink-0 rounded-md" />
            </div>
          ))}
        </div>
      </div>

      {/* Selected Object Guidance Skeleton */}
      <div className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)]/55 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--eco-border-subtle)] pb-3">
          <div className="space-y-1.5">
            <ShimmerBar className="h-3 w-28" />
            <ShimmerBar className="h-5 w-52" />
          </div>
          <ShimmerBar className="h-8 w-28 rounded-lg" />
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <ShimmerBar className="h-20 w-full rounded-xl" />
          <ShimmerBar className="h-20 w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}

export function ScannerSkeleton({ language = "en" }: { language?: Language }) {
  return (
    <div
      data-testid="skeleton-scanner"
      className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8"
      aria-busy="true"
      aria-label={language === "bn" ? "এআই বর্জ্য স্ক্যানার লোড হচ্ছে" : "Loading AI Waste Scanner"}
    >
      <div className="space-y-2">
        <ShimmerBar className="h-3.5 w-40" />
        <ShimmerBar className="h-8 w-72 max-w-[85vw]" />
        <ShimmerBar className="h-4 w-96 max-w-full" />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5 lg:col-span-4">
          <ShimmerBar className="h-4 w-28" />
          <ShimmerBar className="mt-3 h-44 w-full rounded-xl" />
          <div className="mt-4 grid grid-cols-2 gap-2">
            <ShimmerBar className="col-span-2 h-28 w-full rounded-lg" />
            <ShimmerBar className="h-20 w-full rounded-lg" />
            <ShimmerBar className="h-20 w-full rounded-lg" />
          </div>
          <ShimmerBar className="mt-5 h-11 w-full rounded-lg" />
        </div>
        <div className="space-y-5 lg:col-span-8">
          <div className="rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5">
            <ShimmerBar className="h-5 w-56" />
            <ShimmerBar className="mt-4 h-72 w-full rounded-xl" />
          </div>
          <DetectionResultsSkeleton />
        </div>
      </div>
    </div>
  );
}

export function DashboardSkeleton({ language = "en" }: { language?: Language }) {
  return (
    <div
      data-testid="skeleton-dashboard"
      className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8"
      aria-busy="true"
      aria-label={language === "bn" ? "ড্যাশবোর্ড লোড হচ্ছে" : "Loading Dashboard"}
    >
      <ShimmerBar className="h-4 w-44" />
      <ShimmerBar className="mt-2 h-8 w-64 max-w-[80vw]" />
      <ShimmerBar className="mt-1.5 h-4 w-80 max-w-full" />

      {/* 4-Card KPI Strip */}
      <div className="mt-5 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4"
          >
            <div className="flex items-center justify-between">
              <ShimmerBar className="h-3.5 w-24" />
              <ShimmerBar className="h-4 w-4 rounded-md" />
            </div>
            <ShimmerBar className="mt-3 h-8 w-16" />
            <ShimmerBar className="mt-2 h-3 w-32" />
          </div>
        ))}
      </div>

      {/* Tabs + Charts */}
      <ShimmerBar className="mt-5 h-10 w-80 max-w-full rounded-xl" />
      <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5 lg:col-span-7">
          <ShimmerBar className="h-5 w-48" />
          <div className="mt-6 flex flex-col items-center gap-6 sm:flex-row">
            <ShimmerBar className="h-44 w-44 shrink-0 rounded-full" />
            <div className="w-full flex-1 space-y-2.5">
              {[0, 1, 2, 3].map((r) => (
                <ShimmerBar key={r} className="h-5 w-full" />
              ))}
            </div>
          </div>
        </div>
        <div className="rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5 lg:col-span-5">
          <ShimmerBar className="h-5 w-44" />
          <div className="mt-6 flex h-44 items-end gap-2.5">
            {[45, 70, 35, 85, 55, 65, 90].map((h, i) => (
              <div
                key={i}
                style={{ height: `${h}%` }}
                className="eco-shimmer flex-1 rounded-t-md bg-[var(--eco-sage)]"
              />
            ))}
          </div>
        </div>
      </div>

      {/* Activity History & Saved Sessions Placeholders */}
      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5 lg:col-span-5">
          <ShimmerBar className="h-5 w-48" />
          <div className="mt-4 space-y-2.5">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="flex items-center gap-3 rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-3"
              >
                <ShimmerBar className="h-12 w-14 shrink-0 rounded-lg" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <ShimmerBar className="h-3.5 w-32" />
                  <ShimmerBar className="h-2.5 w-24" />
                </div>
                <ShimmerBar className="h-7 w-14 rounded-md" />
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5 lg:col-span-7">
          <ShimmerBar className="h-5 w-44" />
          <div className="mt-4 space-y-2">
            {[0, 1, 2, 3].map((row) => (
              <div
                key={row}
                className="flex items-center justify-between gap-3 rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-3.5 py-2.5"
              >
                <div className="flex items-center gap-2.5">
                  <ShimmerBar className="h-6 w-6 rounded-md" />
                  <div className="space-y-1.5">
                    <ShimmerBar className="h-3.5 w-36" />
                    <ShimmerBar className="h-2.5 w-24" />
                  </div>
                </div>
                <ShimmerBar className="h-5 w-16 rounded-md" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function MaterialsSkeleton({ language = "en" }: { language?: Language }) {
  return (
    <div
      data-testid="skeleton-materials"
      className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8"
      aria-busy="true"
      aria-label={language === "bn" ? "উপাদান নির্দেশিকা লোড হচ্ছে" : "Loading Materials Guide"}
    >
      <ShimmerBar className="h-4 w-40" />
      <ShimmerBar className="mt-2 h-8 w-72 max-w-[80vw]" />
      <div className="mt-4 flex flex-col gap-3 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-3.5 sm:flex-row sm:items-center">
        <ShimmerBar className="h-9 flex-1 rounded-lg" />
        <div className="flex flex-wrap gap-1.5">
          {[0, 1, 2, 3, 4].map((p) => (
            <ShimmerBar key={p} className="h-7 w-16 rounded-lg" />
          ))}
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:col-span-4 lg:grid-cols-1">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              className="flex items-center gap-3 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-3"
            >
              <ShimmerBar className="h-9 w-9 shrink-0 rounded-lg" />
              <div className="flex-1 space-y-1.5">
                <ShimmerBar className="h-3.5 w-20" />
                <ShimmerBar className="h-2.5 w-full" />
              </div>
            </div>
          ))}
        </div>
        <div className="rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-6 lg:col-span-8">
          <div className="flex items-start justify-between gap-4 border-b border-[var(--eco-border-subtle)] pb-5">
            <div className="flex items-start gap-3.5">
              <ShimmerBar className="h-11 w-11 shrink-0 rounded-xl" />
              <div className="space-y-2">
                <ShimmerBar className="h-3 w-36" />
                <ShimmerBar className="h-7 w-52" />
                <ShimmerBar className="h-4 w-80 max-w-full" />
              </div>
            </div>
            <ShimmerBar className="h-10 w-36 rounded-lg" />
          </div>
          <div className="mt-5 grid grid-cols-1 gap-6 md:grid-cols-2">
            <div className="space-y-2.5 rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-4">
              <ShimmerBar className="h-4 w-32" />
              <ShimmerBar className="h-3 w-full" />
              <ShimmerBar className="h-3 w-5/6" />
              <ShimmerBar className="h-3 w-3/4" />
            </div>
            <div className="space-y-2.5 rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-4">
              <ShimmerBar className="h-4 w-36" />
              <ShimmerBar className="h-3 w-full" />
              <ShimmerBar className="h-3 w-11/12" />
              <ShimmerBar className="h-3 w-2/3" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function MaterialsSearchResultSkeleton({ language = "en" }: { language?: Language }) {
  return (
    <div
      data-testid="skeleton-materials-search"
      aria-busy="true"
      aria-label={language === "bn" ? "অনুসন্ধানের ফলাফল লোড হচ্ছে" : "Filtering matching materials"}
      className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4"
    >
      {[0, 1, 2, 3].map((i) => (
        <div
          key={i}
          className="flex items-center gap-3 rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-3"
        >
          <ShimmerBar className="h-8 w-8 shrink-0 rounded-lg" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <ShimmerBar className="h-3.5 w-20" />
            <ShimmerBar className="h-2.5 w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function CentresMapSkeleton({ language = "en" }: { language?: Language }) {
  return (
    <div
      data-testid="skeleton-centres-map"
      aria-busy="true"
      aria-label={language === "bn" ? "ইন্টারেক্টিভ মানচিত্র লোড হচ্ছে" : "Loading interactive recycling map"}
      className="relative flex h-[280px] w-full flex-col justify-between overflow-hidden rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] p-4 sm:h-[340px] lg:h-[500px]"
    >
      <div className="flex items-center justify-between gap-2">
        <ShimmerBar className="h-8 w-44 rounded-lg" />
        <ShimmerBar className="h-8 w-16 rounded-lg" />
      </div>
      <div className="mx-auto flex flex-col items-center gap-2 text-center">
        <ShimmerBar className="h-10 w-10 rounded-full" />
        <ShimmerBar className="h-3.5 w-44" />
      </div>
      <div className="flex items-center justify-between">
        <ShimmerBar className="h-4 w-36" />
        <ShimmerBar className="h-4 w-28" />
      </div>
    </div>
  );
}

export function CentresSkeleton({ language = "en" }: { language?: Language }) {
  return (
    <div
      data-testid="skeleton-centres"
      className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8"
      aria-busy="true"
      aria-label={language === "bn" ? "রিসাইক্লিং কেন্দ্র লোড হচ্ছে" : "Loading Recycling Centres"}
    >
      <ShimmerBar className="h-4 w-36" />
      <ShimmerBar className="mt-2 h-8 w-64 max-w-[80vw]" />
      <ShimmerBar className="mt-5 h-20 w-full rounded-xl" />

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4 lg:col-span-6">
          <CentresMapSkeleton language={language} />
        </div>
        <div className="space-y-3 rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5 lg:col-span-6">
          <ShimmerBar className="h-5 w-48" />
          <ShimmerBar className="h-9 w-full rounded-lg" />
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="flex flex-col gap-3 rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-3.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-start gap-3">
                <ShimmerBar className="h-9 w-9 shrink-0 rounded-lg" />
                <div className="space-y-1.5">
                  <ShimmerBar className="h-3.5 w-36" />
                  <ShimmerBar className="h-2.5 w-52 max-w-[55vw]" />
                </div>
              </div>
              <ShimmerBar className="h-9 w-36 shrink-0 rounded-lg" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function MissionSkeleton({ language = "en" }: { language?: Language }) {
  return (
    <div
      data-testid="skeleton-mission"
      className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8"
      aria-busy="true"
      aria-label={language === "bn" ? "মিশন ও সাধারণ প্রশ্ন লোড হচ্ছে" : "Loading Missions & FAQ"}
    >
      <ShimmerBar className="h-4 w-40" />
      <ShimmerBar className="mt-2 h-8 w-72 max-w-[80vw]" />
      <ShimmerBar className="mt-5 h-10 w-72 max-w-full rounded-xl" />

      <div className="mt-5 rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-1.5">
            <ShimmerBar className="h-5 w-52" />
            <ShimmerBar className="h-3 w-72 max-w-full" />
          </div>
          <ShimmerBar className="h-8 w-28 rounded-lg" />
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-3.5"
            >
              <ShimmerBar className="h-3 w-20" />
              <ShimmerBar className="mt-2 h-4 w-40" />
              <ShimmerBar className="mt-2 h-3 w-full" />
              <ShimmerBar className="mt-3 h-1.5 w-full rounded-full" />
            </div>
          ))}
        </div>
      </div>

      {/* Pipeline & SDG Grid Placeholders */}
      <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
        {[0, 1, 2].map((step) => (
          <div
            key={step}
            className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4"
          >
            <ShimmerBar className="h-3.5 w-16" />
            <ShimmerBar className="mt-2 h-4 w-44" />
            <ShimmerBar className="mt-2 h-3 w-full" />
            <ShimmerBar className="mt-1.5 h-3 w-5/6" />
          </div>
        ))}
      </div>

      <div className="mt-5 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((sdg) => (
          <div
            key={sdg}
            className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4"
          >
            <ShimmerBar className="h-3 w-20" />
            <ShimmerBar className="mt-2 h-4 w-36" />
            <ShimmerBar className="mt-2 h-3 w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function SavedScansSkeleton({ language = "en" }: { language?: Language }) {
  return (
    <div
      data-testid="skeleton-saved-scans"
      aria-busy="true"
      aria-label={language === "bn" ? "সংরক্ষিত স্ক্যান লোড হচ্ছে" : "Loading saved scans"}
      className="mt-3.5 space-y-4"
    >
      {/* Thumbnail Card Placeholders */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-3"
          >
            <div className="flex items-start gap-3">
              <ShimmerBar className="h-14 w-16 shrink-0 rounded-lg" />
              <div className="flex-1 space-y-1.5">
                <ShimmerBar className="h-3.5 w-28" />
                <ShimmerBar className="h-3 w-24" />
                <ShimmerBar className="h-3 w-16" />
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-[var(--eco-border-subtle)] pt-2.5">
              <ShimmerBar className="h-7 w-16 rounded-md" />
              <ShimmerBar className="h-7 w-7 rounded-md" />
            </div>
          </div>
        ))}
      </div>

      {/* Scan-Detail Preview Placeholder */}
      <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--eco-border-subtle)] pb-2.5">
          <ShimmerBar className="h-4 w-44" />
          <ShimmerBar className="h-6 w-28 rounded-md" />
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <ShimmerBar className="h-24 w-full rounded-lg" />
          <div className="space-y-2 sm:col-span-2">
            <ShimmerBar className="h-4 w-56 max-w-full" />
            <ShimmerBar className="h-3 w-full" />
            <ShimmerBar className="h-3 w-4/5" />
          </div>
        </div>
      </div>
    </div>
  );
}

