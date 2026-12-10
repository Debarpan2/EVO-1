import { Suspense, lazy, memo, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Loader2,
  LocateFixed,
  MapPin,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import {
  MATERIAL_DATABASE,
  TRANSLATIONS,
  WASTE_CATEGORIES,
} from "../data/wasteDatabase";
import type { Language, WasteCategory } from "../types/eco";
import { ECO_EASE } from "../utils/motionPresets";
import {
  CATEGORY_DROP_OFF_HINTS,
  buildGoogleMapsRecyclingUrl,
  formatRecyclingCentreButtonLabel,
  type GeoCoordinates,
} from "../utils/recyclingMaps";
import { CategoryIcon } from "./CategoryIcon";
import { BreadcrumbBar } from "./BreadcrumbBar";
import { InfoTooltip } from "./InfoTooltip";
import { CentresMapSkeleton } from "./SectionSkeletons";
import type { ToastInput } from "./ToastBanner";

const LeafletMapPreview = lazy(() =>
  import("./LeafletMapPreview").then((m) => ({ default: m.LeafletMapPreview }))
);

interface RecyclingCentersSectionProps {
  language: Language;
  selectedCategory: WasteCategory;
  detectedCategories: WasteCategory[];
  onSelectCategory: (cat: WasteCategory) => void;
  onNavigateImpact?: () => void;
  onNotify?: (notice: ToastInput) => void;
  isActive?: boolean;
}

type DirectoryTab = "priority" | "all";

export const RecyclingCentersSection = memo(function RecyclingCentersSection({
  language,
  selectedCategory,
  detectedCategories,
  onSelectCategory,
  onNavigateImpact,
  onNotify,
  isActive = true,
}: RecyclingCentersSectionProps) {
  const t = TRANSLATIONS[language];
  const isBn = language === "bn";
  const [locationInput, setLocationInput] = useState("");
  const [appliedLocation, setAppliedLocation] = useState("");
  const [justAppliedFilter, setJustAppliedFilter] = useState(false);
  const [streamQuery, setStreamQuery] = useState("");
  const [coords, setCoords] = useState<GeoCoordinates | null>(null);
  const [locating, setLocating] = useState(false);
  const [geoNotice, setGeoNotice] = useState<string | null>(null);
  const [directoryTab, setDirectoryTab] = useState<DirectoryTab>(
    detectedCategories.length > 0 ? "priority" : "all"
  );
  const [prevDetectedCount, setPrevDetectedCount] = useState(
    detectedCategories.length
  );

  useEffect(() => {
    if (detectedCategories.length === 0 && directoryTab === "priority") {
      setDirectoryTab("all");
    } else if (prevDetectedCount === 0 && detectedCategories.length > 0) {
      setDirectoryTab("priority");
    }
    if (prevDetectedCount !== detectedCategories.length) {
      setPrevDetectedCount(detectedCategories.length);
    }
  }, [detectedCategories.length, directoryTab, prevDetectedCount]);

  const detectedSet = new Set<WasteCategory>(detectedCategories);

  const filteredDirectoryCategories = useMemo(() => {
    const q = streamQuery.trim().toLowerCase();
    const base =
      directoryTab === "priority" && detectedCategories.length > 0
        ? detectedCategories
        : WASTE_CATEGORIES;
    if (!q) return base;
    return base.filter((cat) => {
      const guide = MATERIAL_DATABASE[cat];
      const hint = CATEGORY_DROP_OFF_HINTS[cat];
      return `${guide.name} ${guide.nameBn} ${guide.binLabel} ${hint}`
        .toLowerCase()
        .includes(q);
    });
  }, [detectedCategories, directoryTab, streamQuery]);

  const effectiveLocation = locationInput.trim() || appliedLocation;

  const handleApplyLocationFilter = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = locationInput.trim();
    setAppliedLocation(cleaned);
    setGeoNotice(null);
    setJustAppliedFilter(true);
    window.setTimeout(() => setJustAppliedFilter(false), 1800);
    onNotify?.(
      cleaned
        ? {
            type: "success",
            title: isBn ? "অবস্থান ফিল্টার প্রয়োগ হয়েছে" : "Location filter applied",
            message: isBn
              ? `"${cleaned}" এলাকার জন্য মানচিত্র ও রিসাইক্লিং লিংক আপডেট হয়েছে।`
              : `Map preview and recycling links updated for "${cleaned}".`,
          }
        : {
            type: "info",
            title: isBn ? "অবস্থান ফিল্টার মুছে ফেলা হয়েছে" : "Location filter cleared",
            message: isBn
              ? "ডিফল্ট বা GPS অবস্থান ব্যবহার করা হচ্ছে।"
              : "Using automatic GPS or default city links.",
          }
    );
  };

  const handleUseMyLocation = () => {
    setGeoNotice(null);
    if (locating) return;
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      const msg = isBn
        ? "ব্রাউজারে GPS উপলব্ধ নয়। উপরে শহরের নাম বা পিন কোড লিখুন, অথবা যেকোনো ক্যাটাগরি বাটনে ক্লিক করুন।"
        : "Browser GPS is unavailable. Type your city or PIN code, or click any category button to open Google Maps near you.";
      setGeoNotice(msg);
      onNotify?.({
        type: "warning",
        title: isBn ? "GPS উপলব্ধ নয়" : "GPS unavailable",
        message: msg,
      });
      return;
    }

    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setCoords({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        });
        setLocationInput("");
        setAppliedLocation("");
        setLocating(false);
        setGeoNotice(null);
        onNotify?.({
          type: "success",
          title: isBn ? "অবস্থান সিঙ্ক হয়েছে" : "Location synced",
          message: isBn
            ? "আপনার স্থানাঙ্ক অনুযায়ী মানচিত্র ও রিসাইক্লিং লিংক আপডেট করা হয়েছে।"
            : "Recycling centre links and map updated to your coordinates.",
        });
      },
      (geoErr) => {
        setLocating(false);
        let title = isBn ? "অবস্থান নির্ণয় করা যায়নি" : "Location unavailable";
        let msg = isBn
          ? "শহর বা পিন কোড লিখে অনুসন্ধান করুন, অথবা যেকোনো ক্যাটাগরি লিংক ব্যবহার করুন।"
          : "Type a city or PIN code above, or click any button for automatic Google Maps lookup.";

        if (geoErr?.code === 1) {
          title = isBn ? "অবস্থান অনুমতি প্রত্যাখ্যাত" : "Location permission declined";
          msg = isBn
            ? "ব্রাউজারে লোকেশন অ্যাক্সেস অনুমতি দেওয়া হয়নি। শহর বা পিন কোড লিখে অনুসন্ধান করুন।"
            : "Location access was declined. Enable browser location permission or type a city/PIN code above.";
        } else if (geoErr?.code === 2) {
          title = isBn ? "লোকেশন সিগন্যাল পাওয়া যায়নি" : "Location signal unavailable";
          msg = isBn
            ? "ডিভাইস থেকে অবস্থান পাওয়া যায়নি। অনুগ্রহ করে শহর বা পিন কোড লিখুন।"
            : "Your device could not determine a GPS fix right now. Type a city or PIN code above instead.";
        } else if (geoErr?.code === 3) {
          title = isBn ? "লোকেশন সময়সীমা শেষ" : "Location request timed out";
          msg = isBn
            ? "লোকেশন খুঁজতে বেশি সময় লাগছে। আবার চেষ্টা করুন অথবা শহরের নাম লিখুন।"
            : "Location lookup timed out after 10 seconds. Try again or type a city/PIN code above.";
        }

        setGeoNotice(msg);
        onNotify?.({ type: "warning", title, message: msg });
      },
      { timeout: 10000, enableHighAccuracy: false }
    );
  };

  const renderCategoryMapsButton = (
    category: WasteCategory,
    variant: "priority" | "directory"
  ) => {
    const guide = MATERIAL_DATABASE[category];
    const url = buildGoogleMapsRecyclingUrl({
      category,
      locationInput: effectiveLocation,
      coords,
    });
    const isDetected = detectedSet.has(category);
    const isHighlighted = selectedCategory === category;
    const buttonLabel = formatRecyclingCentreButtonLabel(category);
    const prepHint = CATEGORY_DROP_OFF_HINTS[category];

    return (
      <div
        key={`${variant}-${category}`}
        data-testid={`recycling-card-${variant}-${category}`}
        className={`eco-card-interactive group flex flex-col justify-between rounded-xl border p-3.5 ${
          variant === "priority"
            ? "border-[var(--eco-emerald-text)] bg-[var(--eco-sage)]/75"
            : isHighlighted
              ? "border-[var(--eco-emerald-text)] bg-[var(--eco-sage)]/45 ring-1 ring-[var(--eco-emerald-text)]/25"
              : "border-[var(--eco-border)] bg-[var(--eco-surface-alt)] hover:border-[var(--eco-emerald-text)]/60"
        }`}
      >
        <div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#06110C] transition-transform duration-150 group-hover:scale-105"
                style={{ backgroundColor: guide.color }}
              >
                <CategoryIcon category={category} className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <span className="block truncate text-sm font-semibold text-[var(--eco-ink)]">
                  {language === "bn" ? guide.nameBn : guide.name}
                </span>
                <span className="block truncate font-mono text-[10px] text-[var(--eco-ink-muted)]">
                  {guide.binLabel}
                </span>
              </div>
            </div>

            {isDetected && (
              <span
                data-testid={`detected-badge-${variant}-${category}`}
                className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)]"
              >
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                {isBn ? "শনাক্ত" : "Detected"}
              </span>
            )}
          </div>

          <p className="mt-2 text-xs leading-relaxed text-[var(--eco-ink-muted)]">
            {prepHint}
          </p>
        </div>

        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => onSelectCategory(category)}
          data-testid={`maps-btn-${variant}-${category}`}
          className={`eco-btn mt-3 inline-flex min-h-[38px] w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-[11px] font-semibold leading-snug sm:text-xs ${
            variant === "priority"
              ? "border-transparent text-[#06110C] hover:brightness-95"
              : "border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink)] hover:border-[var(--eco-emerald)] hover:bg-[var(--eco-emerald)] hover:text-white"
          }`}
          style={
            variant === "priority"
              ? {
                  backgroundColor: guide.color,
                  borderColor: guide.color,
                }
              : undefined
          }
        >
          <span className="flex min-w-0 items-center gap-2">
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{
                backgroundColor: variant === "priority" ? "#06110C" : guide.color,
              }}
              aria-hidden="true"
            />
            <span className="truncate">{buttonLabel}</span>
          </span>
          <ArrowUpRight className="eco-arrow-hover h-4 w-4 shrink-0" aria-hidden="true" />
        </a>
      </div>
    );
  };

  return (
    <section
      id="centres"
      data-testid="view-centres"
      className="scroll-mt-16 bg-[var(--eco-canvas)] py-6 sm:py-8 lg:scroll-mt-0"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <BreadcrumbBar
          testId="centres-breadcrumb"
          className="mb-3"
          segments={[
            ...(onNavigateImpact
              ? [{ id: "impact", label: t.sidebarGroupRecovery, onClick: onNavigateImpact }]
              : []),
            {
              id: "centres",
              label: t.navCentres,
              onClick:
                detectedCategories.length > 0 && directoryTab === "priority"
                  ? () => setDirectoryTab("all")
                  : undefined,
            },
            {
              id: "dir-mode",
              label:
                directoryTab === "priority" && detectedCategories.length > 0
                  ? isBn
                    ? `শনাক্তকৃত (${detectedCategories.length})`
                    : `Detected (${detectedCategories.length})`
                  : isBn
                    ? "সব ৮টি স্ট্রিম"
                    : "All 8 Streams",
              onClick:
                detectedCategories.length > 0 && directoryTab === "all"
                  ? () => setDirectoryTab("priority")
                  : undefined,
            },
            {
              id: "selected-cat",
              label: isBn
                ? MATERIAL_DATABASE[selectedCategory].nameBn
                : MATERIAL_DATABASE[selectedCategory].name,
              isCurrent: true,
            },
          ]}
        />

        {/* Compact Header */}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <p className="font-mono text-xs font-semibold text-[var(--eco-emerald-text)]">
              {t.centresKicker}
            </p>
            <h1 className="mt-1 font-display text-2xl font-medium tracking-tight text-[var(--eco-ink-deep)] sm:text-3xl">
              {t.centresTitle}
            </h1>
            <p className="mt-1 text-sm text-[var(--eco-ink-muted)]">
              {t.centresSubtitle}
            </p>
          </div>
        </div>

        {/* Location Controls Bar */}
        <form
          onSubmit={handleApplyLocationFilter}
          data-tour="centres-locator"
          data-tour-target="centres-search-controls"
          className="mt-5 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-3.5"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex-1">
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="recycling-location-input"
                  className="block text-xs font-semibold text-[var(--eco-ink)]"
                >
                  {isBn
                    ? "এলাকা, শহর বা পিন কোড (ঐচ্ছিক)"
                    : "Optional Locality, City, or PIN Code"}
                </label>
                <InfoTooltip
                  label={isBn ? "রিসাইক্লিং কেন্দ্র অনুসন্ধান পদ্ধতি" : "How recycling centre search works"}
                  title={isBn ? "শহর অনুসন্ধান বনাম GPS" : "City Search vs. GPS"}
                  body={
                    isBn
                      ? "যেকোনো শহর বা পোস্টাল কোড লিখুন (অথবা GPS বাটন চাপুন) এবং নিচের Google Maps লিংকগুলো আপডেট করুন।"
                      : "Type any city or postal/PIN code (or tap Use My Current Location) to focus the map and customize every Google Maps drop-off link below."
                  }
                  align="left"
                  testId="tooltip-centres-location"
                />
              </div>
              <div className="relative mt-1 flex items-center">
                <MapPin
                  className="pointer-events-none absolute left-3 h-4 w-4 text-[var(--eco-ink-muted)]"
                  aria-hidden="true"
                />
                <input
                  id="recycling-location-input"
                  data-testid="recycling-location-input"
                  type="text"
                  value={locationInput}
                  onChange={(e) => setLocationInput(e.target.value)}
                  placeholder={
                    isBn
                      ? "যেমন: ঢাকা ১২১২, চট্টগ্রাম, কলকাতা (স্বয়ংক্রিয় GPS-এর জন্য খালি রাখুন)"
                      : "e.g. Bengaluru 560001, Kolkata, Austin TX (leave blank for automatic GPS)"
                  }
                  className="min-h-[40px] w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] pl-9 pr-9 text-sm text-[var(--eco-ink)] placeholder:text-[var(--eco-ink-subtle)] transition-colors focus:border-[var(--eco-emerald-text)] focus:bg-[var(--eco-surface)] focus:outline-none"
                />
                {locationInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setLocationInput("");
                      setAppliedLocation("");
                    }}
                    aria-label={isBn ? "অবস্থান মুছুন" : "Clear location input"}
                    className="absolute right-1.5 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)] sm:right-2.5 sm:h-6 sm:w-6"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                data-testid="apply-location-filter-btn"
                className="eco-btn inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--eco-emerald)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
              >
                {justAppliedFilter ? (
                  <>
                    <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{isBn ? "প্রয়োগ হয়েছে" : "Applied"}</span>
                  </>
                ) : (
                  <span>{isBn ? "ফিল্টার প্রয়োগ করুন" : "Apply Filter"}</span>
                )}
              </button>

              <button
                type="button"
                onClick={handleUseMyLocation}
                disabled={locating}
                aria-busy={locating}
                data-testid="use-my-location-btn"
                className={`eco-btn inline-flex min-h-[40px] cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg border px-4 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-75 ${
                  coords && !effectiveLocation
                    ? "border-[var(--eco-emerald)] bg-[var(--eco-emerald)] text-white"
                    : "border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:bg-[var(--eco-sage)] hover:text-[var(--eco-emerald-text)]"
                }`}
              >
                {locating ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                ) : (
                  <LocateFixed className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                {locating
                  ? isBn
                    ? "GPS খুঁজছে…"
                    : "Detecting GPS…"
                  : coords
                    ? isBn
                      ? "GPS অবস্থান সক্রিয়"
                      : "GPS Coordinates Active"
                    : isBn
                      ? "আমার বর্তমান অবস্থান"
                      : "Use My Current Location"}
              </button>

              {coords && (
                <button
                  type="button"
                  onClick={() => setCoords(null)}
                  className="eco-btn inline-flex min-h-[40px] cursor-pointer items-center gap-1 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3 py-2 text-xs font-medium text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-ink)]"
                >
                  {isBn ? "GPS মুছুন" : "Clear GPS"}
                </button>
              )}
            </div>
          </div>

          <AnimatePresence>
            {geoNotice && (
              <motion.p
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.18, ease: ECO_EASE }}
                role="alert"
                data-testid="centres-geo-notice"
                className="mt-2 rounded-lg border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] px-3 py-2 text-xs font-medium text-[var(--eco-warn-text)]"
              >
                {geoNotice}
              </motion.p>
            )}
          </AnimatePresence>
        </form>

        {/* Side-by-Side Map & Drop-Off Directory Split */}
        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
          {/* Left: Interactive OpenStreetMap Preview (Lazy-loaded JS + CSS) */}
          <div className="rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4 lg:col-span-6">
            <Suspense fallback={<CentresMapSkeleton language={language} />}>
              <LeafletMapPreview
                language={language}
                coords={coords}
                locationLabel={effectiveLocation}
                heightClassName="h-[280px] sm:h-[340px] lg:h-[500px]"
                isActive={isActive}
              />
            </Suspense>
          </div>

          {/* Right: Compact Tabbed / Scrollable Drop-Off Directory */}
          <div className="rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4 sm:p-5 lg:col-span-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--eco-border-subtle)] pb-3.5">
              <div>
                <h2 className="font-sans text-base font-semibold text-[var(--eco-ink)]">
                  {directoryTab === "priority" && detectedCategories.length > 0
                    ? isBn
                      ? "আপনার স্ক্যানে শনাক্তকৃত"
                      : "Detected in Your Scan"
                    : isBn
                      ? "সব ৮টি বর্জ্য শ্রেণি"
                      : "All 8 Waste Categories"}
                </h2>
                <p className="mt-0.5 text-xs text-[var(--eco-ink-muted)]">
                  {isBn
                    ? "প্রস্তুতি নির্দেশিকাসহ সরাসরি Google Maps ড্রপ-অফ লিংক।"
                    : "Direct Google Maps drop-off links with prep guidance."}
                </p>
              </div>

              {detectedCategories.length > 0 ? (
                <LayoutGroup id="centres-dir-tabs">
                  <div
                    role="tablist"
                    aria-label={isBn ? "রিসাইক্লিং কেন্দ্র তালিকা ফিল্টার" : "Recycling centre list filter"}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-sage)] p-1"
                  >
                    {(
                      [
                        {
                          id: "priority" as const,
                          label: isBn
                            ? `শনাক্ত (${detectedCategories.length})`
                            : `Detected (${detectedCategories.length})`,
                        },
                        { id: "all" as const, label: isBn ? "সব ৮টি" : "All 8" },
                      ] as const
                    ).map((tab) => {
                      const active = directoryTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          data-testid={`centres-tab-${tab.id}`}
                          onClick={() => setDirectoryTab(tab.id)}
                          className={`relative inline-flex min-h-[38px] cursor-pointer items-center whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors sm:min-h-0 sm:px-2.5 sm:py-1 ${
                            active
                              ? "text-[var(--eco-pill-text)]"
                              : "text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                          }`}
                        >
                          {active && (
                            <motion.span
                              layoutId="centres-dir-pill"
                              transition={{ duration: 0.18, ease: ECO_EASE }}
                              className="absolute inset-0 rounded-md bg-[var(--eco-pill-bg)] shadow-xs"
                              aria-hidden="true"
                            />
                          )}
                          <span className="relative z-10">{tab.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </LayoutGroup>
              ) : (
                <span className="font-mono text-xs font-medium tabular-nums text-[var(--eco-ink-muted)]">
                  {isBn ? "৮টি উপাদান স্ট্রিম" : "8 material streams"}
                </span>
              )}
            </div>

            {/* Compact Stream Filter inside Drop-Off Directory */}
            <div className="relative mt-3">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--eco-ink-muted)]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={streamQuery}
                onChange={(e) => setStreamQuery(e.target.value)}
                placeholder={
                  isBn
                    ? "ড্রপ-অফ স্ট্রিম ফিল্টার করুন (যেমন: প্লাস্টিক, ই-বর্জ্য, কাচ)…"
                    : "Filter drop-off streams (e.g. Plastic, E-waste, Compost, Glass)…"
                }
                aria-label={isBn ? "রিসাইক্লিং স্ট্রিম ফিল্টার" : "Filter recycling streams"}
                data-testid="centres-stream-filter-input"
                className="min-h-[40px] w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] py-1.5 pl-8 pr-9 text-xs text-[var(--eco-ink)] placeholder:text-[var(--eco-ink-subtle)] focus:border-[var(--eco-emerald-text)] focus:outline-none sm:min-h-[34px]"
              />
              {streamQuery && (
                <button
                  type="button"
                  onClick={() => setStreamQuery("")}
                  aria-label={isBn ? "স্ট্রিম ফিল্টার মুছুন" : "Clear stream filter"}
                  className="absolute right-1.5 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)] sm:right-2 sm:h-6 sm:w-6"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            {filteredDirectoryCategories.length === 0 ? (
              <div
                data-testid="centres-empty-filter"
                className="mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--eco-border-strong)] bg-[var(--eco-surface-alt)] px-4 py-8 text-center"
              >
                <span className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-emerald-text)]">
                  <Search className="h-4 w-4" aria-hidden="true" />
                </span>
                <p className="text-sm font-semibold text-[var(--eco-ink)]">
                  {isBn
                    ? "মিলে যায় এমন কোনো রিসাইক্লিং কেন্দ্র পাওয়া যায়নি। আপনার অবস্থান বা ফিল্টার পরিবর্তন করে চেষ্টা করুন।"
                    : "No matching recycling centres found. Try adjusting your location or filters."}
                </p>
                <p className="mt-1 max-w-sm text-xs leading-relaxed text-[var(--eco-ink-muted)]">
                  {isBn
                    ? `"${streamQuery}" এর জন্য সরাসরি কোনো স্ট্রিম মেলেনি। প্লাস্টিক, কার্ডবোর্ড, ধাতু, জৈব বা কাচ লিখে চেষ্টা করুন অথবা Google Maps-এ খুঁজুন।`
                    : `No streams matched "${streamQuery}". Try Plastic, Cardboard, Metal, Organic, Glass, Textile, or search Google Maps directly.`}
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setStreamQuery("");
                      setDirectoryTab("all");
                    }}
                    data-testid="centres-reset-filter-btn"
                    className="eco-btn inline-flex min-h-[40px] cursor-pointer items-center rounded-lg bg-[var(--eco-emerald)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] sm:min-h-[34px]"
                  >
                    {isBn ? "ফিল্টার রিসেট করুন" : "Reset Stream Filter"}
                  </button>
                  <a
                    href={buildGoogleMapsRecyclingUrl({
                      category: selectedCategory,
                      locationInput: effectiveLocation || streamQuery,
                      coords,
                    })}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="eco-btn inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] sm:min-h-[34px]"
                  >
                    <span>{isBn ? "Google Maps-এ খুঁজুন" : "Search on Google Maps"}</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </div>
              </div>
            ) : directoryTab === "priority" && detectedCategories.length > 0 ? (
              <div
                data-testid="priority-detected-centres"
                className="mt-4 space-y-3 lg:max-h-[400px] lg:overflow-y-auto lg:pr-1"
              >
                <div className="flex items-center gap-2 text-xs font-medium text-[var(--eco-emerald-text)]">
                  <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {isBn
                      ? "আপনার সর্বশেষ মাল্টি-অবজেক্ট এআই স্ক্যান থেকে অগ্রাধিকারপ্রাপ্ত"
                      : "Prioritised from your latest multi-object AI scan"}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">
                  {filteredDirectoryCategories.map((cat) =>
                    renderCategoryMapsButton(cat, "priority")
                  )}
                </div>
              </div>
            ) : (
              <div
                data-testid="all-categories-centres"
                className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:max-h-[400px] lg:grid-cols-1 lg:overflow-y-auto lg:pr-1"
              >
                {filteredDirectoryCategories.map((cat) =>
                  renderCategoryMapsButton(cat, "directory")
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
});
