import React, { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  ArrowRight,
  Compass,
  Leaf,
  Layers,
  MapPin,
  Play,
  ScanLine,
  Sparkles,
  X,
} from "lucide-react";
import { Language } from "../types/eco";
import { ECO_EASE, ECO_SPRING } from "../utils/motionPresets";

interface WelcomeModalProps {
  open: boolean;
  language: Language;
  onLanguageChange?: (lang: Language) => void;
  onStartPresentation: () => void;
  onStartQuickTour: () => void;
  onSkip: () => void;
}

const PREVIEW_DETECTIONS = [
  {
    id: "cardboard",
    label: "01 Cardboard Box",
    labelBn: "০১ কার্ডবোর্ড বক্স",
    category: "Cardboard",
    color: "#D97706",
    left: "27%",
    top: "10%",
    width: "36%",
    height: "42%",
    delay: 0.14,
  },
  {
    id: "metal",
    label: "02 Beverage Can",
    labelBn: "০২ ধাতব ক্যান",
    category: "Metal",
    color: "#64748B",
    left: "66%",
    top: "16%",
    width: "21%",
    height: "29%",
    delay: 0.22,
  },
  {
    id: "plastic",
    label: "03 Plastic Bottle",
    labelBn: "০৩ প্লাস্টিক বোতল",
    category: "Plastic",
    color: "#2563EB",
    left: "6%",
    top: "26%",
    width: "26%",
    height: "60%",
    delay: 0.3,
  },
  {
    id: "organic",
    label: "04 Banana Peel",
    labelBn: "০৪ জৈব বর্জ্য",
    category: "Organic",
    color: "#65A30D",
    left: "37%",
    top: "49%",
    width: "32%",
    height: "34%",
    delay: 0.38,
  },
  {
    id: "glass",
    label: "05 Glass Jar",
    labelBn: "০৫ কাচের জার",
    category: "Glass",
    color: "#0D9488",
    left: "73%",
    top: "48%",
    width: "22%",
    height: "37%",
    delay: 0.46,
  },
];

