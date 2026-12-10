import { memo, useMemo, useState } from "react";
import {
  AlertTriangle,
  BatteryCharging,
  CheckCircle2,
  Clock,
  Cpu,
  ExternalLink,
  Filter,
  HelpCircle,
  Loader2,
  MapPin,
  Navigation,
  ScanLine,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import type { Language } from "../types/eco";
import type { YoloScanSession } from "../types/yolo";
import {
  EWASTE_STATUS_LIST,
  EWASTE_STATUS_MAP,
  EWASTE_SUBCATEGORIES,
  EWASTE_SUBCATEGORY_MAP,
  computeEWasteStats,
  filterEWasteRecords,
  type EWasteDateFilter,
  type EWasteManagementStatus,
  type EWasteRecord,
  type EWasteRecyclingFilter,
  type EWasteSubcategoryId,
} from "../utils/ewaste";
import type { ToastInput } from "../utils/notifications";

interface EWastePlaceResult {
  title: string;
  uri: string;
  snippet?: string;
}

interface EWasteCentreSearchResponse {
  success: boolean;
  category: string;
  locationLabel: string;
  summary: string;
  places: EWastePlaceResult[];
  mapsSearchUrl: string;
}

interface EWasteSectionProps {
  language: Language;
  records: readonly EWasteRecord[];
  savedSessions: readonly YoloScanSession[];
  onUpdateStatus: (
    recordId: string,
    status: EWasteManagementStatus,
    userConfirmed: boolean
  ) => void;
  onDeleteRecord: (recordId: string) => void;
  onClearAllRecords: () => void;
  onStartScan: () => void;
  onOpenSavedSession?: (session: YoloScanSession) => void;
  onNotify?: (notice: ToastInput) => void;
}

export const EWasteSection = memo(function EWasteSection({
  language,
  records,
  savedSessions,
  onUpdateStatus,
  onDeleteRecord,
  onClearAllRecords,
  onStartScan,
  onOpenSavedSession,
  onNotify,
}: EWasteSectionProps) {
  const isBn = language === "bn";

  // Filtering & search state
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedSubcategory, setSelectedSubcategory] = useState<EWasteSubcategoryId | "all">("all");
  const [statusFilter, setStatusFilter] = useState<EWasteManagementStatus | "all">("all");
  const [recyclingFilter, setRecyclingFilter] = useState<EWasteRecyclingFilter>("all");
  const [dateFilter, setDateFilter] = useState<EWasteDateFilter>("all");

  // Pending explicit user confirmation for Recycled / Submitted / Completed status changes
  const [pendingConfirmation, setPendingConfirmation] = useState<{
    recordId: string;
    status: EWasteManagementStatus;
  } | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  // Nearby E-Waste collection-centre finder state
  const [locationInput, setLocationInput] = useState("");
  const [centreItemFocus, setCentreItemFocus] = useState<string>("");
  const [isSearchingCentres, setIsSearchingCentres] = useState(false);
  const [isLocatingGps, setIsLocatingGps] = useState(false);
  const [centreError, setCentreError] = useState<string | null>(null);
  const [centreResult, setCentreResult] = useState<EWasteCentreSearchResponse | null>(null);

  const stats = useMemo(() => computeEWasteStats(records), [records]);

  const filteredRecords = useMemo(
    () =>
      filterEWasteRecords(records, {
        query: searchQuery,
        subcategory: selectedSubcategory,
        status: statusFilter,
        recyclingFilter,
        dateFilter,
      }),
    [records, searchQuery, selectedSubcategory, statusFilter, recyclingFilter, dateFilter]
  );

  const savedSessionMap = useMemo(
    () => new Map(savedSessions.map((s) => [s.id, s])),
    [savedSessions]
  );

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    selectedSubcategory !== "all" ||
    statusFilter !== "all" ||
    recyclingFilter !== "all" ||
    dateFilter !== "all";

  const resetFilters = () => {
    setSearchQuery("");
    setSelectedSubcategory("all");
    setStatusFilter("all");
    setRecyclingFilter("all");
    setDateFilter("all");
  };

  const handleStatusSelectChange = (recordId: string, nextStatus: EWasteManagementStatus) => {
    const meta = EWASTE_STATUS_MAP[nextStatus];
    if (meta.requiresConfirmation) {
      setPendingConfirmation({ recordId, status: nextStatus });
      return;
    }
    setPendingConfirmation(null);
    onUpdateStatus(recordId, nextStatus, false);
  };

  const handleConfirmPendingStatus = () => {
    if (!pendingConfirmation) return;
    onUpdateStatus(pendingConfirmation.recordId, pendingConfirmation.status, true);
    setPendingConfirmation(null);
  };

  const executeCentreSearch = async (params: {
    locationQuery?: string;
    latitude?: number;
    longitude?: number;
    itemQuery?: string;
  }) => {
    setIsSearchingCentres(true);
    setCentreError(null);
    try {
      const response = await fetch("/api/recycling-centers", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "EVO-Client",
        },
        body: JSON.stringify({
          category: "E-Waste",
          locationQuery: params.locationQuery,
          latitude: params.latitude,
          longitude: params.longitude,
          itemQuery: params.itemQuery || undefined,
        }),
      });
      const payload = (await response.json().catch(() => null)) as
        | (EWasteCentreSearchResponse & { error?: string })
        | null;

      if (!response.ok || !payload?.success) {
        const msg =
          payload?.error ||
          "Could not search nearby e-waste centres right now. You can search directly on Google Maps below.";
        setCentreError(msg);
        setCentreResult(null);
        return;
      }

      setCentreResult(payload);
    } catch {
      setCentreError(
        isBn
          ? "নেটওয়ার্ক ত্রুটির কারণে কাছের ই-বর্জ্য কেন্দ্র খোঁজা যায়নি। নিচের গুগল ম্যাপস লিংক ব্যবহার করুন।"
          : "Network error while searching nearby e-waste centres. You can still search directly on Google Maps below."
      );
      setCentreResult(null);
    } finally {
      setIsSearchingCentres(false);
    }
  };

  const handleManualCentreSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = locationInput.trim();
    if (!trimmed) {
      setCentreError(
        isBn
          ? "অনুগ্রহ করে শহর, এলাকা বা পোস্টাল কোড লিখুন অথবা 'আমার অবস্থান ব্যবহার করুন' ক্লিক করুন।"
          : "Please enter a city, locality, or postal code, or click Use My Location."
      );
      return;
    }
    void executeCentreSearch({
      locationQuery: trimmed,
      itemQuery: centreItemFocus,
    });
  };

  // Explicit opt-in GPS request ONLY when the user clicks "Use My Location"
  const handleUseMyLocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setCentreError(
        isBn
          ? "আপনার ব্রাউজারে জিপিএস লোকেশন সমর্থিত নয়। অনুগ্রহ করে হাতে শহর বা পোস্টাল কোড লিখুন।"
          : "Browser geolocation is not available on this device. Please enter your city or postal code manually."
      );
      return;
    }

    setIsLocatingGps(true);
    setCentreError(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setIsLocatingGps(false);
        void executeCentreSearch({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          itemQuery: centreItemFocus,
        });
      },
      (err) => {
        setIsLocatingGps(false);
        const denied = err.code === err.PERMISSION_DENIED;
        const msg = denied
          ? isBn
            ? "লোকেশন অনুমতি দেওয়া হয়নি। অনুগ্রহ করে নিচে আপনার শহর, এলাকা বা পোস্টাল কোড লিখে খুঁজুন।"
            : "Location permission was denied. You can enter your city, locality, or postal code manually instead."
          : isBn
            ? "বর্তমান অবস্থান নির্ণয় করা যায়নি। অনুগ্রহ করে শহর বা পোস্টাল কোড লিখে চেষ্টা করুন।"
            : "Could not determine your current location. Please enter a city or postal code manually.";
        setCentreError(msg);
        onNotify?.({
          type: "warning",
          title: isBn ? "লোকেশন অ্যাক্সেস পাওয়া যায়নি" : "Location unavailable",
          message: msg,
        });
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 120000 }
    );
  };

  const fallbackMapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    `authorised e-waste recycling centre ${centreItemFocus ? `${centreItemFocus} ` : ""}${
      locationInput.trim() || "near me"
    }`
  )}`;

  const formatBoxRef = (box: [number, number, number, number]) =>
    `[${box.map((n) => Math.round(n)).join(", ")}]`;

  return (
    <section
      id="ewaste"
      data-testid="ewaste-section"
      aria-labelledby="ewaste-heading"
      className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8"
    >
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 border-b border-[var(--eco-border-subtle)] pb-5 sm:flex-row sm:items-end">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--eco-emerald-text)]">
            <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {isBn ? "ডেডিকেটেড ইলেকট্রনিক বর্জ্য স্ট্রিম" : "Dedicated Electronic Waste Stream"}
            </span>
          </div>
          <h1
            id="ewaste-heading"
            className="font-display text-2xl font-bold tracking-tight text-[var(--eco-ink)] sm:text-3xl"
          >
            {isBn ? "ই-বর্জ্য ব্যবস্থাপনা কেন্দ্র" : "E-Waste Management"}
          </h1>
          <p className="max-w-2xl text-sm text-[var(--eco-ink-muted)]">
            {isBn
              ? "সম্পন্ন স্ক্যান থেকে স্বয়ংক্রিয়ভাবে যাচাইকৃত ইলেকট্রনিক বর্জ্য, নিরাপদ ব্যবস্থাপনা নির্দেশিকা এবং কাছের অনুমোদিত সংগ্রহ কেন্দ্র।"
              : "Validated electronic waste automatically routed from your completed scans, with safe handling guidance, status tracking, and nearby authorised collection centres."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onStartScan}
            data-testid="ewaste-start-scan-btn"
            className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg bg-[var(--eco-emerald)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
          >
            <ScanLine className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isBn ? "নতুন স্ক্যান করুন" : "Scan Waste"}</span>
          </button>

          {records.length > 0 && !confirmClearAll && (
            <button
              type="button"
              onClick={() => setConfirmClearAll(true)}
              data-testid="ewaste-clear-all-btn"
              className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3 py-2 text-xs font-medium text-[var(--eco-ink-muted)] hover:border-[var(--eco-danger-border)] hover:text-[var(--eco-danger-text)]"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isBn ? "সব মুছুন" : "Clear Log"}</span>
            </button>
          )}

          {confirmClearAll && (
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-2.5 py-1.5 text-xs">
              <span className="font-medium text-[var(--eco-danger-text)]">
                {isBn ? "সব ই-বর্জ্য রেকর্ড মুছবেন?" : "Clear all E-Waste records?"}
              </span>
              <button
                type="button"
                onClick={() => {
                  onClearAllRecords();
                  setConfirmClearAll(false);
                }}
                className="cursor-pointer rounded bg-[var(--eco-danger-text)] px-2 py-0.5 font-semibold text-white hover:opacity-90"
              >
                {isBn ? "হ্যাঁ" : "Confirm"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearAll(false)}
                className="cursor-pointer rounded border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2 py-0.5 font-medium text-[var(--eco-ink)]"
              >
                {isBn ? "বাতিল" : "Cancel"}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Overview KPI Strip */}
      <div
        data-testid="ewaste-overview-kpis"
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      >
        <div className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4">
          <p className="text-xs font-medium text-[var(--eco-ink-muted)]">
            {isBn ? "মোট শনাক্ত ই-বর্জ্য" : "Total E-Waste Detected"}
          </p>
          <p
            data-testid="ewaste-kpi-total"
            className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[var(--eco-ink)]"
          >
            {stats.totalDetected}
          </p>
          <p className="mt-1 text-[11px] text-[var(--eco-ink-subtle)]">
            {isBn ? "যাচাইকৃত স্ক্যান রেকর্ড থেকে" : "From validated completed scans"}
          </p>
        </div>

        <div className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4">
          <p className="text-xs font-medium text-[var(--eco-ink-muted)]">
            {isBn ? "সাম্প্রতিক শনাক্ত (৭ দিন)" : "Recently Detected (7d)"}
          </p>
          <p
            data-testid="ewaste-kpi-recent"
            className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[var(--eco-ink)]"
          >
            {stats.recentLast7Days}
          </p>
          <p className="mt-1 text-[11px] text-[var(--eco-ink-subtle)]">
            {records[0]
              ? `${isBn ? "সর্বশেষ:" : "Latest:"} ${records[0].objectName}`
              : isBn
                ? "এখনো কোনো রেকর্ড নেই"
                : "No recent detections yet"}
          </p>
        </div>

        <div className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4">
          <p className="text-xs font-medium text-[var(--eco-ink-muted)]">
            {isBn ? "ব্যবস্থাপনার অপেক্ষায়" : "Awaiting Management"}
          </p>
          <p
            data-testid="ewaste-kpi-awaiting"
            className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[var(--eco-warn-accent)]"
          >
            {stats.awaitingManagement}
          </p>
          <p className="mt-1 text-[11px] text-[var(--eco-ink-subtle)]">
            {isBn ? "পুনর্ব্যবহার, মেরামত বা জমা বাকি" : "Needs reuse, repair, or drop-off"}
          </p>
        </div>

        <div className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4">
          <p className="text-xs font-medium text-[var(--eco-ink-muted)]">
            {isBn ? "নিশ্চিত রিসাইকেল / জমা" : "Confirmed Recycled"}
          </p>
          <p
            data-testid="ewaste-kpi-recycled"
            className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[var(--eco-emerald-text)]"
          >
            {stats.recycledOrCompleted}
          </p>
          <p className="mt-1 text-[11px] text-[var(--eco-ink-subtle)]">
            {isBn ? "ব্যবহারকারীর নিশ্চিতকরণ সাপেক্ষে" : "Updated only after your confirmation"}
          </p>
        </div>
      </div>

      {/* 7 Subcategory Distribution Filter Cards */}
      <div className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[var(--eco-ink)]">
              {isBn ? "ই-বর্জ্য উপ-শ্রেণি বিভাজন (৭টি শ্রেণি)" : "E-Waste Subcategory Breakdown"}
            </h2>
            <p className="text-xs text-[var(--eco-ink-muted)]">
              {isBn
                ? "যেকোনো উপ-শ্রেণিতে ক্লিক করে তালিকা ফিল্টার করুন।"
                : "Select any of the 7 electronic waste subcategories to filter your detection history."}
            </p>
          </div>
          {selectedSubcategory !== "all" && (
            <button
              type="button"
              onClick={() => setSelectedSubcategory("all")}
              className="cursor-pointer text-xs font-semibold text-[var(--eco-emerald-text)] hover:underline"
            >
              {isBn ? "সব উপ-শ্রেণি দেখুন" : "Show all subcategories"}
            </button>
          )}
        </div>

        <div
          data-testid="ewaste-subcategory-grid"
          className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-7"
        >
          {EWASTE_SUBCATEGORIES.map((sub) => {
            const count = stats.bySubcategory[sub.id] ?? 0;
            const isSelected = selectedSubcategory === sub.id;
            return (
              <button
                key={sub.id}
                type="button"
                onClick={() =>
                  setSelectedSubcategory((prev) => (prev === sub.id ? "all" : sub.id))
                }
                data-testid={`ewaste-subcat-${sub.id}`}
                aria-pressed={isSelected}
                className={`flex cursor-pointer flex-col justify-between rounded-lg border p-2.5 text-left transition-colors ${
                  isSelected
                    ? "border-[var(--eco-emerald-text)] bg-[var(--eco-sage)] ring-1 ring-[var(--eco-emerald-text)]/30"
                    : "border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] hover:border-[var(--eco-emerald-text)]/60"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: sub.accentColor }}
                    aria-hidden="true"
                  />
                  <span className="font-mono text-sm font-bold tabular-nums text-[var(--eco-ink)]">
                    {count}
                  </span>
                </div>
                <span className="mt-2 text-[11px] font-semibold leading-snug text-[var(--eco-ink)]">
                  {isBn ? sub.labelBn : sub.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Content Split: Detection History (Left/Main) + Nearby E-Waste Centres (Right) */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Detection History & Management Column */}
        <div className="space-y-4 xl:col-span-8">
          {/* Search & Multi-Facet Filter Toolbar */}
          <div className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-3.5">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-12">
              <div className="relative sm:col-span-2 lg:col-span-5">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--eco-ink-subtle)]"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  data-testid="ewaste-search-input"
                  aria-label={isBn ? "ই-বর্জ্য খুঁজুন" : "Search E-Waste detections"}
                  placeholder={
                    isBn
                      ? "বস্তুর নাম, উপাদান বা স্ক্যান আইডি খুঁজুন..."
                      : "Search object, material, or scan ID..."
                  }
                  className="min-h-[38px] w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] pl-8 pr-8 text-xs text-[var(--eco-ink)] placeholder:text-[var(--eco-ink-subtle)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    aria-label="Clear search query"
                    className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer p-1 text-[var(--eco-ink-subtle)] hover:text-[var(--eco-ink)]"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              <div className="lg:col-span-3">
                <label htmlFor="ewaste-status-filter" className="sr-only">
                  Filter by management status
                </label>
                <select
                  id="ewaste-status-filter"
                  data-testid="ewaste-status-filter"
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as EWasteManagementStatus | "all")
                  }
                  className="min-h-[38px] w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-2.5 text-xs text-[var(--eco-ink)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
                >
                  <option value="all">{isBn ? "সব অবস্থা" : "All statuses"}</option>
                  {EWASTE_STATUS_LIST.map((st) => (
                    <option key={st.id} value={st.id}>
                      {isBn ? st.labelBn : st.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-2">
                <label htmlFor="ewaste-recycling-filter" className="sr-only">
                  Filter by recycling status
                </label>
                <select
                  id="ewaste-recycling-filter"
                  data-testid="ewaste-recycling-filter"
                  value={recyclingFilter}
                  onChange={(e) =>
                    setRecyclingFilter(e.target.value as EWasteRecyclingFilter)
                  }
                  className="min-h-[38px] w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-2.5 text-xs text-[var(--eco-ink)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
                >
                  <option value="all">{isBn ? "রিসাইক্লিং: সব" : "All items"}</option>
                  <option value="not_recycled">
                    {isBn ? "বাকি আছে" : "Not recycled"}
                  </option>
                  <option value="recycled">
                    {isBn ? "রিসাইকেল সম্পন্ন" : "Recycled"}
                  </option>
                </select>
              </div>

              <div className="lg:col-span-2">
                <label htmlFor="ewaste-date-filter" className="sr-only">
                  Filter by detection date
                </label>
                <select
                  id="ewaste-date-filter"
                  data-testid="ewaste-date-filter"
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value as EWasteDateFilter)}
                  className="min-h-[38px] w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-2.5 text-xs text-[var(--eco-ink)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
                >
                  <option value="all">{isBn ? "যেকোনো সময়" : "Any time"}</option>
                  <option value="today">{isBn ? "আজ" : "Last 24h"}</option>
                  <option value="7d">{isBn ? "গত ৭ দিন" : "Last 7 days"}</option>
                  <option value="30d">{isBn ? "গত ৩০ দিন" : "Last 30 days"}</option>
                </select>
              </div>
            </div>

            {hasActiveFilters && (
              <div className="mt-2.5 flex items-center justify-between border-t border-[var(--eco-border-subtle)] pt-2 text-xs">
                <span className="inline-flex items-center gap-1.5 text-[var(--eco-ink-muted)]">
                  <Filter className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {isBn
                      ? `${records.length}টির মধ্যে ${filteredRecords.length}টি দেখানো হচ্ছে`
                      : `Showing ${filteredRecords.length} of ${records.length} detected items`}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={resetFilters}
                  className="cursor-pointer font-semibold text-[var(--eco-emerald-text)] hover:underline"
                >
                  {isBn ? "ফিল্টার রিসেট" : "Reset filters"}
                </button>
              </div>
            )}
          </div>

          {/* Empty State */}
          {records.length === 0 ? (
            <div
              data-testid="ewaste-empty-state"
              className="rounded-xl border border-dashed border-[var(--eco-border-strong)] bg-[var(--eco-surface)] p-8 text-center"
            >
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-emerald-text)]">
                <Cpu className="h-6 w-6" aria-hidden="true" />
              </div>
              <h3 className="mt-4 text-base font-semibold text-[var(--eco-ink)]">
                {isBn
                  ? "এখনো কোনো ই-বর্জ্য শনাক্ত হয়নি"
                  : "No validated E-Waste items detected yet"}
              </h3>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[var(--eco-ink-muted)]">
                {isBn
                  ? "আপনি যখন সিঙ্গেল বা ৬-ছবির ব্যাচ স্ক্যানারে স্মার্টফোন, ল্যাপটপ, কীবোর্ড, চার্জার, সার্কিট বোর্ড বা অন্যান্য ইলেকট্রনিক বর্জ্য স্ক্যান করবেন, তখন সেগুলো স্বয়ংক্রিয়ভাবে এখানে সংরক্ষিত হবে।"
                  : "When your single-image or 6-image batch scans detect genuine electronic waste—such as smartphones, laptops, keyboards, chargers, cables, audio gear, circuit boards, or small appliances—validated items are automatically routed here without duplicates."}
              </p>
              <button
                type="button"
                onClick={onStartScan}
                className="eco-btn mt-5 inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg bg-[var(--eco-emerald)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
              >
                <ScanLine className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isBn ? "এআই স্ক্যানার খুলুন" : "Open AI Scanner"}</span>
              </button>
            </div>
          ) : filteredRecords.length === 0 ? (
            <div className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-6 text-center">
              <p className="text-sm font-medium text-[var(--eco-ink)]">
                {isBn
                  ? "নির্বাচিত ফিল্টারের সাথে কোনো ই-বর্জ্য মেলেনি।"
                  : "No E-Waste records match your current search or filters."}
              </p>
              <button
                type="button"
                onClick={resetFilters}
                className="mt-3 cursor-pointer text-xs font-semibold text-[var(--eco-emerald-text)] hover:underline"
              >
                {isBn ? "সব ফিল্টার মুছুন" : "Clear all filters"}
              </button>
            </div>
          ) : (
            <div data-testid="ewaste-history-list" className="space-y-3.5">
              {filteredRecords.map((rec) => {
                const subMeta = EWASTE_SUBCATEGORY_MAP[rec.subcategory];
                const statusMeta = EWASTE_STATUS_MAP[rec.status];
                const linkedSession = savedSessionMap.get(rec.scanSessionId);
                const isConfirmingThis = pendingConfirmation?.recordId === rec.id;

                return (
                  <article
                    key={rec.id}
                    data-testid={`ewaste-record-card-${rec.id}`}
                    className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4 transition-colors hover:border-[var(--eco-border-strong)]"
                  >
                    <div className="flex flex-col gap-4 sm:flex-row">
                      {/* Thumbnail / Source Image Preview */}
                      <div className="h-24 w-full shrink-0 overflow-hidden rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] sm:h-24 sm:w-28">
                        {rec.imageThumbnailDataUrl ? (
                          <img
                            src={rec.imageThumbnailDataUrl}
                            alt={rec.objectName}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-[var(--eco-ink-subtle)]">
                            <Cpu className="h-5 w-5" aria-hidden="true" />
                            <span className="text-[10px] font-medium">
                              {subMeta.shortLabel}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Core Record Metadata */}
                      <div className="min-w-0 flex-1 space-y-2.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-sm font-bold text-[var(--eco-ink)]">
                                {rec.objectName}
                              </h3>
                              <span
                                className="inline-flex items-center gap-1 rounded border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-2 py-0.5 text-[11px] font-semibold text-[var(--eco-ink)]"
                              >
                                <span
                                  className="h-1.5 w-1.5 rounded-full"
                                  style={{ backgroundColor: subMeta.accentColor }}
                                  aria-hidden="true"
                                />
                                {isBn ? subMeta.labelBn : subMeta.label}
                              </span>
                              <span className="font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                                {Math.round(rec.confidence * 100)}%{" "}
                                {isBn ? "নিশ্চয়তা" : "confidence"}
                              </span>
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--eco-ink-muted)]">
                              <span className="inline-flex items-center gap-1">
                                <Clock className="h-3 w-3" aria-hidden="true" />
                                {rec.detectedAtLabel}
                              </span>
                              <span className="font-mono">
                                {isBn ? "স্ক্যান:" : "Scan:"} {rec.scanSessionId}
                              </span>
                              {rec.batchId && (
                                <span className="font-mono">
                                  {isBn ? "ব্যাচ:" : "Batch:"} {rec.batchId}
                                </span>
                              )}
                              <span className="font-mono">
                                {isBn ? "বক্স:" : "Box:"} {formatBoxRef(rec.box2d)}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {linkedSession && onOpenSavedSession && (
                              <button
                                type="button"
                                onClick={() => onOpenSavedSession(linkedSession)}
                                className="cursor-pointer rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-2 py-1 text-[11px] font-semibold text-[var(--eco-emerald-text)] hover:border-[var(--eco-emerald-text)]"
                              >
                                {isBn ? "রিপোর্ট খুলুন" : "Open Scan"}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onDeleteRecord(rec.id)}
                              aria-label={`Remove ${rec.objectName} from E-Waste history`}
                              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-transparent text-[var(--eco-ink-subtle)] hover:border-[var(--eco-danger-border)] hover:bg-[var(--eco-danger-bg)] hover:text-[var(--eco-danger-text)]"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>

                        {/* Contextual Uncertainty & Battery Alerts */}
                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          {rec.usabilityState === "uncertain_usability" && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-2 py-0.5 font-medium text-[var(--eco-ink-muted)]">
                              <HelpCircle className="h-3 w-3 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                              {isBn
                                ? "কার্যকারিতা অনিশ্চিত — প্রথমে পুনর্ব্যবহার বা মেরামত যাচাই করুন"
                                : "Usability unconfirmed — check reuse or repair before recycling"}
                            </span>
                          )}
                          {rec.containsBatteryLikely && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] px-2 py-0.5 font-medium text-[var(--eco-warn-text)]">
                              <BatteryCharging className="h-3 w-3 text-[var(--eco-warn-accent)]" aria-hidden="true" />
                              {isBn
                                ? "সম্ভাব্য ব্যাটারিযুক্ত ডিভাইস — অক্ষত রাখুন"
                                : "Likely contains battery — keep intact & separate"}
                            </span>
                          )}
                        </div>

                        <p className="text-xs text-[var(--eco-ink-muted)]">
                          <span className="font-semibold text-[var(--eco-ink)]">
                            {isBn ? "উপাদান:" : "Material:"}
                          </span>{" "}
                          {rec.materialSummary}
                        </p>

                        {/* Safe Management Recommendations */}
                        <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)]/75 p-3 space-y-2">
                          <div className="flex items-start gap-2">
                            <ShieldCheck
                              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--eco-emerald-text)]"
                              aria-hidden="true"
                            />
                            <div className="space-y-1.5 text-xs">
                              <p className="font-semibold text-[var(--eco-ink)]">
                                {isBn
                                  ? "নিরাপদ ব্যবস্থাপনা সুপারিশ"
                                  : "Safe Management Recommendation"}
                              </p>
                              <p className="leading-relaxed text-[var(--eco-ink-muted)]">
                                {rec.guidance.primaryRecommendation}
                              </p>
                              <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-[var(--eco-ink-muted)]">
                                {rec.guidance.options.map((opt) => (
                                  <li key={opt}>{opt}</li>
                                ))}
                              </ul>
                              {rec.guidance.dataPrivacyNote && (
                                <p className="text-[11px] font-medium text-[var(--eco-ink)]">
                                  {isBn ? "ডেটা সুরক্ষা:" : "Data privacy:"}{" "}
                                  {rec.guidance.dataPrivacyNote}
                                </p>
                              )}
                              <p className="flex items-start gap-1.5 rounded border border-[var(--eco-warn-border)]/70 bg-[var(--eco-warn-bg)]/60 px-2.5 py-1.5 text-[11px] text-[var(--eco-warn-text)]">
                                <AlertTriangle
                                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--eco-warn-accent)]"
                                  aria-hidden="true"
                                />
                                <span>{rec.guidance.safetyNotice}</span>
                              </p>
                            </div>
                          </div>
                        </div>

                        {/* User-Confirmed Management Status Bar */}
                        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--eco-border-subtle)] pt-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <label
                              htmlFor={`ewaste-status-${rec.id}`}
                              className="text-[11px] font-semibold text-[var(--eco-ink-muted)]"
                            >
                              {isBn ? "ব্যবস্থাপনা অবস্থা:" : "Management Status:"}
                            </label>
                            <select
                              id={`ewaste-status-${rec.id}`}
                              data-testid={`ewaste-status-select-${rec.id}`}
                              value={
                                isConfirmingThis
                                  ? pendingConfirmation.status
                                  : rec.status
                              }
                              onChange={(e) =>
                                handleStatusSelectChange(
                                  rec.id,
                                  e.target.value as EWasteManagementStatus
                                )
                              }
                              className="min-h-[32px] rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-2.5 text-xs font-semibold text-[var(--eco-ink)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
                            >
                              {EWASTE_STATUS_LIST.map((st) => (
                                <option key={st.id} value={st.id}>
                                  {isBn ? st.labelBn : st.label}
                                </option>
                              ))}
                            </select>

                            {statusMeta.isRecycledOutcome && rec.userConfirmedRecycled && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                {isBn ? "ব্যবহারকারী নিশ্চিত" : "User confirmed"}
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setCentreItemFocus(rec.objectName);
                              document
                                .getElementById("ewaste-centres-panel")
                                ?.scrollIntoView({ behavior: "smooth", block: "start" });
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-[var(--eco-emerald-text)] hover:underline"
                          >
                            <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {isBn
                                ? "এই বস্তুর জন্য কেন্দ্র খুঁজুন"
                                : "Find centre for this item"}
                            </span>
                          </button>
                        </div>

                        {/* Explicit Confirmation Prompt before Marking Recycled / Submitted / Completed */}
                        {isConfirmingThis && pendingConfirmation && (
                          <div
                            data-testid="ewaste-status-confirm-bar"
                            role="alert"
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--eco-emerald-text)]/40 bg-[var(--eco-sage)]/70 px-3 py-2 text-xs"
                          >
                            <span className="font-medium text-[var(--eco-ink)]">
                              {isBn
                                ? `নিশ্চিত করুন: "${rec.objectName}" কি সত্যিই "${EWASTE_STATUS_MAP[pendingConfirmation.status].labelBn}" হিসেবে সম্পন্ন হয়েছে?`
                                : `Confirm marking "${rec.objectName}" as "${EWASTE_STATUS_MAP[pendingConfirmation.status].label}"?`}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={handleConfirmPendingStatus}
                                data-testid="ewaste-confirm-status-btn"
                                className="cursor-pointer rounded-md bg-[var(--eco-emerald)] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
                              >
                                {isBn ? "নিশ্চিত করুন" : "Confirm"}
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingConfirmation(null)}
                                data-testid="ewaste-cancel-status-btn"
                                className="cursor-pointer rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2.5 py-1 text-xs font-medium text-[var(--eco-ink)]"
                              >
                                {isBn ? "বাতিল" : "Cancel"}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* Dedicated Find Nearby E-Waste Centres Column */}
        <aside
          id="ewaste-centres-panel"
          data-testid="ewaste-centres-panel"
          aria-labelledby="ewaste-centres-heading"
          className="space-y-4 xl:col-span-4"
        >
          <div className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4 sm:p-5 space-y-4">
            <div>
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--eco-emerald-text)]">
                <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isBn ? "অনুমোদিত সংগ্রহ কেন্দ্র" : "Authorised Drop-Off Finder"}</span>
              </div>
              <h2
                id="ewaste-centres-heading"
                className="mt-1 font-display text-lg font-bold text-[var(--eco-ink)]"
              >
                {isBn ? "কাছের ই-বর্জ্য কেন্দ্র খুঁজুন" : "Find Nearby E-Waste Centres"}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[var(--eco-ink-muted)]">
                {isBn
                  ? "অনুমোদিত ই-বর্জ্য সংগ্রহ ও রিসাইক্লিং কেন্দ্র খুঁজতে শহর, এলাকা বা পোস্টাল কোড লিখুন অথবা ক্লিক করে বর্তমান অবস্থান ব্যবহার করুন।"
                  : "Search authorised e-waste drop-off points and certified recyclers by city, locality, or postal code—or opt in to use your current location."}
              </p>
            </div>

            <form onSubmit={handleManualCentreSearch} className="space-y-2.5">
              <div>
                <label
                  htmlFor="ewaste-location-input"
                  className="mb-1 block text-[11px] font-semibold text-[var(--eco-ink-muted)]"
                >
                  {isBn ? "শহর, এলাকা বা পোস্টাল কোড" : "City, locality, or postal code"}
                </label>
                <input
                  id="ewaste-location-input"
                  data-testid="ewaste-location-input"
                  type="text"
                  value={locationInput}
                  onChange={(e) => setLocationInput(e.target.value)}
                  placeholder={
                    isBn
                      ? "যেমন: ঢাকা, কলকাতা, লন্ডন, 94107..."
                      : "e.g. San Francisco, Bengaluru, London, 10001..."
                  }
                  className="min-h-[38px] w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 text-xs text-[var(--eco-ink)] placeholder:text-[var(--eco-ink-subtle)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
                />
              </div>

              {centreItemFocus && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--eco-emerald-text)]/35 bg-[var(--eco-sage)]/55 px-2.5 py-1.5 text-[11px]">
                  <span className="truncate font-medium text-[var(--eco-ink)]">
                    {isBn ? "নির্বাচিত বস্তু:" : "Item focus:"}{" "}
                    <strong>{centreItemFocus}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setCentreItemFocus("")}
                    aria-label="Clear item focus"
                    className="cursor-pointer text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="submit"
                  disabled={isSearchingCentres || isLocatingGps}
                  data-testid="ewaste-search-centres-btn"
                  className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3 py-2 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] disabled:cursor-not-allowed disabled:opacity-55"
                >
                  {isSearchingCentres ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{isBn ? "কেন্দ্র খুঁজুন" : "Search Centres"}</span>
                </button>

                <button
                  type="button"
                  onClick={handleUseMyLocation}
                  disabled={isSearchingCentres || isLocatingGps}
                  data-testid="ewaste-use-gps-btn"
                  className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-2 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)] disabled:cursor-not-allowed disabled:opacity-55"
                >
                  {isLocatingGps ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{isBn ? "আমার অবস্থান" : "Use My Location"}</span>
                </button>
              </div>
            </form>

            {/* Honest Error / Fallback */}
            {centreError && (
              <div
                data-testid="ewaste-centre-error"
                role="alert"
                className="space-y-2 rounded-lg border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] p-3 text-xs text-[var(--eco-warn-text)]"
              >
                <p className="leading-relaxed">{centreError}</p>
                <a
                  href={fallbackMapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[var(--eco-emerald-text)] hover:underline"
                >
                  <span>
                    {isBn ? "গুগল ম্যাপসে সরাসরি খুঁজুন" : "Search directly on Google Maps"}
                  </span>
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>
            )}

            {/* Real Grounded Results (Zero Fabrication) */}
            {centreResult && (
              <div data-testid="ewaste-centre-results" className="space-y-3 border-t border-[var(--eco-border-subtle)] pt-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[var(--eco-ink)]">
                    {isBn ? "ফলাফল:" : "Results for:"}{" "}
                    <span className="text-[var(--eco-emerald-text)]">
                      {centreResult.locationLabel}
                    </span>
                  </p>
                  <a
                    href={centreResult.mapsSearchUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--eco-emerald-text)] hover:underline"
                  >
                    <span>Maps</span>
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                </div>

                {centreResult.places.length > 0 ? (
                  <ul className="space-y-2">
                    {centreResult.places.map((place) => (
                      <li
                        key={place.uri}
                        className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-3 space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-xs font-semibold text-[var(--eco-ink)]">
                            {place.title}
                          </p>
                          <a
                            href={place.uri}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex shrink-0 items-center gap-1 rounded border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2 py-0.5 text-[11px] font-semibold text-[var(--eco-emerald-text)] hover:border-[var(--eco-emerald-text)]"
                          >
                            <span>{isBn ? "দিকনির্দেশ" : "Directions"}</span>
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                        </div>
                        {place.snippet && (
                          <p className="text-[11px] leading-relaxed text-[var(--eco-ink-muted)]">
                            {place.snippet}
                          </p>
                        )}
                        <p className="text-[10.5px] text-[var(--eco-ink-subtle)]">
                          {isBn
                            ? "যাওয়ার আগে গুগল ম্যাপসে সময়সূচী, যোগাযোগ ও গ্রহণযোগ্য ই-বর্জ্য যাচাই করুন।"
                            : "Verify hours, contact details, and accepted electronics on Google Maps before visiting."}
                        </p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-3 text-xs text-[var(--eco-ink-muted)] space-y-1.5">
                    <p>
                      {isBn
                        ? "এই এলাকার জন্য সরাসরি যাচাইকৃত ম্যাপ পিন পাওয়া যায়নি। নিচের গুগল ম্যাপস লিংক দিয়ে কাছাকাছি অনুমোদিত ই-বর্জ্য কেন্দ্র খুঁজুন।"
                        : "No direct verified Google Maps pins were returned for this query. Use the Google Maps link to check authorised centres in your wider area."}
                    </p>
                    <a
                      href={centreResult.mapsSearchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-[var(--eco-emerald-text)] hover:underline"
                    >
                      <span>{isBn ? "গুগল ম্যাপসে খুলুন" : "Open Google Maps Search"}</span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  </div>
                )}

                {centreResult.summary && (
                  <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)]/60 p-3 text-[11px] leading-relaxed text-[var(--eco-ink-muted)] whitespace-pre-line">
                    {centreResult.summary}
                  </div>
                )}
              </div>
            )}

            {/* Safety & Verification Note */}
            <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)]/55 p-3 text-[11px] leading-relaxed text-[var(--eco-ink-muted)]">
              <p className="font-semibold text-[var(--eco-ink)]">
                {isBn ? "নিরাপদ হস্তান্তর নির্দেশিকা" : "Safe Handoff Reminder"}
              </p>
              <p className="mt-1">
                {isBn
                  ? "কখনও ব্যাটারি খোলা, ভাঙা বা পোড়াবেন না। যেসব কেন্দ্রের সময়সূচী বা ফোন নম্বর নিশ্চিত নয়, যাওয়ার আগে গুগল ম্যাপস বা স্থানীয় পৌরসভার মাধ্যমে যাচাই করুন।"
                  : "Never open, puncture, crush, or burn electronic items or batteries. Centre hours, phone numbers, and accepted item lists are only shown when verified—always confirm before drop-off."}
              </p>
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
});
