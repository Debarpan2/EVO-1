import { memo, useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  Globe2,
  History,
  Layers,
  LayoutDashboard,
  ScanLine,
  Search,
  WifiOff,
  Zap,
} from "lucide-react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { TRANSLATIONS } from "../data/wasteDatabase";
import type { Language } from "../types/eco";
import { GLOBAL_QUICK_ACTIONS, type QuickActionId } from "../utils/commandSearch";
import { ECO_EASE, ECO_NAV_SPRING } from "../utils/motionPresets";
import {
  getSectionGroup,
  type AppSectionId,
  type SidebarGroupId,
} from "../utils/navigation";
import { BreadcrumbBar, type BreadcrumbSegment } from "./BreadcrumbBar";
import { HelpGuidanceMenu } from "./HelpGuidanceMenu";

interface WorkspaceTopBarProps {
  language: Language;
  activeSection: AppSectionId;
  breadcrumbSegments: readonly BreadcrumbSegment[];
  onSelectSection: (section: AppSectionId) => void;
  onSelectGroup: (group: SidebarGroupId) => void;
  onOpenSearch: () => void;
  onRunQuickAction: (actionId: QuickActionId) => void;
  onOpenWelcome: () => void;
  onStartTour: () => void;
  onStartPresentation?: () => void;
  onStartBatchGuide?: () => void;
  onShowScannerIntro: () => void;
  onOpenFaq: () => void;
  savedScansCount?: number;
  isOnline?: boolean;
  onPrefetchSection?: (section: AppSectionId | "intelligence") => void;
}

const ACTION_ICONS: Record<QuickActionId, typeof ScanLine> = {
  "new-scan": ScanLine,
  "open-materials": Layers,
  "view-dashboard": LayoutDashboard,
  "saved-scans": History,
};

