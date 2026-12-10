import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Clock,
  Compass,
  CornerDownLeft,
  Cpu,
  History,
  Home,
  Layers,
  LayoutDashboard,
  Loader2,
  MapPin,
  ScanLine,
  Search,
  X,
  Zap,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { MATERIAL_DATABASE } from "../data/wasteDatabase";
import type { Language } from "../types/eco";
import type { YoloScanSession } from "../types/yolo";
import {
  buildUniversalSearchIndex,
  searchUniversalIndex,
  type QuickActionId,
  type RecentVisitItem,
  type UniversalSearchItem,
} from "../utils/commandSearch";
import { ECO_EASE, ECO_SPRING } from "../utils/motionPresets";
import type { AppSectionId } from "../utils/navigation";
import { CategoryIcon } from "./CategoryIcon";

interface UniversalSearchModalProps {
  open: boolean;
  onClose: () => void;
  language: Language;
  savedSessions: readonly YoloScanSession[];
  recentVisits: readonly RecentVisitItem[];
  onSelectSection: (section: AppSectionId) => void;
  onSelectMaterial: (category: NonNullable<UniversalSearchItem["materialCategory"]>) => void;
  onOpenSavedSession: (session: YoloScanSession) => void;
  onRunQuickAction: (actionId: QuickActionId) => void;
  onSelectRecentVisit: (visit: RecentVisitItem) => void;
}

type PaletteEntry =
  | { kind: "recent"; visit: RecentVisitItem; id: string }
  | { kind: "index"; item: UniversalSearchItem; id: string };

const SECTION_ICON_MAP = {
  home: Home,
  scanner: ScanLine,
  materials: Layers,
  "saved-scans": History,
  ewaste: Cpu,
  dashboard: LayoutDashboard,
  centres: MapPin,
  mission: Compass,
} as const;

