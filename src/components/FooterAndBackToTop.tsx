import { memo, useEffect, useState } from "react";
import { ArrowUp } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { TRANSLATIONS } from "../data/wasteDatabase";
import type { Language } from "../types/eco";
import type { AppSectionId } from "../utils/navigation";
import { ECO_SPRING } from "../utils/motionPresets";

interface FooterAndBackToTopProps {
  language: Language;
  activeSection: AppSectionId;
  onSelectSection: (section: AppSectionId) => void;
  onLanguageChange: (lang: Language) => void;
  sidebarCollapsed?: boolean;
  onPrefetchSection?: (section: AppSectionId) => void;
}

export const FooterAndBackToTop = memo(function FooterAndBackToTop({
  language,
  activeSection,
  onSelectSection,
  onLanguageChange,
  sidebarCollapsed = false,
  onPrefetchSection,
}: FooterAndBackToTopProps) {
  const [showTop, setShowTop] = useState(false);
  const t = TRANSLATIONS[language];

  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > 480);
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    setShowTop(false);
  }, [activeSection]);

  const footerItems: Array<{ id: AppSectionId; label: string }> = [
    { id: "home", label: t.navHome },
    { id: "scanner", label: t.navScanner },
    { id: "materials", label: t.navMaterials },
    { id: "saved-scans", label: t.navSavedScans },
    { id: "ewaste", label: t.navEWaste },
    { id: "dashboard", label: t.navDashboard },
    { id: "centres", label: t.navCentres },
    { id: "mission", label: t.navMission },
  ];

  return (
    <>
      <footer className="border-t border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] py-3.5 text-[var(--eco-ink-muted)]">
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-3 px-4 sm:px-6 md:flex-row md:items-center lg:px-8">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-display font-semibold text-[var(--eco-ink)]">
              EVO
            </span>
            <span aria-hidden="true">·</span>
            <span>© 2026</span>
          </div>

          <nav
            className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium sm:gap-x-4 sm:gap-y-1"
            aria-label="Footer quick navigation"
          >
            {footerItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                onMouseEnter={() => onPrefetchSection?.(item.id)}
                onFocus={() => onPrefetchSection?.(item.id)}
                className={`inline-flex min-h-[36px] cursor-pointer items-center whitespace-nowrap px-1 transition-colors sm:min-h-0 sm:px-0 ${
                  activeSection === item.id
                    ? "font-semibold text-[var(--eco-emerald-text)]"
                    : "text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <button
            type="button"
            onClick={() => onLanguageChange(language === "en" ? "bn" : "en")}
            className="eco-btn inline-flex min-h-[36px] min-w-[40px] w-fit cursor-pointer items-center justify-center whitespace-nowrap px-1.5 text-xs font-semibold text-[var(--eco-emerald-text)] hover:underline sm:min-h-0 sm:min-w-0 sm:px-0"
          >
            {language === "en" ? "বাংলা" : "English"}
          </button>
        </div>
      </footer>

      <AnimatePresence>
        {showTop && (
          <motion.button
            type="button"
            initial={{ opacity: 0, y: 14, scale: 0.88 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.88 }}
            transition={ECO_SPRING}
            onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
            aria-label="Back to top"
            className={`group eco-btn fixed bottom-4 left-4 z-40 flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink)] shadow-md hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)] sm:bottom-6 sm:left-6 ${
              sidebarCollapsed ? "lg:left-[94px]" : "lg:left-[274px]"
            }`}
          >
            <ArrowUp
              className="h-4 w-4 transition-transform duration-150 group-hover:-translate-y-0.5"
              aria-hidden="true"
            />
          </motion.button>
        )}
      </AnimatePresence>
    </>
  );
});
