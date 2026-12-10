import { memo, useState } from "react";
import {
  ArrowDownRight,
  ArrowRight,
  Compass,
  History,
  Layers,
  LayoutDashboard,
  MapPin,
  ScanLine,
  Sparkles,
  Zap,
} from "lucide-react";
import { motion } from "motion/react";
import {
  HERO_MULTI_OBJECT_IMAGE,
  MATERIAL_DATABASE,
  TRANSLATIONS,
  WASTE_CATEGORIES,
} from "../data/wasteDatabase";
import type { Language, WasteCategory } from "../types/eco";
import {
  GLOBAL_QUICK_ACTIONS,
  type QuickActionId,
  type RecentVisitItem,
} from "../utils/commandSearch";
import type { AppSectionId } from "../utils/navigation";
import { ECO_EASE, computeStaggerDelay } from "../utils/motionPresets";
import { CategoryIcon } from "./CategoryIcon";
import { RecentlyVisitedStrip } from "./RecentlyVisitedStrip";

interface HeroSectionProps {
  language: Language;
  onStartScan: () => void;
  onExploreMaterials: () => void;
  onSelectMaterial: (cat: WasteCategory) => void;
  onNavigateSection: (section: AppSectionId) => void;
  onRunQuickAction: (actionId: QuickActionId) => void;
  recentVisits: readonly RecentVisitItem[];
  onSelectRecentVisit: (visit: RecentVisitItem) => void;
  onClearRecentVisits: () => void;
  totalScans: number;
  ecoScore: number;
  savedScansCount: number;
  detectedStreamCount: number;
  onPrefetchSection?: (section: AppSectionId) => void;
}

interface HeroPreviewBox {
  index: string;
  category: WasteCategory;
  label: string;
  left: string;
  top: string;
  width: string;
  height: string;
  color: string;
}

const HERO_MULTI_PREVIEW_BOXES: readonly HeroPreviewBox[] = [
  {
    index: "01",
    category: "Cardboard",
    label: "Cardboard",
    left: "27%",
    top: "10%",
    width: "36%",
    height: "42%",
    color: "#F59E0B",
  },
  {
    index: "02",
    category: "Metal",
    label: "Metal",
    left: "66%",
    top: "16%",
    width: "21%",
    height: "29%",
    color: "#94A3B8",
  },
  {
    index: "03",
    category: "Plastic",
    label: "Plastic",
    left: "6%",
    top: "26%",
    width: "26%",
    height: "60%",
    color: "#38BDF8",
  },
  {
    index: "04",
    category: "Organic",
    label: "Organic",
    left: "37%",
    top: "49%",
    width: "32%",
    height: "34%",
    color: "#84CC16",
  },
  {
    index: "05",
    category: "Glass",
    label: "Glass",
    left: "73%",
    top: "48%",
    width: "22%",
    height: "37%",
    color: "#2DD4BF",
  },
];