export const WelcomeModal: React.FC<WelcomeModalProps> = ({
  open,
  language,
  onLanguageChange,
  onStartPresentation,
  onStartQuickTour,
  onSkip,
}) => {
  const isBn = language === "bn";
  const shouldReduceMotion = useReducedMotion();
  const [transitionMode, setTransitionMode] = useState<
    "idle" | "entering-presentation" | "entering-tour"
  >("idle");

  useEffect(() => {
    if (!open) {
      setTransitionMode("idle");
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && transitionMode === "idle") {
        e.preventDefault();
        onSkip();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onSkip, transitionMode]);

  const handleLaunchPresentation = () => {
    if (transitionMode !== "idle") return;
    if (shouldReduceMotion) {
      onStartPresentation();
      return;
    }
    setTransitionMode("entering-presentation");
    window.setTimeout(() => {
      onStartPresentation();
    }, 420);
  };

  const handleLaunchTour = () => {
    if (transitionMode !== "idle") return;
    if (shouldReduceMotion) {
      onStartQuickTour();
      return;
    }
    setTransitionMode("entering-tour");
    window.setTimeout(() => {
      onStartQuickTour();
    }, 320);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="welcome-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: shouldReduceMotion ? 0.01 : 0.26, ease: ECO_EASE }}
          data-testid="welcome-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="welcome-modal-title"
          className="fixed inset-0 z-[90] flex items-center justify-center overflow-y-auto bg-[#061711]/78 p-3 sm:p-6"
          onClick={() => {
            if (transitionMode === "idle") onSkip();
          }}
        >
          <motion.div
            initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 18, scale: 0.98 }}
            animate={
              transitionMode !== "idle"
                ? { opacity: 0.96, scale: 0.97, y: -10 }
                : { opacity: 1, y: 0, scale: 1 }
            }
            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -12 }}
            transition={shouldReduceMotion ? { duration: 0.01 } : ECO_SPRING}
            onClick={(e) => e.stopPropagation()}
            className="relative my-auto w-full max-w-[980px] overflow-hidden rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] shadow-[0_28px_80px_-20px_rgba(4,20,14,0.65)]"
          >
            {/* Coordinated Entry Handoff Overlay */}
            <AnimatePresence>
              {transitionMode !== "idle" && (
                <motion.div
                  key="entry-handoff"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.22, ease: ECO_EASE }}
                  data-testid="welcome-entry-handoff"
                  className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#0B2219]/92 px-6 text-center text-white backdrop-blur-sm"
                >
                  <motion.div
                    initial={{ scale: 0.92, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ duration: 0.22, ease: ECO_EASE }}
                    className="flex flex-col items-center"
                  >
                    <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#34D399]/35 bg-[#059669]/20 text-[#34D399]">
                      <ScanLine className="h-6 w-6" aria-hidden="true" />
                    </div>
                    <p className="mt-4 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-[#6EE7B7]">
                      {isBn ? "লাইভ অ্যাপ্লিকেশনে প্রবেশ" : "Entering Live Product"}
                    </p>
                    <p className="font-display mt-1.5 text-xl font-semibold tracking-tight text-white">
                      {transitionMode === "entering-presentation"
                        ? isBn
                          ? "EVO লাইভ স্ক্যানার স্টুডিও প্রস্তুত হচ্ছে…"
                          : "Opening the Live EVO Scanner Studio…"
                        : isBn
                          ? "সংক্ষিপ্ত ট্যুর শুরু হচ্ছে…"
                          : "Launching Quick Workspace Tour…"}
                    </p>
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Two-column editorial layout */}
            <div className="grid lg:grid-cols-12">
              {/* Left Column — Brand, Headline, Problem → Solution, Primary CTA */}
              <div className="flex flex-col justify-between p-6 sm:p-8 lg:col-span-7">
                <div>
                  {/* Brand header + language switch + dismiss */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0C231A] text-[#34D399] shadow-xs dark:bg-[#10B981]/18">
                        <Leaf className="h-4.5 w-4.5" aria-hidden="true" />
                      </span>
                      <div className="leading-tight">
                        <p className="text-sm font-bold tracking-tight text-[var(--eco-ink)]">
                          EVO
                        </p>
                        <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[var(--eco-emerald-text)]">
                          {isBn
                            ? "ইন্টারেক্টিভ জাজ প্রেজেন্টেশন"
                            : "Interactive Product Presentation"}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {onLanguageChange && (
                        <div
                          className="inline-flex rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] p-0.5 text-[11px] font-semibold"
                          role="group"
                          aria-label="Language"
                        >
                          <button
                            type="button"
                            onClick={() => onLanguageChange("en")}
                            data-testid="welcome-lang-en"
                            className={`cursor-pointer rounded-md px-2 py-1 transition-colors ${
                              language === "en"
                                ? "bg-[var(--eco-emerald)] text-white"
                                : "text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                            }`}
                          >
                            EN
                          </button>
                          <button
                            type="button"
                            onClick={() => onLanguageChange("bn")}
                            data-testid="welcome-lang-bn"
                            className={`cursor-pointer rounded-md px-2 py-1 transition-colors ${
                              language === "bn"
                                ? "bg-[var(--eco-emerald)] text-white"
                                : "text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                            }`}
                          >
                            বাংলা
                          </button>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={onSkip}
                        aria-label={isBn ? "বন্ধ করুন" : "Close introduction"}
                        data-testid="welcome-close-btn"
                        className="eco-btn inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-ink)]"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {/* Editorial Headline */}
                  <h1
                    id="welcome-modal-title"
                    className="font-display mt-6 text-[26px] font-semibold leading-[1.14] tracking-[-0.02em] text-[var(--eco-ink)] sm:text-[34px]"
                  >
                    {isBn
                      ? "বুদ্ধিমান শনাক্তকরণের মাধ্যমে বর্জ্য ব্যবস্থাপনার রূপান্তর।"
                      : "Transforming Waste Management Through Intelligent Recognition."}
                  </h1>

                  {/* Concise Problem → Solution pair */}
                  <div className="mt-5 grid gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-3.5">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.13em] text-[var(--eco-ink-muted)]">
                        {isBn ? "বাস্তব সমস্যা" : "The Challenge"}
                      </p>
                      <p className="mt-1.5 text-xs leading-relaxed text-[var(--eco-ink)]">
                        {isBn
                          ? "মিশ্র গৃহস্থালি বর্জ্য ভুলভাবে বাছাই হলে পুরো রিসাইক্লিং ব্যাচ দূষিত হয়, আর সাধারণ টুল এক ছবিতে একাধিক বস্তু আলাদা করতে পারে না।"
                          : "Everyday bins contain mixed waste. Misclassifying a single contaminated item spoils entire recycling streams—and single-label tools fail on cluttered scenes."}
                      </p>
                    </div>

                    <div className="rounded-xl border border-[var(--eco-emerald-text)]/28 bg-[var(--eco-sage)]/55 p-3.5">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.13em] text-[var(--eco-emerald-text)]">
                        {isBn ? "EVO সমাধান" : "Our Solution"}
                      </p>
                      <p className="mt-1.5 text-xs leading-relaxed text-[var(--eco-ink)]">
                        {isBn
                          ? "EVO এক ছবিতে প্রতিটি বস্তু আলাদা করে চিহ্নিত করে, প্রস্তুতি ও নিষ্পত্তি নির্দেশনা দেয়, রিপোর্ট তৈরি করে এবং কাছের রিসাইক্লিং কেন্দ্র দেখায়।"
                          : "EVO detects every item simultaneously using on-device ONNX + Vision AI, delivering per-object prep steps, structured audit reports, and nearby drop-offs."}
                      </p>
                    </div>
                  </div>

                  {/* Compact live journey strip (no pills) */}
                  <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[var(--eco-border-subtle)] pt-4 text-xs text-[var(--eco-ink-muted)]">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[var(--eco-ink)]">
                      <ScanLine className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                      {isBn ? "প্রকৃত মাল্টি-অবজেক্ট স্ক্যান" : "Live Multi-Object AI"}
                    </span>
                    <span className="text-[var(--eco-border)]" aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1.5 font-medium text-[var(--eco-ink)]">
                      <Layers className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                      {isBn ? "নরমাল ও অ্যাডভান্সড সিভি" : "Normal & Advanced CV"}
                    </span>
                    <span className="text-[var(--eco-border)]" aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1.5 font-medium text-[var(--eco-ink)]">
                      <MapPin className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                      {isBn ? "রিপোর্ট ও রিসাইক্লিং কেন্দ্র" : "Reports & Drop-Offs"}
                    </span>
                  </div>
                </div>

                {/* Primary & Secondary Actions */}
                <div className="mt-6 flex flex-wrap items-center gap-2 pt-2 sm:flex-nowrap">
                  <button
                    type="button"
                    onClick={handleLaunchPresentation}
                    disabled={transitionMode !== "idle"}
                    data-testid="welcome-start-presentation-btn"
                    className="eco-btn inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#059669] px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#047857] disabled:opacity-70"
                  >
                    <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                    <span>{isBn ? "প্রেজেন্টেশন শুরু করুন" : "Start Presentation"}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={handleLaunchTour}
                    disabled={transitionMode !== "idle"}
                    data-testid="welcome-start-tour-btn"
                    className="eco-btn inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3.5 py-2.5 text-xs font-semibold text-[var(--eco-ink)] transition-colors hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)] disabled:opacity-70"
                  >
                    <Compass className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                    {isBn ? "সংক্ষিপ্ত ট্যুর (৫ ধাপ)" : "Quick Tour (5 Steps)"}
                  </button>

                  <button
                    type="button"
                    onClick={onSkip}
                    disabled={transitionMode !== "idle"}
                    data-testid="welcome-skip-btn"
                    className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center whitespace-nowrap px-2 py-2 text-xs font-medium text-[var(--eco-ink-muted)] transition-colors hover:text-[var(--eco-ink)]"
                  >
                    {isBn ? "সরাসরি অ্যাপ দেখুন" : "Explore Directly"}
                  </button>
                </div>
              </div>

              {/* Right Column — Visual Multi-Object AI Detection Preview */}
              <div className="relative flex flex-col justify-between overflow-hidden border-t border-[var(--eco-border-subtle)] bg-[#0C231A] p-6 text-white lg:col-span-5 lg:border-l lg:border-t-0">
                {/* Subtle botanical grid ambiance */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-[0.14]"
                  style={{
                    backgroundImage:
                      "radial-gradient(circle at 20% 15%, rgba(52, 211, 153, 0.5), transparent 52%), linear-gradient(to right, rgba(255,255,255,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.08) 1px, transparent 1px)",
                    backgroundSize: "100% 100%, 28px 28px, 28px 28px",
                  }}
                />

                <div className="relative z-10">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.15em] text-[#6EE7B7]">
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                      {isBn ? "মাল্টি-অবজেক্ট এআই ভিশন" : "Multi-Object AI Vision"}
                    </span>
                    <span className="font-mono text-[10px] text-[#A7F3D0]/80 tabular-nums">
                      {isBn ? "১২টি লাইভ ধাপ" : "12 Live Stages"}
                    </span>
                  </div>

                  {/* Interactive multi-object frame preview using real bundled 5-item scene */}
                  <div className="relative mt-4 aspect-[16/10] w-full overflow-hidden rounded-xl border border-[#24503E] bg-[#081711] shadow-lg">
                    <img
                      src="/assets/optimized/hero_multi_preview.webp"
                      alt={
                        isBn
                          ? "মাল্টি-অবজেক্ট বর্জ্য শনাক্তকরণ প্রিভিউ"
                          : "Multi-object waste detection preview on mixed household items"
                      }
                      className="h-full w-full object-cover opacity-90"
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#081711]/75 via-transparent to-[#081711]/25"
                    />

                    {/* Purposeful multi-object detection frames */}
                    {PREVIEW_DETECTIONS.map((box) => (
                      <motion.div
                        key={box.id}
                        initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, scale: 0.94 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={{
                          duration: shouldReduceMotion ? 0.01 : 0.42,
                          delay: shouldReduceMotion ? 0 : box.delay,
                          ease: ECO_EASE,
                        }}
                        style={{
                          left: box.left,
                          top: box.top,
                          width: box.width,
                          height: box.height,
                          borderColor: box.color,
                        }}
                        className="pointer-events-none absolute rounded-md border-[1.5px] bg-white/[0.04]"
                      >
                        <span
                          style={{ backgroundColor: box.color }}
                          className="absolute -top-5 left-0 inline-flex items-center whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold text-white shadow-xs"
                        >
                          {isBn ? box.labelBn : box.label}
                        </span>
                      </motion.div>
                    ))}

                    {/* Subtle CSS-only scan sweep line */}
                    {!shouldReduceMotion && (
                      <div
                        aria-hidden="true"
                        className="animate-scan-laser pointer-events-none absolute inset-x-0 top-0 h-full opacity-75"
                      >
                        <div className="h-0.5 w-full bg-[#34D399]" />
                        <div className="h-10 w-full bg-gradient-to-b from-[#34D399]/22 to-transparent" />
                      </div>
                    )}
                  </div>
                </div>

                {/* Grounded walkthrough scope footer */}
                <div className="relative z-10 mt-5 border-t border-white/12 pt-4">
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6EE7B7]">
                    {isBn ? "প্রেজেন্টেশনে যা দেখবেন" : "What You Will Experience Live"}
                  </p>
                  <ol className="mt-2 space-y-1.5 text-xs text-white/85">
                    <li className="flex items-start gap-2">
                      <span className="font-mono text-[11px] font-semibold text-[#34D399] tabular-nums">
                        01
                      </span>
                      <span>
                        {isBn
                          ? "প্রকৃত ৫-বস্তুর স্ক্যান ও নরমাল মোড নিষ্পত্তি নির্দেশনা"
                          : "Live 5-Item AI scan in Normal Mode with item-level disposal"}
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="font-mono text-[11px] font-semibold text-[#34D399] tabular-nums">
                        02
                      </span>
                      <span>
                        {isBn
                          ? "একই স্ক্যানে অ্যাডভান্সড মোড: ONNX মাস্ক, Sobel এজ ও ৩-স্তরের সিভি"
                          : "Seamless Advanced Mode: ONNX masks, Sobel edges & 3-layer CV"}
                      </span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="font-mono text-[11px] font-semibold text-[#34D399] tabular-nums">
                        03
                      </span>
                      <span>
                        {isBn
                          ? "লাইভ স্ক্যান রিপোর্ট প্রিভিউ (JSON/.txt), রিসাইক্লিং কেন্দ্র ও ড্যাশবোর্ড"
                          : "Live Scan Report Preview (JSON / .txt), Recycling Centres & Dashboard"}
                      </span>
                    </li>
                  </ol>
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
