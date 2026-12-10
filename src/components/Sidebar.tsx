import { memo, useEffect, useState, type ComponentType } from "react";
import {
  AlignJustify,
  Compass,
  Cpu,
  Globe,
  Globe2,
  History,
  Home,
  Layers,
  LayoutDashboard,
  MapPin,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Presentation,
  Route,
  ScanLine,
  Search,
  ShieldCheck,
  Sun,
  User,
  X,
} from "lucide-react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { TRANSLATIONS } from "../data/wasteDatabase";
import type { Language } from "../types/eco";
import type { QuickActionId, RecentVisitItem } from "../utils/commandSearch";
import {
  SIDEBAR_NAV_ITEMS,
  getSectionGroup,
  getSectionsForGroup,
  type AppSectionId,
  type SidebarGroupId,
} from "../utils/navigation";
import { ECO_EASE, ECO_NAV_SPRING, computeStaggerDelay } from "../utils/motionPresets";
import type { ThemeMode } from "../utils/theme";
import { RecentlyVisitedStrip } from "./RecentlyVisitedStrip";
import { HelpGuidanceMenu } from "./HelpGuidanceMenu";

interface SidebarProps {
  activeSection: AppSectionId;
  activeSubLabel?: string | null;
  onSelectSection: (section: AppSectionId) => void;
  language: Language;
  onLanguageChange: (lang: Language) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  compact: boolean;
  onToggleCompact: () => void;
  onScanClick: () => void;
  onOpenSearch: () => void;
  onRunQuickAction: (actionId: QuickActionId) => void;
  onOpenWelcome: () => void;
  onStartTour: () => void;
  onStartPresentation?: () => void;
  onStartBatchGuide?: () => void;
  onShowScannerIntro: () => void;
  onOpenFaq: () => void;
  recentVisits: readonly RecentVisitItem[];
  onSelectRecentVisit: (visit: RecentVisitItem) => void;
  onClearRecentVisits?: () => void;
  totalScans?: number;
  savedScansCount?: number;
  detectedStreamCount?: number;
  ewasteCount?: number;
  isEvoAdmin?: boolean;
  intelligenceActive?: boolean;
  onOpenIntelligence?: () => void;
  onOpenAccount?: () => void;
  accountLabel?: string | null;
  onPrefetchSection?: (section: AppSectionId | "intelligence") => void;
}

const SECTION_ICONS: Record<
  AppSectionId,
  ComponentType<{ className?: string }>
> = {
  home: Home,
  scanner: ScanLine,
  materials: Layers,
  "saved-scans": History,
  ewaste: Cpu,
  dashboard: LayoutDashboard,
  centres: MapPin,
  mission: Compass,
};

