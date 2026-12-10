import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { WifiOff } from "lucide-react";
import { MotionConfig } from "motion/react";
import type { BreadcrumbSegment } from "./components/BreadcrumbBar";
import type { DashboardTab } from "./components/DashboardSection";
import { FooterAndBackToTop } from "./components/FooterAndBackToTop";
import { HeroSection } from "./components/HeroSection";
import { KeepAliveView } from "./components/KeepAliveView";
import type { MissionTab } from "./components/MissionAndFaqSection";
import {
  CentresSkeleton,
  DashboardSkeleton,
  MaterialsSkeleton,
  MissionSkeleton,
  SavedScansSkeleton,
  ScannerSkeleton,
} from "./components/SectionSkeletons";
import { Sidebar } from "./components/Sidebar";
import { ToastBanner, type ToastNotification } from "./components/ToastBanner";
import { WorkspaceTopBar } from "./components/WorkspaceTopBar";
import { GeminiSessionProvider } from "./context/GeminiSessionContext";
import { MATERIAL_DATABASE, TRANSLATIONS } from "./data/wasteDatabase";

const ScannerSection = lazy(() =>
  import("./components/ScannerSection").then((m) => ({ default: m.ScannerSection }))
);
const MaterialsSection = lazy(() =>
  import("./components/MaterialsSection").then((m) => ({ default: m.MaterialsSection }))
);
const SavedScansSection = lazy(() =>
  import("./components/SavedScansSection").then((m) => ({ default: m.SavedScansSection }))
);
const EWasteSection = lazy(() =>
  import("./components/EWasteSection").then((m) => ({ default: m.EWasteSection }))
);
const DashboardSection = lazy(() =>
  import("./components/DashboardSection").then((m) => ({ default: m.DashboardSection }))
);
const RecyclingCentersSection = lazy(() =>
  import("./components/RecyclingCentersSection").then((m) => ({
    default: m.RecyclingCentersSection,
  }))
);
const MissionAndFaqSection = lazy(() =>
  import("./components/MissionAndFaqSection").then((m) => ({
    default: m.MissionAndFaqSection,
  }))
);
const UniversalSearchModal = lazy(() =>
  import("./components/UniversalSearchModal").then((m) => ({
    default: m.UniversalSearchModal,
  }))
);
const EcoGuideChat = lazy(() =>
  import("./components/EcoGuideChat").then((m) => ({ default: m.EcoGuideChat }))
);
const WelcomeModal = lazy(() =>
  import("./components/WelcomeModal").then((m) => ({ default: m.WelcomeModal }))
);
const GuidedTourOverlay = lazy(() =>
  import("./components/GuidedTourOverlay").then((m) => ({ default: m.GuidedTourOverlay }))
);
const EvoIntelligenceSection = lazy(() =>
  import("./components/intelligence/EvoIntelligenceSection").then((m) => ({
    default: m.EvoIntelligenceSection,
  }))
);
const SupabaseAccountModal = lazy(() =>
  import("./components/intelligence/SupabaseAccountModal").then((m) => ({
    default: m.SupabaseAccountModal,
  }))
);
import type { SupabaseUserIdentity } from "./lib/supabase";

import type {
  EcoData,
  Language,
  WasteCategory,
} from "./types/eco";
import type { YoloDetectedObject, YoloScanSession } from "./types/yolo";
import {
  clearRecentVisits,
  loadRecentVisits,
  pruneMissingSavedScanVisits,
  recordRecentVisit,
  saveRecentVisits,
  type QuickActionId,
  type RecentVisitItem,
} from "./utils/commandSearch";
import {
  getDefaultEcoData,
  loadEcoDataWithStatus,
  recordMultiObjectScan,
  saveEcoData,
  type StorageLoadStatus,
} from "./utils/ecoLogic";
import { getDetectedCategoriesFromSession } from "./utils/recyclingMaps";
import {
  markSectionVisited,
  prefetchAllNavigationChunks,
  prefetchSectionChunk,
  scheduleIdleSectionPrefetch,
} from "./utils/sectionPrefetch";
import {
  buildWorkspaceBreadcrumbs,
  getDefaultSectionForGroup,
  getSectionGroup,
  loadSidebarCollapsed,
  loadSidebarCompact,
  parseSectionFromHash,
  resolveSectionFromShortcut,
  saveSidebarCollapsed,
  saveSidebarCompact,
  toggleSidebarCollapsed,
  toggleSidebarCompact,
  type AppSectionId,
  type SidebarGroupId,
} from "./utils/navigation";
import {
  createToastRecord,
  dismissToastById,
  enqueueToast,
  type ToastInput,
} from "./utils/notifications";
import {
  applyThemeToDocument,
  resolveInitialTheme,
  saveThemePreference,
  toggleThemeValue,
  type ThemeMode,
} from "./utils/theme";
import {
  clearScanSessions,
  deleteScanSession,
  loadScanSessionsWithStatus,
  saveScanSession,
} from "./utils/yoloPipeline";
import {
  loadOnboardingState,
  saveOnboardingState,
  shouldShowWelcomeOnLoad,
  type OnboardingState,
  type ScannerPresentationSnapshot,
  type TourMode,
} from "./utils/onboarding";
import type { PresentationScannerAction } from "./components/GuidedTourOverlay";
import {
  classifyScannerError,
  type StructuredErrorInfo,
} from "./utils/scannerPipelineState";
import {
  loadEWasteRecords,
  mergeEWasteRecords,
  saveEWasteRecords,
  updateEWasteRecordStatus,
  type EWasteManagementStatus,
  type EWasteRecord,
} from "./utils/ewaste";

function evaluateDashboardStorageState(
  language: Language,
  storage: Storage | null
) {
  const ecoLoad = loadEcoDataWithStatus(storage);
  const sessionsLoad = loadScanSessionsWithStatus(storage);

  let storageIssue: {
    kind: "corrupted" | "unavailable";
    technicalDetail: string;
  } | null = null;

  const unhealthyStatuses: StorageLoadStatus[] = ["corrupted", "unavailable"];
  if (
    unhealthyStatuses.includes(ecoLoad.status) ||
    unhealthyStatuses.includes(sessionsLoad.status)
  ) {
    const kind =
      ecoLoad.status === "unavailable" || sessionsLoad.status === "unavailable"
        ? "unavailable"
        : "corrupted";
    const details = [ecoLoad.errorDetail, sessionsLoad.errorDetail]
      .filter(Boolean)
      .join(" | ");
    storageIssue = {
      kind,
      technicalDetail: details || "Browser storage read error.",
    };
  }

  const storageError: StructuredErrorInfo | null = storageIssue
    ? classifyScannerError(
        {
          code:
            storageIssue.kind === "unavailable"
              ? "DASHBOARD_STORAGE_UNAVAILABLE"
              : "DASHBOARD_STORAGE_CORRUPTED",
          rawMessage: storageIssue.technicalDetail,
        },
        language
      )
    : null;

  return {
    ecoData: ecoLoad.data,
    savedSessions: sessionsLoad.sessions,
    storageIssue,
    storageError,
  };
}

