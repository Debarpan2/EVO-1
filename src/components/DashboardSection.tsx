import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Award,
  BarChart3,
  Calendar,
  Clock,
  Flame,
  History,
  Loader2,
  Lock,
  ScanLine,
  Sparkles,
  Trash2,
  Trophy,
} from "lucide-react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { MATERIAL_DATABASE, TRANSLATIONS } from "../data/wasteDatabase";
import type { EcoData, Language, WasteCategory } from "../types/eco";
import type { YoloScanSession } from "../types/yolo";
import {
  calculateStreakDays,
  computeCategoryDistribution,
  computeWeeklyActivity,
  evaluateAchievements,
  formatDayKey,
  getEcoLevelInfo,
} from "../utils/ecoLogic";
import { ECO_EASE, ECO_SPRING, computeStaggerDelay } from "../utils/motionPresets";
import { AnimatedCounter } from "./AnimatedCounter";
import { CategoryIcon } from "./CategoryIcon";
import { DoughnutChart } from "./DoughnutChart";
import { StructuredErrorCard } from "./StructuredErrorCard";
import { WeeklyActivityChart } from "./WeeklyActivityChart";
import { BreadcrumbBar } from "./BreadcrumbBar";
import type { StructuredErrorInfo } from "../utils/scannerPipelineState";

export type DashboardTab = "overview" | "achievements" | "activity";
type AchievementFilter = "all" | "unlocked" | "locked";

interface DashboardSectionProps {
  language: Language;
  ecoData: EcoData;
  savedSessions?: YoloScanSession[];
  storageError?: StructuredErrorInfo | null;
  onRetryStorage?: () => void;
  onResetCorruptedStorage?: () => void;
  externalTabRequest?: { id: number; tab: DashboardTab } | null;
  onActiveContextChange?: (ctx: {
    tabLabel: string;
    categoryLabel: string | null;
  }) => void;
  onOpenSavedSession?: (session: YoloScanSession) => void;
  onDeleteSavedSession?: (sessionId: string) => void;
  onClearHistory: () => void;
  onStartScan: () => void;
  onNavigateHome?: () => void;
}

