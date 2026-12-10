import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  Compass,
  Globe2,
  HelpCircle,
  Leaf,
  MapPin,
  Recycle,
  ScanLine,
  Sparkles,
  Waves,
} from "lucide-react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import {
  FAQ_ITEMS,
  HOW_IT_WORKS_STEPS,
  TRANSLATIONS,
  UN_SDG_GOALS,
} from "../data/wasteDatabase";
import type { Language } from "../types/eco";
import { ECO_EASE } from "../utils/motionPresets";
import { BreadcrumbBar } from "./BreadcrumbBar";

export type MissionTab = "mission" | "faq";

interface MissionAndFaqSectionProps {
  language: Language;
  totalScans?: number;
  distinctCategoriesCount?: number;
  ecoScore?: number;
  externalTabRequest?: { id: number; tab: MissionTab } | null;
  onStartScan?: () => void;
  onOpenCentres?: () => void;
  onNavigateImpact?: () => void;
  onTabChange?: (tabLabel: string) => void;
}

const SDG_ICONS = [Globe2, Recycle, Leaf, Waves];

export function MissionAndFaqSection({
  language,
  totalScans = 0,
  distinctCategoriesCount = 0,
  ecoScore = 0,
  externalTabRequest,
  onStartScan,
  onOpenCentres,
  onNavigateImpact,
  onTabChange,
}: MissionAndFaqSectionProps) {
  const t = TRANSLATIONS[language];
  const isBn = language === "bn";
  const [activeTab, setActiveTab] = useState<MissionTab>("mission");
  const [openFaqId, setOpenFaqId] = useState<string | null>(FAQ_ITEMS[0].id);
  const lastTabReqIdRef = useRef<number>(0);

  useEffect(() => {
    if (!externalTabRequest || externalTabRequest.id === lastTabReqIdRef.current) {
      return;
    }
    lastTabReqIdRef.current = externalTabRequest.id;
    setActiveTab(externalTabRequest.tab);
    onTabChange?.(
      externalTabRequest.tab === "mission" ? "Workflow & UN SDGs" : "FAQ"
    );
  }, [externalTabRequest, onTabChange]);

  const starterMissions = [
    {
      id: "first-scan",
      title: isBn ? "প্রথম মাল্টি-অবজেক্ট স্ক্যান সম্পন্ন করুন" : "Complete your first AI waste scan",
      desc: isBn
        ? "এআই স্ক্যানারে একটি ছবি বা নমুনা দৃশ্য বিশ্লেষণ করুন।"
        : "Upload a photo or run a studio sample inside AI Scanner.",
      progress: Math.min(1, totalScans),
      target: 1,
    },
    {
      id: "three-streams",
      title: isBn ? "৩টি ভিন্ন উপাদান শ্রেণি শনাক্ত করুন" : "Sort across 3 distinct material streams",
      desc: isBn
        ? "প্লাস্টিক, কার্ডবোর্ড, ধাতু বা জৈব বর্জ্যের মতো শ্রেণি আলাদা করুন।"
        : "Scan items spanning multiple categories like Plastic, Metal, Paper, or Organic.",
      progress: Math.min(3, distinctCategoriesCount),
      target: 3,
    },
    {
      id: "fifty-points",
      title: isBn ? "৫০ ইকোপয়েন্ট অর্জন করুন" : "Reach 50 EcoPoints",
      desc: isBn
        ? "সঠিক শনাক্তকরণ ও দৈনিক বোনাসের মাধ্যমে পয়েন্ট গড়ুন।"
        : "Earn +10 EcoPoints per confident item plus +5 daily streak bonus.",
      progress: Math.min(50, ecoScore),
      target: 50,
    },
  ];
  const completedMissionsCount = starterMissions.filter(
    (m) => m.progress >= m.target
  ).length;

  const handleTabSelect = (tab: MissionTab) => {
    setActiveTab(tab);
    onTabChange?.(
      tab === "mission"
        ? isBn
          ? "কর্মপ্রবাহ ও জাতিসংঘ SDG"
          : "Workflow & UN SDGs"
        : isBn
          ? "সাধারণ প্রশ্ন"
          : "FAQ"
    );
  };

  return (
    <section
      id="mission"
      data-testid="view-mission"
      className="scroll-mt-16 bg-[var(--eco-canvas)] py-6 sm:py-8 lg:scroll-mt-0"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <BreadcrumbBar
          testId="mission-breadcrumb"
          className="mb-3"
          segments={[
            ...(onNavigateImpact
              ? [{ id: "impact", label: t.sidebarGroupRecovery, onClick: onNavigateImpact }]
              : []),
            {
              id: "mission",
              label: t.navMission,
              onClick: activeTab === "faq" ? () => handleTabSelect("mission") : undefined,
            },
            {
              id: `mission-${activeTab}`,
              label:
                activeTab === "mission"
                  ? isBn
                    ? "কর্মপ্রবাহ ও জাতিসংঘ SDG"
                    : "Workflow & UN SDGs"
                  : isBn
                    ? "সাধারণ প্রশ্ন"
                    : "FAQ",
              isCurrent: true,
            },
          ]}
        />

        {/* Compact Header + Segmented View Switcher */}
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
          <div className="max-w-2xl">
            <p className="font-mono text-xs font-semibold text-[var(--eco-emerald-text)]">
              {t.missionKicker}
            </p>
            <h1 className="mt-1 font-display text-2xl font-medium tracking-tight text-[var(--eco-ink-deep)] sm:text-3xl">
              {t.missionTitle}
            </h1>
            <p className="mt-1 text-sm text-[var(--eco-ink-muted)]">{t.missionSubtitle}</p>
          </div>

          <LayoutGroup id="mission-tabs">
            <div
              role="tablist"
              data-tour="mission-tabs"
              data-tour-target="mission-tabs-bar"
              aria-label={isBn ? "মিশন ও সাধারণ প্রশ্ন বিভাগ" : "Mission and FAQ views"}
              className="inline-flex w-fit items-center gap-1 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] p-1"
            >
              {(
                [
                  {
                    id: "mission" as const,
                    label: isBn ? "কর্মপ্রবাহ ও জাতিসংঘ SDG" : "Workflow & UN SDGs",
                    Icon: Compass,
                  },
                  {
                    id: "faq" as const,
                    label: isBn ? `সাধারণ প্রশ্ন (${FAQ_ITEMS.length})` : `FAQ (${FAQ_ITEMS.length})`,
                    Icon: HelpCircle,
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
                    data-testid={`mission-tab-${id}`}
                    onClick={() => handleTabSelect(id)}
                    className={`relative inline-flex min-h-[38px] sm:min-h-[34px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                      isSelected
                        ? "text-[var(--eco-pill-text)]"
                        : "text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                    }`}
                  >
                    {isSelected && (
                      <motion.span
                        layoutId="mission-tab-pill"
                        transition={{ duration: 0.18, ease: ECO_EASE }}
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
        </div>

        <AnimatePresence mode="wait">
          {activeTab === "mission" ? (
            <motion.div
              key="mission-overview"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: ECO_EASE }}
              className="mt-5 space-y-6"
            >
              {/* Starter Sustainability Missions (Genuine Local Progress) */}
              <div
                data-testid="starter-missions-card"
                className="rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--eco-border-subtle)] pb-3.5">
                  <div>
                    <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      {isBn ? "শুরু করার মিশনসমূহ" : "Starter Sustainability Missions"}
                    </p>
                    <h2 className="mt-0.5 font-sans text-base font-semibold text-[var(--eco-ink)]">
                      {completedMissionsCount === 0
                        ? isBn
                          ? "এখনো কোনো মিশন সম্পন্ন হয়নি — প্রথম স্ক্যান দিয়ে শুরু করুন"
                          : "No missions completed yet — complete your first scan to begin"
                        : isBn
                          ? `${completedMissionsCount} / ${starterMissions.length}টি মিশন সম্পন্ন`
                          : `${completedMissionsCount} of ${starterMissions.length} starter missions completed`}
                    </h2>
                  </div>

                  {onStartScan && (
                    <button
                      type="button"
                      onClick={onStartScan}
                      data-testid="missions-start-scan-btn"
                      className="eco-btn inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
                    >
                      <ScanLine className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {completedMissionsCount === 0
                          ? isBn
                            ? "প্রথম মিশন শুরু করুন"
                            : "Start First Mission"
                          : isBn
                            ? "স্ক্যানারে যান"
                            : "Open AI Scanner"}
                      </span>
                    </button>
                  )}
                </div>

                {totalScans === 0 && (
                  <p
                    data-testid="missions-empty-state"
                    className="mt-3 rounded-lg border border-dashed border-[var(--eco-border-strong)] bg-[var(--eco-surface-alt)] px-3.5 py-2.5 text-xs text-[var(--eco-ink-muted)]"
                  >
                    {isBn
                      ? "উপলব্ধ সাসটেইনেবিলিটি মিশনগুলো দেখুন এবং আপনার অগ্রগতি শুরু করুন। প্রতিটি প্রকৃত স্ক্যান থেকে অগ্রগতি স্বয়ংক্রিয়ভাবে হিসাব হয়।"
                      : "Explore available sustainability missions and start your progress. Milestones update automatically from verified scans stored in this browser."}
                  </p>
                )}

                <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
                  {starterMissions.map((mission) => {
                    const done = mission.progress >= mission.target;
                    const pct = Math.round((mission.progress / mission.target) * 100);
                    return (
                      <div
                        key={mission.id}
                        className={`rounded-xl border p-3.5 ${
                          done
                            ? "border-[var(--eco-emerald-text)]/50 bg-[var(--eco-sage)]/75"
                            : "border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                            {done && <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />}
                            <span>{done ? (isBn ? "সম্পন্ন" : "Completed") : `${mission.progress}/${mission.target}`}</span>
                          </span>
                          <span className="font-mono text-[11px] tabular-nums text-[var(--eco-ink-muted)]">
                            {pct}%
                          </span>
                        </div>
                        <h3 className="mt-1.5 text-xs font-semibold text-[var(--eco-ink)] sm:text-[13px]">
                          {mission.title}
                        </h3>
                        <p className="mt-1 text-xs leading-relaxed text-[var(--eco-ink-muted)]">
                          {mission.desc}
                        </p>
                        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[var(--eco-chart-track)]">
                          <div
                            className="h-full rounded-full bg-[var(--eco-emerald)] transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* How EcoSort Works — 3-Step Process */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {HOW_IT_WORKS_STEPS.map((item) => (
                  <div
                    key={item.step}
                    className="eco-card-interactive flex flex-col justify-between rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5 hover:border-[var(--eco-emerald-text)]"
                  >
                    <div>
                      <span className="font-mono text-xs font-semibold text-[var(--eco-emerald-text)]">
                        {isBn ? `ধাপ ${item.step}` : `Step ${item.step}`}
                      </span>
                      <h2 className="mt-2 font-sans text-base font-semibold text-[var(--eco-ink)]">
                        {item.title}
                      </h2>
                      <p className="mt-1.5 text-xs leading-relaxed text-[var(--eco-ink-muted)] sm:text-[13.5px]">
                        {item.description}
                      </p>
                    </div>
                    <p className="mt-4 border-t border-[var(--eco-border-subtle)] pt-3 text-xs font-semibold text-[var(--eco-ink)]">
                      {isBn ? "ফলাফল: " : "Outcome: "}
                      <span className="font-normal text-[var(--eco-ink-muted)]">
                        {item.outcome}
                      </span>
                    </p>
                  </div>
                ))}
              </div>

              {/* UN Sustainable Development Goals Alignment */}
              <div>
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h2 className="font-display text-xl font-medium text-[var(--eco-ink-deep)]">
                      {isBn
                        ? "জাতিসংঘের টেকসই উন্নয়ন লক্ষ্যের (UN SDGs) সাথে সামঞ্জস্যপূর্ণ"
                        : "Aligned with UN Sustainable Development Goals"}
                    </h2>
                    <p className="mt-0.5 text-xs text-[var(--eco-ink-muted)] sm:text-sm">
                      {isBn
                        ? "দৈনন্দিন বর্জ্য পৃথকীকরণ চারটি প্রধান বৈশ্বিক টেকসই লক্ষ্যকে সহায়তা করে।"
                        : "Practical household waste segregation supports four core global sustainability targets."}
                    </p>
                  </div>
                  <p className="text-xs font-medium text-[var(--eco-ink-muted)]">
                    {isBn
                      ? "জাতিসংঘ ২০৩০ এজেন্ডা রেফারেন্স"
                      : "United Nations 2030 Agenda Reference"}
                  </p>
                </div>

                <div className="mt-3.5 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                  {UN_SDG_GOALS.map((goal, idx) => {
                    const Icon = SDG_ICONS[idx % SDG_ICONS.length];
                    return (
                      <article
                        key={goal.number}
                        className="group eco-card-interactive rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4 hover:border-[var(--eco-emerald-text)]"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-xs font-semibold text-[var(--eco-emerald-text)]">
                            {goal.number}
                          </span>
                          <Icon
                            className="eco-icon-hover h-4 w-4 text-[var(--eco-ink-muted)] group-hover:text-[var(--eco-emerald-text)]"
                            aria-hidden="true"
                          />
                        </div>
                        <h3 className="mt-2.5 text-sm font-semibold text-[var(--eco-ink)]">
                          {goal.title}
                        </h3>
                        <p className="mt-0.5 text-[11px] font-medium text-[var(--eco-ink-muted)]">
                          {goal.focus}
                        </p>
                        <p className="mt-2 text-xs leading-relaxed text-[var(--eco-ink-muted)]">
                          {goal.detail}
                        </p>
                      </article>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key="mission-faq"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: ECO_EASE }}
              className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12"
            >
              <div className="flex flex-col justify-between rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5 lg:col-span-4">
                <div>
                  <h2 className="font-display text-xl font-medium text-[var(--eco-ink-deep)]">
                    {isBn ? "সচরাচর জিজ্ঞাসিত প্রশ্ন" : "Frequently asked questions"}
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--eco-ink-muted)]">
                    {isBn
                      ? "এআই আত্মবিশ্বাসের সীমা, স্থানীয় রিসাইক্লিং নিয়ম, ঝুঁকিপূর্ণ বর্জ্য এবং ব্রাউজার-ভিত্তিক গোপনীয়তা সম্পর্কে স্পষ্ট উত্তর।"
                      : "Honest answers on AI confidence thresholds, local municipal variations, hazardous disposal, and browser-only data privacy."}
                  </p>
                </div>

                {(onStartScan || onOpenCentres) && (
                  <div className="mt-5 flex flex-wrap gap-2.5 border-t border-[var(--eco-border-subtle)] pt-4">
                    {onStartScan && (
                      <button
                        type="button"
                        onClick={onStartScan}
                        className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
                      >
                        <ScanLine className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{isBn ? "এআই স্ক্যানার খুলুন" : "Open AI Scanner"}</span>
                      </button>
                    )}
                    {onOpenCentres && (
                      <button
                        type="button"
                        onClick={onOpenCentres}
                        className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3.5 py-2 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
                      >
                        <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{isBn ? "কেন্দ্র খুঁজুন" : "Find Centres"}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="divide-y divide-[var(--eco-border-subtle)] overflow-hidden rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] lg:col-span-8">
                {FAQ_ITEMS.map((faq) => {
                  const isOpen = openFaqId === faq.id;
                  return (
                    <div
                      key={faq.id}
                      className={`px-5 py-1 transition-colors duration-150 ${
                        isOpen ? "bg-[var(--eco-sage)]/35" : ""
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setOpenFaqId(isOpen ? null : faq.id)}
                        aria-expanded={isOpen}
                        aria-controls={`faq-answer-${faq.id}`}
                        className="flex min-h-[50px] w-full cursor-pointer items-center justify-between gap-4 py-2.5 text-left text-sm font-semibold text-[var(--eco-ink)] transition-colors hover:text-[var(--eco-emerald-text)]"
                      >
                        <span className={isOpen ? "text-[var(--eco-emerald-text)]" : ""}>
                          {faq.question}
                        </span>
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 text-[var(--eco-ink-muted)] transition-transform duration-200 ${
                            isOpen ? "rotate-180 text-[var(--eco-emerald-text)]" : ""
                          }`}
                          aria-hidden="true"
                        />
                      </button>

                      <AnimatePresence initial={false}>
                        {isOpen && (
                          <motion.div
                            id={`faq-answer-${faq.id}`}
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: "auto" }}
                            exit={{ opacity: 0, height: 0 }}
                            transition={{ duration: 0.2, ease: ECO_EASE }}
                            className="overflow-hidden"
                          >
                            <p className="pb-3.5 text-sm leading-relaxed text-[var(--eco-ink-muted)]">
                              {faq.answer}
                            </p>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