export function UniversalSearchModal({
  open,
  onClose,
  language,
  savedSessions,
  recentVisits,
  onSelectSection,
  onSelectMaterial,
  onOpenSavedSession,
  onRunQuickAction,
  onSelectRecentVisit,
}: UniversalSearchModalProps) {
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const isSearchPending = query !== deferredQuery;
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const isBn = language === "bn";

  const fullIndex = useMemo(
    () => buildUniversalSearchIndex({ language, savedSessions }),
    [language, savedSessions]
  );

  const matchedItems = useMemo(
    () => searchUniversalIndex(fullIndex, deferredQuery),
    [fullIndex, deferredQuery]
  );

  const hasQuery = deferredQuery.trim().length > 0;

  const groupedSections = useMemo(() => {
    if (!hasQuery) {
      const actions = fullIndex.filter((i) => i.kind === "action");
      const materials = fullIndex.filter((i) => i.kind === "material");
      const scans = fullIndex.filter((i) => i.kind === "scan");
      const sections = fullIndex.filter((i) => i.kind === "section");

      return {
        recents: recentVisits.slice(0, 4),
        actions,
        materials,
        scans,
        sections,
      };
    }

    return {
      recents: [] as RecentVisitItem[],
      actions: matchedItems.filter((i) => i.kind === "action"),
      materials: matchedItems.filter((i) => i.kind === "material"),
      scans: matchedItems.filter((i) => i.kind === "scan"),
      sections: matchedItems.filter((i) => i.kind === "section"),
    };
  }, [fullIndex, hasQuery, matchedItems, recentVisits]);

  const flatEntries = useMemo<PaletteEntry[]>(() => {
    const entries: PaletteEntry[] = [];
    for (const visit of groupedSections.recents) {
      entries.push({ kind: "recent", visit, id: `recent-${visit.key}` });
    }
    for (const item of groupedSections.actions) {
      entries.push({ kind: "index", item, id: item.id });
    }
    for (const item of groupedSections.materials) {
      entries.push({ kind: "index", item, id: item.id });
    }
    for (const item of groupedSections.scans) {
      entries.push({ kind: "index", item, id: item.id });
    }
    for (const item of groupedSections.sections) {
      entries.push({ kind: "index", item, id: item.id });
    }
    return entries;
  }, [groupedSections]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      const timer = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 20);
      return () => window.clearTimeout(timer);
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open || flatEntries.length === 0) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-palette-idx="${activeIndex}"]`
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, flatEntries.length, open]);

  const executeEntry = (entry: PaletteEntry) => {
    onClose();
    if (entry.kind === "recent") {
      onSelectRecentVisit(entry.visit);
      return;
    }

    const { item } = entry;
    if (item.kind === "action" && item.actionId) {
      onRunQuickAction(item.actionId);
    } else if (item.kind === "material" && item.materialCategory) {
      onSelectMaterial(item.materialCategory);
    } else if (item.kind === "scan" && item.sessionId) {
      const target = savedSessions.find((s) => s.id === item.sessionId);
      if (target) {
        onOpenSavedSession(target);
      }
    } else if (item.section) {
      onSelectSection(item.section);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (flatEntries.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % flatEntries.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + flatEntries.length) % flatEntries.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = flatEntries[activeIndex];
      if (target) {
        executeEntry(target);
      }
    }
  };

  let runningIndex = 0;

  const renderGroupHeader = (label: string, count?: number) => (
    <div className="flex items-center justify-between px-2.5 pb-1 pt-2.5 text-[11px] font-semibold tracking-wide text-[var(--eco-ink-subtle)]">
      <span>{label}</span>
      {typeof count === "number" && (
        <span className="font-mono text-[10px] tabular-nums">{count}</span>
      )}
    </div>
  );

  const renderIndexRow = (item: UniversalSearchItem) => {
    const idx = runningIndex++;
    const isActive = idx === activeIndex;
    const materialGuide = item.materialCategory
      ? MATERIAL_DATABASE[item.materialCategory]
      : null;
    const SectionIcon = item.section ? SECTION_ICON_MAP[item.section] : Layers;

    return (
      <button
        key={item.id}
        type="button"
        data-palette-idx={idx}
        data-testid={`search-result-${item.id}`}
        onMouseEnter={() => setActiveIndex(idx)}
        onClick={() => executeEntry({ kind: "index", item, id: item.id })}
        className={`flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition-colors ${
          isActive
            ? "bg-[var(--eco-sage)] text-[var(--eco-ink)] ring-1 ring-[var(--eco-emerald-text)]/30"
            : "text-[var(--eco-ink)] hover:bg-[var(--eco-sage)]/55"
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {materialGuide && item.materialCategory ? (
            <span
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#06110C]"
              style={{ backgroundColor: materialGuide.color }}
            >
              <CategoryIcon category={item.materialCategory} className="h-3.5 w-3.5" />
            </span>
          ) : item.kind === "action" ? (
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--eco-emerald)]/12 text-[var(--eco-emerald-text)]">
              <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          ) : item.kind === "scan" ? (
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-emerald-text)]">
              <History className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          ) : (
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-ink-muted)]">
              <SectionIcon className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          )}

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-xs font-semibold text-[var(--eco-ink)]">
                {item.title}
              </span>
              {item.meta && (
                <span className="hidden truncate font-mono text-[10px] text-[var(--eco-ink-subtle)] sm:inline">
                  {item.meta}
                </span>
              )}
            </div>
            <p className="truncate text-[11px] text-[var(--eco-ink-muted)]">
              {item.subtitle}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {item.shortcut && (
            <kbd className="hidden rounded border border-[var(--eco-border)] bg-[var(--eco-surface)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--eco-ink-muted)] sm:inline-block">
              {item.shortcut}
            </kbd>
          )}
          <ArrowRight
            className={`h-3.5 w-3.5 transition-opacity ${
              isActive
                ? "text-[var(--eco-emerald-text)] opacity-100"
                : "text-[var(--eco-ink-subtle)] opacity-0"
            }`}
            aria-hidden="true"
          />
        </div>
      </button>
    );
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14, ease: ECO_EASE }}
          className="fixed inset-0 z-[70] flex items-start justify-center bg-[#040E0A]/65 p-3 pt-[4vh] sm:p-4 sm:pt-[12vh]"
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-label="Universal Search"
          data-testid="universal-search-dialog"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: -10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -8 }}
            transition={ECO_SPRING}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={handleKeyDown}
            className="flex max-h-[84dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--eco-border-strong)] bg-[var(--eco-surface)] shadow-2xl sm:max-h-[76dvh]"
          >
            {/* Search Input Bar */}
            <div className="flex items-center gap-2 border-b border-[var(--eco-border)] bg-[var(--eco-surface)] px-3.5 py-2.5 sm:gap-3 sm:px-4 sm:py-3">
              {isSearchPending ? (
                <Loader2
                  className="h-4 w-4 shrink-0 animate-spin text-[var(--eco-emerald-text)]"
                  aria-hidden="true"
                />
              ) : (
                <Search
                  className="h-4 w-4 shrink-0 text-[var(--eco-emerald-text)]"
                  aria-hidden="true"
                />
              )}
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                data-testid="universal-search-input"
                placeholder={
                  isBn
                    ? "উপাদান, বিভাগ, সংরক্ষিত স্ক্যান বা অ্যাকশন খুঁজুন..."
                    : "Search materials, sections, saved scans, or quick actions..."
                }
                aria-label="Search EVO"
                className="min-w-0 flex-1 bg-transparent text-sm text-[var(--eco-ink)] placeholder:text-[var(--eco-ink-subtle)] focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Clear search query"
                  className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--eco-ink-muted)] hover:bg-[var(--eco-sage)] hover:text-[var(--eco-ink)] sm:h-7 sm:w-7"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close search"
                className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)] sm:hidden"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close search"
                className="hidden cursor-pointer rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-2 py-0.5 font-mono text-[10px] font-medium text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)] sm:inline-block"
              >
                ESC
              </button>
            </div>

            {/* Results List */}
            <div
              ref={listRef}
              className="flex-1 overflow-y-auto px-2 pb-3 pt-1"
              role="listbox"
              aria-label="Search results"
            >
              {flatEntries.length === 0 ? (
                <div
                  data-testid="universal-search-empty"
                  className="flex flex-col items-center px-4 py-10 text-center"
                >
                  <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--eco-border)] bg-[var(--eco-sage)] text-[var(--eco-emerald-text)]">
                    <Search className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <p className="text-sm font-semibold text-[var(--eco-ink)]">
                    {isBn
                      ? "মিলে যায় এমন কোনো উপাদান বা ফলাফল পাওয়া যায়নি। অন্য শব্দ দিয়ে আবার খুঁজুন।"
                      : "No matching materials found. Try another search term."}
                  </p>
                  <p className="mt-1 text-xs text-[var(--eco-ink-muted)]">
                    {isBn
                      ? `"${deferredQuery}" এর সাথে কোনো ফলাফল মেলেনি। প্লাস্টিক, কার্ডবোর্ড বা ড্যাশবোর্ড লিখে খুঁজুন।`
                      : `No match for "${deferredQuery}". Try PET, cardboard, compost, dashboard, centres, or a saved scan.`}
                  </p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setQuery("")}
                      className="inline-flex min-h-[40px] cursor-pointer items-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] sm:min-h-0"
                    >
                      {isBn ? "অনুসন্ধান মুছুন" : "Clear search"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onRunQuickAction("new-scan");
                      }}
                      className="inline-flex min-h-[40px] cursor-pointer items-center rounded-lg bg-[var(--eco-emerald)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] sm:min-h-0"
                    >
                      {isBn ? "নতুন স্ক্যান শুরু করুন" : "Start a new scan"}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  {groupedSections.recents.length > 0 && (
                    <div>
                      {renderGroupHeader(
                        isBn ? "সম্প্রতি দেখা হয়েছে" : "Recently Visited",
                        groupedSections.recents.length
                      )}
                      {groupedSections.recents.map((visit) => {
                        const idx = runningIndex++;
                        const isActive = idx === activeIndex;
                        const materialGuide = visit.materialCategory
                          ? MATERIAL_DATABASE[visit.materialCategory]
                          : null;

                        return (
                          <button
                            key={`recent-${visit.key}`}
                            type="button"
                            data-palette-idx={idx}
                            data-testid={`search-recent-${visit.key}`}
                            onMouseEnter={() => setActiveIndex(idx)}
                            onClick={() =>
                              executeEntry({
                                kind: "recent",
                                visit,
                                id: `recent-${visit.key}`,
                              })
                            }
                            className={`flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition-colors ${
                              isActive
                                ? "bg-[var(--eco-sage)] text-[var(--eco-ink)] ring-1 ring-[var(--eco-emerald-text)]/30"
                                : "text-[var(--eco-ink)] hover:bg-[var(--eco-sage)]/55"
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              {materialGuide && visit.materialCategory ? (
                                <span
                                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#06110C]"
                                  style={{ backgroundColor: materialGuide.color }}
                                >
                                  <CategoryIcon
                                    category={visit.materialCategory}
                                    className="h-3.5 w-3.5"
                                  />
                                </span>
                              ) : (
                                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-emerald-text)]">
                                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                                </span>
                              )}
                              <div className="min-w-0">
                                <span className="block truncate text-xs font-semibold text-[var(--eco-ink)]">
                                  {visit.title}
                                </span>
                                <span className="block truncate text-[11px] text-[var(--eco-ink-muted)]">
                                  {visit.subtitle}
                                </span>
                              </div>
                            </div>
                            <span className="shrink-0 font-mono text-[10px] text-[var(--eco-ink-subtle)]">
                              {isBn ? "সাম্প্রতিক" : "Recent"}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {groupedSections.actions.length > 0 && (
                    <div>
                      {renderGroupHeader(
                        isBn ? "দ্রুত অ্যাকশন" : "Quick Actions",
                        groupedSections.actions.length
                      )}
                      {groupedSections.actions.map(renderIndexRow)}
                    </div>
                  )}

                  {groupedSections.materials.length > 0 && (
                    <div>
                      {renderGroupHeader(
                        isBn ? "উপাদান ও বর্জ্য শ্রেণি" : "Materials & Waste Categories",
                        groupedSections.materials.length
                      )}
                      {groupedSections.materials.map(renderIndexRow)}
                    </div>
                  )}

                  {groupedSections.scans.length > 0 && (
                    <div>
                      {renderGroupHeader(
                        isBn ? "সংরক্ষিত স্ক্যান" : "Saved Scans",
                        groupedSections.scans.length
                      )}
                      {groupedSections.scans.map(renderIndexRow)}
                    </div>
                  )}

                  {groupedSections.sections.length > 0 && (
                    <div>
                      {renderGroupHeader(
                        isBn ? "অ্যাপ্লিকেশন বিভাগ" : "Sections",
                        groupedSections.sections.length
                      )}
                      {groupedSections.sections.map(renderIndexRow)}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Footer Keyboard Hints */}
            <div className="flex items-center justify-between border-t border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-4 py-2 text-[11px] text-[var(--eco-ink-subtle)]">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <kbd className="rounded border border-[var(--eco-border)] bg-[var(--eco-surface)] px-1 font-mono text-[10px]">
                    ↑↓
                  </kbd>
                  <span>{isBn ? "নেভিগেট" : "Navigate"}</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <kbd className="inline-flex items-center rounded border border-[var(--eco-border)] bg-[var(--eco-surface)] px-1 font-mono text-[10px]">
                    <CornerDownLeft className="h-2.5 w-2.5" aria-hidden="true" />
                  </kbd>
                  <span>{isBn ? "খুলুন" : "Open"}</span>
                </span>
              </div>
              <span className="font-mono text-[10px]">
                Ctrl+K / Cmd+K
              </span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