export function DashboardSection({
  language,
  ecoData,
  savedSessions = [],
  storageError = null,
  onRetryStorage,
  onResetCorruptedStorage,
  externalTabRequest,
  onActiveContextChange,
  onOpenSavedSession,
  onDeleteSavedSession,
  onClearHistory,
  onStartScan,
  onNavigateHome,
}: DashboardSectionProps) {
  const t = TRANSLATIONS[language];
  const isBn = language === "bn";
  const [activeTab, setActiveTab] = useState<DashboardTab>("overview");
  const [selectedCategory, setSelectedCategory] = useState<WasteCategory | null>(null);
  const [achievementFilter, setAchievementFilter] = useState<AchievementFilter>("all");
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const lastTabReqIdRef = useRef<number>(0);

  useEffect(() => {
    if (!externalTabRequest || externalTabRequest.id === lastTabReqIdRef.current) {
      return;
    }
    lastTabReqIdRef.current = externalTabRequest.id;
    setActiveTab(externalTabRequest.tab);
  }, [externalTabRequest]);

  const tabLabelMap: Record<DashboardTab, string> = useMemo(
    () => ({
      overview: isBn ? "ওভারভিউ ও চার্ট" : "Overview & Charts",
      achievements: isBn ? "অর্জন" : "Achievements",
      activity: isBn ? "কার্যকলাপ ও সেশন" : "Activity & Sessions",
    }),
    [isBn]
  );

  useEffect(() => {
    onActiveContextChange?.({
      tabLabel: tabLabelMap[activeTab],
      categoryLabel: selectedCategory
        ? isBn
          ? MATERIAL_DATABASE[selectedCategory].nameBn
          : MATERIAL_DATABASE[selectedCategory].name
        : null,
    });
  }, [activeTab, isBn, onActiveContextChange, selectedCategory, tabLabelMap]);

  const todayKey = formatDayKey(new Date());
  const totalScans = ecoData.history.length;
  const todayScans = useMemo(
    () => ecoData.history.filter((h) => h.day === todayKey).length,
    [ecoData.history, todayKey]
  );
  const streakDays = useMemo(
    () => calculateStreakDays(ecoData.history),
    [ecoData.history]
  );
  const levelInfo = useMemo(() => getEcoLevelInfo(ecoData.score), [ecoData.score]);
  const distribution = useMemo(() => computeCategoryDistribution(ecoData), [ecoData]);
  const weeklyPoints = useMemo(
    () => computeWeeklyActivity(ecoData.history),
    [ecoData.history]
  );
  const achievements = useMemo(() => evaluateAchievements(ecoData), [ecoData]);

  const unlockedCount = achievements.filter((a) => a.unlocked).length;

  const visibleAchievements = useMemo(() => {
    if (achievementFilter === "unlocked") return achievements.filter((a) => a.unlocked);
    if (achievementFilter === "locked") return achievements.filter((a) => !a.unlocked);
    return achievements;
  }, [achievements, achievementFilter]);

  const filteredHistory = useMemo(() => {
    const base = selectedCategory
      ? ecoData.history.filter((item) => item.category === selectedCategory)
      : ecoData.history;
    return base.slice(0, 20);
  }, [ecoData.history, selectedCategory]);

  return (
    <section
      id="dashboard"
      data-testid="view-dashboard"
      className="scroll-mt-16 bg-[var(--eco-canvas)] py-6 sm:py-8 lg:scroll-mt-0"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <BreadcrumbBar
          testId="dashboard-breadcrumb"
          className="mb-3"
          segments={[
            ...(onNavigateHome
              ? [{ id: "home", label: t.sidebarGroupRecovery, onClick: onNavigateHome }]
              : []),
            {
              id: "dashboard",
              label: t.navDashboard,
              onClick:
                activeTab !== "overview" || selectedCategory !== null
                  ? () => {
                      setActiveTab("overview");
                      setSelectedCategory(null);
                    }
                  : undefined,
            },
            {
              id: `tab-${activeTab}`,
              label: tabLabelMap[activeTab],
              onClick: selectedCategory ? () => setSelectedCategory(null) : undefined,
              isCurrent: !selectedCategory,
            },
            ...(selectedCategory
              ? [
                  {
                    id: `cat-${selectedCategory}`,
                    label: MATERIAL_DATABASE[selectedCategory].name,
                    isCurrent: true,
                  },
                ]
              : []),
          ]}
        />

        {/* Compact Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <p className="font-mono text-xs font-semibold text-[var(--eco-emerald-text)]">
              {t.dashboardKicker}
            </p>
            <h1 className="mt-1 font-display text-2xl font-medium tracking-tight text-[var(--eco-ink-deep)] sm:text-3xl">
              {t.dashboardTitle}
            </h1>
            <p className="mt-1 text-sm text-[var(--eco-ink-muted)]">{t.dashboardSubtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs font-medium text-[var(--eco-ink-muted)]">
              {isBn
                ? "এই ব্রাউজারে লোকালভাবে সংরক্ষিত · কোনো বাহ্যিক ট্র্যাকিং নেই"
                : "Stored locally in this browser · No external tracking"}
            </p>
            {(totalScans > 0 || savedSessions.length > 0) && (
              <button
                type="button"
                onClick={() => setConfirmClearOpen(true)}
                data-testid="dashboard-clear-history-btn"
                className="eco-btn inline-flex min-h-[38px] sm:min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--eco-danger-text)] hover:bg-[var(--eco-danger-hover)]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                {isBn ? "ইতিহাস মুছুন" : "Clear History"}
              </button>
            )}
          </div>
        </div>

        {/* Storage Integrity / Recovery Alert Banner */}
        {storageError && (
          <StructuredErrorCard
            error={storageError}
            language={language}
            testId="dashboard-storage-error"
            retryTestId="dashboard-storage-retry-btn"
            onRetry={onRetryStorage}
            onSecondaryAction={onResetCorruptedStorage}
            secondaryLabel={isBn ? "লোকাল ডেটা রিসেট করুন" : "Reset Local Storage"}
            className="mt-4"
          />
        )}

        {/* Always-Visible 4-Column KPI Strip */}
        <div
          data-tour="dashboard-kpis"
          data-tour-target="dashboard-kpi-grid"
          className="mt-5 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4"
        >
          <div className="eco-card-interactive group rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4 hover:border-[var(--eco-emerald-text)]/55">
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--eco-ink-muted)]">
              <span>{isBn ? "মোট শ্রেণিবিন্যাস" : "Total Classifications"}</span>
              <ScanLine className="eco-icon-hover h-4 w-4 text-[var(--eco-emerald-text)]" aria-hidden="true" />
            </div>
            <p
              className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[var(--eco-ink)] sm:text-3xl"
              data-testid="kpi-total-scans"
            >
              <AnimatedCounter value={totalScans} />
            </p>
            <p className="mt-1 text-xs text-[var(--eco-ink-muted)]">
              {isBn ? "সব নথিভুক্ত আইটেম" : "All recorded items"}
            </p>
          </div>

          <div className="eco-card-interactive group rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4 hover:border-[var(--eco-emerald-text)]/55">
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--eco-ink-muted)]">
              <span>{isBn ? "ইকোস্কোর" : "EcoScore"}</span>
              <Trophy className="eco-icon-hover h-4 w-4 text-[var(--eco-emerald-text)]" aria-hidden="true" />
            </div>
            <p
              className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[var(--eco-ink)] sm:text-3xl"
              data-testid="kpi-ecoscore"
            >
              <AnimatedCounter value={ecoData.score} />
            </p>
            <div className="mt-2">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--eco-sage)]">
                <motion.div
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: levelInfo.progressPercent / 100 }}
                  transition={{ duration: 0.55, ease: ECO_EASE }}
                  style={{ transformOrigin: "left" }}
                  className="h-full w-full rounded-full bg-[var(--eco-emerald-text)]"
                />
              </div>
              <p className="mt-1 flex items-center justify-between text-[11px] text-[var(--eco-ink-muted)]">
                <span className="font-semibold text-[var(--eco-ink)]">{levelInfo.title}</span>
                <span className="font-mono tabular-nums">
                  {levelInfo.nextTitle
                    ? isBn
                      ? `আরও ${levelInfo.pointsToNext} পয়েন্ট`
                      : `${levelInfo.pointsToNext} pts left`
                    : isBn
                      ? "সর্বোচ্চ স্তর"
                      : "Max tier"}
                </span>
              </p>
            </div>
          </div>

          <div className="eco-card-interactive group rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4 hover:border-[var(--eco-emerald-text)]/55">
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--eco-ink-muted)]">
              <span>{isBn ? "আজকের কার্যকলাপ" : "Today's Activity"}</span>
              <Calendar className="eco-icon-hover h-4 w-4 text-[var(--eco-emerald-text)]" aria-hidden="true" />
            </div>
            <p
              className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[var(--eco-ink)] sm:text-3xl"
              data-testid="kpi-today-scans"
            >
              <AnimatedCounter value={todayScans} />
            </p>
            <p className="mt-1 text-xs text-[var(--eco-ink-muted)]">
              {ecoData.lastDailyBonus === todayKey
                ? isBn
                  ? "দৈনিক স্ট্রিক বোনাস অর্জিত"
                  : "Daily streak bonus earned"
                : isBn
                  ? "+৫ বোনাসের জন্য আজ স্ক্যান করুন"
                  : "Scan today for +5 bonus"}
            </p>
          </div>

          <div className="eco-card-interactive group rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4 hover:border-[var(--eco-emerald-text)]/55">
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--eco-ink-muted)]">
              <span>{isBn ? "সর্টিং স্ট্রিক" : "Sorting Streak"}</span>
              <Flame className="eco-icon-hover h-4 w-4 text-[#F59E0B]" aria-hidden="true" />
            </div>
            <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[var(--eco-ink)] sm:text-3xl">
              <AnimatedCounter
                value={streakDays}
                suffix={isBn ? " দিন" : streakDays === 1 ? " day" : " days"}
              />
            </p>
            <p className="mt-1 text-xs text-[var(--eco-ink-muted)]">
              {isBn
                ? `${unlockedCount} / ${achievements.length}টি ব্যাজ আনলক`
                : `${unlockedCount} / ${achievements.length} badges unlocked`}
            </p>
          </div>
        </div>

        {/* Dashboard View Sub-Tabs (Compact SaaS Organization) */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <LayoutGroup id="dashboard-main-tabs">
            <div
              role="tablist"
              aria-label="Dashboard sections"
              className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] p-1"
            >
              {(
                [
                  {
                    id: "overview" as const,
                    label: tabLabelMap.overview,
                    Icon: BarChart3,
                  },
                  {
                    id: "achievements" as const,
                    label: `${tabLabelMap.achievements} (${unlockedCount}/${achievements.length})`,
                    Icon: Award,
                  },
                  {
                    id: "activity" as const,
                    label: `${tabLabelMap.activity} (${totalScans})`,
                    Icon: History,
                  },
                ] as const
              ).map(({ id, label, Icon }) => {
                const isSelected = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    data-testid={`dashboard-tab-${id}`}
                    onClick={() => setActiveTab(id)}
                    className={`relative inline-flex min-h-[38px] sm:min-h-[34px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                      isSelected
                        ? "text-[var(--eco-pill-text)]"
                        : "text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                    }`}
                  >
                    {isSelected && (
                      <motion.span
                        layoutId="dashboard-main-tab-pill"
                        transition={{ duration: 0.2, ease: ECO_EASE }}
                        className="absolute inset-0 rounded-lg bg-[var(--eco-pill-bg)] shadow-xs"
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

          {selectedCategory && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab("activity")}
                className="inline-flex min-h-[36px] sm:min-h-0 cursor-pointer items-center font-mono text-xs font-semibold text-[var(--eco-emerald-text)] hover:underline"
              >
                Inspect {filteredHistory.length} {selectedCategory} logs →
              </button>
              <button
                type="button"
                onClick={() => setSelectedCategory(null)}
                className="eco-btn inline-flex min-h-[36px] sm:min-h-0 cursor-pointer items-center gap-1 rounded-md border border-[var(--eco-emerald-text)]/35 bg-[var(--eco-sage)] px-2.5 py-1 font-mono text-xs font-semibold text-[var(--eco-emerald-text)] hover:border-[var(--eco-emerald-text)]"
              >
                <span>{selectedCategory}</span>
                <span aria-hidden="true">×</span>
              </button>
            </div>
          )}
        </div>

        {/* Active Dashboard Tab Content */}
        <AnimatePresence mode="wait">
          {activeTab === "overview" && (
            <motion.div
              key="tab-overview"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: ECO_EASE }}
              className="mt-4 space-y-4"
            >
              {totalScans === 0 && (
                <div
                  data-testid="dashboard-empty-guide"
                  className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-dashed border-[var(--eco-emerald-text)]/45 bg-[var(--eco-sage)]/55 p-4 sm:p-5"
                >
                  <div className="max-w-2xl">
                    <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      {isBn ? "আপনার ড্যাশবোর্ড প্রস্তুত" : "Ready for your first scan"}
                    </p>
                    <h2 className="mt-1 font-sans text-sm font-semibold text-[var(--eco-ink)] sm:text-base">
                      {isBn
                        ? "স্ক্যানার ব্যবহার করার সাথে সাথে আপনার বিশ্লেষণ এখানে প্রদর্শিত হবে।"
                        : "Your analytics will appear here as you use the scanner."}
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--eco-ink-muted)]">
                      {isBn
                        ? "প্রতিটি সঠিক শনাক্তকরণে +১০ ইকোপয়েন্ট এবং দৈনিক +৫ স্ট্রিক বোনাস যুক্ত হয়—সব তথ্য কেবল আপনার ব্রাউজারেই সংরক্ষিত থাকে।"
                        : "Each confident classification earns +10 EcoPoints (plus +5 daily streak bonus) and updates your category share, 7-day activity bars, and badges locally."}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={onStartScan}
                    data-testid="dashboard-empty-start-scan-btn"
                    className="eco-btn inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-2 rounded-lg bg-[var(--eco-emerald)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
                  >
                    <ScanLine className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{isBn ? "প্রথম স্ক্যান শুরু করুন" : "Run First Scan"}</span>
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <div className="flex flex-col rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5 lg:col-span-7">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="font-sans text-base font-semibold text-[var(--eco-ink)]">
                        {isBn ? "বর্জ্য শ্রেণি বিভাজন" : "Waste Category Distribution"}
                      </h2>
                      <p className="mt-0.5 text-xs text-[var(--eco-ink-muted)]">
                        {isBn
                          ? "অনুপাত দেখতে বা লগ ফিল্টার করতে যেকোনো অংশে ক্লিক করুন।"
                          : "Hover or select any segment to inspect share and filter your log."}
                      </p>
                    </div>
                  </div>

                  <DoughnutChart
                    language={language}
                    total={distribution.total}
                    items={distribution.items}
                    selectedCategory={selectedCategory}
                    onSelectCategory={setSelectedCategory}
                    onStartScan={onStartScan}
                  />
                </div>

                <div
                  className="flex flex-col rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5 lg:col-span-5"
                  data-testid="weekly-activity-card"
                >
                  <div className="mb-4">
                    <h2 className="font-sans text-base font-semibold text-[var(--eco-ink)]">
                      {isBn ? "৭-দিনের সর্টিং কার্যকলাপ" : "7-Day Sorting Activity"}
                    </h2>
                    <p className="mt-0.5 text-xs text-[var(--eco-ink-muted)]">
                      {isBn
                        ? "এই ডিভাইসে নথিভুক্ত দৈনিক শ্রেণিবিন্যাস সংখ্যা।"
                        : "Daily classification counts recorded on this device."}
                    </p>
                  </div>

                  <WeeklyActivityChart language={language} points={weeklyPoints} />
                </div>
              </div>

              {/* Compact Latest Scans Strip */}
              {ecoData.history.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] px-4 py-3">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                    <span className="font-semibold text-[var(--eco-ink)]">
                      {isBn ? "সর্বশেষ রেকর্ড:" : "Latest logged:"}
                    </span>
                    {ecoData.history.slice(0, 3).map((item) => (
                      <span key={item.id} className="inline-flex items-center gap-1.5 text-[var(--eco-ink-muted)]">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: MATERIAL_DATABASE[item.category].color }}
                          aria-hidden="true"
                        />
                        <span className="font-medium text-[var(--eco-ink)]">{item.itemName}</span>
                        <span className="font-mono text-[11px] tabular-nums text-[var(--eco-emerald-text)]">
                          +{item.pointsEarned}
                        </span>
                      </span>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab("activity")}
                    className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-[var(--eco-emerald-text)] hover:underline"
                  >
                    <span>
                      {isBn ? "সম্পূর্ণ লগ ও সেশন দেখুন" : "Open full log & sessions"}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
            </motion.div>
          )}

          {activeTab === "achievements" && (
            <motion.div
              key="tab-achievements"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: ECO_EASE }}
              className="mt-4 rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--eco-border-subtle)] pb-4">
                <div>
                  <h2 className="font-sans text-base font-semibold text-[var(--eco-ink)]">
                    {isBn ? "সাসটেইনেবিলিটি অর্জন" : "Sustainability Achievements"}
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--eco-ink-muted)]">
                    {isBn
                      ? `যাচাইকৃত স্ক্যান থেকে ${unlockedCount}/${achievements.length}টি আনলক হয়েছে।`
                      : `${unlockedCount} of ${achievements.length} unlocked based on your verified scans.`}
                  </p>
                </div>

                <LayoutGroup id="dashboard-achievement-tabs">
                  <div
                    className="inline-flex items-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-sage)] p-1"
                    role="group"
                    aria-label={isBn ? "অর্জন ফিল্টার" : "Filter achievements"}
                  >
                    {(
                      [
                        { id: "all", label: isBn ? "সব" : "All" },
                        {
                          id: "unlocked",
                          label: isBn ? `আনলক (${unlockedCount})` : `Unlocked (${unlockedCount})`,
                        },
                        {
                          id: "locked",
                          label: isBn
                            ? `চলমান (${achievements.length - unlockedCount})`
                            : `In Progress (${achievements.length - unlockedCount})`,
                        },
                      ] as const
                    ).map((tab) => {
                      const isActive = achievementFilter === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setAchievementFilter(tab.id)}
                          aria-pressed={isActive}
                          className={`relative inline-flex min-h-[38px] sm:min-h-0 cursor-pointer items-center whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                            isActive
                              ? "text-[var(--eco-pill-text)]"
                              : "text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                          }`}
                        >
                          {isActive && (
                            <motion.span
                              layoutId="dashboard-achievement-pill"
                              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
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
              </div>

              {unlockedCount === 0 && (
                <div
                  data-testid="dashboard-starter-badges-hint"
                  className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-[var(--eco-border-strong)] bg-[var(--eco-surface-alt)] px-4 py-3 text-xs"
                >
                  <p className="text-[var(--eco-ink-muted)]">
                    <strong className="text-[var(--eco-ink)]">
                      {isBn ? "এখনো কোনো ব্যাজ আনলক হয়নি:" : "No badges unlocked yet:"}
                    </strong>{" "}
                    {isBn
                      ? "প্রথম ব্যাজ পেতে এআই স্ক্যানারে একটি স্ক্যান সম্পন্ন করুন।"
                      : "Complete 1 scan in AI Scanner to unlock First Step and start earning milestones."}
                  </p>
                  <button
                    type="button"
                    onClick={onStartScan}
                    className="eco-btn inline-flex min-h-[38px] sm:min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
                  >
                    <ScanLine className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{isBn ? "প্রথম স্ক্যান শুরু করুন" : "Start First Scan"}</span>
                  </button>
                </div>
              )}

              {visibleAchievements.length === 0 ? (
                <p className="py-10 text-center text-sm text-[var(--eco-ink-muted)]">
                  {isBn
                    ? "এই ফিল্টারে এখনো কোনো অর্জন নেই। মাইলফলক আনলক করতে স্ক্যান চালিয়ে যান।"
                    : "No achievements in this filter yet. Keep scanning items to unlock milestones."}
                </p>
              ) : (
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {visibleAchievements.map((badge, idx) => (
                    <motion.div
                      key={badge.id}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{
                        duration: 0.24,
                        delay: computeStaggerDelay(idx, 0.01, 0.025, 0.18),
                        ease: ECO_EASE,
                      }}
                      className={`eco-card-interactive group flex flex-col justify-between rounded-xl border p-4 ${
                        badge.unlocked
                          ? "border-[var(--eco-emerald-text)]/45 bg-[var(--eco-sage)] hover:border-[var(--eco-emerald-text)]"
                          : "border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] hover:border-[var(--eco-border-strong)]"
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between">
                          <span
                            className={`eco-icon-hover flex h-8 w-8 items-center justify-center rounded-lg ${
                              badge.unlocked
                                ? "bg-[var(--eco-emerald)] text-white"
                                : "bg-[var(--eco-sage-strong)] text-[var(--eco-ink-muted)]"
                            }`}
                          >
                            {badge.unlocked ? (
                              <Award className="h-4 w-4" aria-hidden="true" />
                            ) : (
                              <Lock className="h-4 w-4" aria-hidden="true" />
                            )}
                          </span>
                          <span className="font-mono text-[11px] font-medium text-[var(--eco-ink-muted)]">
                            {badge.categoryTag}
                          </span>
                        </div>

                        <h3 className="mt-2.5 text-sm font-semibold text-[var(--eco-ink)]">
                          {badge.title}
                        </h3>
                        <p className="mt-1 text-xs leading-relaxed text-[var(--eco-ink-muted)]">
                          {badge.description}
                        </p>
                      </div>

                      <div className="mt-3.5">
                        <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                          <span
                            className={
                              badge.unlocked
                                ? "font-semibold text-[var(--eco-emerald-text)]"
                                : "text-[var(--eco-ink-muted)]"
                            }
                          >
                            {badge.unlocked ? "Unlocked" : "In progress"}
                          </span>
                          <span className="font-medium text-[var(--eco-ink)]">
                            {badge.progress}/{badge.target}
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--eco-chart-track)]">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${badge.progressPercent}%`,
                              backgroundColor: badge.unlocked
                                ? "var(--eco-emerald-text)"
                                : "var(--eco-ink-subtle)",
                            }}
                          />
                        </div>
                      </div>
                    </motion.div>
                  ))}
                </div>
              )}
            </motion.div>
          )}

          {activeTab === "activity" && (
            <motion.div
              key="tab-activity"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: ECO_EASE }}
              className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-12"
            >
              {/* Saved Detection Sessions */}
              <div
                className="rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5 lg:col-span-5"
                data-testid="dashboard-saved-sessions"
              >
                <div className="flex items-center gap-2 border-b border-[var(--eco-border-subtle)] pb-3.5">
                  <History className="h-4 w-4 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                  <div>
                    <h2 className="font-sans text-sm font-semibold text-[var(--eco-ink)]">
                      {isBn
                        ? `সংরক্ষিত ডিটেকশন সেশন (${savedSessions.length})`
                        : `Saved Detection Sessions (${savedSessions.length})`}
                    </h2>
                    <p className="text-xs text-[var(--eco-ink-muted)]">
                      {isBn
                        ? "এআই স্ক্যানারে পূর্ববর্তী স্ক্যান সরাসরি পুনরায় খুলুন।"
                        : "Reopen a past scan directly inside AI Scanner."}
                    </p>
                  </div>
                </div>

                {savedSessions.length === 0 ? (
                  <div
                    data-testid="dashboard-saved-sessions-empty"
                    className="mt-3.5 flex flex-col items-center rounded-xl border border-dashed border-[var(--eco-border-strong)] bg-[var(--eco-surface-alt)] px-4 py-8 text-center"
                  >
                    <span className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-emerald-text)]">
                      <History className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <p className="text-xs font-semibold text-[var(--eco-ink)]">
                      {isBn
                        ? "এখনো কোনো সংরক্ষিত স্ক্যান নেই। বর্জ্য শনাক্তকরণ শুরু করতে একটি ছবি আপলোড করুন।"
                        : "No saved scans yet. Upload an image to start identifying waste."}
                    </p>
                    <p className="mt-1 max-w-xs text-[11px] text-[var(--eco-ink-muted)]">
                      {isBn
                        ? "এআই স্ক্যানারে একটি ছবি বিশ্লেষণ করলে বা সংরক্ষণ করলে থাম্বনেইল ও বাউন্ডিং বক্স এখানে দেখা যাবে।"
                        : "Analyse and save an image in AI Scanner to keep thumbnails and bounding boxes here."}
                    </p>
                    <button
                      type="button"
                      onClick={onStartScan}
                      className="eco-btn mt-3 inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
                    >
                      <ScanLine className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{isBn ? "প্রথম স্ক্যান শুরু করুন" : "Run First Scan"}</span>
                    </button>
                  </div>
                ) : (
                  <div className="mt-3.5 space-y-2.5 lg:max-h-[420px] lg:overflow-y-auto lg:pr-1">
                    {savedSessions.map((session) => (
                      <div
                        key={session.id}
                        className="eco-card-interactive group flex items-center justify-between gap-3 rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-2.5 hover:border-[var(--eco-emerald-text)]"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="h-11 w-13 shrink-0 overflow-hidden rounded-lg border border-[var(--eco-border)] bg-[var(--eco-focus-card)]">
                            {session.imageThumbnailDataUrl ? (
                              <img
                                src={session.imageThumbnailDataUrl}
                                alt=""
                                className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-[#9DB5A8]">
                                <ScanLine className="h-4 w-4" aria-hidden="true" />
                              </div>
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-[var(--eco-ink)]">
                              {session.imageLabel}
                            </p>
                            <p className="mt-0.5 flex items-center gap-1 text-[11px] text-[var(--eco-ink-muted)]">
                              <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span className="truncate">{session.scannedAtLabel}</span>
                            </p>
                            <p className="mt-0.5 truncate font-mono text-[10px] font-semibold text-[var(--eco-emerald-text)]">
                              {session.totalObjects}{" "}
                              {session.totalObjects === 1 ? "object" : "objects"}
                              {session.objects.length > 0
                                ? ` · ${session.objects
                                    .slice(0, 2)
                                    .map((o) => o.displayLabel)
                                    .join(", ")}`
                                : ""}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {onOpenSavedSession && (
                            <button
                              type="button"
                              onClick={() => onOpenSavedSession(session)}
                              data-testid={`dashboard-open-session-${session.id}`}
                              className="eco-btn group/open inline-flex min-h-[38px] sm:min-h-[32px] shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3 sm:px-2.5 py-1 text-[11px] font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
                            >
                              <span>Open</span>
                              <ArrowUpRight className="h-3 w-3 transition-transform duration-150 group-hover/open:translate-x-0.5 group-hover/open:-translate-y-0.5" aria-hidden="true" />
                            </button>
                          )}
                          {onDeleteSavedSession && (
                            <button
                              type="button"
                              onClick={() => onDeleteSavedSession(session.id)}
                              aria-label={`Delete saved scan ${session.imageLabel}`}
                              data-testid={`dashboard-delete-session-${session.id}`}
                              className="inline-flex h-10 w-10 sm:h-[32px] sm:w-[32px] shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--eco-ink-muted)] hover:bg-[var(--eco-danger-bg)] hover:text-[var(--eco-danger-text)]"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recent Activity Log */}
              <div className="rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5 lg:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--eco-border-subtle)] pb-3.5">
                  <div>
                    <h2 className="font-sans text-sm font-semibold text-[var(--eco-ink)]">
                      {isBn ? "সাম্প্রতিক কার্যকলাপ" : "Recent Activity"}
                      {selectedCategory
                        ? ` · ${isBn ? MATERIAL_DATABASE[selectedCategory].nameBn : selectedCategory}`
                        : ""}
                    </h2>
                    <p className="text-xs text-[var(--eco-ink-muted)]">
                      {isBn
                        ? "আপনার সর্বশেষ নথিভুক্ত বর্জ্য শনাক্তকরণ।"
                        : "Your latest logged waste identifications."}
                    </p>
                  </div>

                  {selectedCategory && (
                    <button
                      type="button"
                      onClick={() => setSelectedCategory(null)}
                      className="inline-flex min-h-[36px] sm:min-h-0 cursor-pointer items-center text-xs font-semibold text-[var(--eco-emerald-text)] hover:underline"
                    >
                      {isBn ? "ফিল্টার মুছুন" : "Clear filter"}
                    </button>
                  )}
                </div>

                {filteredHistory.length === 0 ? (
                  <div
                    data-testid="dashboard-activity-empty"
                    className="mt-3.5 flex flex-col items-center rounded-xl border border-dashed border-[var(--eco-border-strong)] bg-[var(--eco-surface-alt)] px-4 py-8 text-center"
                  >
                    <span className="mb-2.5 flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-emerald-text)]">
                      <ScanLine className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <p className="text-xs font-semibold text-[var(--eco-ink)]">
                      {selectedCategory
                        ? isBn
                          ? `${MATERIAL_DATABASE[selectedCategory].nameBn} ক্যাটাগরির কোনো রেকর্ড নেই`
                          : `No ${selectedCategory} scans recorded yet`
                        : isBn
                          ? "স্ক্যানার ব্যবহার করার সাথে সাথে আপনার বিশ্লেষণ এখানে প্রদর্শিত হবে।"
                          : "Your analytics will appear here as you use the scanner."}
                    </p>
                    <p className="mt-1 max-w-sm text-[11px] text-[var(--eco-ink-muted)]">
                      {selectedCategory
                        ? isBn
                          ? "অন্যান্য ক্যাটাগরি দেখতে ফিল্টারটি মুছে ফেলুন অথবা নতুন স্ক্যান করুন।"
                          : "Clear the active category filter to inspect all records or run a new scan."
                        : isBn
                          ? "আপনার ইকো-রেকর্ড তৈরি করতে এআই স্ক্যানার খুলুন।"
                          : "Open AI Scanner to classify items and start building your record."}
                    </p>
                    {selectedCategory ? (
                      <button
                        type="button"
                        onClick={() => setSelectedCategory(null)}
                        className="eco-btn mt-3 inline-flex min-h-[36px] cursor-pointer items-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3.5 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)]"
                      >
                        {isBn ? "ফিল্টার মুছুন" : "Clear filter"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={onStartScan}
                        className="eco-btn mt-3 inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
                      >
                        <ScanLine className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{isBn ? "এআই স্ক্যানার খুলুন" : "Open AI Scanner"}</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="mt-2 divide-y divide-[var(--eco-border-subtle)] lg:max-h-[420px] lg:overflow-y-auto lg:pr-1">
                    {filteredHistory.map((item) => {
                      const guide = MATERIAL_DATABASE[item.category];
                      return (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <span
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#06110C]"
                              style={{ backgroundColor: guide.color }}
                            >
                              <CategoryIcon category={item.category} className="h-4 w-4" />
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-[13.5px] font-semibold text-[var(--eco-ink)]">
                                {item.itemName}
                              </p>
                              <p className="text-xs text-[var(--eco-ink-muted)]">
                                {guide.name}
                                <span className="mx-1.5" aria-hidden="true">·</span>
                                {item.date || item.day}
                                {item.uncertain && (
                                  <>
                                    <span className="mx-1.5" aria-hidden="true">·</span>
                                    <span className="font-semibold text-[var(--eco-warn-accent)]">Low confidence</span>
                                  </>
                                )}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-3.5 font-mono text-xs tabular-nums">
                            <span className="text-[var(--eco-ink-muted)]">
                              {Math.round(item.confidence * 100)}%
                            </span>
                            {item.pointsEarned > 0 && (
                              <span className="font-semibold text-[var(--eco-emerald-text)]">
                                +{item.pointsEarned} pts
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Accessible In-App Clear History Confirmation Modal */}
      <AnimatePresence>
        {confirmClearOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#040E0A]/65 p-4 backdrop-blur-[3px]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="clear-history-title"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 8 }}
              transition={ECO_SPRING}
              className="w-full max-w-md rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-6 shadow-2xl"
            >
              <div className="flex items-center gap-3 text-[var(--eco-danger-icon)]">
                <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
                <h3 id="clear-history-title" className="text-base font-semibold text-[var(--eco-ink)]">
                  {isBn
                    ? "সমস্ত স্থানীয় EVO অগ্রগতি মুছে ফেলবেন?"
                    : "Clear all local EVO progress?"}
                </h3>
              </div>
              <p className="mt-2.5 text-sm leading-relaxed text-[var(--eco-ink-muted)]">
                {isBn
                  ? "এটি আপনার ব্রাউজার থেকে সমস্ত স্ক্যান ইতিহাস, ইকোস্কোর, স্ট্রিক এবং আনলক করা ব্যাজ স্থায়ীভাবে মুছে ফেলবে।"
                  : "This permanently removes your classification history, EcoScore, streak, and unlocked achievements from this browser."}
              </p>
              <div className="mt-6 flex items-center justify-end gap-3">
                <button
                  type="button"
                  disabled={isClearing}
                  onClick={() => setConfirmClearOpen(false)}
                  className="eco-btn min-h-[40px] cursor-pointer rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-4 py-2 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] disabled:opacity-55"
                >
                  {isBn ? "বাতিল" : "Cancel"}
                </button>
                <button
                  type="button"
                  disabled={isClearing}
                  data-testid="confirm-clear-history-btn"
                  onClick={() => {
                    if (isClearing) return;
                    setIsClearing(true);
                    try {
                      onClearHistory();
                      setSelectedCategory(null);
                      setConfirmClearOpen(false);
                    } finally {
                      setIsClearing(false);
                    }
                  }}
                  className="eco-btn inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#DC2626] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-65"
                >
                  {isClearing && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  )}
                  <span>
                    {isClearing
                      ? isBn
                        ? "মুছে ফেলা হচ্ছে…"
                        : "Clearing…"
                      : isBn
                        ? "সব রেকর্ড মুছুন"
                        : "Clear All Records"}
                  </span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
