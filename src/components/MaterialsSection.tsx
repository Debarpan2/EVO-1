import { useDeferredValue, useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Lightbulb,
  Loader2,
  MapPin,
  Search,
  X,
  XCircle,
} from "lucide-react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import {
  MATERIAL_DATABASE,
  TRANSLATIONS,
  WASTE_CATEGORIES,
  type StreamDisposition,
} from "../data/wasteDatabase";
import type { Language, WasteCategory } from "../types/eco";
import { ECO_EASE } from "../utils/motionPresets";
import { CategoryIcon } from "./CategoryIcon";
import { BreadcrumbBar, type BreadcrumbSegment } from "./BreadcrumbBar";
import { MaterialsSearchResultSkeleton } from "./SectionSkeletons";

interface MaterialsSectionProps {
  language: Language;
  selectedCategory: WasteCategory;
  onSelectCategory: (cat: WasteCategory) => void;
  onFindCenters: (cat: WasteCategory) => void;
  onNavigateHome?: () => void;
}

type StreamFilter = "all" | StreamDisposition;

export function MaterialsSection({
  language,
  selectedCategory,
  onSelectCategory,
  onFindCenters,
  onNavigateHome,
}: MaterialsSectionProps) {
  const t = TRANSLATIONS[language];
  const isBn = language === "bn";
  const [searchQuery, setSearchQuery] = useState("");
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const isSearchPending = searchQuery !== deferredSearchQuery;
  const [streamFilter, setStreamFilter] = useState<StreamFilter>("all");
  const [examplesOpen, setExamplesOpen] = useState(true);
  const [stepsOpen, setStepsOpen] = useState(true);

  const filteredCategories = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    return WASTE_CATEGORIES.filter((cat) => {
      const item = MATERIAL_DATABASE[cat];
      if (streamFilter !== "all" && item.streamType !== streamFilter) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        item.name,
        item.nameBn,
        item.code,
        item.summary,
        item.summaryBn,
        item.description,
        item.binLabel,
        item.resinOrSpec,
        ...item.acceptedExamples,
        ...item.avoidExamples,
        ...item.instructions,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [deferredSearchQuery, streamFilter]);

  const displayedCategory: WasteCategory = filteredCategories.includes(selectedCategory)
    ? selectedCategory
    : filteredCategories[0] ?? selectedCategory;

  const active = MATERIAL_DATABASE[displayedCategory];
  const hasActiveFilter = Boolean(searchQuery.trim()) || streamFilter !== "all";

  useEffect(() => {
    setExamplesOpen(true);
    setStepsOpen(true);
  }, [displayedCategory]);

  const streamLabelMap: Record<StreamDisposition, string> = {
    recyclable: isBn ? "পুনর্ব্যবহারযোগ্য" : "Recyclable",
    compostable: isBn ? "কম্পোস্টযোগ্য" : "Compostable",
    reusable: isBn ? "পুনঃব্যবহার" : "Reuse",
    special: isBn ? "বিশেষ" : "Special",
  };

  const breadcrumbSegments: BreadcrumbSegment[] = [
    ...(onNavigateHome
      ? [{ id: "home", label: t.sidebarGroupWorkspace, onClick: onNavigateHome }]
      : []),
    {
      id: "materials",
      label: t.navMaterials,
      onClick: hasActiveFilter
        ? () => {
            setSearchQuery("");
            setStreamFilter("all");
          }
        : undefined,
    },
    ...(streamFilter !== "all"
      ? [
          {
            id: `stream-${streamFilter}`,
            label: streamLabelMap[streamFilter],
            onClick: () => setStreamFilter("all"),
          },
        ]
      : []),
    {
      id: `material-${active.id}`,
      label: `${language === "bn" ? active.nameBn : active.name} (${active.code})`,
      isCurrent: true,
    },
  ];

  return (
    <section
      id="materials"
      data-testid="view-materials"
      className="scroll-mt-16 bg-[var(--eco-canvas)] py-6 sm:py-8 lg:scroll-mt-0"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <BreadcrumbBar
          segments={breadcrumbSegments}
          testId="materials-breadcrumb"
          className="mb-3"
        />

        {/* Compact View Header */}
        <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-end">
          <div className="max-w-2xl">
            <p className="font-mono text-xs font-semibold text-[var(--eco-emerald-text)]">
              {t.materialsKicker}
            </p>
            <h1 className="mt-1 font-display text-2xl font-medium tracking-tight text-[var(--eco-ink-deep)] sm:text-3xl">
              {t.materialsTitle}
            </h1>
            <p className="mt-1 text-sm text-[var(--eco-ink-muted)]">{t.materialsSubtitle}</p>
          </div>

          <p
            className="font-mono text-xs font-medium tabular-nums text-[var(--eco-ink-muted)]"
            role="status"
            aria-live="polite"
            data-testid="materials-match-count"
          >
            {isSearchPending
              ? isBn
                ? "খুঁজছে…"
                : "Searching…"
              : hasActiveFilter
                ? isBn
                  ? `${WASTE_CATEGORIES.length}টির মধ্যে ${filteredCategories.length}টি স্ট্রিম দেখানো হচ্ছে`
                  : `Showing ${filteredCategories.length} of ${WASTE_CATEGORIES.length} streams`
                : isBn
                  ? `${WASTE_CATEGORIES.length}টি যাচাইকৃত বর্জ্য স্ট্রিম`
                  : `${WASTE_CATEGORIES.length} verified waste streams`}
          </p>
        </div>

        {/* Search & Stream Filter Bar */}
        <div
          data-tour="materials-guide"
          data-tour-target="materials-search-bar"
          className="mt-5 flex flex-col gap-3 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="group relative flex-1">
            {isSearchPending ? (
              <Loader2
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-[var(--eco-emerald-text)]"
                aria-hidden="true"
              />
            ) : (
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--eco-ink-muted)] transition-colors duration-150 group-focus-within:text-[var(--eco-emerald-text)]"
                aria-hidden="true"
              />
            )}
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.materialsSearchPlaceholder}
              aria-label={isBn ? "বর্জ্য নির্দেশিকা খুঁজুন" : "Search waste disposal guide"}
              data-testid="materials-search-input"
              className="min-h-[38px] w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] pl-9 pr-9 text-sm text-[var(--eco-ink)] placeholder:text-[var(--eco-ink-subtle)] transition-all duration-150 focus:border-[var(--eco-emerald-text)] focus:bg-[var(--eco-surface)] focus:ring-2 focus:ring-[var(--eco-emerald-text)]/15 focus:outline-none"
            />
            <AnimatePresence>
              {searchQuery && (
                <motion.button
                  type="button"
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  transition={{ duration: 0.14 }}
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear material search"
                  className="eco-btn absolute right-2 top-1/2 flex h-8 w-8 sm:h-6 sm:w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-[var(--eco-ink-muted)] hover:bg-[var(--eco-sage)] hover:text-[var(--eco-ink)]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </motion.button>
              )}
            </AnimatePresence>
          </div>

          <LayoutGroup id="materials-filter-group">
            <div
              className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-sage)] p-1"
              role="group"
              aria-label="Filter material streams"
            >
              {(
                [
                  { id: "all", label: isBn ? "সব (৮)" : "All (8)" },
                  { id: "recyclable", label: isBn ? "পুনর্ব্যবহারযোগ্য" : "Recyclable" },
                  { id: "compostable", label: isBn ? "কম্পোস্টযোগ্য" : "Compostable" },
                  { id: "reusable", label: isBn ? "পুনঃব্যবহার" : "Reuse" },
                  { id: "special", label: isBn ? "বিশেষ" : "Special" },
                ] as const
              ).map((filter) => {
                const isActive = streamFilter === filter.id;
                return (
                  <button
                    key={filter.id}
                    type="button"
                    onClick={() => setStreamFilter(filter.id)}
                    aria-pressed={isActive}
                    data-testid={`materials-filter-${filter.id}`}
                    className={`relative inline-flex min-h-[38px] sm:min-h-0 cursor-pointer items-center whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors duration-150 ${
                      isActive
                        ? "text-[var(--eco-pill-text)]"
                        : "text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="materials-filter-pill"
                        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                        className="absolute inset-0 rounded-md bg-[var(--eco-pill-bg)] shadow-xs"
                        aria-hidden="true"
                      />
                    )}
                    <span className="relative z-10">{filter.label}</span>
                  </button>
                );
              })}
            </div>
          </LayoutGroup>
        </div>

        {/* Deferred Search Indicator Skeleton */}
        {isSearchPending && <MaterialsSearchResultSkeleton language={language} />}

        {/* Master-Detail Split Layout (Eliminates vertical scroll on desktop) */}
        {filteredCategories.length === 0 ? (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
            data-testid="materials-empty-state"
            className="mt-5 flex flex-col items-center rounded-2xl border border-dashed border-[var(--eco-border-strong)] bg-[var(--eco-surface)] p-8 text-center"
          >
            <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--eco-border)] bg-[var(--eco-sage)] text-[var(--eco-emerald-text)]">
              <Search className="h-5 w-5" aria-hidden="true" />
            </span>
            <p className="text-sm font-semibold text-[var(--eco-ink)]">
              {isBn
                ? "মিলে যায় এমন কোনো উপাদান পাওয়া যায়নি। অন্য শব্দ দিয়ে আবার খুঁজুন।"
                : "No matching materials found. Try another search term."}
            </p>
            <p className="mt-1 max-w-md text-xs text-[var(--eco-ink-muted)]">
              {searchQuery.trim()
                ? isBn
                  ? `"${searchQuery.trim()}" অনুসন্ধানের সাথে কোনো বর্জ্য শ্রেণি মেলেনি। বোতল, কার্ডবোর্ড বা ই-বর্জ্য লিখে চেষ্টা করুন।`
                  : `Nothing matched "${searchQuery.trim()}". Try bottles, cardboard, coffee grounds, electronics, or reset filters.`
                : isBn
                  ? "এই স্ট্রিম ফিল্টারে কোনো উপাদান মেলেনি। সব উপাদান দেখতে ফিল্টার রিসেট করুন।"
                  : "No materials matched the active stream filter. Reset filters to browse all 8 streams."}
            </p>
            <button
              type="button"
              data-testid="materials-reset-filters-btn"
              onClick={() => {
                setSearchQuery("");
                setStreamFilter("all");
              }}
              className="eco-btn mt-4 inline-flex min-h-[38px] cursor-pointer items-center rounded-lg bg-[var(--eco-emerald)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
            >
              {isBn ? "ফিল্টার রিসেট করুন" : "Reset Guide Filters"}
            </button>
          </motion.div>
        ) : (
          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
            {/* Left Master List */}
            <div
              className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:col-span-4 lg:grid-cols-1 lg:max-h-[560px] lg:overflow-y-auto lg:pr-1"
              role="tablist"
              aria-label="Waste material categories"
            >
              {filteredCategories.map((category) => {
                const item = MATERIAL_DATABASE[category];
                const isSelected = category === displayedCategory;

                return (
                  <button
                    key={category}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    aria-controls={`material-panel-${category}`}
                    id={`material-tab-${category}`}
                    onClick={() => onSelectCategory(category)}
                    className={`eco-card-interactive group relative flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-left ${
                      isSelected
                        ? "border-[var(--eco-emerald-text)] bg-[var(--eco-sage)] ring-1 ring-[var(--eco-emerald-text)]/40"
                        : "border-[var(--eco-border)] bg-[var(--eco-surface)] hover:border-[var(--eco-emerald-text)]/65 hover:bg-[var(--eco-sage)]/55"
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#06110C] transition-transform duration-150 ${
                        isSelected ? "scale-105" : "group-hover:scale-105"
                      }`}
                      style={{ backgroundColor: item.color }}
                    >
                      <CategoryIcon category={category} className="h-4 w-4" />
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="truncate text-sm font-semibold text-[var(--eco-ink)]">
                          {language === "bn" ? item.nameBn : item.name}
                        </h3>
                        <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10.5px] font-medium text-[var(--eco-ink-muted)]">
                          {isSelected && (
                            <CheckCircle2
                              className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]"
                              aria-hidden="true"
                            />
                          )}
                          {item.code}
                        </span>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-[var(--eco-ink-muted)] lg:line-clamp-1">
                        {language === "bn" ? item.summaryBn : item.summary}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Right Dedicated Material Detail Inspector */}
            <div className="lg:col-span-8">
              <AnimatePresence mode="wait">
                <motion.div
                  key={active.id}
                  id={`material-panel-${active.id}`}
                  role="tabpanel"
                  aria-labelledby={`material-tab-${active.id}`}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18, ease: ECO_EASE }}
                  className="rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5 sm:p-6"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--eco-border-subtle)] pb-5">
                    <div className="flex items-start gap-3.5">
                      <div
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[#06110C]"
                        style={{ backgroundColor: active.color }}
                      >
                        <CategoryIcon category={active.id} className="h-5 w-5" />
                      </div>
                      <div>
                        <p className="text-xs text-[var(--eco-ink-muted)]">
                          <span className="font-mono font-semibold text-[var(--eco-emerald-text)]">
                            {active.code}
                          </span>
                          <span className="mx-2" aria-hidden="true">·</span>
                          <span>{active.resinOrSpec}</span>
                        </p>
                        <h2 className="mt-0.5 font-display text-2xl font-medium text-[var(--eco-ink-deep)]">
                          {isBn
                            ? `${active.nameBn} বর্জ্য নির্দেশিকা`
                            : `${active.name} Waste Guide`}
                        </h2>
                        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--eco-ink-muted)]">
                          {active.description}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onFindCenters(active.id)}
                      className="eco-btn group inline-flex min-h-[40px] cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg bg-[var(--eco-emerald)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
                    >
                      <MapPin className="eco-icon-hover h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {isBn
                          ? `${active.nameBn} কেন্দ্র খুঁজুন`
                          : `Find ${active.name} Centres`}
                      </span>
                    </button>
                  </div>

                  {/* Two-Column Structured Guide inside Inspector */}
                  <div className="mt-5 grid grid-cols-1 gap-6 md:grid-cols-12">
                    {/* Accepted vs Keep Out Disclosure */}
                    <div className="md:col-span-5">
                      <button
                        type="button"
                        onClick={() => setExamplesOpen((prev) => !prev)}
                        aria-expanded={examplesOpen}
                        aria-controls={`examples-body-${active.id}`}
                        data-testid="materials-toggle-examples-btn"
                        className="group flex min-h-[40px] sm:min-h-0 w-full cursor-pointer items-center justify-between gap-2 rounded-lg py-1 text-left transition-colors hover:text-[var(--eco-emerald-text)]"
                      >
                        <span className="text-xs font-semibold tracking-wide text-[var(--eco-ink)] group-hover:text-[var(--eco-emerald-text)]">
                          {isBn
                            ? `গ্রহণযোগ্য বনাম বর্জনীয় (${active.acceptedExamples.length + active.avoidExamples.length})`
                            : `Accepted vs. Keep Out (${active.acceptedExamples.length + active.avoidExamples.length})`}
                        </span>
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 text-[var(--eco-ink-muted)] transition-transform duration-200 ${
                            examplesOpen ? "rotate-180 text-[var(--eco-emerald-text)]" : ""
                          }`}
                          aria-hidden="true"
                        />
                      </button>

                      <AnimatePresence initial={false}>
                        {examplesOpen && (
                          <motion.div
                            id={`examples-body-${active.id}`}
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: "auto" }}
                            exit={{ opacity: 0, height: 0 }}
                            transition={{ duration: 0.18, ease: ECO_EASE }}
                            className="overflow-hidden"
                          >
                            <div className="mt-3 space-y-4">
                              <div>
                                <h3 className="text-xs font-semibold text-[var(--eco-ink)]">
                                  {isBn ? "গ্রহণযোগ্য উদাহরণ" : "Common accepted examples"}
                                </h3>
                                <ul className="mt-2 space-y-1.5">
                                  {active.acceptedExamples.map((ex) => (
                                    <li key={ex} className="flex items-start gap-2 text-xs leading-relaxed text-[var(--eco-ink)] sm:text-[13px]">
                                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                                      <span>{ex}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>

                              <div className="border-t border-[var(--eco-border-subtle)] pt-3.5">
                                <h3 className="text-xs font-semibold text-[var(--eco-ink)]">
                                  {isBn ? "এই স্ট্রিমে ফেলবেন না" : "Keep out of this stream"}
                                </h3>
                                <ul className="mt-2 space-y-1.5">
                                  {active.avoidExamples.map((avoid) => (
                                    <li key={avoid} className="flex items-start gap-2 text-xs leading-relaxed text-[var(--eco-danger-text)] sm:text-[13px]">
                                      <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--eco-danger-icon)]" aria-hidden="true" />
                                      <span>{avoid}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>

                    {/* Step-by-Step Preparation + Reuse Disclosure */}
                    <div className="flex flex-col justify-between md:col-span-7 md:border-l md:border-[var(--eco-border-subtle)] md:pl-6">
                      <div>
                        <button
                          type="button"
                          onClick={() => setStepsOpen((prev) => !prev)}
                          aria-expanded={stepsOpen}
                          aria-controls={`steps-body-${active.id}`}
                          data-testid="materials-toggle-steps-btn"
                          className="group flex min-h-[40px] sm:min-h-0 w-full cursor-pointer items-center justify-between gap-2 rounded-lg py-1 text-left transition-colors hover:text-[var(--eco-emerald-text)]"
                        >
                          <span className="text-xs font-semibold tracking-wide text-[var(--eco-ink)] group-hover:text-[var(--eco-emerald-text)]">
                            {isBn
                              ? `ধাপে ধাপে প্রস্তুতি (${active.instructions.length}টি ধাপ)`
                              : `Step-by-step Preparation (${active.instructions.length} steps)`}
                          </span>
                          <ChevronDown
                            className={`h-4 w-4 shrink-0 text-[var(--eco-ink-muted)] transition-transform duration-200 ${
                              stepsOpen ? "rotate-180 text-[var(--eco-emerald-text)]" : ""
                            }`}
                            aria-hidden="true"
                          />
                        </button>

                        <p className="mt-1.5 text-xs text-[var(--eco-ink-muted)]">
                          {isBn ? "প্রস্তাবিত স্ট্রিম: " : "Recommended stream: "}
                          <strong className="text-[var(--eco-ink)]">{active.binLabel}</strong>
                        </p>

                        <AnimatePresence initial={false}>
                          {stepsOpen && (
                            <motion.div
                              id={`steps-body-${active.id}`}
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: "auto" }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: 0.18, ease: ECO_EASE }}
                              className="overflow-hidden"
                            >
                              <ol className="mt-2.5 space-y-2">
                                {active.instructions.map((step, i) => (
                                  <li key={step} className="flex items-start gap-2.5 text-xs leading-relaxed text-[var(--eco-ink-muted)] sm:text-[13px]">
                                    <span className="pt-0.5 font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                                      0{i + 1}
                                    </span>
                                    <span>{step}</span>
                                  </li>
                                ))}
                              </ol>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>

                      <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-sage)] p-3.5 text-xs leading-relaxed text-[var(--eco-ink-muted)]">
                        <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-[var(--eco-lime-accent)]" aria-hidden="true" />
                        <span>
                          <strong className="text-[var(--eco-ink)]">
                            {isBn ? "পুনঃব্যবহারের ধারণা:" : "Circular reuse idea:"}
                          </strong>{" "}
                          {active.reuseIdea}
                        </span>
                      </div>
                    </div>
                  </div>
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