export default function App() {
  const [activeSection, setActiveSection] = useState<AppSectionId>(() =>
    typeof window !== "undefined"
      ? parseSectionFromHash(window.location.hash, "home")
      : "home"
  );
  const lastSectionByGroupRef = useRef<Record<SidebarGroupId, AppSectionId>>({
    workspace: "home",
    impact: "dashboard",
  });

  const [language, setLanguage] = useState<Language>("en");
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() =>
    loadSidebarCollapsed(typeof window !== "undefined" ? window.localStorage : null)
  );
  const [sidebarCompact, setSidebarCompact] = useState<boolean>(() =>
    loadSidebarCompact(typeof window !== "undefined" ? window.localStorage : null)
  );
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [intelligenceOpen, setIntelligenceOpen] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    const h = window.location.hash.replace(/^#/, "").trim().toLowerCase();
    return h === "intelligence" || h === "evo-intelligence";
  });
  const [accountModalOpen, setAccountModalOpen] = useState<boolean>(false);
  const [supabaseConfigured, setSupabaseConfigured] = useState<boolean>(false);
  const [supabaseUser, setSupabaseUser] = useState<SupabaseUserIdentity | null>(null);
  const [isEvoAdmin, setIsEvoAdmin] = useState<boolean>(false);

  const lastCheckedAdminUserIdRef = useRef<string | null>(null);

  const refreshSupabaseIdentityAndAdmin = useCallback(async (forceAdminCheck = false) => {
    const supabaseMod = await import("./lib/supabase");
    const identity = await supabaseMod.getCurrentSupabaseIdentity();
    setSupabaseConfigured(identity.configured);
    setSupabaseUser((prevUser) => {
      if (
        (prevUser?.userId ?? null) !== (identity.user?.userId ?? null) ||
        identity.user === null
      ) {
        void import("./services/supabaseScans").then((m) =>
          m.invalidateSavedCloudScansCache()
        );
      }
      return identity.user;
    });
    if (identity.configured && identity.user) {
      if (forceAdminCheck || lastCheckedAdminUserIdRef.current !== identity.user.userId) {
        lastCheckedAdminUserIdRef.current = identity.user.userId;
        const intelligenceMod = await import("./services/evoIntelligence");
        const adminRes = await intelligenceMod.checkIsEvoAdmin();
        setIsEvoAdmin(adminRes.isAdmin);
      }
    } else {
      lastCheckedAdminUserIdRef.current = null;
      setIsEvoAdmin(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | null = null;

    void (async () => {
      const supabaseMod = await import("./lib/supabase");
      // Hydrate runtime config BEFORE subscribing so onAuthStateChange always attaches
      await supabaseMod.hydrateSupabaseRuntimeConfig();
      if (!active) return;

      await refreshSupabaseIdentityAndAdmin(true);
      if (!active) return;

      unsubscribe = supabaseMod.subscribeSupabaseAuthState((nextUser) => {
        if (!active) return;
        setSupabaseUser((prevUser) => {
          if (
            !nextUser ||
            (prevUser && prevUser.userId !== nextUser.userId)
          ) {
            void import("./services/supabaseScans").then((m) =>
              m.invalidateSavedCloudScansCache()
            );
          }
          return nextUser;
        });
        if (!nextUser) {
          lastCheckedAdminUserIdRef.current = null;
          setIsEvoAdmin(false);
          return;
        }
        if (lastCheckedAdminUserIdRef.current !== nextUser.userId) {
          void refreshSupabaseIdentityAndAdmin(true);
        }
      });
    })();

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [refreshSupabaseIdentityAndAdmin]);

  const [theme, setTheme] = useState<ThemeMode>(() => {
    if (typeof window === "undefined") return "light";
    const prefersDark =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
    return resolveInitialTheme(window.localStorage, prefersDark);
  });
  const initialStorageSnapshot = useMemo(
    () =>
      evaluateDashboardStorageState(
        "en",
        typeof window !== "undefined" ? window.localStorage : null
      ),
    []
  );

  const [ecoData, setEcoData] = useState<EcoData>(initialStorageSnapshot.ecoData);
  const ecoDataRef = useRef<EcoData>(ecoData);
  ecoDataRef.current = ecoData;

  const [savedSessions, setSavedSessions] = useState<YoloScanSession[]>(
    initialStorageSnapshot.savedSessions
  );
  const [cloudSyncTick, setCloudSyncTick] = useState<number>(0);
  const [ewasteRecords, setEWasteRecords] = useState<EWasteRecord[]>(() =>
    loadEWasteRecords(typeof window !== "undefined" ? window.localStorage : null)
  );
  const [dashboardStorageIssue, setDashboardStorageIssue] = useState<{
    kind: "corrupted" | "unavailable";
    technicalDetail: string;
  } | null>(initialStorageSnapshot.storageIssue);
  const dashboardStorageError = useMemo<StructuredErrorInfo | null>(
    () =>
      dashboardStorageIssue
        ? classifyScannerError(
            {
              code:
                dashboardStorageIssue.kind === "unavailable"
                  ? "DASHBOARD_STORAGE_UNAVAILABLE"
                  : "DASHBOARD_STORAGE_CORRUPTED",
              rawMessage: dashboardStorageIssue.technicalDetail,
            },
            language
          )
        : null,
    [dashboardStorageIssue, language]
  );

  const [recentVisits, setRecentVisits] = useState<RecentVisitItem[]>(() => {
    if (typeof window === "undefined") return [];
    const loaded = loadRecentVisits(window.localStorage);
    const validIds = new Set(initialStorageSnapshot.savedSessions.map((s) => s.id));
    return pruneMissingSavedScanVisits(loaded, validIds);
  });

  const [restoredSessionRequest, setRestoredSessionRequest] = useState<{
    id: number;
    session: YoloScanSession;
  } | null>(null);
  const [scannerHistoryRequest, setScannerHistoryRequest] = useState<{
    id: number;
  } | null>(null);
  const [scannerNewRequest, setScannerNewRequest] = useState<{
    id: number;
  } | null>(null);
  const [dashboardTabRequest, setDashboardTabRequest] = useState<{
    id: number;
    tab: DashboardTab;
  } | null>(null);
  const [missionTabRequest, setMissionTabRequest] = useState<{
    id: number;
    tab: MissionTab;
  } | null>(null);

  const [onboardingState, setOnboardingState] = useState<OnboardingState>(() =>
    loadOnboardingState(typeof window !== "undefined" ? window.localStorage : null)
  );
  const [welcomeOpen, setWelcomeOpen] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    const initialOnboarding = loadOnboardingState(window.localStorage);
    return shouldShowWelcomeOnLoad({
      state: initialOnboarding,
      search: window.location.search,
      hasPriorActivity:
        initialStorageSnapshot.ecoData.history.length > 0 ||
        initialStorageSnapshot.savedSessions.length > 0,
    });
  });
  const [tourOpen, setTourOpen] = useState<boolean>(false);
  const [tourMode, setTourMode] = useState<TourMode>("quick");
  const [tourStepIndex, setTourStepIndex] = useState<number>(0);
  const [scannerPresentationSnapshot, setScannerPresentationSnapshot] =
    useState<ScannerPresentationSnapshot | null>(null);
  const [presentationActionRequest, setPresentationActionRequest] = useState<{
    id: number;
    action: PresentationScannerAction;
  } | null>(null);

  // Track visited tabs so each heavy view mounts lazily on first visit and stays alive when switching back
  const [visitedSections, setVisitedSections] = useState<ReadonlySet<AppSectionId>>(
    () => new Set<AppSectionId>([activeSection])
  );
  const [hasVisitedIntelligence, setHasVisitedIntelligence] = useState<boolean>(
    () => intelligenceOpen
  );
  const [hasOpenedSearch, setHasOpenedSearch] = useState<boolean>(false);
  const [hasOpenedWelcome, setHasOpenedWelcome] = useState<boolean>(() => welcomeOpen);
  const [hasOpenedTour, setHasOpenedTour] = useState<boolean>(false);

  const setHasVisitedScanner = useCallback((visited: boolean) => {
    if (!visited) return;
    setVisitedSections((prev) => markSectionVisited(prev, "scanner"));
  }, []);

  useEffect(() => {
    setVisitedSections((prev) => markSectionVisited(prev, activeSection));
    if (activeSection !== "scanner") {
      scannerDeactivateRef.current?.();
    }
  }, [activeSection]);

  useEffect(() => {
    if (intelligenceOpen) {
      setHasVisitedIntelligence(true);
      scannerDeactivateRef.current?.();
    }
  }, [intelligenceOpen]);

  // Gently prefetch lazy JS section chunks during idle time after initial paint
  // (keeps startup lightweight and never downloads ONNX WASM until Scanner opens)
  useEffect(() => {
    return scheduleIdleSectionPrefetch(activeSection);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (searchOpen) setHasOpenedSearch(true);
  }, [searchOpen]);

  useEffect(() => {
    if (welcomeOpen) setHasOpenedWelcome(true);
  }, [welcomeOpen]);

  useEffect(() => {
    if (tourOpen) setHasOpenedTour(true);
  }, [tourOpen]);

  const [scannerContext, setScannerContext] = useState<{
    scanLabel: string | null;
    objectLabel: string | null;
    showingHistory: boolean;
  }>({
    scanLabel: null,
    objectLabel: null,
    showingHistory: false,
  });
  const [dashboardContext, setDashboardContext] = useState<{
    tabLabel: string;
    categoryLabel: string | null;
  }>({
    tabLabel: "Analytics Overview",
    categoryLabel: null,
  });
  const [missionTabLabel, setMissionTabLabel] = useState<string>("Workflow & UN SDGs");

  const [selectedMaterial, setSelectedMaterial] = useState<WasteCategory>("Plastic");
  const [centerCategory, setCenterCategory] = useState<WasteCategory>("Plastic");
  const [activeDetectedCategories, setActiveDetectedCategories] = useState<WasteCategory[]>([]);
  const [recentScannedItem, setRecentScannedItem] = useState<string | null>(null);
  const [ecoGuideRequest, setEcoGuideRequest] = useState<{
    id: number;
    prompt: string;
  } | null>(null);
  const [toasts, setToasts] = useState<ToastNotification[]>([]);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const wasOfflineRef = useRef<boolean>(false);

  const scannerFileInputRef = useRef<HTMLInputElement | null>(null);
  const scannerDeactivateRef = useRef<(() => void) | null>(null);
  const toastCounterRef = useRef<number>(0);
  const toastTimersRef = useRef<
    Map<number, { timerId: number | null; remaining: number; startedAt: number }>
  >(new Map());

  const t = TRANSLATIONS[language];

  const recentVisitsDirtyRef = useRef(false);

  const pushRecentVisit = useCallback(
    (entry: Omit<RecentVisitItem, "visitedAtIso">) => {
      recentVisitsDirtyRef.current = true;
      setRecentVisits((prev) => recordRecentVisit(prev, entry));
    },
    []
  );

  // Persist recent visits asynchronously after paint so tab clicks never block on localStorage I/O
  useEffect(() => {
    if (!recentVisitsDirtyRef.current || typeof window === "undefined") return;
    recentVisitsDirtyRef.current = false;
    saveRecentVisits(window.localStorage, recentVisits);
  }, [recentVisits]);

  const handleClearRecentVisits = useCallback(() => {
    recentVisitsDirtyRef.current = false;
    if (typeof window !== "undefined") {
      clearRecentVisits(window.localStorage);
    }
    setRecentVisits([]);
  }, []);

  const navigateToSection = useCallback(
    (section: AppSectionId, options?: { skipRecentRecord?: boolean }) => {
      setIntelligenceOpen(false);
      const group = getSectionGroup(section);
      lastSectionByGroupRef.current[group] = section;
      setActiveSection(section);

      if (typeof window !== "undefined") {
        const targetHash = `#${section}`;
        if (window.location.hash !== targetHash) {
          window.history.replaceState(null, "", targetHash);
        }
        window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
      }

      if (!options?.skipRecentRecord && section !== "home") {
        const labels: Record<AppSectionId, { title: string; subtitle: string }> = {
          home: { title: t.navHome, subtitle: t.sidebarGroupWorkspace },
          scanner: { title: t.navScanner, subtitle: "Multi-object AI detection" },
          materials: { title: t.navMaterials, subtitle: "8-stream sorting guide" },
          "saved-scans": { title: t.navSavedScans, subtitle: "Cloud & local scan archive" },
          ewaste: { title: t.navEWaste, subtitle: "Electronic waste stream & drop-offs" },
          dashboard: { title: t.navDashboard, subtitle: "EcoScore & analytics" },
          centres: { title: t.navCentres, subtitle: "Nearby drop-off locator" },
          mission: { title: t.navMission, subtitle: "Workflow, UN SDGs & FAQ" },
        };
        const meta = labels[section];
        pushRecentVisit({
          key: `section-${section}`,
          type: "section",
          title: meta.title,
          subtitle: meta.subtitle,
          section,
        });
      }
    },
    [pushRecentVisit, t]
  );

  const openIntelligencePortal = useCallback(() => {
    setIntelligenceOpen(true);
    if (typeof window !== "undefined") {
      if (window.location.hash !== "#intelligence") {
        window.history.replaceState(null, "", "#intelligence");
      }
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    }
  }, []);

  const handleSelectGroup = useCallback(
    (group: SidebarGroupId) => {
      const target =
        lastSectionByGroupRef.current[group] ?? getDefaultSectionForGroup(group);
      navigateToSection(target);
    },
    [navigateToSection]
  );

  // Sync URL hash back/forward changes
  useEffect(() => {
    const onHashChange = () => {
      const cleanHash = window.location.hash.replace(/^#/, "").trim().toLowerCase();
      if (cleanHash === "intelligence" || cleanHash === "evo-intelligence") {
        setIntelligenceOpen(true);
        window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
        return;
      }
      setIntelligenceOpen(false);
      const parsed = parseSectionFromHash(window.location.hash, "home");
      lastSectionByGroupRef.current[getSectionGroup(parsed)] = parsed;
      setActiveSection(parsed);
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const dismissToast = useCallback((id: number) => {
    const entry = toastTimersRef.current.get(id);
    if (entry?.timerId !== null && entry?.timerId !== undefined) {
      window.clearTimeout(entry.timerId);
    }
    toastTimersRef.current.delete(id);
    setToasts((prev) => dismissToastById(prev, id));
  }, []);

  const scheduleToastDismiss = useCallback(
    (id: number, delayMs: number) => {
      const existing = toastTimersRef.current.get(id);
      if (existing?.timerId !== null && existing?.timerId !== undefined) {
        window.clearTimeout(existing.timerId);
      }
      const timerId = window.setTimeout(() => {
        dismissToast(id);
      }, delayMs);
      toastTimersRef.current.set(id, {
        timerId,
        remaining: delayMs,
        startedAt: Date.now(),
      });
    },
    [dismissToast]
  );

  const handleToastPauseChange = useCallback(
    (id: number, paused: boolean) => {
      const entry = toastTimersRef.current.get(id);
      if (!entry) return;
      if (paused) {
        if (entry.timerId !== null) {
          window.clearTimeout(entry.timerId);
        }
        const elapsed = Date.now() - entry.startedAt;
        toastTimersRef.current.set(id, {
          timerId: null,
          remaining: Math.max(800, entry.remaining - elapsed),
          startedAt: Date.now(),
        });
      } else if (entry.timerId === null) {
        scheduleToastDismiss(id, entry.remaining);
      }
    },
    [scheduleToastDismiss]
  );

  const notify = useCallback(
    (notice: ToastInput) => {
      toastCounterRef.current += 1;
      const next = createToastRecord(notice, Date.now() + toastCounterRef.current);
      setToasts((prev) => {
        const updated = enqueueToast(prev, next);
        const keepIds = new Set(updated.map((item) => item.id));
        for (const [id, entry] of toastTimersRef.current.entries()) {
          if (!keepIds.has(id)) {
            if (entry.timerId !== null) window.clearTimeout(entry.timerId);
            toastTimersRef.current.delete(id);
          }
        }
        return updated;
      });
      scheduleToastDismiss(next.id, next.durationMs);
    },
    [scheduleToastDismiss]
  );

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const entry of timers.values()) {
        if (entry.timerId !== null) {
          window.clearTimeout(entry.timerId);
        }
      }
      timers.clear();
    };
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleOffline = () => {
      setIsOnline(false);
      wasOfflineRef.current = true;
      notify({
        type: "warning",
        title: language === "bn" ? "অফলাইন মোড সক্রিয়" : "You are offline",
        message:
          language === "bn"
            ? "ক্লাউড জেমিনি ও EvoGuide বন্ধ রয়েছে; লোকাল CV ও নির্দেশিকা কাজ করবে।"
            : "Cloud Gemini analysis and EvoGuide require internet. Local CV and Materials Guide still work.",
      });
    };
    const handleOnline = () => {
      setIsOnline(true);
      if (wasOfflineRef.current) {
        wasOfflineRef.current = false;
        notify({
          type: "info",
          title: language === "bn" ? "সংযোগ পুনরুদ্ধার হয়েছে" : "Connection restored",
          message:
            language === "bn"
              ? "ক্লাউড জেমিনি বিশ্লেষণ ও EvoGuide আবার ব্যবহার করা যাবে।"
              : "Cloud Gemini analysis and EvoGuide chat are available again.",
        });
      }
    };
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, [language, notify]);

  const themeTransitionTimerRef = useRef<number | null>(null);

  useEffect(() => {
    applyThemeToDocument(document, theme);
    saveThemePreference(window.localStorage, theme);
  }, [theme]);

  useEffect(() => {
    return () => {
      if (themeTransitionTimerRef.current !== null) {
        window.clearTimeout(themeTransitionTimerRef.current);
      }
    };
  }, []);

  // Apply global theme color transition strictly during an explicit theme toggle,
  // avoiding continuous style-recalculation overhead across thousands of nodes on every tab switch.
  const handleToggleTheme = useCallback(() => {
    if (typeof document !== "undefined") {
      document.documentElement.classList.add("theme-transitioning");
      if (themeTransitionTimerRef.current !== null) {
        window.clearTimeout(themeTransitionTimerRef.current);
      }
      themeTransitionTimerRef.current = window.setTimeout(() => {
        document.documentElement.classList.remove("theme-transitioning");
        themeTransitionTimerRef.current = null;
      }, 240);
    }
    setTheme((prev) => toggleThemeValue(prev));
  }, []);

  const handleToggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = toggleSidebarCollapsed(prev);
      saveSidebarCollapsed(window.localStorage, next);
      return next;
    });
  }, []);

  const handleToggleSidebarCompact = useCallback(() => {
    setSidebarCompact((prev) => {
      const next = toggleSidebarCompact(prev);
      saveSidebarCompact(window.localStorage, next);
      return next;
    });
  }, []);

  const handleStartScan = useCallback(() => {
    navigateToSection("scanner");
  }, [navigateToSection]);

  const handleExploreMaterials = useCallback(() => {
    navigateToSection("materials");
  }, [navigateToSection]);

  const handleSelectMaterial = useCallback(
    (category: WasteCategory, navigateToGuide = true) => {
      const info = MATERIAL_DATABASE[category];
      setSelectedMaterial(category);
      pushRecentVisit({
        key: `material-${category}`,
        type: "material",
        title: language === "bn" ? `${info.nameBn} (${info.name})` : info.name,
        subtitle: `${info.code} · Materials Guide`,
        section: "materials",
        materialCategory: category,
      });
      if (navigateToGuide) {
        navigateToSection("materials", { skipRecentRecord: true });
      }
    },
    [language, navigateToSection, pushRecentVisit]
  );

  const handleFindCentersForCategory = useCallback(
    (category: WasteCategory) => {
      setCenterCategory(category);
      navigateToSection("centres");
      window.setTimeout(() => {
        const input = document.getElementById("recycling-location-input");
        input?.focus({ preventScroll: true });
      }, 250);
    },
    [navigateToSection]
  );

  const handleSaveScanSession = useCallback(
    (session: YoloScanSession): boolean => {
      const { sessions, saved } = saveScanSession(window.localStorage, session);
      setSavedSessions(sessions);

      const detectedCats = getDetectedCategoriesFromSession(session);
      if (detectedCats.length > 0) {
        setActiveDetectedCategories(detectedCats);
      }

      const first = session.objects[0];
      if (first) {
        if (first.analysis?.dashboardCategory) {
          setSelectedMaterial(first.analysis.dashboardCategory);
          setCenterCategory(first.analysis.dashboardCategory);
        }
        const summaryLabel =
          session.objects.length === 1
            ? `${first.analysis?.refinedTitle || first.displayLabel} (${first.detectedClass})`
            : `${session.objects.length} items (${session.objects
                .slice(0, 3)
                .map((o) => o.analysis?.refinedTitle || o.displayLabel)
                .join(", ")})`;
        setRecentScannedItem(summaryLabel);
      }

      if (saved) {
        pushRecentVisit({
          key: `scan-${session.id}`,
          type: "scan",
          title: session.imageLabel || "Saved Scan",
          subtitle: `${session.totalObjects} ${session.totalObjects === 1 ? "object" : "objects"} · ${session.scannedAtLabel}`,
          section: "scanner",
          sessionId: session.id,
        });
      } else {
        notify({
          type: "warning",
          title: language === "bn" ? "লোকাল স্টোরেজ পূর্ণ" : "Browser storage limit reached",
          message:
            language === "bn"
              ? "স্ক্যানটি এই সেশনে দৃশ্যমান থাকবে, তবে ব্রাউজারে স্থায়ীভাবে সংরক্ষণ করা যায়নি।"
              : "Scan stays active in this tab, but browser storage could not persist it.",
        });
      }

      return saved;
    },
    [language, notify, pushRecentVisit]
  );

  const handleDeleteScanSession = useCallback(
    (sessionId: string) => {
      const next = deleteScanSession(window.localStorage, sessionId);
      setSavedSessions(next);
      const validIds = new Set(next.map((s) => s.id));
      setRecentVisits((prev) => {
        const pruned = pruneMissingSavedScanVisits(prev, validIds);
        saveRecentVisits(window.localStorage, pruned);
        return pruned;
      });
      notify({
        type: "info",
        title: language === "bn" ? "সংরক্ষিত স্ক্যান মুছে ফেলা হয়েছে" : "Saved scan removed",
        message:
          language === "bn"
            ? "স্ক্যান সেশনটি স্থানীয় ইতিহাস থেকে মুছে ফেলা হয়েছে।"
            : "Removed scan session from local history.",
      });
    },
    [language, notify]
  );

  const handleLogDetectedObjects = useCallback(
    (
      objects: Array<{
        itemName: string;
        category: WasteCategory;
        confidence: number;
        isUncertain: boolean;
      }>
    ) => {
      const outcome = recordMultiObjectScan(ecoDataRef.current, objects);
      ecoDataRef.current = outcome.nextData;
      setEcoData(outcome.nextData);
      const savedOk = saveEcoData(window.localStorage, outcome.nextData);
      if (!savedOk) {
        notify({
          type: "warning",
          title: language === "bn" ? "স্কোর সংরক্ষণ ব্যর্থ হয়েছে" : "Browser storage limit reached",
          message:
            language === "bn"
              ? "আপনার ব্রাউজার স্টোরেজ সীমা পূর্ণ হওয়ায় স্কোর স্থায়ীভাবে সংরক্ষণ করা যায়নি।"
              : "Your EcoScore updated for this session, but local browser storage could not persist it.",
        });
      }

      const first = objects[0];
      if (first) {
        setSelectedMaterial(first.category);
        setCenterCategory(first.category);
      }

      return {
        pointsEarned: outcome.pointsEarned,
        dailyBonusAwarded: outcome.dailyBonusAwarded,
      };
    },
    [language, notify]
  );

  const handleRecordEWasteDetections = useCallback(
    (incoming: EWasteRecord[]) => {
      if (incoming.length === 0) return;
      setEWasteRecords((prev) => {
        const merged = mergeEWasteRecords(prev, incoming);
        if (merged.addedCount === 0) return prev;
        if (typeof window !== "undefined") {
          saveEWasteRecords(window.localStorage, merged.records);
        }
        return merged.records;
      });
    },
    []
  );

  const handleUpdateEWasteStatus = useCallback(
    (recordId: string, status: EWasteManagementStatus, userConfirmed: boolean) => {
      setEWasteRecords((prev) => {
        const next = updateEWasteRecordStatus(prev, recordId, status, userConfirmed);
        if (typeof window !== "undefined") {
          saveEWasteRecords(window.localStorage, next);
        }
        return next;
      });
      notify({
        type: "success",
        title: language === "bn" ? "ই-বর্জ্যের অবস্থা হালনাগাদ হয়েছে" : "E-Waste status updated",
        message:
          language === "bn"
            ? "আপনার ব্যবস্থাপনা অবস্থা স্থানীয়ভাবে সংরক্ষিত হয়েছে।"
            : "Your management status has been saved locally.",
      });
    },
    [language, notify]
  );

  const handleDeleteEWasteRecord = useCallback(
    (recordId: string) => {
      setEWasteRecords((prev) => {
        const next = prev.filter((r) => r.id !== recordId);
        if (typeof window !== "undefined") {
          saveEWasteRecords(window.localStorage, next);
        }
        return next;
      });
      notify({
        type: "info",
        title: language === "bn" ? "ই-বর্জ্য রেকর্ড মুছে ফেলা হয়েছে" : "E-Waste record removed",
        message:
          language === "bn"
            ? "আইটেমটি ই-বর্জ্য তালিকা থেকে সরানো হয়েছে।"
            : "Removed item from your E-Waste management log.",
      });
    },
    [language, notify]
  );

  const handleClearEWasteRecords = useCallback(() => {
    setEWasteRecords([]);
    if (typeof window !== "undefined") {
      saveEWasteRecords(window.localStorage, []);
    }
    notify({
      type: "info",
      title: language === "bn" ? "ই-বর্জ্য ইতিহাস পরিষ্কার হয়েছে" : "E-Waste log cleared",
      message:
        language === "bn"
          ? "সব সংরক্ষিত ই-বর্জ্য রেকর্ড মুছে ফেলা হয়েছে।"
          : "All stored E-Waste management records have been cleared.",
    });
  }, [language, notify]);

  const handleOpenSavedSession = useCallback(
    (session: YoloScanSession) => {
      setRestoredSessionRequest({
        id: Date.now(),
        session,
      });
      pushRecentVisit({
        key: `scan-${session.id}`,
        type: "scan",
        title: session.imageLabel || "Saved Scan",
        subtitle: `${session.totalObjects} ${session.totalObjects === 1 ? "object" : "objects"} · ${session.scannedAtLabel}`,
        section: "scanner",
        sessionId: session.id,
      });
      navigateToSection("scanner", { skipRecentRecord: true });
    },
    [navigateToSection, pushRecentVisit]
  );

  const handleRunQuickAction = useCallback(
    (actionId: QuickActionId) => {
      const token = Date.now();
      if (actionId === "new-scan") {
        setScannerNewRequest({ id: token });
        navigateToSection("scanner");
      } else if (actionId === "open-materials") {
        navigateToSection("materials");
      } else if (actionId === "view-dashboard") {
        setDashboardTabRequest({ id: token, tab: "overview" });
        navigateToSection("dashboard");
      } else if (actionId === "saved-scans") {
        navigateToSection("saved-scans");
      }
    },
    [navigateToSection]
  );

  const updateOnboarding = useCallback(
    (patch: Partial<OnboardingState>) => {
      setOnboardingState((prev) => {
        const next = saveOnboardingState(
          typeof window !== "undefined" ? window.localStorage : null,
          { ...prev, ...patch }
        );
        return next;
      });
    },
    []
  );

  const handleWelcomeSkip = useCallback(() => {
    setWelcomeOpen(false);
    updateOnboarding({ welcomeStatus: "skipped" });
  }, [updateOnboarding]);

  const handleOpenWelcome = useCallback(() => {
    setTourOpen(false);
    setWelcomeOpen(true);
  }, []);

  const warmTourChunks = useCallback(() => {
    prefetchAllNavigationChunks();
  }, []);

  const handleStartQuickTour = useCallback(() => {
    setWelcomeOpen(false);
    updateOnboarding({ welcomeStatus: "completed" });
    setHasVisitedScanner(true);
    navigateToSection("scanner", { skipRecentRecord: true });
    setTourMode("quick");
    setTourStepIndex(0);
    setTourOpen(true);
    warmTourChunks();
  }, [navigateToSection, updateOnboarding, warmTourChunks]);

  const handleStartPresentation = useCallback(() => {
    setWelcomeOpen(false);
    updateOnboarding({ welcomeStatus: "completed" });
    setHasVisitedScanner(true);
    navigateToSection("scanner", { skipRecentRecord: true });
    setTourMode("presentation");
    setTourStepIndex(0);
    setTourOpen(true);
    warmTourChunks();
  }, [navigateToSection, updateOnboarding, warmTourChunks]);

  const handleStartBatchGuide = useCallback(() => {
    setWelcomeOpen(false);
    updateOnboarding({ welcomeStatus: "completed" });
    setHasVisitedScanner(true);
    navigateToSection("scanner", { skipRecentRecord: true });
    setTourMode("batch");
    setTourStepIndex(0);
    setTourOpen(true);
    warmTourChunks();
  }, [navigateToSection, updateOnboarding, warmTourChunks]);

  const handleRestartTour = useCallback(() => {
    setTourStepIndex(0);
    setHasVisitedScanner(true);
    navigateToSection("scanner", { skipRecentRecord: true });
  }, [navigateToSection]);

  const handleTriggerScannerAction = useCallback(
    (action: PresentationScannerAction) => {
      setHasVisitedScanner(true);
      if (activeSection !== "scanner") {
        navigateToSection("scanner", { skipRecentRecord: true });
      }
      setPresentationActionRequest({
        id: Date.now(),
        action,
      });
    },
    [activeSection, navigateToSection]
  );

  const handleTourNavigateSection = useCallback(
    (section: AppSectionId) => {
      navigateToSection(section, { skipRecentRecord: true });
    },
    [navigateToSection]
  );

  const handleFinishTour = useCallback(() => {
    setTourOpen(false);
    updateOnboarding(
      tourMode === "presentation"
        ? {
            tourStatus: "completed",
            presentationStatus: "completed",
            welcomeStatus: "completed",
          }
        : {
            tourStatus: "completed",
            quickTourStatus: "completed",
            welcomeStatus: "completed",
          }
    );
    notify({
      type: "success",
      title:
        tourMode === "presentation"
          ? language === "bn"
            ? "প্রেজেন্টেশন সম্পন্ন হয়েছে"
            : "Presentation finished"
          : tourMode === "batch"
            ? language === "bn"
              ? "ব্যাচ স্ক্যানিং গাইড সম্পন্ন হয়েছে"
              : "Batch Scanning Guide completed"
            : language === "bn"
              ? "কুইক ট্যুর সম্পন্ন হয়েছে"
              : "Quick tour completed",
      message:
        language === "bn"
          ? "যেকোনো সময় Help (?) বাটন থেকে আবার চালু করতে পারবেন।"
          : "You can relaunch Quick Tour or Presentation Mode anytime from the Help (?) button.",
    });
  }, [language, notify, tourMode, updateOnboarding]);

  const handleSkipTour = useCallback(() => {
    setTourOpen(false);
    updateOnboarding(
      tourMode === "presentation"
        ? {
            tourStatus: "skipped",
            presentationStatus: "skipped",
            welcomeStatus: "completed",
          }
        : {
            tourStatus: "skipped",
            quickTourStatus: "skipped",
            welcomeStatus: "completed",
          }
    );
  }, [tourMode, updateOnboarding]);

  const handleDismissScannerIntro = useCallback(() => {
    updateOnboarding({ scannerIntroDismissed: true });
  }, [updateOnboarding]);

  const handleRestoreScannerIntro = useCallback(() => {
    updateOnboarding({ scannerIntroDismissed: false });
    navigateToSection("scanner");
  }, [navigateToSection, updateOnboarding]);

  const handleOpenFaq = useCallback(() => {
    setMissionTabRequest({ id: Date.now(), tab: "faq" });
    navigateToSection("mission");
  }, [navigateToSection]);

  const handleSelectRecentVisit = useCallback(
    (visit: RecentVisitItem) => {
      if (visit.type === "scan" && visit.sessionId) {
        const target = savedSessions.find((s) => s.id === visit.sessionId);
        if (target) {
          handleOpenSavedSession(target);
        } else {
          handleRunQuickAction("saved-scans");
        }
        return;
      }

      if (visit.type === "material" && visit.materialCategory) {
        handleSelectMaterial(visit.materialCategory, true);
        return;
      }

      navigateToSection(visit.section);
    },
    [
      handleOpenSavedSession,
      handleRunQuickAction,
      handleSelectMaterial,
      navigateToSection,
      savedSessions,
    ]
  );

  // Global Keyboard Shortcuts: Ctrl+K / Cmd+K for Universal Search + 1-6, N, H
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
        return;
      }

      if (searchOpen) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (document.querySelector('[role="dialog"]')) {
        return;
      }

      const lowerKey = e.key.toLowerCase();
      if (lowerKey === "n") {
        e.preventDefault();
        handleRunQuickAction("new-scan");
        return;
      }
      if (lowerKey === "h") {
        e.preventDefault();
        handleRunQuickAction("saved-scans");
        return;
      }

      const shortcutTarget = resolveSectionFromShortcut(e.key);
      if (shortcutTarget) {
        navigateToSection(shortcutTarget);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleRunQuickAction, navigateToSection, searchOpen]);

  const handleAskEcoGuideAboutObject = useCallback((obj: YoloDetectedObject) => {
    const label = obj.analysis?.refinedTitle || obj.displayLabel;
    const material = obj.analysis?.materialType || obj.detectedClass;
    setRecentScannedItem(`${label} (ONNX: ${obj.detectedClass} · ${material})`);
    setEcoGuideRequest({
      id: Date.now(),
      prompt: `How should I prepare, recycle, or dispose of this ${label} (segmented as "${obj.detectedClass}", material: ${material})?`,
    });
  }, []);

  const handleClearHistory = useCallback(() => {
    const fresh = getDefaultEcoData();
    setEcoData(fresh);
    saveEcoData(window.localStorage, fresh);
    clearScanSessions(window.localStorage);
    setSavedSessions([]);
    setDashboardStorageIssue(null);
    setActiveDetectedCategories([]);
    setRecentVisits((prev) => {
      const pruned = pruneMissingSavedScanVisits(prev, new Set());
      saveRecentVisits(window.localStorage, pruned);
      return pruned;
    });
    notify({
      type: "info",
      title: language === "bn" ? "স্থানীয় ইতিহাস মুছে ফেলা হয়েছে" : "Local history cleared",
      message:
        language === "bn"
          ? "আপনার ইকোস্কোর, স্ক্যান সেশন এবং কার্যকলাপের লগ রিসেট হয়েছে।"
          : "Your EcoScore, scan sessions, and activity logs have been reset.",
    });
  }, [language, notify]);

  const handleRetryDashboardStorage = useCallback(() => {
    const storage = typeof window !== "undefined" ? window.localStorage : null;
    const reloaded = evaluateDashboardStorageState(language, storage);
    setEcoData(reloaded.ecoData);
    setSavedSessions(reloaded.savedSessions);
    setDashboardStorageIssue(reloaded.storageIssue);
    if (!reloaded.storageIssue) {
      notify({
        type: "success",
        title: language === "bn" ? "ড্যাশবোর্ড ডেটা পুনরুদ্ধার হয়েছে" : "Dashboard data reloaded",
        message:
          language === "bn"
            ? "সংরক্ষিত ইতিহাস ও সেশন সফলভাবে পড়া হয়েছে।"
            : "Saved EcoScore history and scan sessions loaded cleanly.",
      });
    } else {
      notify({
        type: "warning",
        title: language === "bn" ? "স্টোরেজ এখনো পঠনযোগ্য নয়" : "Storage still unreadable",
        message:
          language === "bn"
            ? "সংরক্ষিত ব্রাউজার ডেটা এখনো ক্ষতিগ্রস্ত। পরিষ্কারভাবে শুরু করতে রিসেট করুন।"
            : "Saved browser storage could still not be parsed. Reset local storage to start cleanly.",
      });
    }
  }, [language, notify]);

  const handleResetCorruptedStorage = useCallback(() => {
    const fresh = getDefaultEcoData();
    setEcoData(fresh);
    saveEcoData(window.localStorage, fresh);
    clearScanSessions(window.localStorage);
    setSavedSessions([]);
    setDashboardStorageIssue(null);
    notify({
      type: "info",
      title: language === "bn" ? "ক্ষতিগ্রস্ত ডেটা রিসেট হয়েছে" : "Local storage reset",
      message:
        language === "bn"
          ? "ড্যাশবোর্ড পরিষ্কার অবস্থায় রিসেট করা হয়েছে।"
          : "Dashboard storage has been reset to a clean state.",
    });
  }, [language, notify]);

  const breadcrumbSegments = useMemo<BreadcrumbSegment[]>(() => {
    if (intelligenceOpen) {
      return [
        {
          id: "group-workspace",
          label: "Workspace",
          isCurrent: false,
          onClick: () => navigateToSection("home"),
        },
        {
          id: "section-intelligence",
          label: "EVO Intelligence",
          isCurrent: true,
        },
      ];
    }
    const sectionTitles: Record<AppSectionId, string> = {
      home: t.navHome,
      scanner: t.navScanner,
      materials: t.navMaterials,
      "saved-scans": t.navSavedScans,
      ewaste: t.navEWaste,
      dashboard: t.navDashboard,
      centres: t.navCentres,
      mission: t.navMission,
    };
    const group = getSectionGroup(activeSection);
    const groupLabel =
      group === "workspace" ? t.sidebarGroupWorkspace : t.sidebarGroupRecovery;
    const materialInfo = MATERIAL_DATABASE[selectedMaterial];

    const nodes = buildWorkspaceBreadcrumbs({
      activeSection,
      groupLabel,
      sectionLabel: sectionTitles[activeSection],
      selectedMaterialLabel:
        language === "bn" ? materialInfo.nameBn : materialInfo.name,
      selectedMaterialCode: materialInfo.code,
      activeScanLabel: scannerContext.showingHistory
        ? `Saved Scans (${savedSessions.length})`
        : scannerContext.scanLabel,
      activeScanObjectLabel: scannerContext.objectLabel,
      dashboardTabLabel: dashboardContext.tabLabel,
      dashboardCategoryLabel: dashboardContext.categoryLabel,
      centresCategoryLabel: MATERIAL_DATABASE[centerCategory].name,
      missionTabLabel,
    });

    return nodes.map((node) => ({
      id: node.id,
      label: node.label,
      isCurrent: node.isCurrent,
      onClick: node.isCurrent
        ? undefined
        : node.targetGroup
          ? () => handleSelectGroup(node.targetGroup!)
          : node.targetSection
            ? () => navigateToSection(node.targetSection!)
            : node.id === "detail-scan"
              ? () =>
                  document.getElementById("scanner")?.scrollIntoView({
                    behavior: "smooth",
                    block: "start",
                  })
              : undefined,
    }));
  }, [
    activeSection,
    centerCategory,
    dashboardContext.categoryLabel,
    dashboardContext.tabLabel,
    handleSelectGroup,
    intelligenceOpen,
    language,
    missionTabLabel,
    navigateToSection,
    savedSessions.length,
    scannerContext.objectLabel,
    scannerContext.scanLabel,
    scannerContext.showingHistory,
    selectedMaterial,
    t.navCentres,
    t.navDashboard,
    t.navEWaste,
    t.navHome,
    t.navMaterials,
    t.navMission,
    t.navSavedScans,
    t.navScanner,
    t.sidebarGroupRecovery,
    t.sidebarGroupWorkspace,
  ]);

  const mobileSubLabel = useMemo(() => {
    if (activeSection === "materials") {
      return MATERIAL_DATABASE[selectedMaterial].name;
    }
    if (activeSection === "scanner" && scannerContext.scanLabel) {
      return scannerContext.scanLabel;
    }
    if (activeSection === "centres") {
      return MATERIAL_DATABASE[centerCategory].name;
    }
    return null;
  }, [activeSection, centerCategory, scannerContext.scanLabel, selectedMaterial]);

  // Stabilize callbacks & derived values so React.memo wrappers (Sidebar, TopBar, Footer) and active views avoid unnecessary re-renders
  const handleNavigateHome = useCallback(
    () => navigateToSection("home"),
    [navigateToSection]
  );
  const handleNavigateDashboard = useCallback(
    () => navigateToSection("dashboard"),
    [navigateToSection]
  );
  const handleNavigateCentres = useCallback(
    () => navigateToSection("centres"),
    [navigateToSection]
  );
  const handleQuickScanAction = useCallback(
    () => handleRunQuickAction("new-scan"),
    [handleRunQuickAction]
  );
  const handleOpenSearchModal = useCallback(() => setSearchOpen(true), []);
  const handleCloseSearchModal = useCallback(() => setSearchOpen(false), []);
  const handleOpenAccountModal = useCallback(() => setAccountModalOpen(true), []);
  const handleCloseAccountModal = useCallback(() => setAccountModalOpen(false), []);
  const handleSelectMaterialAndNavigate = useCallback(
    (cat: WasteCategory) => handleSelectMaterial(cat, true),
    [handleSelectMaterial]
  );
  const handleSelectMaterialOnly = useCallback(
    (cat: WasteCategory) => handleSelectMaterial(cat, false),
    [handleSelectMaterial]
  );
  const handleCloudScanSaved = useCallback(
    () => setCloudSyncTick((prev) => prev + 1),
    []
  );

  const distinctCategoriesCount = useMemo(
    () => new Set(ecoData.history.map((item) => item.category)).size,
    [ecoData.history]
  );

  const accountLabel = useMemo(() => {
    if (!supabaseUser) return "Account Sign In";
    return supabaseUser.isAnonymous
      ? "Guest Session"
      : supabaseUser.email || "Signed In";
  }, [supabaseUser]);

  return (
    <GeminiSessionProvider>
    <MotionConfig reducedMotion="user">
      <div
        className="min-h-screen bg-[var(--eco-canvas)] text-[var(--eco-ink)] lg:flex"
        data-active-section={activeSection}
        data-active-group={getSectionGroup(activeSection)}
      >
        <Sidebar
          activeSection={activeSection}
          activeSubLabel={mobileSubLabel}
          onSelectSection={navigateToSection}
          onPrefetchSection={prefetchSectionChunk}
          language={language}
          onLanguageChange={setLanguage}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          collapsed={sidebarCollapsed}
          onToggleCollapsed={handleToggleSidebarCollapsed}
          compact={sidebarCompact}
          onToggleCompact={handleToggleSidebarCompact}
          onScanClick={handleQuickScanAction}
          onOpenSearch={handleOpenSearchModal}
          onRunQuickAction={handleRunQuickAction}
          onOpenWelcome={handleOpenWelcome}
          onStartTour={handleStartQuickTour}
          onStartPresentation={handleStartPresentation}
          onStartBatchGuide={handleStartBatchGuide}
          onShowScannerIntro={handleRestoreScannerIntro}
          onOpenFaq={handleOpenFaq}
          recentVisits={recentVisits}
          onSelectRecentVisit={handleSelectRecentVisit}
          onClearRecentVisits={handleClearRecentVisits}
          totalScans={ecoData.history.length}
          savedScansCount={savedSessions.length}
          detectedStreamCount={activeDetectedCategories.length}
          ewasteCount={ewasteRecords.length}
          isEvoAdmin={isEvoAdmin}
          intelligenceActive={intelligenceOpen}
          onOpenIntelligence={openIntelligencePortal}
          onOpenAccount={handleOpenAccountModal}
          accountLabel={accountLabel}
        />

        <div className="flex min-h-screen min-w-0 flex-1 flex-col">
          <WorkspaceTopBar
            language={language}
            activeSection={activeSection}
            breadcrumbSegments={breadcrumbSegments}
            onSelectSection={navigateToSection}
            onPrefetchSection={prefetchSectionChunk}
            onSelectGroup={handleSelectGroup}
            onOpenSearch={handleOpenSearchModal}
            onRunQuickAction={handleRunQuickAction}
            onOpenWelcome={handleOpenWelcome}
            onStartTour={handleStartQuickTour}
            onStartPresentation={handleStartPresentation}
            onStartBatchGuide={handleStartBatchGuide}
            onShowScannerIntro={handleRestoreScannerIntro}
            onOpenFaq={handleOpenFaq}
            savedScansCount={savedSessions.length}
            isOnline={isOnline}
          />

          {!isOnline && (
            <div
              role="alert"
              data-testid="offline-status-banner"
              className="border-b border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] px-4 py-2 text-xs text-[var(--eco-warn-text)] sm:px-6"
            >
              <div className="mx-auto flex max-w-7xl items-center gap-2">
                <WifiOff className="h-3.5 w-3.5 shrink-0 text-[var(--eco-warn-accent)]" aria-hidden="true" />
                <p className="font-medium">
                  {language === "bn"
                    ? "অফলাইন: ক্লাউড জেমিনি বিশ্লেষণ এবং EvoGuide চ্যাট ইন্টারনেট ছাড়া চলবে না, তবে লোকাল CV স্ক্যানার এবং উপাদান নির্দেশিকা ব্যবহার করা যাবে।"
                    : "Offline mode: Cloud Gemini analysis and EvoGuide chat require an internet connection. Local CV scanning and the Materials Guide remain available."}
                </p>
              </div>
            </div>
          )}

          <main className="flex-1 pb-12">
            {/* Visited-Tab Keep-Alive Architecture: each section mounts lazily on first visit,
                preserves DOM/state across revisits (ONNX, batch queue, Leaflet map, search filters, charts),
                and freezes React reconciliation while hidden via KeepAliveView. */}
            {visitedSections.has("home") && (
              <KeepAliveView
                sectionId="home"
                active={!intelligenceOpen && activeSection === "home"}
              >
                <HeroSection
                  language={language}
                  onStartScan={handleStartScan}
                  onExploreMaterials={handleExploreMaterials}
                  onSelectMaterial={handleSelectMaterialAndNavigate}
                  onNavigateSection={navigateToSection}
                  onPrefetchSection={prefetchSectionChunk}
                  onRunQuickAction={handleRunQuickAction}
                  recentVisits={recentVisits}
                  onSelectRecentVisit={handleSelectRecentVisit}
                  onClearRecentVisits={handleClearRecentVisits}
                  totalScans={ecoData.history.length}
                  ecoScore={ecoData.score}
                  savedScansCount={savedSessions.length}
                  detectedStreamCount={activeDetectedCategories.length}
                />
              </KeepAliveView>
            )}

            {visitedSections.has("scanner") && (
              <KeepAliveView
                sectionId="scanner"
                active={!intelligenceOpen && activeSection === "scanner"}
              >
                <Suspense fallback={<ScannerSkeleton language={language} />}>
                  <ScannerSection
                    language={language}
                    isOnline={isOnline}
                    savedSessions={savedSessions}
                    restoredSessionRequest={restoredSessionRequest}
                    openHistoryTrayRequest={scannerHistoryRequest}
                    newScanRequest={scannerNewRequest}
                    presentationActionRequest={presentationActionRequest}
                    onPresentationSnapshotChange={setScannerPresentationSnapshot}
                    scannerIntroDismissed={onboardingState.scannerIntroDismissed}
                    onDismissScannerIntro={handleDismissScannerIntro}
                    onRestoreScannerIntro={handleRestoreScannerIntro}
                    onActiveScanContextChange={setScannerContext}
                    onNavigateHome={handleNavigateHome}
                    onSaveScanSession={handleSaveScanSession}
                    onDeleteScanSession={handleDeleteScanSession}
                    onLogDetectedObjects={handleLogDetectedObjects}
                    onDetectedCategoriesChange={setActiveDetectedCategories}
                    onFindCentersForCategory={handleFindCentersForCategory}
                    onOpenDisposalGuide={handleSelectMaterialAndNavigate}
                    onAskEcoGuideAboutObject={handleAskEcoGuideAboutObject}
                    onRecordEWasteDetections={handleRecordEWasteDetections}
                    onCloudScanSaved={handleCloudScanSaved}
                    onNotify={notify}
                    fileInputRef={scannerFileInputRef}
                    deactivateHandlerRef={scannerDeactivateRef}
                  />
                </Suspense>
              </KeepAliveView>
            )}

            {visitedSections.has("materials") && (
              <KeepAliveView
                sectionId="materials"
                active={!intelligenceOpen && activeSection === "materials"}
              >
                <Suspense fallback={<MaterialsSkeleton language={language} />}>
                  <MaterialsSection
                    language={language}
                    selectedCategory={selectedMaterial}
                    onSelectCategory={handleSelectMaterialOnly}
                    onFindCenters={handleFindCentersForCategory}
                    onNavigateHome={handleNavigateHome}
                  />
                </Suspense>
              </KeepAliveView>
            )}

            {visitedSections.has("saved-scans") && (
              <KeepAliveView
                sectionId="saved-scans"
                active={!intelligenceOpen && activeSection === "saved-scans"}
              >
                <Suspense
                  fallback={
                    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
                      <SavedScansSkeleton language={language} />
                    </div>
                  }
                >
                  <SavedScansSection
                    language={language}
                    isOnline={isOnline}
                    authUserId={supabaseUser?.userId ?? null}
                    cloudSyncTick={cloudSyncTick}
                    localSavedSessions={savedSessions}
                    onOpenSavedSession={handleOpenSavedSession}
                    onDeleteLocalSession={handleDeleteScanSession}
                    onStartScan={handleStartScan}
                    onNotify={notify}
                  />
                </Suspense>
              </KeepAliveView>
            )}

            {visitedSections.has("ewaste") && (
              <KeepAliveView
                sectionId="ewaste"
                active={!intelligenceOpen && activeSection === "ewaste"}
              >
                <Suspense fallback={<DashboardSkeleton language={language} />}>
                  <EWasteSection
                    language={language}
                    records={ewasteRecords}
                    savedSessions={savedSessions}
                    onUpdateStatus={handleUpdateEWasteStatus}
                    onDeleteRecord={handleDeleteEWasteRecord}
                    onClearAllRecords={handleClearEWasteRecords}
                    onStartScan={handleStartScan}
                    onOpenSavedSession={handleOpenSavedSession}
                    onNotify={notify}
                  />
                </Suspense>
              </KeepAliveView>
            )}

            {visitedSections.has("dashboard") && (
              <KeepAliveView
                sectionId="dashboard"
                active={!intelligenceOpen && activeSection === "dashboard"}
              >
                <Suspense fallback={<DashboardSkeleton language={language} />}>
                  <DashboardSection
                    language={language}
                    ecoData={ecoData}
                    savedSessions={savedSessions}
                    storageError={dashboardStorageError}
                    onRetryStorage={handleRetryDashboardStorage}
                    onResetCorruptedStorage={handleResetCorruptedStorage}
                    externalTabRequest={dashboardTabRequest}
                    onActiveContextChange={setDashboardContext}
                    onOpenSavedSession={handleOpenSavedSession}
                    onDeleteSavedSession={handleDeleteScanSession}
                    onClearHistory={handleClearHistory}
                    onStartScan={handleStartScan}
                    onNavigateHome={handleNavigateHome}
                  />
                </Suspense>
              </KeepAliveView>
            )}

            {visitedSections.has("centres") && (
              <KeepAliveView
                sectionId="centres"
                active={!intelligenceOpen && activeSection === "centres"}
              >
                <Suspense fallback={<CentresSkeleton language={language} />}>
                  <RecyclingCentersSection
                    language={language}
                    selectedCategory={centerCategory}
                    detectedCategories={activeDetectedCategories}
                    onSelectCategory={setCenterCategory}
                    onNavigateImpact={handleNavigateDashboard}
                    onNotify={notify}
                    isActive={!intelligenceOpen && activeSection === "centres"}
                  />
                </Suspense>
              </KeepAliveView>
            )}

            {visitedSections.has("mission") && (
              <KeepAliveView
                sectionId="mission"
                active={!intelligenceOpen && activeSection === "mission"}
              >
                <Suspense fallback={<MissionSkeleton language={language} />}>
                  <MissionAndFaqSection
                    language={language}
                    totalScans={ecoData.history.length}
                    distinctCategoriesCount={distinctCategoriesCount}
                    ecoScore={ecoData.score}
                    externalTabRequest={missionTabRequest}
                    onStartScan={handleStartScan}
                    onOpenCentres={handleNavigateCentres}
                    onNavigateImpact={handleNavigateDashboard}
                    onTabChange={setMissionTabLabel}
                  />
                </Suspense>
              </KeepAliveView>
            )}

            {/* Admin-Gated EVO Intelligence Portal (kept alive once opened) */}
            {hasVisitedIntelligence && (
              <KeepAliveView sectionId="intelligence" active={intelligenceOpen}>
                <Suspense fallback={<DashboardSkeleton language={language} />}>
                  <EvoIntelligenceSection
                    onAdminStateChange={setIsEvoAdmin}
                    onNotify={notify}
                  />
                </Suspense>
              </KeepAliveView>
            )}
          </main>

          <FooterAndBackToTop
            language={language}
            activeSection={activeSection}
            onSelectSection={navigateToSection}
            onPrefetchSection={prefetchSectionChunk}
            onLanguageChange={setLanguage}
            sidebarCollapsed={sidebarCollapsed}
          />
        </div>

        {hasOpenedSearch && (
          <Suspense fallback={null}>
            <UniversalSearchModal
              open={searchOpen}
              onClose={handleCloseSearchModal}
              language={language}
              savedSessions={savedSessions}
              recentVisits={recentVisits}
              onSelectSection={navigateToSection}
              onSelectMaterial={handleSelectMaterialAndNavigate}
              onOpenSavedSession={handleOpenSavedSession}
              onRunQuickAction={handleRunQuickAction}
              onSelectRecentVisit={handleSelectRecentVisit}
            />
          </Suspense>
        )}

        <Suspense fallback={null}>
          <EcoGuideChat
            language={language}
            recentItemLabel={recentScannedItem}
            externalRequest={ecoGuideRequest}
            isOnline={isOnline}
          />
        </Suspense>

        {hasOpenedWelcome && (
          <Suspense fallback={null}>
            <WelcomeModal
              open={welcomeOpen}
              language={language}
              onLanguageChange={setLanguage}
              onStartQuickTour={handleStartQuickTour}
              onStartPresentation={handleStartPresentation}
              onSkip={handleWelcomeSkip}
            />
          </Suspense>
        )}

        {hasOpenedTour && (
          <Suspense fallback={null}>
            <GuidedTourOverlay
              open={tourOpen}
              mode={tourMode}
              stepIndex={tourStepIndex}
              language={language}
              activeSection={activeSection}
              selectedMaterial={selectedMaterial}
              centerCategory={centerCategory}
              scannerSnapshot={scannerPresentationSnapshot}
              onStepChange={setTourStepIndex}
              onNavigateSection={handleTourNavigateSection}
              onTriggerScannerAction={handleTriggerScannerAction}
              onRestart={handleRestartTour}
              onFinish={handleFinishTour}
              onSkip={handleSkipTour}
            />
          </Suspense>
        )}

        <ToastBanner
          toasts={toasts}
          onDismiss={dismissToast}
          onPauseChange={handleToastPauseChange}
        />

        {accountModalOpen && (
          <Suspense fallback={null}>
            <SupabaseAccountModal
              open={accountModalOpen}
              configured={supabaseConfigured}
              user={supabaseUser}
              isEvoAdmin={isEvoAdmin}
              onClose={handleCloseAccountModal}
              onAuthChanged={() => void refreshSupabaseIdentityAndAdmin()}
              onOpenIntelligence={openIntelligencePortal}
            />
          </Suspense>
        )}
      </div>
    </MotionConfig>
    </GeminiSessionProvider>
  );
}