export const HeroSection = memo(function HeroSection({
  language,
  onStartScan,
  onExploreMaterials,
  onSelectMaterial,
  onNavigateSection,
  onRunQuickAction,
  recentVisits,
  onSelectRecentVisit,
  onClearRecentVisits,
  totalScans,
  ecoScore,
  savedScansCount,
  detectedStreamCount,
  onPrefetchSection,
}: HeroSectionProps) {
  const [imgError, setImgError] = useState(false);
  const [hoveredCategory, setHoveredCategory] = useState<WasteCategory | null>(null);
  const t = TRANSLATIONS[language];
  const isBn = language === "bn";

  const heroFacts = [
    { label: t.heroStatStreamsLabel, value: t.heroStatStreamsValue },
    { label: t.heroStatPrivacyLabel, value: t.heroStatPrivacyValue },
    { label: t.heroStatMapsLabel, value: t.heroStatMapsValue },
  ];

  const impactShortcuts = [
    {
      id: "dashboard" as const,
      title: t.navDashboard,
      meta:
        totalScans > 0
          ? `${totalScans} ${totalScans === 1 ? "scan" : "scans"} · ${ecoScore} pts`
          : language === "bn"
            ? "স্কোর ও চার্ট দেখুন"
            : "EcoScore, charts & badges",
      Icon: LayoutDashboard,
    },
    {
      id: "centres" as const,
      title: t.navCentres,
      meta:
        detectedStreamCount > 0
          ? `${detectedStreamCount} matched drop-off ${detectedStreamCount === 1 ? "stream" : "streams"}`
          : language === "bn"
            ? "কাছের রিসাইক্লিং কেন্দ্র"
            : "Verified local drop-offs",
      Icon: MapPin,
    },
    {
      id: "mission" as const,
      title: t.navMission,
      meta:
        language === "bn"
          ? "জাতিসংঘ লক্ষ্যমাত্রা ও প্রশ্নোত্তর"
          : "How it works, UN SDGs & FAQ",
      Icon: Compass,
    },
  ];

  return (
    <section
      id="home"
      data-testid="view-home"
      className="relative overflow-hidden bg-[var(--eco-canvas)] py-6 sm:py-8"
    >
      {/* Subtle botanical/grid environmental texture in top-right background */}
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 -top-24 h-[380px] w-[380px] text-[var(--eco-emerald-text)] opacity-[0.04]"
        viewBox="0 0 200 200"
        fill="none"
      >
        <circle cx="100" cy="100" r="88" stroke="currentColor" strokeWidth="0.8" strokeDasharray="3 4" />
        <circle cx="100" cy="100" r="62" stroke="currentColor" strokeWidth="0.8" />
        <path
          d="M142 58C105 58 76 86 76 122c0 6 2 11 3 13 35 3 66-23 63-77Z"
          stroke="currentColor"
          strokeWidth="1.2"
        />
        <path d="M79 135c10-24 29-42 54-52" stroke="currentColor" strokeWidth="1" />
      </svg>

      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        {/* Main 2-Column Split Overview */}
        <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12 lg:gap-8">
          {/* Left Narrative & CTA Column */}
          <div data-tour="hero-overview" className="flex flex-col justify-between lg:col-span-6">
            <div>
              <p className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-[var(--eco-emerald-text)]">
                <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t.heroKicker}</span>
              </p>

              <motion.h1
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.36, ease: ECO_EASE }}
                className="mt-3 font-display text-[clamp(1.95rem,3.1vw,2.95rem)] font-medium leading-[1.09] tracking-[-0.025em] text-[var(--eco-ink-deep)]"
              >
                {t.heroTitle}
              </motion.h1>

              <p className="mt-3 max-w-xl text-sm leading-relaxed text-[var(--eco-ink-muted)] sm:text-[15.5px]">
                {t.heroLede}
              </p>

              <p className="mt-2 max-w-xl text-xs leading-relaxed text-[var(--eco-ink-subtle)] sm:text-[13px]">
                {language === "bn"
                  ? "একটি ছবিতে থাকা একাধিক বস্তু—প্লাস্টিক, কার্ডবোর্ড, ধাতু, জৈব বর্জ্য ও কাঁচ—একসাথে শনাক্ত করে সঠিক রিসাইক্লিং নির্দেশনা পান।"
                  : "Upload a single cluttered waste photo to detect multiple items simultaneously—each segmented, categorised, and matched to local recovery points."}
              </p>

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onStartScan}
                  onMouseEnter={() => onPrefetchSection?.("scanner")}
                  onFocus={() => onPrefetchSection?.("scanner")}
                  data-testid="hero-start-scanning-btn"
                  className="eco-btn group inline-flex min-h-[44px] cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg bg-[var(--eco-emerald)] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[var(--eco-emerald-hover)] hover:shadow-[0_10px_24px_-10px_rgba(4,120,87,0.55)]"
                >
                  <ScanLine className="eco-icon-hover h-4 w-4" aria-hidden="true" />
                  <span>{t.heroPrimaryCta}</span>
                </button>

                <button
                  type="button"
                  onClick={onExploreMaterials}
                  onMouseEnter={() => onPrefetchSection?.("materials")}
                  onFocus={() => onPrefetchSection?.("materials")}
                  data-testid="hero-explore-materials-btn"
                  className="eco-btn group inline-flex min-h-[44px] cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-4 py-2.5 text-sm font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:bg-[var(--eco-sage)] hover:text-[var(--eco-emerald-text)]"
                >
                  <Layers className="eco-icon-hover h-4 w-4" aria-hidden="true" />
                  <span>{t.heroSecondaryCta}</span>
                  <ArrowDownRight
                    className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:translate-y-0.5"
                    aria-hidden="true"
                  />
                </button>
              </div>
            </div>

            {/* Quiet Architectural Fact Strip */}
            <dl className="mt-6 grid grid-cols-3 gap-4 border-t border-[var(--eco-border)] pt-4">
              {heroFacts.map((fact) => (
                <div key={fact.label}>
                  <dt className="text-[11px] font-medium text-[var(--eco-ink-muted)]">
                    {fact.label}
                  </dt>
                  <dd className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-[var(--eco-ink)] sm:text-sm">
                    {fact.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          {/* Right AI Multi-Object Detection Visual Viewport */}
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.4, ease: ECO_EASE }}
            className="lg:col-span-6"
          >
            <div
              data-tour="hero-multi-preview"
              className="flex h-full flex-col justify-between overflow-hidden rounded-2xl border border-[var(--eco-focus-card-border)] bg-[var(--eco-focus-card)] shadow-[0_14px_34px_rgba(12,35,26,0.14)] dark:shadow-[0_18px_38px_rgba(0,0,0,0.32)]"
            >
              {/* Interactive Multi-Waste Photo + Animated Scanning Overlay */}
              <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#0A1D15] lg:flex-1">
                {!imgError ? (
                  <img
                    src={HERO_MULTI_OBJECT_IMAGE}
                    alt="Multi-object waste scene showing a PET plastic bottle, flattened cardboard box, crushed aluminium beverage can, banana peel, and glass jam jar detected together in one image"
                    decoding="async"
                    fetchPriority="high"
                    referrerPolicy="no-referrer"
                    onError={() => setImgError(true)}
                    className="h-full w-full object-cover brightness-[0.9] contrast-[1.04]"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#0C231A] to-[#143528] p-8 text-center">
                    <ScanLine className="h-10 w-10 text-[#84CC16]" aria-hidden="true" />
                    <p className="mt-3 font-display text-lg text-[#F4F7F4]">
                      Multi-Object Waste Detection
                    </p>
                  </div>
                )}

                {/* Subtle Animated AI Scan Line */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 bottom-12 overflow-hidden"
                >
                  <div className="animate-scan-laser h-full w-full">
                    <div className="h-[2px] w-full bg-[#34D399]/85 shadow-[0_0_14px_2px_rgba(52,211,153,0.5)]" />
                    <div className="h-12 w-full bg-gradient-to-b from-[#10B981]/20 to-transparent" />
                  </div>
                </div>

                {/* Vector Multi-Object Detection Boxes */}
                {HERO_MULTI_PREVIEW_BOXES.map((box, idx) => {
                  const isHighlighted = hoveredCategory === box.category;
                  const isDimmed = hoveredCategory !== null && !isHighlighted;
                  return (
                    <motion.div
                      key={box.index}
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={{
                        duration: 0.3,
                        delay: computeStaggerDelay(idx, 0.14, 0.055, 0.42),
                        ease: ECO_EASE,
                      }}
                      style={{
                        left: box.left,
                        top: box.top,
                        width: box.width,
                        height: box.height,
                      }}
                      className={`absolute ${isHighlighted ? "z-20" : "z-10"}`}
                    >
                      <button
                        type="button"
                        onMouseEnter={() => setHoveredCategory(box.category)}
                        onMouseLeave={() => setHoveredCategory(null)}
                        onFocus={() => setHoveredCategory(box.category)}
                        onBlur={() => setHoveredCategory(null)}
                        onClick={() => onSelectMaterial(box.category)}
                        aria-label={`Inspect ${box.label} recycling rules`}
                        style={{
                          borderColor: box.color,
                          backgroundColor: isHighlighted ? `${box.color}28` : `${box.color}0B`,
                        }}
                        className={`h-full w-full cursor-pointer rounded-md border-[1.5px] transition-all duration-150 ${
                          isHighlighted
                            ? "scale-[1.02] ring-2 ring-white/80"
                            : isDimmed
                              ? "opacity-45"
                              : ""
                        }`}
                      >
                        <span
                          className={`absolute -left-[1px] -top-[1px] h-2.5 w-2.5 border-l-2 border-t-2 border-white/85 transition-transform duration-150 ${
                            isHighlighted ? "-translate-x-0.5 -translate-y-0.5" : ""
                          }`}
                          aria-hidden="true"
                        />
                        <span
                          className={`absolute -bottom-[1px] -right-[1px] h-2.5 w-2.5 border-b-2 border-r-2 border-white/85 transition-transform duration-150 ${
                            isHighlighted ? "translate-x-0.5 translate-y-0.5" : ""
                          }`}
                          aria-hidden="true"
                        />
                        <span className="absolute -top-5 left-0 inline-flex items-center gap-1 whitespace-nowrap rounded bg-[#0A1D15]/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white shadow-sm backdrop-blur-xs">
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: box.color }}
                            aria-hidden="true"
                          />
                          {box.index} {box.label}
                        </span>
                      </button>
                    </motion.div>
                  );
                })}

                {/* Bottom Scrim Caption */}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[var(--eco-focus-card)] via-[var(--eco-focus-card)]/70 to-transparent" />
                <div className="pointer-events-none absolute bottom-2.5 left-4 right-4 flex items-center justify-between text-xs text-[#F4F7F4]">
                  <span className="font-medium">
                    {language === "bn"
                      ? "এক ছবিতে ৫টি বস্তু শনাক্ত"
                      : "5 distinct items segmented in one frame"}
                  </span>
                  <span className="font-mono text-[#A3E635]">Multi-Object CV</span>
                </div>
              </div>

              {/* Bottom Interactive Strip inside Visual Showcase */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--eco-focus-card-border)] bg-[var(--eco-focus-card)] px-4 py-2.5 text-xs">
                <span className="text-[#B8CBC0]">
                  {language === "bn"
                    ? "বক্স বা নিচের উপাদানে ক্লিক করে নিয়ম দেখুন"
                    : "Select any detected region or material stream below"}
                </span>
                <button
                  type="button"
                  onClick={onStartScan}
                  className="group inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded px-1 font-mono text-xs font-semibold text-[#A3E635] hover:underline sm:min-h-0 sm:px-0"
                >
                  <span>{language === "bn" ? "স্ক্যানারে যান" : "Open AI Scanner"}</span>
                  <ArrowRight className="eco-arrow-hover h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </motion.div>
        </div>

        {/* Supported 8 Waste Streams Strip (Compact Single Row on Desktop) */}
        <div className="mt-6">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-sans text-xs font-semibold tracking-wide text-[var(--eco-ink-muted)]">
              {language === "bn"
                ? "সমর্থিত ৮টি বর্জ্য উপাদান শ্রেণি"
                : "Supported Waste Streams"}
            </h2>
            <span className="text-xs text-[var(--eco-ink-subtle)]">
              {language === "bn"
                ? "নির্দেশিকা দেখতে যেকোনো উপাদান বেছে নিন"
                : "Click any stream to open its disposal guide"}
            </span>
          </div>

          <div
            className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8"
            data-testid="hero-category-strip"
          >
            {WASTE_CATEGORIES.map((cat) => {
              const info = MATERIAL_DATABASE[cat];
              const isHighlighted = hoveredCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onMouseEnter={() => setHoveredCategory(cat)}
                  onMouseLeave={() => setHoveredCategory(null)}
                  onFocus={() => setHoveredCategory(cat)}
                  onBlur={() => setHoveredCategory(null)}
                  onClick={() => onSelectMaterial(cat)}
                  data-testid={`hero-category-tile-${cat.toLowerCase()}`}
                  className={`eco-card-interactive group flex cursor-pointer flex-col items-start justify-between rounded-xl border p-2.5 text-left ${
                    isHighlighted
                      ? "border-[var(--eco-emerald-text)] bg-[var(--eco-sage)] -translate-y-0.5 ring-1 ring-[var(--eco-emerald-text)]/35"
                      : "border-[var(--eco-border)] bg-[var(--eco-surface)] hover:border-[var(--eco-emerald-text)] hover:bg-[var(--eco-sage)]/55"
                  }`}
                >
                  <div className="flex w-full items-center justify-between">
                    <span
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[#06110C] transition-transform duration-150 group-hover:scale-105"
                      style={{ backgroundColor: info.color }}
                    >
                      <CategoryIcon category={cat} className="h-4 w-4" />
                    </span>
                    <span className="font-mono text-[10px] font-medium text-[var(--eco-ink-subtle)]">
                      {info.code}
                    </span>
                  </div>

                  <div className="mt-2.5 w-full">
                    <span className="block truncate text-xs font-semibold text-[var(--eco-ink)]">
                      {language === "bn" ? info.nameBn : info.name}
                    </span>
                    <span className="mt-0.5 block truncate text-[10px] text-[var(--eco-ink-muted)]">
                      {info.streamType === "recyclable"
                        ? language === "bn"
                          ? "রিসাইকেলযোগ্য"
                          : "Recyclable"
                        : info.streamType === "compostable"
                          ? language === "bn"
                            ? "কম্পোস্টযোগ্য"
                            : "Compostable"
                          : info.streamType === "reusable"
                            ? language === "bn"
                              ? "পুনর্ব্যবহার"
                              : "Reuse / Bank"
                            : language === "bn"
                              ? "বিশেষ"
                              : "Special"}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Impact & Network Quick-Jump Bar */}
        <div className="mt-6 border-t border-[var(--eco-border)] pt-5">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <h2 className="font-sans text-xs font-semibold tracking-wide text-[var(--eco-ink-muted)]">
              {t.sidebarGroupRecovery}
            </h2>
            <span className="text-xs text-[var(--eco-ink-subtle)]">
              {t.sidebarGroupRecoveryHint}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {impactShortcuts.map(({ id, title, meta, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => onNavigateSection(id)}
                onMouseEnter={() => onPrefetchSection?.(id)}
                onFocus={() => onPrefetchSection?.(id)}
                data-testid={`overview-jump-${id}`}
                className="eco-card-interactive group flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] px-4 py-3 text-left hover:border-[var(--eco-emerald-text)] hover:bg-[var(--eco-sage)]/50"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-emerald-text)]">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[var(--eco-ink)]">
                      {title}
                    </p>
                    <p className="truncate font-mono text-[11px] tabular-nums text-[var(--eco-ink-muted)]">
                      {meta}
                    </p>
                  </div>
                </div>
                <ArrowRight
                  className="eco-arrow-hover h-4 w-4 shrink-0 text-[var(--eco-ink-subtle)] group-hover:text-[var(--eco-emerald-text)]"
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>
        </div>

        {/* Global Quick Actions Strip */}
        <div
          data-testid="hero-quick-actions"
          className="mt-6 border-t border-[var(--eco-border)] pt-5"
        >
          <div className="mb-2.5 flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2">
              <Zap
                className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]"
                aria-hidden="true"
              />
              <h2 className="font-sans text-xs font-semibold tracking-wide text-[var(--eco-ink-muted)]">
                {isBn ? "গ্লোবাল কুইক অ্যাকশন" : "Global Quick Actions"}
              </h2>
            </div>
            <span className="font-mono text-[11px] text-[var(--eco-ink-subtle)]">
              · {isBn ? "যেকোনো সময় Ctrl+K চাপুন" : "Press Ctrl+K anywhere"}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {GLOBAL_QUICK_ACTIONS.map((action) => {
              const Icon =
                action.id === "new-scan"
                  ? ScanLine
                  : action.id === "open-materials"
                    ? Layers
                    : action.id === "view-dashboard"
                      ? LayoutDashboard
                      : History;
              const showCount = action.id === "saved-scans" && savedScansCount > 0;
              return (
                <button
                  key={action.id}
                  type="button"
                  onClick={() => onRunQuickAction(action.id)}
                  data-testid={`hero-quick-action-${action.id}`}
                  className="eco-card-interactive group flex cursor-pointer items-center justify-between gap-2.5 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3.5 py-2.5 text-left hover:border-[var(--eco-emerald-text)] hover:bg-[var(--eco-sage)]/50"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-emerald-text)]">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[var(--eco-ink)] group-hover:text-[var(--eco-emerald-text)]">
                        {isBn ? action.titleBn : action.title}
                        {showCount ? ` (${savedScansCount})` : ""}
                      </p>
                      <p className="truncate text-[11px] text-[var(--eco-ink-muted)]">
                        {isBn ? action.subtitleBn : action.subtitle}
                      </p>
                    </div>
                  </div>
                  <kbd className="shrink-0 rounded border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--eco-ink-subtle)]">
                    {action.shortcut}
                  </kbd>
                </button>
              );
            })}
          </div>
        </div>

        {/* Genuine Recently Visited Strip (hidden when empty) */}
        {recentVisits.length > 0 && (
          <RecentlyVisitedStrip
            visits={recentVisits}
            language={language}
            onSelectVisit={onSelectRecentVisit}
            onClearVisits={onClearRecentVisits}
            variant="overview"
          />
        )}
      </div>
    </section>
  );
});
