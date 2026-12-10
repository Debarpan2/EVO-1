import { useMemo, useState } from "react";
import {
  ArrowLeftRight,
  Clock,
  FolderOpen,
  ScanLine,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { MATERIAL_DATABASE, WASTE_CATEGORIES } from "../data/wasteDatabase";
import type { Language, WasteCategory } from "../types/eco";
import type { YoloScanSession } from "../types/yolo";
import {
  compareScanSessions,
  filterSavedSessions,
  getSessionCategoryCounts,
} from "../utils/scannerExperience";
import { SavedScansSkeleton } from "./SectionSkeletons";

interface SavedScansPanelProps {
  language?: Language;
  isLoading?: boolean;
  savedSessions: YoloScanSession[];
  activeSessionId: string | null;
  onClose: () => void;
  onOpenSession: (session: YoloScanSession) => void;
  onDeleteSession: (sessionId: string) => void;
  onStartSampleScan?: () => void;
  onUploadScan?: () => void;
}

export function SavedScansPanel({
  language = "en",
  isLoading = false,
  savedSessions,
  activeSessionId,
  onClose,
  onOpenSession,
  onDeleteSession,
  onStartSampleScan,
  onUploadScan,
}: SavedScansPanelProps) {
  const isBn = language === "bn";
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<WasteCategory | "All">("All");
  const [compareMode, setCompareMode] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);

  const filteredSessions = useMemo(
    () =>
      filterSavedSessions(savedSessions, {
        query: searchQuery,
        category: categoryFilter,
      }),
    [savedSessions, searchQuery, categoryFilter]
  );

  const toggleCompareMode = () => {
    setCompareMode((prev) => {
      const next = !prev;
      if (next && compareIds.length < 2 && savedSessions.length >= 2) {
        setCompareIds([savedSessions[0].id, savedSessions[1].id]);
      }
      return next;
    });
  };

  const toggleSelectForCompare = (sessionId: string) => {
    setCompareIds((prev) => {
      if (prev.includes(sessionId)) {
        return prev.filter((id) => id !== sessionId);
      }
      if (prev.length >= 2) {
        return [prev[1], sessionId];
      }
      return [...prev, sessionId];
    });
  };

  const compareSessionA = savedSessions.find((s) => s.id === compareIds[0]) ?? null;
  const compareSessionB = savedSessions.find((s) => s.id === compareIds[1]) ?? null;

  const comparison = useMemo(() => {
    if (!compareMode || !compareSessionA || !compareSessionB) return null;
    return compareScanSessions(compareSessionA, compareSessionB);
  }, [compareMode, compareSessionA, compareSessionB]);

  return (
    <div
      data-testid="scan-history-tray"
      data-tour="saved-scans-panel"
      className="mt-6 rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4 shadow-sm"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--eco-border-subtle)] pb-3">
        <div>
          <h3 className="text-sm font-semibold text-[var(--eco-ink)]">
            {isBn
              ? `সংরক্ষিত স্ক্যান ইতিহাস (${savedSessions.length})`
              : `Saved Scan History (${savedSessions.length})`}
          </h3>
          <p className="mt-0.5 text-xs text-[var(--eco-ink-muted)]">
            {isBn
              ? "অতীতের স্ক্যান খুঁজুন, ফিল্টার করুন, পুনরায় খুলুন অথবা দুটি স্ক্যান পাশাপাশি তুলনা করুন।"
              : "Search, filter, reopen past multi-object scans, or compare two scans side-by-side."}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {savedSessions.length >= 2 && (
            <button
              type="button"
              onClick={toggleCompareMode}
              aria-pressed={compareMode}
              data-testid="toggle-compare-scans-btn"
              className={`eco-btn inline-flex min-h-[38px] sm:min-h-[32px] cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-semibold ${
                compareMode
                  ? "border-[var(--eco-emerald)] bg-[var(--eco-pill-bg)] text-[var(--eco-pill-text)]"
                  : "border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)]"
              }`}
            >
              <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
              {compareMode
                ? isBn
                  ? "তুলনা বন্ধ করুন"
                  : "Exit Compare"
                : isBn
                  ? "২টি স্ক্যান তুলনা"
                  : "Compare 2 Scans"}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={isBn ? "সংরক্ষিত স্ক্যান বন্ধ করুন" : "Close saved scans"}
            className="flex h-10 w-10 sm:h-8 sm:w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--eco-ink-muted)] hover:bg-[var(--eco-sage)] hover:text-[var(--eco-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Empty History State vs. Loading Skeleton vs. Search & Category Filter Toolbar */}
      {isLoading ? (
        <SavedScansSkeleton language={language} />
      ) : savedSessions.length === 0 ? (
        <div
          data-testid="saved-scans-empty-state"
          className="mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--eco-border-strong)] bg-[var(--eco-surface-alt)] px-4 py-8 text-center"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-emerald-text)]">
            <ScanLine className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="mt-3 text-sm font-semibold text-[var(--eco-ink)]">
            {isBn
              ? "এখনো কোনো সংরক্ষিত স্ক্যান নেই। বর্জ্য শনাক্ত শুরু করতে একটি ছবি আপলোড করুন।"
              : "No saved scans yet. Upload an image to start identifying waste."}
          </p>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-[var(--eco-ink-muted)]">
            {isBn
              ? "একটি ছবি আপলোড করুন অথবা ৫-বস্তুর স্টুডিও নমুনা চালান, তারপর শনাক্তকৃত বস্তু, রিপোর্ট এক্সপোর্ট ও তুলনা দেখতে ফলাফল সংরক্ষণ করুন।"
              : "Upload a waste photo or run the 5-Item Studio Scene, then save your results to revisit object detections, export reports, or compare two scans side-by-side."}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {onUploadScan && (
              <button
                type="button"
                onClick={onUploadScan}
                data-testid="saved-scans-empty-upload-btn"
                className="eco-btn inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
              >
                {isBn ? "ছবি আপলোড করুন" : "Upload Photo"}
              </button>
            )}
            {onStartSampleScan && (
              <button
                type="button"
                onClick={onStartSampleScan}
                data-testid="saved-scans-empty-sample-btn"
                className="eco-btn inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3.5 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)]"
              >
                <ScanLine className="h-3.5 w-3.5" aria-hidden="true" />
                {isBn ? "৫-বস্তুর নমুনা চালান" : "Try 5-Item Sample"}
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[220px] flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--eco-ink-muted)]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  isBn
                    ? "স্ক্যানের নাম, তারিখ, উপাদান বা শনাক্তকৃত বস্তু লিখুন…"
                    : "Filter by scan name, date, material, or detected item…"
                }
                aria-label={isBn ? "সংরক্ষিত স্ক্যান খুঁজুন" : "Search saved scans"}
                data-testid="saved-scans-search-input"
                className="min-h-[40px] sm:min-h-[34px] w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] py-1.5 pl-8 pr-3 text-xs text-[var(--eco-ink)] placeholder:text-[var(--eco-ink-subtle)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
              />
            </div>

            <label className="flex items-center gap-2 text-xs">
              <span className="font-medium text-[var(--eco-ink-muted)]">
                {isBn ? "শ্রেণি:" : "Category:"}
              </span>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as WasteCategory | "All")}
                data-testid="saved-scans-category-filter"
                className="min-h-[40px] sm:min-h-[34px] rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-2.5 py-1.5 text-xs font-medium text-[var(--eco-ink)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
              >
                <option value="All">{isBn ? "সব শ্রেণি" : "All Categories"}</option>
                {WASTE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {isBn ? MATERIAL_DATABASE[cat].nameBn : MATERIAL_DATABASE[cat].name}
                  </option>
                ))}
              </select>
            </label>
          </div>

      {/* Side-by-Side Comparison View */}
      {compareMode && (
        <div
          data-testid="saved-scans-comparison-panel"
          className="mt-3.5 rounded-xl border border-[var(--eco-emerald-text)]/35 bg-[var(--eco-surface-alt)] p-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[var(--eco-ink)]">
              {isBn ? "পাশাপাশি স্ক্যান তুলনা" : "Side-by-Side Scan Comparison"}
            </p>
            <p className="text-[11px] text-[var(--eco-ink-muted)]">
              {isBn
                ? "নিচের যেকোনো দুটি কার্ড থেকে 'তুলনা' বেছে নিন।"
                : "Pick any two cards below using \"Compare\"."}
            </p>
          </div>

          {compareSessionA && compareSessionB && comparison ? (
            <div className="mt-3 space-y-3">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {[
                  { tag: isBn ? "স্ক্যান A" : "Scan A", session: compareSessionA, avg: comparison.avgConfidenceA },
                  { tag: isBn ? "স্ক্যান B" : "Scan B", session: compareSessionB, avg: comparison.avgConfidenceB },
                ].map(({ tag, session, avg }) => (
                  <div
                    key={session.id}
                    className="flex items-center gap-3 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] p-2.5"
                  >
                    <div className="h-12 w-14 shrink-0 overflow-hidden rounded-md border border-[var(--eco-border)] bg-[#0A1D15]">
                      {session.imageThumbnailDataUrl ? (
                        <img
                          src={session.imageThumbnailDataUrl}
                          alt=""
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[#A6BEB0]">
                          <ScanLine className="h-4 w-4" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1 text-xs">
                      <p className="font-mono text-[10px] font-semibold uppercase text-[var(--eco-emerald-text)]">
                        {tag} · {session.scannedAtLabel}
                      </p>
                      <p className="truncate font-semibold text-[var(--eco-ink)]">
                        {session.imageLabel}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[var(--eco-ink-muted)]">
                        {session.totalObjects}{" "}
                        {isBn ? "টি বস্তু" : session.totalObjects === 1 ? "object" : "objects"}
                        {avg !== null ? ` · Avg ${avg}%` : ""}
                      </p>
                    </div>
                  </div>
                ))}
              </div>

              {/* Delta Summary */}
              <div className="overflow-x-auto rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--eco-border-subtle)] bg-[var(--eco-sage)] text-[11px] font-semibold text-[var(--eco-ink)]">
                      <th className="px-3 py-2">{isBn ? "বর্জ্য ধারা" : "Waste Stream"}</th>
                      <th className="px-3 py-2 font-mono tabular-nums">{isBn ? "স্ক্যান A" : "Scan A"}</th>
                      <th className="px-3 py-2 font-mono tabular-nums">{isBn ? "স্ক্যান B" : "Scan B"}</th>
                      <th className="px-3 py-2 font-mono tabular-nums">{isBn ? "পার্থক্য (B − A)" : "Difference (B − A)"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--eco-border-subtle)]">
                    <tr className="font-semibold text-[var(--eco-ink)]">
                      <td className="px-3 py-2">{isBn ? "মোট বস্তু" : "Total Objects"}</td>
                      <td className="px-3 py-2 font-mono tabular-nums">{comparison.totalA}</td>
                      <td className="px-3 py-2 font-mono tabular-nums">{comparison.totalB}</td>
                      <td className="px-3 py-2 font-mono tabular-nums text-[var(--eco-emerald-text)]">
                        {comparison.totalDelta > 0
                          ? `+${comparison.totalDelta}`
                          : comparison.totalDelta}
                      </td>
                    </tr>
                    {comparison.activeCategoriesDiff.map((row) => (
                      <tr key={row.category} className="text-[var(--eco-ink-muted)]">
                        <td className="px-3 py-1.5">
                          <span className="inline-flex items-center gap-2 font-medium text-[var(--eco-ink)]">
                            <span
                              className="h-2.5 w-2.5 rounded-[3px]"
                              style={{ backgroundColor: row.color }}
                              aria-hidden="true"
                            />
                            {isBn ? MATERIAL_DATABASE[row.category].nameBn : row.name}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 font-mono tabular-nums">{row.countA}</td>
                        <td className="px-3 py-1.5 font-mono tabular-nums">{row.countB}</td>
                        <td
                          className={`px-3 py-1.5 font-mono font-semibold tabular-nums ${
                            row.delta > 0
                              ? "text-[var(--eco-emerald-text)]"
                              : row.delta < 0
                                ? "text-[var(--eco-warn-accent)]"
                                : "text-[var(--eco-ink-muted)]"
                          }`}
                        >
                          {row.delta > 0 ? `+${row.delta}` : row.delta}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <p className="mt-2 text-xs text-[var(--eco-ink-muted)]">
              {isBn
                ? "বস্তুর সংখ্যা ও শ্রেণির পার্থক্য দেখতে নিচের দুটি স্ক্যান বেছে নিন।"
                : "Select two saved scans below to inspect their object-count and category differences."}
            </p>
          )}
        </div>
      )}

      {/* Filtered Session Cards */}
      {filteredSessions.length === 0 ? (
        <div
          data-testid="saved-scans-empty-filter"
          className="mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--eco-border-strong)] bg-[var(--eco-surface-alt)] px-4 py-8 text-center text-xs text-[var(--eco-ink-muted)]"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-emerald-text)]">
            <Search className="h-4 w-4" aria-hidden="true" />
          </span>
          <p className="mt-2.5 text-sm font-semibold text-[var(--eco-ink)]">
            {isBn
              ? `"${searchQuery || categoryFilter}" এর জন্য কোনো সংরক্ষিত স্ক্যান পাওয়া যায়নি`
              : `No saved scans match "${searchQuery || categoryFilter}"`}
          </p>
          <p className="mt-1 max-w-sm text-xs text-[var(--eco-ink-muted)]">
            {isBn
              ? "অন্য নাম বা উপাদান দিয়ে খুঁজুন, অথবা ফিল্টার রিসেট করুন।"
              : "Try a different keyword or reset the search and category filters."}
          </p>
          <button
            type="button"
            data-testid="saved-scans-reset-filter-btn"
            onClick={() => {
              setSearchQuery("");
              setCategoryFilter("All");
            }}
            className="eco-btn mt-3.5 inline-flex min-h-[36px] cursor-pointer items-center rounded-lg bg-[var(--eco-emerald)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
          >
            {isBn ? "ফিল্টার রিসেট করুন" : "Reset Filters"}
          </button>
        </div>
      ) : (
        <div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filteredSessions.map((session) => {
            const isCurrent = activeSessionId === session.id;
            const compareSlot = compareIds.indexOf(session.id);
            const isSelectedForCompare = compareSlot >= 0;
            const catCounts = getSessionCategoryCounts(session);
            const activeCats = WASTE_CATEGORIES.filter((c) => catCounts[c] > 0);

            return (
              <article
                key={session.id}
                data-testid={`history-session-${session.id}`}
                className={`flex flex-col justify-between rounded-xl border p-3 transition-colors ${
                  isCurrent
                    ? "border-[var(--eco-emerald-text)] bg-[var(--eco-sage)] ring-1 ring-[var(--eco-emerald-text)]/30"
                    : "border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] hover:border-[var(--eco-emerald-text)]"
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="h-14 w-16 shrink-0 overflow-hidden rounded-lg border border-[var(--eco-border)] bg-[#0A1D15]">
                    {session.imageThumbnailDataUrl ? (
                      <img
                        src={session.imageThumbnailDataUrl}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[#A6BEB0]">
                        <ScanLine className="h-4 w-4" aria-hidden="true" />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-[var(--eco-ink)]">
                      {session.imageLabel}
                    </p>
                    <p className="mt-0.5 flex items-center gap-1 text-[11px] text-[var(--eco-ink-muted)]">
                      <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span className="truncate tabular-nums">{session.scannedAtLabel}</span>
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--eco-emerald-text)]">
                      {session.totalObjects}{" "}
                      {isBn ? "টি বস্তু" : session.totalObjects === 1 ? "object" : "objects"}
                      {session.userCorrectionsCount
                        ? isBn
                          ? ` · ${session.userCorrectionsCount}টি সংশোধিত`
                          : ` · ${session.userCorrectionsCount} corrected`
                        : ""}
                    </p>
                  </div>
                </div>

                {/* Category Summary Chips */}
                {activeCats.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1">
                    {activeCats.slice(0, 4).map((cat) => (
                      <span
                        key={cat}
                        className="inline-flex items-center gap-1 rounded border border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--eco-ink)]"
                      >
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: MATERIAL_DATABASE[cat].color }}
                          aria-hidden="true"
                        />
                        {isBn ? MATERIAL_DATABASE[cat].nameBn : MATERIAL_DATABASE[cat].name} ×{catCounts[cat]}
                      </span>
                    ))}
                    {activeCats.length > 4 && (
                      <span className="px-1 py-0.5 font-mono text-[10px] text-[var(--eco-ink-muted)]">
                        +{activeCats.length - 4}
                      </span>
                    )}
                  </div>
                )}

                {/* Action Row */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--eco-border-subtle)] pt-2.5">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onOpenSession(session)}
                      data-testid={`history-open-${session.id}`}
                      className="eco-btn inline-flex min-h-[38px] sm:min-h-[30px] cursor-pointer items-center gap-1 rounded-md bg-[var(--eco-emerald)] px-3 sm:px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
                    >
                      <FolderOpen className="h-3 w-3" aria-hidden="true" />
                      {isBn ? "খুলুন" : "Open"}
                    </button>

                    {compareMode && (
                      <button
                        type="button"
                        onClick={() => toggleSelectForCompare(session.id)}
                        data-testid={`history-compare-select-${session.id}`}
                        aria-pressed={isSelectedForCompare}
                        className={`eco-btn inline-flex min-h-[38px] sm:min-h-[30px] cursor-pointer items-center gap-1 rounded-md border px-2.5 sm:px-2 py-1 text-[11px] font-semibold ${
                          isSelectedForCompare
                            ? "border-[var(--eco-emerald-text)] bg-[var(--eco-pill-bg)] text-[var(--eco-pill-text)]"
                            : "border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                        }`}
                      >
                        {isSelectedForCompare
                          ? isBn
                            ? `স্ক্যান ${compareSlot === 0 ? "A" : "B"}`
                            : `Scan ${compareSlot === 0 ? "A" : "B"}`
                          : isBn
                            ? "তুলনা"
                            : "Compare"}
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onDeleteSession(session.id)}
                    data-testid={`history-delete-${session.id}`}
                    aria-label={isBn ? `স্ক্যান মুছুন ${session.imageLabel}` : `Delete saved scan ${session.imageLabel}`}
                    className="inline-flex h-10 w-10 sm:h-[30px] sm:w-[30px] cursor-pointer items-center justify-center rounded-md border border-transparent text-[var(--eco-ink-muted)] hover:border-[var(--eco-danger-border)] hover:bg-[var(--eco-danger-bg)] hover:text-[var(--eco-danger-text)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
        </>
      )}
    </div>
  );
}
