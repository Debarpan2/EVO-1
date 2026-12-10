import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Compass,
  HelpCircle,
  Images,
  Presentation,
  Route,
  ScanLine,
  Sparkles,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { Language } from "../types/eco";
import { ECO_EASE } from "../utils/motionPresets";

interface HelpGuidanceMenuProps {
  language: Language;
  onOpenWelcome: () => void;
  onStartTour: () => void;
  onStartPresentation?: () => void;
  onStartBatchGuide?: () => void;
  onShowScannerIntro: () => void;
  onOpenFaq: () => void;
  variant?: "desktop" | "mobile";
}

export function HelpGuidanceMenu({
  language,
  onOpenWelcome,
  onStartTour,
  onStartPresentation,
  onStartBatchGuide,
  onShowScannerIntro,
  onOpenFaq,
  variant = "desktop",
}: HelpGuidanceMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const isBn = language === "bn";

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const items = [
    ...(onStartPresentation
      ? [
          {
            id: "presentation",
            icon: Presentation,
            title: isBn ? "ইন্টারঅ্যাক্টিভ ওয়াকথ্রু চালু করুন" : "Start Interactive Presentation",
            subtitle: isBn
              ? "লাইভ স্ক্যান ও ১২-ধাপের বিচারক প্রদর্শনী"
              : "12-stage live walkthrough with real AI scan",
            onClick: onStartPresentation,
          },
        ]
      : []),
    ...(onStartBatchGuide
      ? [
          {
            id: "batch-guide",
            icon: Images,
            title: isBn
              ? "ব্যাচ ও ই-বর্জ্য গাইড (৭ ধাপ)"
              : "Batch & E-Waste Guide (7 Steps)",
            subtitle: isBn
              ? "সর্বোচ্চ ৬টি ছবি, মান সতর্কতা, Stop ও ই-বর্জ্য"
              : "Scan up to 6 images, quality warnings, Stop & E-Waste",
            onClick: onStartBatchGuide,
          },
        ]
      : []),
    {
      id: "tour",
      icon: Route,
      title: isBn ? "কুইক ট্যুর শুরু করুন" : "Start Quick Tour",
      subtitle: isBn
        ? "৫টি সহজ ধাপে সম্পূর্ণ ওয়ার্কস্পেস"
        : "5-step beginner walkthrough",
      onClick: onStartTour,
    },
    {
      id: "welcome",
      icon: Sparkles,
      title: isBn ? "স্বাগতম পরিচিতি খুলুন" : "Open Welcome Overview",
      subtitle: isBn
        ? "EVO-এর মূল সুবিধাসমূহ"
        : "Product intro & mode selector",
      onClick: onOpenWelcome,
    },
    {
      id: "scanner-intro",
      icon: ScanLine,
      title: isBn ? "স্ক্যানার ৩-ধাপ গাইড দেখান" : "Show Scanner 3-Step Intro",
      subtitle: isBn
        ? "মাল্টি-অবজেক্ট স্ক্যান করার সহজ নিয়ম"
        : "Restore beginner banner in AI Scanner",
      onClick: onShowScannerIntro,
    },
    {
      id: "faq",
      icon: BookOpen,
      title: isBn ? "মিশন ও সাধারণ প্রশ্নোত্তর" : "Missions & FAQ Guide",
      subtitle: isBn
        ? "এআই নির্ভরযোগ্যতা, প্রাইভেসি ও টিপস"
        : "Answers on AI accuracy, privacy & rules",
      onClick: onOpenFaq,
    },
  ];

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={isBn ? "সহায়তা ও গাইডেড ট্যুর" : "Help and guided onboarding"}
        title={isBn ? "সহায়তা ও ট্যুর" : "Help, Quick Tour & Presentation"}
        data-testid={variant === "desktop" ? "topbar-help-btn" : "mobile-help-btn"}
        className={`eco-btn inline-flex cursor-pointer items-center justify-center rounded-lg border transition-colors ${
          variant === "desktop" ? "h-9 w-9" : "h-10 w-10"
        } ${
          open
            ? "border-[var(--eco-emerald-text)] bg-[var(--eco-sage)] text-[var(--eco-emerald-text)]"
            : "border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
        }`}
      >
        <HelpCircle className="h-4 w-4" aria-hidden="true" />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.97 }}
            transition={{ duration: 0.14, ease: ECO_EASE }}
            role="menu"
            aria-label="Onboarding and help options"
            data-testid="help-guidance-menu"
            className="absolute right-0 top-full z-50 mt-2 w-72 overflow-hidden rounded-xl border border-[var(--eco-border-strong)] bg-[var(--eco-surface)] p-1.5 shadow-xl sm:w-80"
          >
            <div className="flex items-center justify-between px-2.5 py-1.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-[var(--eco-ink-subtle)]">
                <Compass className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                {isBn ? "নির্দেশিকা, ট্যুর ও প্রেজেন্টেশন" : "Guidance, Tour & Presentation"}
              </span>
            </div>

            {items.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  data-testid={`help-menu-${item.id}`}
                  onClick={() => {
                    setOpen(false);
                    item.onClick();
                  }}
                  className="flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--eco-sage)]"
                >
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-emerald-text)]">
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-semibold text-[var(--eco-ink)]">
                      {item.title}
                    </span>
                    <span className="block truncate text-[10.5px] text-[var(--eco-ink-muted)]">
                      {item.subtitle}
                    </span>
                  </span>
                </button>
              );
            })}

            <div className="mt-1 border-t border-[var(--eco-border-subtle)] px-2.5 py-2 text-[10.5px] text-[var(--eco-ink-muted)]">
              <p className="font-semibold text-[var(--eco-ink)]">
                {isBn ? "কীবোর্ড শর্টকাট" : "Keyboard shortcuts"}
              </p>
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10px]">
                <span>Ctrl+K Search</span>
                <span>N New Scan</span>
                <span>H Saved</span>
                <span>1–7 Views</span>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