export const Sidebar = memo(function Sidebar({
  activeSection,
  activeSubLabel,
  onSelectSection,
  language,
  onLanguageChange,
  theme,
  onToggleTheme,
  collapsed,
  onToggleCollapsed,
  compact,
  onToggleCompact,
  onScanClick,
  onOpenSearch,
  onRunQuickAction,
  onOpenWelcome,
  onStartTour,
  onStartPresentation,
  onStartBatchGuide,
  onShowScannerIntro,
  onOpenFaq,
  recentVisits,
  onSelectRecentVisit,
  onClearRecentVisits,
  totalScans = 0,
  savedScansCount = 0,
  detectedStreamCount = 0,
  ewasteCount = 0,
  isEvoAdmin = false,
  intelligenceActive = false,
  onOpenIntelligence,
  onOpenAccount,
  accountLabel,
  onPrefetchSection,
}: SidebarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const t = TRANSLATIONS[language];
  const isBn = language === "bn";
  const isDark = theme === "dark";
  const activeGroup = getSectionGroup(activeSection);

  const labels: Record<AppSectionId, string> = {
    home: t.navHome,
    scanner: t.navScanner,
    materials: t.navMaterials,
    "saved-scans": t.navSavedScans,
    ewaste: t.navEWaste,
    dashboard: t.navDashboard,
    centres: t.navCentres,
    mission: t.navMission,
  };

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMobileOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  const handleSelect = (id: AppSectionId) => {
    setMobileOpen(false);
    onSelectSection(id);
  };

  const workspaceItems = getSectionsForGroup("workspace");
  const impactItems = getSectionsForGroup("impact");

  const getItemMetaCount = (id: AppSectionId): string | null => {
    if (id === "saved-scans" && savedScansCount > 0) return String(savedScansCount);
    if (id === "ewaste" && ewasteCount > 0) return String(ewasteCount);
    if (id === "dashboard" && totalScans > 0) return String(totalScans);
    if (id === "centres" && detectedStreamCount > 0) return String(detectedStreamCount);
    return null;
  };

  const renderBrandMark = () => (
    <span
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--eco-focus-card-border)] bg-[var(--eco-focus-card)] text-[#34D399] transition-transform duration-200 group-hover:scale-105 group-active:scale-95"
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 32 32"
        className="h-4 w-4 transition-transform duration-200 group-hover:rotate-[-4deg]"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M23 9C15 9 9 14.5 9 21.5c0 1.3.5 2.5.7 2.8 7.5.6 13.8-4.8 13.3-15.3Z" />
        <path d="M9.5 24.5c2.2-5.2 6.2-8.8 11.5-10.8" />
      </svg>
    </span>
  );

  const renderTooltip = (text: string, shortcut?: string) => {
    if (!collapsed) return null;
    return (
      <span
        role="tooltip"
        className="pointer-events-none absolute left-full top-1/2 z-50 ml-3 flex -translate-y-1/2 translate-x-1.5 scale-95 items-center gap-2 whitespace-nowrap rounded-lg border border-[var(--eco-focus-card-border)] bg-[var(--eco-focus-card)] px-2.5 py-1.5 text-xs font-medium text-white opacity-0 shadow-lg transition-all duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:translate-x-0 group-hover:scale-100 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:scale-100 group-focus-visible:opacity-100"
      >
        <span
          aria-hidden="true"
          className="absolute -left-1 top-1/2 h-2 w-2 -translate-y-1/2 rotate-45 border-b border-l border-[var(--eco-focus-card-border)] bg-[var(--eco-focus-card)]"
        />
        <span className="relative">{text}</span>
        {shortcut && (
          <kbd className="relative rounded border border-[#2D5242] bg-[#123125] px-1 py-0.5 font-mono text-[10px] text-[#B5CBBF]">
            {shortcut}
          </kbd>
        )}
      </span>
    );
  };

  const renderDesktopNavGroup = (
    groupId: SidebarGroupId,
    items: readonly (typeof SIDEBAR_NAV_ITEMS)[number][],
    groupTitle: string,
    groupHint: string,
    groupOffset: number
  ) => {
    const isGroupActive = activeGroup === groupId;
    const GroupIcon = groupId === "workspace" ? Layers : Globe2;

    return (
      <div
        data-testid={`sidebar-group-${groupId}`}
        className={`rounded-xl transition-colors duration-200 ${
          compact ? "space-y-0.5" : "space-y-1"
        } ${
          !collapsed
            ? isGroupActive
              ? compact
                ? "bg-[var(--eco-surface)]/75 p-1.5 ring-1 ring-[var(--eco-border)]"
                : "bg-[var(--eco-surface)]/75 p-2 ring-1 ring-[var(--eco-border)]"
              : compact
                ? "p-1.5"
                : "p-2"
            : "py-1"
        }`}
      >
        {!collapsed ? (
          <div className={`flex items-center justify-between px-2 ${compact ? "mb-1" : "mb-1.5"}`}>
            <div className="min-w-0">
              <p
                className={`flex items-center gap-1.5 text-[11px] font-semibold tracking-wide transition-colors ${
                  isGroupActive
                    ? "text-[var(--eco-emerald-text)]"
                    : "text-[var(--eco-ink-subtle)]"
                }`}
              >
                <GroupIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{groupTitle}</span>
              </p>
              {!compact && (
                <p className="mt-0.5 truncate text-[10.5px] text-[var(--eco-ink-subtle)]">
                  {groupHint}
                </p>
              )}
            </div>
          </div>
        ) : (
          <div
            className="mx-auto my-2 h-px w-7 bg-[var(--eco-border)]"
            aria-hidden="true"
          />
        )}

        {items.map((item, idx) => {
          const Icon = SECTION_ICONS[item.id];
          const isActive = !intelligenceActive && activeSection === item.id;
          const label = labels[item.id];
          const metaCount = getItemMetaCount(item.id);

          return (
            <motion.button
              key={item.id}
              type="button"
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{
                duration: 0.22,
                delay: computeStaggerDelay(groupOffset + idx, 0.02, 0.03, 0.24),
                ease: ECO_EASE,
              }}
              onClick={() => handleSelect(item.id)}
              onMouseEnter={() => onPrefetchSection?.(item.id)}
              onFocus={() => onPrefetchSection?.(item.id)}
              data-testid={`sidebar-nav-${item.id}`}
              aria-current={isActive ? "page" : undefined}
              aria-label={label}
              className={`group relative flex w-full cursor-pointer items-center rounded-lg transition-colors duration-150 active:scale-[0.98] ${
                compact ? "min-h-[32px] text-[12.5px]" : "min-h-[38px] text-[13px]"
              } ${
                collapsed ? "justify-center px-2" : "justify-between gap-2 px-2.5"
              } ${
                isActive
                  ? "font-semibold text-[var(--eco-emerald-text)]"
                  : "font-medium text-[var(--eco-ink-muted)] hover:bg-[var(--eco-sage)]/55 hover:text-[var(--eco-ink)]"
              }`}
            >
              {isActive && (
                <motion.span
                  layoutId="sidebar-active-pill"
                  transition={ECO_NAV_SPRING}
                  className="absolute inset-0 rounded-lg bg-[var(--eco-sage)] ring-1 ring-[var(--eco-emerald-text)]/25"
                  aria-hidden="true"
                />
              )}

              {isActive && !collapsed && (
                <motion.span
                  layoutId="sidebar-active-bar"
                  transition={ECO_NAV_SPRING}
                  className="absolute left-0 top-1/2 z-10 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-[var(--eco-emerald-text)]"
                  aria-hidden="true"
                />
              )}

              <span className="relative z-10 flex min-w-0 items-center gap-2.5">
                <Icon
                  className={`eco-icon-hover h-4 w-4 shrink-0 ${
                    isActive
                      ? "text-[var(--eco-emerald-text)]"
                      : "text-[var(--eco-ink-subtle)] group-hover:text-[var(--eco-ink)]"
                  }`}
                  aria-hidden="true"
                />
                {!collapsed && (
                  <span className="truncate whitespace-nowrap transition-transform duration-150 group-hover:translate-x-[1px]">
                    {label}
                  </span>
                )}
              </span>

              {!collapsed && (
                <span className="relative z-10 flex shrink-0 items-center gap-1.5">
                  {metaCount ? (
                    <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--eco-emerald-text)]">
                      {metaCount}
                    </span>
                  ) : (
                    <kbd
                      aria-hidden="true"
                      className="font-mono text-[10px] text-[var(--eco-ink-subtle)] opacity-0 transition-opacity duration-150 group-hover:opacity-80"
                    >
                      {item.shortcut}
                    </kbd>
                  )}
                </span>
              )}

              {renderTooltip(label, item.shortcut)}
            </motion.button>
          );
        })}
      </div>
    );
  };

  return (
    <>
      <button
        type="button"
        onClick={() => handleSelect("scanner")}
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-[var(--eco-emerald)] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        Skip to AI Scanner
      </button>

      {/* Persistent Desktop Sidebar (lg and up) */}
      <aside
        data-testid="desktop-sidebar"
        data-collapsed={collapsed ? "true" : "false"}
        data-compact={compact ? "true" : "false"}
        aria-label="Primary sidebar"
        className={`sticky top-0 z-40 hidden h-screen shrink-0 flex-col justify-between overflow-visible border-r border-[var(--eco-border)] bg-[var(--eco-surface-alt)] transition-[width] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] lg:flex ${
          collapsed ? "w-[72px]" : "w-[252px]"
        }`}
      >
        {/* Top Brand + Collapse + Compact + Search + Quick Action + Grouped Navigation */}
        <div className="flex min-h-0 flex-1 flex-col">
          <div
            className={`flex h-14 shrink-0 items-center border-b border-[var(--eco-border-subtle)] px-3 ${
              collapsed ? "justify-center" : "justify-between gap-1.5"
            }`}
          >
            {!collapsed && (
              <button
                type="button"
                onClick={() => handleSelect("home")}
                className="group inline-flex min-w-0 cursor-pointer items-center gap-2.5 whitespace-nowrap text-[var(--eco-ink)]"
                aria-label="EVO home"
              >
                {renderBrandMark()}
                <span className="font-display text-[17px] font-semibold tracking-tight text-[var(--eco-ink)]">
                  EVO
                </span>
              </button>
            )}

            <div className="flex shrink-0 items-center gap-1">
              {!collapsed && (
                <button
                  type="button"
                  onClick={onToggleCompact}
                  data-testid="sidebar-compact-btn"
                  aria-pressed={compact}
                  title={compact ? "Switch to comfortable spacing" : "Switch to compact mode"}
                  aria-label={compact ? "Disable compact navigation mode" : "Enable compact navigation mode"}
                  className={`eco-btn inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border transition-colors ${
                    compact
                      ? "border-[var(--eco-emerald-text)]/40 bg-[var(--eco-sage)] text-[var(--eco-emerald-text)]"
                      : "border-transparent text-[var(--eco-ink-muted)] hover:border-[var(--eco-border)] hover:bg-[var(--eco-surface)] hover:text-[var(--eco-ink)]"
                  }`}
                >
                  <AlignJustify className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}

              <button
                type="button"
                onClick={onToggleCollapsed}
                data-testid="sidebar-collapse-btn"
                aria-expanded={!collapsed}
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                className="eco-btn group relative inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-transparent text-[var(--eco-ink-muted)] hover:border-[var(--eco-border)] hover:bg-[var(--eco-surface)] hover:text-[var(--eco-ink)]"
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={collapsed ? "open" : "close"}
                    initial={{ opacity: 0, scale: 0.8 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.8 }}
                    transition={{ duration: 0.14, ease: ECO_EASE }}
                    className="inline-flex"
                  >
                    {collapsed ? (
                      <PanelLeftOpen className="eco-icon-hover h-4 w-4" aria-hidden="true" />
                    ) : (
                      <PanelLeftClose className="eco-icon-hover h-4 w-4" aria-hidden="true" />
                    )}
                  </motion.span>
                </AnimatePresence>
                {renderTooltip(collapsed ? "Expand sidebar" : "Collapse sidebar")}
              </button>
            </div>
          </div>

          {collapsed && (
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.2, ease: ECO_EASE }}
              className="flex justify-center pt-3"
            >
              <button
                type="button"
                onClick={() => handleSelect("home")}
                aria-label="EVO"
                className="group relative inline-flex cursor-pointer items-center justify-center"
              >
                {renderBrandMark()}
                {renderTooltip("EVO · Home")}
              </button>
            </motion.div>
          )}

          {/* Universal Search & Primary New Scan Trigger */}
          <div className={`shrink-0 space-y-2 px-3 ${compact ? "pt-2.5" : "pt-3"}`}>
            <button
              type="button"
              onClick={onOpenSearch}
              data-testid="sidebar-search-btn"
              aria-label="Search materials, sections, and saved scans (Ctrl+K)"
              className={`eco-btn group relative flex w-full cursor-pointer items-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] text-xs text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-ink)] ${
                compact ? "min-h-[32px]" : "min-h-[36px]"
              } ${collapsed ? "justify-center px-2" : "justify-between gap-2 px-2.5"}`}
            >
              <span className="flex min-w-0 items-center gap-2">
                <Search
                  className="h-3.5 w-3.5 shrink-0 text-[var(--eco-ink-subtle)] group-hover:text-[var(--eco-emerald-text)]"
                  aria-hidden="true"
                />
                {!collapsed && (
                  <span className="truncate font-medium">
                    {isBn ? "খুঁজুন..." : "Search…"}
                  </span>
                )}
              </span>
              {!collapsed && (
                <kbd className="shrink-0 rounded border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--eco-ink-subtle)]">
                  Ctrl K
                </kbd>
              )}
              {renderTooltip("Universal Search", "Ctrl+K")}
            </button>

            <button
              type="button"
              onClick={onScanClick}
              onMouseEnter={() => onPrefetchSection?.("scanner")}
              onFocus={() => onPrefetchSection?.("scanner")}
              data-testid="sidebar-quick-scan-btn"
              aria-label={t.navCta}
              className={`eco-btn group relative flex w-full cursor-pointer items-center justify-center rounded-lg bg-[var(--eco-emerald)] text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] ${
                compact ? "min-h-[34px]" : "min-h-[38px]"
              } ${collapsed ? "px-2" : "gap-2 px-3.5"}`}
            >
              <ScanLine className="eco-icon-hover h-4 w-4 shrink-0" aria-hidden="true" />
              {!collapsed && <span className="whitespace-nowrap">{t.navCta}</span>}
              {renderTooltip(t.navCta, "N")}
            </button>
          </div>

          {/* Two Clearly Separated Main Navigation Groups + Genuine Recently Visited */}
          <LayoutGroup id="desktop-sidebar-nav">
            <nav
              data-tour="workspace-nav"
              data-tour-target="workspace-nav"
              className={`flex-1 px-3 pb-3 ${compact ? "mt-2.5 space-y-2" : "mt-3.5 space-y-3"} ${
                collapsed ? "overflow-visible" : "overflow-y-auto"
              }`}
              aria-label="Application areas"
            >
              {renderDesktopNavGroup(
                "workspace",
                workspaceItems,
                t.sidebarGroupWorkspace,
                t.sidebarGroupWorkspaceHint,
                0
              )}

              {!collapsed && (
                <div
                  className="mx-1 border-t border-[var(--eco-border-subtle)]"
                  aria-hidden="true"
                />
              )}

              {renderDesktopNavGroup(
                "impact",
                impactItems,
                t.sidebarGroupRecovery,
                t.sidebarGroupRecoveryHint,
                workspaceItems.length
              )}

              {/* Admin-only EVO Intelligence Entry (strictly visible when public.is_evo_admin() === true) */}
              {isEvoAdmin && onOpenIntelligence && (
                <div className="pt-1">
                  {!collapsed && (
                    <div
                      className="mx-1 mb-2 border-t border-[var(--eco-border-subtle)]"
                      aria-hidden="true"
                    />
                  )}
                  <button
                    type="button"
                    onClick={onOpenIntelligence}
                    onMouseEnter={() => onPrefetchSection?.("intelligence")}
                    onFocus={() => onPrefetchSection?.("intelligence")}
                    data-testid="sidebar-nav-intelligence"
                    aria-current={intelligenceActive ? "page" : undefined}
                    className={`group relative flex w-full cursor-pointer items-center rounded-lg transition-colors duration-150 ${
                      compact ? "min-h-[32px] text-[12.5px]" : "min-h-[38px] text-[13px]"
                    } ${
                      collapsed ? "justify-center px-2" : "justify-between gap-2 px-2.5"
                    } ${
                      intelligenceActive
                        ? "bg-[var(--eco-sage)] font-semibold text-[var(--eco-emerald-text)] ring-1 ring-[var(--eco-emerald-text)]/25"
                        : "font-medium text-[var(--eco-ink-muted)] hover:bg-[var(--eco-sage)]/55 hover:text-[var(--eco-ink)]"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <ShieldCheck
                        className="h-4 w-4 shrink-0 text-[var(--eco-emerald-text)]"
                        aria-hidden="true"
                      />
                      {!collapsed && <span className="truncate">EVO Intelligence</span>}
                    </span>
                    {!collapsed && (
                      <span className="font-mono text-[9.5px] font-semibold uppercase text-[var(--eco-emerald-text)]">
                        Admin
                      </span>
                    )}
                    {renderTooltip("EVO Intelligence (Admin)")}
                  </button>
                </div>
              )}

              {/* Genuine Recently Visited Strip */}
              {!collapsed && recentVisits.length > 0 && (
                <div className="pt-1">
                  <RecentlyVisitedStrip
                    visits={recentVisits}
                    language={language}
                    onSelectVisit={onSelectRecentVisit}
                    onClearVisits={onClearRecentVisits}
                    variant="sidebar"
                  />
                </div>
              )}
            </nav>
          </LayoutGroup>
        </div>

        {/* Bottom Utilities: Compact toggle (when collapsed) + Language (EN/BN) + Theme Toggle */}
        <div
          className={`shrink-0 border-t border-[var(--eco-border-subtle)] p-3 ${
            compact ? "space-y-1.5" : "space-y-2"
          }`}
        >
          {collapsed ? (
            <button
              type="button"
              onClick={() => onLanguageChange(language === "en" ? "bn" : "en")}
              data-testid="sidebar-lang-compact-btn"
              aria-label={
                language === "en"
                  ? "Switch language to Bengali (বাংলা)"
                  : "Switch language to English"
              }
              className="eco-btn group relative flex min-h-[36px] w-full cursor-pointer items-center justify-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] font-mono text-[11px] font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
            >
              {language === "en" ? "বাং" : "EN"}
              {renderTooltip(
                language === "en" ? "Switch to বাংলা" : "Switch to English"
              )}
            </button>
          ) : (
            <div className="space-y-1">
              {!compact && (
                <div className="flex items-center gap-1.5 px-1 text-[11px] font-medium text-[var(--eco-ink-subtle)]">
                  <Globe className="h-3 w-3" aria-hidden="true" />
                  <span>{isBn ? "ভাষা" : "Language"}</span>
                </div>
              )}
              <div
                className="grid grid-cols-2 gap-1 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] p-1"
                role="group"
                aria-label="Choose display language"
              >
                <button
                  type="button"
                  onClick={() => onLanguageChange("en")}
                  data-testid="lang-en-btn"
                  className={`eco-btn cursor-pointer rounded-md px-2 text-xs font-medium ${
                    compact ? "min-h-[26px]" : "min-h-[30px]"
                  } ${
                    language === "en"
                      ? "bg-[var(--eco-pill-bg)] text-[var(--eco-pill-text)]"
                      : "text-[var(--eco-ink-muted)] hover:bg-[var(--eco-sage)] hover:text-[var(--eco-ink)]"
                  }`}
                >
                  English
                </button>
                <button
                  type="button"
                  onClick={() => onLanguageChange("bn")}
                  data-testid="lang-bn-btn"
                  className={`eco-btn cursor-pointer rounded-md px-2 text-xs font-medium ${
                    compact ? "min-h-[26px]" : "min-h-[30px]"
                  } ${
                    language === "bn"
                      ? "bg-[var(--eco-pill-bg)] text-[var(--eco-pill-text)]"
                      : "text-[var(--eco-ink-muted)] hover:bg-[var(--eco-sage)] hover:text-[var(--eco-ink)]"
                  }`}
                >
                  বাংলা
                </button>
              </div>
            </div>
          )}

          {onOpenAccount && (
            <button
              type="button"
              onClick={onOpenAccount}
              data-testid="sidebar-account-btn"
              aria-label="Open Supabase account settings"
              className={`eco-btn group relative flex w-full cursor-pointer items-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:bg-[var(--eco-sage)] hover:text-[var(--eco-emerald-text)] ${
                compact ? "min-h-[34px]" : "min-h-[36px]"
              } ${collapsed ? "justify-center px-2" : "justify-between px-3"}`}
            >
              <span className="flex min-w-0 items-center gap-2.5 truncate">
                <User className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {!collapsed && (
                  <span className="truncate">{accountLabel || "Account Sign In"}</span>
                )}
              </span>
              {!collapsed && isEvoAdmin && (
                <span className="font-mono text-[9.5px] font-semibold uppercase text-[var(--eco-emerald-text)]">
                  Admin
                </span>
              )}
              {renderTooltip(accountLabel || "Account Sign In")}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            data-testid="theme-toggle-btn"
            aria-pressed={isDark}
            aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
            className={`eco-btn group relative flex w-full cursor-pointer items-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:bg-[var(--eco-sage)] hover:text-[var(--eco-emerald-text)] ${
              compact ? "min-h-[34px]" : "min-h-[38px]"
            } ${collapsed ? "justify-center px-2" : "justify-between px-3"}`}
          >
            <span className="flex items-center gap-2.5 truncate">
              <span className="inline-flex shrink-0">
                {isDark ? (
                  <Sun className="h-4 w-4 text-[#FBBF24]" aria-hidden="true" />
                ) : (
                  <Moon className="h-4 w-4" aria-hidden="true" />
                )}
              </span>
              {!collapsed && (
                <span className="whitespace-nowrap">
                  {isDark ? "Light Mode" : "Dark Mode"}
                </span>
              )}
            </span>
            {!collapsed && (
              <span className="font-mono text-[10px] font-medium text-[var(--eco-ink-subtle)]">
                {isDark ? "Dark" : "Light"}
              </span>
            )}
            {renderTooltip(isDark ? "Switch to light mode" : "Switch to dark mode")}
          </button>
        </div>
      </aside>

      {/* Compact Sticky Top Utility Bar for Mobile & Tablet (< lg, 56px tall) */}
      <header className="sticky top-0 z-40 flex h-14 items-center justify-between gap-1.5 border-b border-[var(--eco-border)] bg-[var(--eco-nav-scrolled)] px-2.5 backdrop-blur-md sm:gap-2 sm:px-3.5 lg:hidden">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleSelect("home")}
            className="group inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap text-[var(--eco-ink)] sm:gap-2"
            aria-label="EVO home"
          >
            {renderBrandMark()}
            <span className="font-display text-[15px] font-semibold tracking-tight text-[var(--eco-ink)] sm:text-base">
              EVO
            </span>
          </button>
          <span className="sr-only">
            {activeSubLabel || labels[activeSection]}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          <button
            type="button"
            onClick={onOpenSearch}
            data-testid="mobile-search-btn"
            aria-label="Open universal search"
            className="eco-btn inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => onLanguageChange(language === "en" ? "bn" : "en")}
            data-testid="mobile-lang-toggle-btn"
            aria-label={
              language === "en"
                ? "Switch language to Bengali (বাংলা)"
                : "Switch language to English"
            }
            className="eco-btn inline-flex h-10 min-w-[40px] cursor-pointer items-center justify-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2 font-mono text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)]"
          >
            {language === "en" ? "বাং" : "EN"}
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            data-testid="mobile-theme-toggle-btn"
            aria-pressed={isDark}
            aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
            className="eco-btn inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:bg-[var(--eco-sage)]"
          >
            <span className="inline-flex">
              {isDark ? (
                <Sun className="h-4 w-4 text-[#FBBF24]" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
            </span>
          </button>

          <HelpGuidanceMenu
            language={language}
            onOpenWelcome={onOpenWelcome}
            onStartTour={onStartTour}
            onStartPresentation={onStartPresentation}
            onStartBatchGuide={onStartBatchGuide}
            onShowScannerIntro={onShowScannerIntro}
            onOpenFaq={onOpenFaq}
            variant="mobile"
          />

          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            data-tour="mobile-menu-btn"
            data-testid="mobile-menu-btn"
            aria-expanded={mobileOpen}
            aria-controls="mobile-sidebar-drawer"
            aria-label="Open navigation menu"
            className="eco-btn inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink)] hover:bg-[var(--eco-sage)]"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Mobile Slide-Over Navigation Drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-[60] lg:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setMobileOpen(false)}
              className="fixed inset-0 bg-[#040E0A]/65"
              aria-hidden="true"
            />

            <motion.aside
              id="mobile-sidebar-drawer"
              data-testid="mobile-sidebar-drawer"
              role="dialog"
              aria-modal="true"
              aria-label="Mobile navigation"
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
              className="fixed inset-y-0 left-0 flex w-[292px] max-w-[88vw] flex-col justify-between border-r border-[var(--eco-border)] bg-[var(--eco-surface-alt)] shadow-2xl"
            >
              <div className="overflow-y-auto p-4">
                <div className="flex items-center justify-between border-b border-[var(--eco-border-subtle)] pb-3.5">
                  <div className="flex items-center gap-2.5">
                    {renderBrandMark()}
                    <span className="font-display text-lg font-semibold tracking-tight text-[var(--eco-ink)]">
                      EVO
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMobileOpen(false)}
                    data-testid="mobile-drawer-close-btn"
                    aria-label="Close navigation menu"
                    className="eco-btn inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)]"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                {/* Mobile Search & Quick Actions */}
                <div className="mt-3.5 space-y-2">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileOpen(false);
                      onOpenSearch();
                    }}
                    data-testid="mobile-drawer-search-btn"
                    className="eco-btn flex min-h-[42px] w-full cursor-pointer items-center justify-between rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3 text-xs font-medium text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-ink)]"
                  >
                    <span className="flex items-center gap-2">
                      <Search className="h-4 w-4 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                      <span>{isBn ? "যেকোনো কিছু খুঁজুন..." : "Search materials, scans…"}</span>
                    </span>
                  </button>

                  <div className="grid grid-cols-2 gap-1.5" aria-label="Mobile quick actions">
                    <button
                      type="button"
                      onClick={() => {
                        setMobileOpen(false);
                        onRunQuickAction("new-scan");
                      }}
                      className="eco-btn flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-2.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
                    >
                      <ScanLine className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{isBn ? "নতুন স্ক্যান" : "New Scan"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileOpen(false);
                        onRunQuickAction("saved-scans");
                      }}
                      className="eco-btn flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)]"
                    >
                      <History className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                      <span>{isBn ? "সংরক্ষিত" : `Saved (${savedScansCount})`}</span>
                    </button>
                  </div>
                </div>

                <nav className="mt-4 space-y-3.5" aria-label="Mobile sections">
                  {(
                    [
                      {
                        groupId: "workspace" as const,
                        title: t.sidebarGroupWorkspace,
                        hint: t.sidebarGroupWorkspaceHint,
                        items: workspaceItems,
                        baseOffset: 0,
                        GroupIcon: Layers,
                      },
                      {
                        groupId: "impact" as const,
                        title: t.sidebarGroupRecovery,
                        hint: t.sidebarGroupRecoveryHint,
                        items: impactItems,
                        baseOffset: 3,
                        GroupIcon: Globe2,
                      },
                    ] as const
                  ).map((group) => {
                    const isGroupActive = activeGroup === group.groupId;
                    return (
                      <div
                        key={group.groupId}
                        className={`space-y-1 rounded-xl p-2 ${
                          isGroupActive
                            ? "bg-[var(--eco-surface)]/80 ring-1 ring-[var(--eco-border)]"
                            : ""
                        }`}
                      >
                        <div className="px-2 pb-1">
                          <p
                            className={`flex items-center gap-1.5 text-[11px] font-semibold tracking-wide ${
                              isGroupActive
                                ? "text-[var(--eco-emerald-text)]"
                                : "text-[var(--eco-ink-subtle)]"
                            }`}
                          >
                            <group.GroupIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>{group.title}</span>
                          </p>
                          <p className="text-[10.5px] text-[var(--eco-ink-subtle)]">
                            {group.hint}
                          </p>
                        </div>
                        {group.items.map((item, idx) => {
                          const Icon = SECTION_ICONS[item.id];
                          const isActive = activeSection === item.id;
                          const metaCount = getItemMetaCount(item.id);
                          return (
                            <motion.button
                              key={item.id}
                              type="button"
                              initial={{ opacity: 0, x: -10 }}
                              animate={{ opacity: 1, x: 0 }}
                              transition={{
                                duration: 0.2,
                                delay: 0.03 + (group.baseOffset + idx) * 0.025,
                                ease: [0.16, 1, 0.3, 1],
                              }}
                              onClick={() => handleSelect(item.id)}
                              onMouseEnter={() => onPrefetchSection?.(item.id)}
                              onFocus={() => onPrefetchSection?.(item.id)}
                              data-testid={`mobile-nav-${item.id}`}
                              aria-current={isActive ? "page" : undefined}
                              className={`group flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-3 text-left text-sm transition-all active:scale-[0.98] ${
                                isActive
                                  ? "bg-[var(--eco-sage)] font-semibold text-[var(--eco-emerald-text)] ring-1 ring-[var(--eco-emerald-text)]/20"
                                  : "font-medium text-[var(--eco-ink-muted)] hover:bg-[var(--eco-surface)] hover:text-[var(--eco-ink)]"
                              }`}
                            >
                              <span className="flex items-center gap-3">
                                <Icon className="eco-icon-hover h-4 w-4 shrink-0" aria-hidden="true" />
                                <span>{labels[item.id]}</span>
                              </span>
                              {metaCount && (
                                <span className="font-mono text-xs font-semibold tabular-nums text-[var(--eco-emerald-text)]">
                                  {metaCount}
                                </span>
                              )}
                            </motion.button>
                          );
                        })}
                      </div>
                    );
                  })}

                  {recentVisits.length > 0 && (
                    <RecentlyVisitedStrip
                      visits={recentVisits}
                      language={language}
                      onSelectVisit={(visit) => {
                        setMobileOpen(false);
                        onSelectRecentVisit(visit);
                      }}
                      onClearVisits={onClearRecentVisits}
                      variant="drawer"
                    />
                  )}
                </nav>
              </div>

              <div className="space-y-3 border-t border-[var(--eco-border-subtle)] p-4">
                <div
                  className="grid grid-cols-2 gap-1 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] p-1"
                  role="group"
                  aria-label="Language selection"
                >
                  <button
                    type="button"
                    onClick={() => onLanguageChange("en")}
                    className={`eco-btn min-h-[38px] cursor-pointer rounded-md text-xs font-semibold ${
                      language === "en"
                        ? "bg-[var(--eco-pill-bg)] text-[var(--eco-pill-text)]"
                        : "text-[var(--eco-ink-muted)]"
                    }`}
                  >
                    English
                  </button>
                  <button
                    type="button"
                    onClick={() => onLanguageChange("bn")}
                    className={`eco-btn min-h-[38px] cursor-pointer rounded-md text-xs font-semibold ${
                      language === "bn"
                        ? "bg-[var(--eco-pill-bg)] text-[var(--eco-pill-text)]"
                        : "text-[var(--eco-ink-muted)]"
                    }`}
                  >
                    বাংলা
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileOpen(false);
                      onStartTour();
                    }}
                    data-testid="mobile-drawer-tour-btn"
                    className="eco-btn flex min-h-[40px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
                  >
                    <Route className="h-3.5 w-3.5 shrink-0 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                    <span className="truncate">{isBn ? "কুইক ট্যুর" : "Quick Tour"}</span>
                  </button>
                  {onStartPresentation && (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileOpen(false);
                        onStartPresentation();
                      }}
                      data-testid="mobile-drawer-presentation-btn"
                      className="eco-btn flex min-h-[40px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[var(--eco-emerald-text)]/35 bg-[var(--eco-sage)] px-2.5 text-xs font-semibold text-[var(--eco-emerald-text)] hover:border-[var(--eco-emerald-text)]"
                    >
                      <Presentation className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{isBn ? "ওয়াকথ্রু" : "Walkthrough"}</span>
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="eco-btn flex min-h-[42px] w-full cursor-pointer items-center justify-between rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)]"
                >
                  <span className="flex items-center gap-2">
                    {isDark ? (
                      <Sun className="h-4 w-4 text-[#FBBF24]" aria-hidden="true" />
                    ) : (
                      <Moon className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>{isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}</span>
                  </span>
                </button>
              </div>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </>
  );
});
