import { ArrowDown, ArrowUpRight, CheckCircle2, MapPin } from "lucide-react";
import { motion } from "motion/react";
import { MATERIAL_DATABASE } from "../data/wasteDatabase";
import type { Language, WasteCategory } from "../types/eco";
import { ECO_EASE, computeStaggerDelay } from "../utils/motionPresets";
import {
  CATEGORY_DROP_OFF_HINTS,
  buildGoogleMapsRecyclingUrl,
  formatRecyclingCentreButtonLabel,
} from "../utils/recyclingMaps";
import { CategoryIcon } from "./CategoryIcon";

interface ScannerRecyclingCardProps {
  language?: Language;
  detectedCategories: WasteCategory[];
  onOpenFullLocator: (category?: WasteCategory) => void;
}

export function ScannerRecyclingCard({
  language = "en",
  detectedCategories,
  onOpenFullLocator,
}: ScannerRecyclingCardProps) {
  const isBn = language === "bn";

  return (
    <div
      data-testid="scanner-recycling-card"
      data-tour="scanner-recycling-card"
      className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--eco-border)] pb-3">
        <div className="flex min-w-0 items-center gap-2">
          <MapPin className="h-4 w-4 shrink-0 text-[var(--eco-emerald-text)]" aria-hidden="true" />
          <div>
            <h4 className="text-sm font-semibold text-[var(--eco-ink)]">
              {isBn
                ? "নিকটস্থ রিসাইক্লিং কেন্দ্র খুঁজুন"
                : "Nearest Recycling Centre Locator"}
            </h4>
            <p className="text-[11px] text-[var(--eco-ink-muted)]">
              {detectedCategories.length > 0
                ? isBn
                  ? "শনাক্তকৃত বর্জ্যের ধরনের সাথে মিলিয়ে কাছের Google Maps ড্রপ-অফ লিংক"
                  : "Priority Google Maps drop-off links matched to your detected waste streams"
                : isBn
                  ? "সরাসরি Google Maps রিসাইক্লিং কেন্দ্র খুলুন বা নিচের ৮টি শ্রেণি দেখুন"
                  : "Open live Google Maps recycling centres or browse all 8 categories below"}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onOpenFullLocator(detectedCategories[0])}
          className="group eco-btn inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3 py-1 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:bg-[var(--eco-sage)] hover:text-[var(--eco-emerald-text)]"
        >
          <span>
            {isBn ? "ম্যাপ ও সব ৮টি শ্রেণি" : "Map & All 8 Categories"}
          </span>
          <ArrowDown className="eco-icon-hover h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {detectedCategories.length > 0 ? (
        <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {detectedCategories.map((category, idx) => {
            const guide = MATERIAL_DATABASE[category];
            const url = buildGoogleMapsRecyclingUrl({ category });
            const label = formatRecyclingCentreButtonLabel(category);

            return (
              <motion.div
                key={category}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.28,
                  delay: computeStaggerDelay(idx, 0.03, 0.05, 0.28),
                  ease: ECO_EASE,
                }}
                className="group eco-card-interactive flex flex-col justify-between rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-3 hover:border-[var(--eco-emerald-text)]"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className="eco-icon-hover flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#06110C]"
                        style={{ backgroundColor: guide.color }}
                      >
                        <CategoryIcon category={category} className="h-3.5 w-3.5" />
                      </span>
                      <span className="truncate text-xs font-semibold text-[var(--eco-ink)]">
                        {isBn ? guide.nameBn : guide.name}
                      </span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      {isBn ? "শনাক্ত" : "Detected"}
                    </span>
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-[var(--eco-ink-muted)]">
                    {CATEGORY_DROP_OFF_HINTS[category]}
                  </p>
                </div>

                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid={`scanner-maps-btn-${category}`}
                  className="group eco-btn mt-2.5 inline-flex min-h-[36px] w-full cursor-pointer items-center justify-between gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold leading-snug text-[#06110C] hover:brightness-95"
                  style={{ backgroundColor: guide.color }}
                >
                  <span>{label}</span>
                  <ArrowUpRight className="eco-arrow-hover h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                </a>
              </motion.div>
            );
          })}
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3.5 py-2.5 text-xs text-[var(--eco-ink-muted)]">
          <span>
            {isBn
              ? "কাছের রিসাইক্লিং কেন্দ্রের সরাসরি লিংক দেখতে যেকোনো বর্জ্য স্ক্যান করুন, অথবা পূর্ণ ডিরেক্টরি খুলুন।"
              : "Scan any waste item to surface priority Google Maps buttons here, or explore the full interactive map directory."}
          </span>
          <a
            href="#centres"
            className="group inline-flex items-center gap-1 whitespace-nowrap font-semibold text-[var(--eco-emerald-text)] hover:underline"
          >
            {isBn ? "লোকেটর খুলুন" : "Open Locator"}
            <ArrowUpRight className="eco-arrow-hover h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>
      )}
    </div>
  );
}