export const WorkspaceTopBar = memo(function WorkspaceTopBar({
  language,
  activeSection,
  breadcrumbSegments,
  onSelectSection,
  onSelectGroup,
  onOpenSearch,
  onRunQuickAction,
  onOpenWelcome,
  onStartTour,
  onStartPresentation,
  onStartBatchGuide,
  onShowScannerIntro,
  onOpenFaq,
  savedScansCount = 0,
  isOnline = true,
  onPrefetchSection,
}: WorkspaceTopBarProps) {
  const t = TRANSLATIONS[language];
  const isBn = language === "bn";
  const activeGroup = getSectionGroup(activeSection);
  const [quickOpen, setQuickOpen] = useState(false);
  const quickMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!quickOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        quickMenuRef.current &&
        !quickMenuRef.current.contains(e.target as Node)
      ) {
        setQuickOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setQuickOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [quickOpen]);

  return (
    <header
      data-testid="workspace-top-bar"
      aria-label="Current view header"
      className="sticky top-0 z-30 hidden h-14 shrink-0 items-center justify-between gap-4 border-b border-[var(--eco-border)] bg-[var(--eco-nav-scrolled)] px-6 backdrop-blur-md lg:flex"
    >
      {/* Zone 1: Live Contextual Breadcrumb Trail */}
      <div className="min-w-0 flex-1">
        <BreadcrumbBar
          segments={breadcrumbSegments}
          testId="topbar-breadcrumb"
        />
      </div>

      {/* Zone 2: Offline Pill (when offline) + Universal Search Trigger + Two-Pillar Area Switcher */}
      <div className="flex shrink-0 items-center gap-2.5">
        {!isOnline && (
          <span
            data-testid="topbar-offline-pill"
            title={
              isBn
                ? "অফলাইন: লোকাল CV ও উপাদান নির্দেশিকা সক্রিয় রয়েছে"
                : "Offline: Local CV and Materials Guide remain available"
            }
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--eco-warn-text)]"
          >
            <WifiOff className="h-3 w-3 text-[var(--eco-warn-accent)]" aria-hidden="true" />
            <span>{isBn ? "অফলাইন" : "Offline"}</span>
          </span>
        )}
        <button
          type="button"
          onClick={onOpenSearch}
          data-testid="topbar-search-btn"
          aria-label="Open universal search (Ctrl+K)"
          className="eco-btn group inline-flex h-9 w-48 cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3 text-xs text-[var(--eco-ink-muted)] transition-colors hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-ink)] xl:w-56"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Search
              className="h-3.5 w-3.5 shrink-0 text-[var(--eco-ink-subtle)] transition-colors group-hover:text-[var(--eco-emerald-text)]"
              aria-hidden="true"
            />
            <span className="truncate">
              {isBn ? "অনুসন্ধান করুন..." : "Search materials, scans…"}
            </span>
          </span>
          <kbd className="shrink-0 rounded border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--eco-ink-subtle)]">
            Ctrl K
          </kbd>
        </button>

        <LayoutGroup id="topbar-area-switcher">
          <div
            role="group"
            aria-label="Switch application area"
            data-testid="area-switcher"
            className="hidden items-center gap-1 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] p-1 2xl:inline-flex"
          >
            {(
              [
                {
                  id: "workspace",
                  label: t.sidebarGroupWorkspace,
                  Icon: Layers,
                },
                {
                  id: "impact",
                  label: t.sidebarGroupRecovery,
                  Icon: Globe2,
                },
              ] as const
            ).map(({ id, label, Icon }) => {
              const isSelected = activeGroup === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onSelectGroup(id)}
                  aria-pressed={isSelected}
                  data-testid={`area-switch-${id}`}
                  className={`relative inline-flex min-h-[28px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                    isSelected
                      ? "text-[var(--eco-emerald-text)]"
                      : "text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                  }`}
                >
                  {isSelected && (
                    <motion.span
                      layoutId="topbar-area-pill"
                      transition={ECO_NAV_SPRING}
                      className="absolute inset-0 rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface)] shadow-xs"
                      aria-hidden="true"
                    />
                  )}
                  <Icon className="relative z-10 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="relative z-10">{label}</span>
                </button>
              );
            })}
          </div>
        </LayoutGroup>
      </div>

      {/* Zone 3: Global Quick Actions Menu + Primary Focused CTA */}
      <div className="flex shrink-0 items-center gap-2">
        <div className="relative" ref={quickMenuRef}>
          <button
            type="button"
            onClick={() => setQuickOpen((prev) => !prev)}
            aria-expanded={quickOpen}
            aria-haspopup="menu"
            data-testid="topbar-quick-actions-btn"
            className={`eco-btn inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
              quickOpen
                ? "border-[var(--eco-emerald-text)] bg-[var(--eco-sage)] text-[var(--eco-emerald-text)]"
                : "border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
            }`}
          >
            <Zap className="h-3.5 w-3.5 shrink-0 text-[var(--eco-emerald-text)]" aria-hidden="true" />
            <span>{isBn ? "দ্রুত অ্যাকশন" : "Quick Actions"}</span>
            <ChevronDown
              className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${
                quickOpen ? "rotate-180" : ""
              }`}
              aria-hidden="true"
            />
          </button>

          <AnimatePresence>
            {quickOpen && (
              <motion.div
                initial={{ opacity: 0, y: 6, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 4, scale: 0.97 }}
                transition={{ duration: 0.14, ease: ECO_EASE }}
                role="menu"
                aria-label="Global quick actions"
                data-testid="topbar-quick-actions-menu"
                className="absolute right-0 top-full z-50 mt-2 w-72 overflow-hidden rounded-xl border border-[var(--eco-border-strong)] bg-[var(--eco-surface)] p-1.5 shadow-xl"
              >
                <p className="px-2.5 py-1 text-[10.5px] font-semibold tracking-wide text-[var(--eco-ink-subtle)]">
                  {isBn ? "গ্লোবাল কুইক অ্যাকশন" : "Global Quick Actions"}
                </p>
                {GLOBAL_QUICK_ACTIONS.map((action) => {
                  const Icon = ACTION_ICONS[action.id];
                  const showCount = action.id === "saved-scans" && savedScansCount > 0;
                  return (
                    <button
                      key={action.id}
                      type="button"
                      role="menuitem"
                      data-testid={`quick-action-${action.id}`}
                      onClick={() => {
                        setQuickOpen(false);
                        onRunQuickAction(action.id);
                      }}
                      className="flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--eco-sage)]"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-emerald-text)]">
                          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-semibold text-[var(--eco-ink)]">
                            {isBn ? action.titleBn : action.title}
                            {showCount ? ` (${savedScansCount})` : ""}
                          </span>
                          <span className="block truncate text-[10.5px] text-[var(--eco-ink-muted)]">
                            {isBn ? action.subtitleBn : action.subtitle}
                          </span>
                        </span>
                      </span>
                      <kbd className="shrink-0 rounded border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--eco-ink-subtle)]">
                        {action.shortcut}
                      </kbd>
                    </button>
                  );
                })}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {activeSection !== "scanner" ? (
          <button
            type="button"
            onClick={() => onRunQuickAction("new-scan")}
            onMouseEnter={() => onPrefetchSection?.("scanner")}
            onFocus={() => onPrefetchSection?.("scanner")}
            data-testid="topbar-scan-cta"
            className="eco-btn inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--eco-emerald)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
          >
            <ScanLine className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t.navCta}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onSelectSection("dashboard")}
            onMouseEnter={() => onPrefetchSection?.("dashboard")}
            onFocus={() => onPrefetchSection?.("dashboard")}
            data-testid="topbar-dashboard-cta"
            className="eco-btn inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3.5 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
          >
            <LayoutDashboard className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t.navDashboard}</span>
          </button>
        )}
        <HelpGuidanceMenu
          language={language}
          onOpenWelcome={onOpenWelcome}
          onStartTour={onStartTour}
          onStartPresentation={onStartPresentation}
          onStartBatchGuide={onStartBatchGuide}
          onShowScannerIntro={onShowScannerIntro}
          onOpenFaq={onOpenFaq}
          variant="desktop"
        />
      </div>
    </header>
  );
});
