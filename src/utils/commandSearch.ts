import {
  MATERIAL_DATABASE,
  TRANSLATIONS,
  WASTE_CATEGORIES,
} from "../data/wasteDatabase";
import type { Language, WasteCategory } from "../types/eco";
import type { YoloScanSession } from "../types/yolo";
import { SIDEBAR_NAV_ITEMS, type AppSectionId } from "./navigation";

export type RecentVisitType = "section" | "material" | "scan";

export interface RecentVisitItem {
  key: string;
  type: RecentVisitType;
  title: string;
  subtitle: string;
  section: AppSectionId;
  materialCategory?: WasteCategory;
  sessionId?: string;
  visitedAtIso: string;
}

export const RECENT_VISITS_STORAGE_KEY = "ecosort_recent_visits_v1";
export const MAX_RECENT_VISITS = 6;

export type QuickActionId =
  | "new-scan"
  | "open-materials"
  | "view-dashboard"
  | "saved-scans";

export interface GlobalQuickAction {
  id: QuickActionId;
  title: string;
  titleBn: string;
  subtitle: string;
  subtitleBn: string;
  shortcut: string;
  keywords: string[];
}

export const GLOBAL_QUICK_ACTIONS: readonly GlobalQuickAction[] = [
  {
    id: "new-scan",
    title: "Start a new scan",
    titleBn: "নতুন স্ক্যান শুরু করুন",
    subtitle: "Open AI Scanner ready for photo upload or camera",
    subtitleBn: "ছবি বা ক্যামেরা দিয়ে স্ক্যান করতে এআই স্ক্যানার খুলুন",
    shortcut: "N",
    keywords: ["new scan", "upload", "camera", "detect", "ai scanner", "start"],
  },
  {
    id: "open-materials",
    title: "Open Materials",
    titleBn: "উপাদান নির্দেশিকা খুলুন",
    subtitle: "Browse 8 canonical waste streams & prep steps",
    subtitleBn: "৮টি বর্জ্য শ্রেণি ও প্রস্তুতি নির্দেশিকা দেখুন",
    shortcut: "3",
    keywords: ["materials", "guide", "categories", "rules", "disposal", "recycle"],
  },
  {
    id: "view-dashboard",
    title: "View Dashboard",
    titleBn: "ড্যাশবোর্ড দেখুন",
    subtitle: "Check EcoScore, charts, streaks & achievements",
    subtitleBn: "ইকো-স্কোর, চার্ট ও অর্জন দেখুন",
    shortcut: "4",
    keywords: ["dashboard", "analytics", "ecoscore", "charts", "badges", "impact"],
  },
  {
    id: "saved-scans",
    title: "Access Saved Scans",
    titleBn: "সংরক্ষিত স্ক্যান দেখুন",
    subtitle: "Restore past multi-object scans and overlays",
    subtitleBn: "আগের সংরক্ষিত স্ক্যান ও বিশ্লেষণ পুনরায় খুলুন",
    shortcut: "H",
    keywords: ["saved scans", "history", "sessions", "restore", "previous"],
  },
] as const;

export type SearchResultKind = "action" | "material" | "section" | "scan";

export interface UniversalSearchItem {
  id: string;
  kind: SearchResultKind;
  title: string;
  subtitle: string;
  meta?: string;
  shortcut?: string;
  badgeColor?: string;
  section?: AppSectionId;
  materialCategory?: WasteCategory;
  sessionId?: string;
  actionId?: QuickActionId;
  keywords: string[];
}

export function buildUniversalSearchIndex(params: {
  language: Language;
  savedSessions: readonly YoloScanSession[];
}): UniversalSearchItem[] {
  const { language, savedSessions } = params;
  const t = TRANSLATIONS[language];
  const isBn = language === "bn";

  const sectionLabels: Record<AppSectionId, { title: string; subtitle: string; keywords: string[] }> = {
    home: {
      title: t.navHome,
      subtitle: isBn ? "সিস্টেম ওভারভিউ এবং ৮টি শ্রেণি" : "Workspace overview & supported streams",
      keywords: ["home", "overview", "start", "landing", "streams"],
    },
    scanner: {
      title: t.navScanner,
      subtitle: isBn ? "মাল্টি-অবজেক্ট এআই বর্জ্য শনাক্তকরণ" : "Multi-object ONNX + Gemini vision scanner",
      keywords: ["scanner", "camera", "upload", "yolo", "onnx", "gemini", "detect"],
    },
    materials: {
      title: t.navMaterials,
      subtitle: isBn ? "৮টি উপাদান ও রিসাইক্লিং নিয়ম" : "Waste taxonomy, resin codes & prep guide",
      keywords: ["materials", "guide", "disposal", "taxonomy", "preparation"],
    },
    "saved-scans": {
      title: t.navSavedScans,
      subtitle: isBn
        ? "সংরক্ষিত ছবি, শনাক্তকরণ ও ব্যাচ ইতিহাস"
        : "Private cloud archive, signed previews & object reports",
      keywords: ["saved", "scans", "archive", "history", "cloud", "supabase", "images"],
    },
    ewaste: {
      title: t.navEWaste,
      subtitle: isBn
        ? "ইলেকট্রনিক বর্জ্য ইতিহাস, নির্দেশিকা ও সংগ্রহ কেন্দ্র"
        : "Electronic waste history, safe guidance & drop-off centres",
      keywords: [
        "e-waste",
        "ewaste",
        "electronics",
        "smartphone",
        "laptop",
        "battery",
        "circuit board",
        "charger",
        "cables",
        "appliances",
      ],
    },
    dashboard: {
      title: t.navDashboard,
      subtitle: isBn ? "ইকো-স্কোর, চার্ট ও অর্জন" : "EcoScore, category charts & achievements",
      keywords: ["dashboard", "analytics", "stats", "score", "achievements", "activity"],
    },
    centres: {
      title: t.navCentres,
      subtitle: isBn ? "কাছের রিসাইক্লিং ও সংগ্রহ কেন্দ্র" : "Interactive map & nearby drop-off centres",
      keywords: ["centres", "centers", "map", "drop-off", "location", "gps", "nearby"],
    },
    mission: {
      title: t.navMission,
      subtitle: isBn ? "কর্মপদ্ধতি, জাতিসংঘ লক্ষ্যমাত্রা ও প্রশ্নোত্তর" : "How it works, UN SDGs & FAQ",
      keywords: ["mission", "missions", "sdg", "faq", "help", "privacy", "about"],
    },
  };

  const actionItems: UniversalSearchItem[] = GLOBAL_QUICK_ACTIONS.map((action) => ({
    id: `action-${action.id}`,
    kind: "action",
    title: isBn ? action.titleBn : action.title,
    subtitle: isBn ? action.subtitleBn : action.subtitle,
    shortcut: action.shortcut,
    actionId: action.id,
    keywords: [action.title, action.titleBn, ...action.keywords],
  }));

  const sectionItems: UniversalSearchItem[] = SIDEBAR_NAV_ITEMS.map((item) => {
    const info = sectionLabels[item.id];
    return {
      id: `section-${item.id}`,
      kind: "section",
      title: info.title,
      subtitle: info.subtitle,
      meta: item.group === "workspace" ? t.sidebarGroupWorkspace : t.sidebarGroupRecovery,
      shortcut: item.shortcut,
      section: item.id,
      keywords: [item.id, info.title, info.subtitle, ...info.keywords],
    };
  });

  const materialItems: UniversalSearchItem[] = WASTE_CATEGORIES.map((category) => {
    const guide = MATERIAL_DATABASE[category];
    return {
      id: `material-${category}`,
      kind: "material",
      title: isBn ? `${guide.nameBn} (${guide.name})` : guide.name,
      subtitle: isBn ? guide.summaryBn : guide.summary,
      meta: `${guide.code} · ${guide.streamType}`,
      badgeColor: guide.color,
      section: "materials",
      materialCategory: category,
      keywords: [
        category,
        guide.name,
        guide.nameBn,
        guide.code,
        guide.streamType,
        guide.binLabel,
        guide.resinOrSpec,
        guide.description,
        ...guide.acceptedExamples,
        ...guide.avoidExamples,
        ...guide.instructions,
      ],
    };
  });

  const scanItems: UniversalSearchItem[] = savedSessions.map((session) => {
    const objectNames = session.objects
      .map((o) => o.analysis?.refinedTitle || o.displayLabel)
      .filter(Boolean);
    const categories = Array.from(
      new Set(
        session.objects
          .map((o) => o.category ?? o.analysis?.dashboardCategory ?? o.detectedClass)
          .filter(Boolean)
      )
    );
    return {
      id: `scan-${session.id}`,
      kind: "scan",
      title: session.imageLabel || "Saved Scan",
      subtitle:
        objectNames.length > 0
          ? `${session.totalObjects} ${session.totalObjects === 1 ? "object" : "objects"} · ${objectNames.slice(0, 3).join(", ")}`
          : `${session.totalObjects} detected items`,
      meta: session.scannedAtLabel,
      section: "scanner",
      sessionId: session.id,
      keywords: [
        session.imageLabel,
        session.scannedAtLabel,
        session.sceneSummary ?? "",
        ...objectNames,
        ...categories,
      ],
    };
  });

  return [...actionItems, ...materialItems, ...scanItems, ...sectionItems];
}

function scoreSearchItem(item: UniversalSearchItem, normalizedQuery: string): number {
  const title = item.title.toLowerCase();
  const subtitle = item.subtitle.toLowerCase();
  const meta = (item.meta ?? "").toLowerCase();
  const terms = normalizedQuery.split(/\s+/).filter(Boolean);

  if (terms.length === 0) return 0;

  const haystack = `${title} ${subtitle} ${meta} ${item.keywords.join(" ").toLowerCase()}`;
  for (const term of terms) {
    if (!haystack.includes(term)) {
      return -1;
    }
  }

  let score = 10;
  if (title === normalizedQuery) score += 120;
  else if (title.startsWith(normalizedQuery)) score += 80;
  else if (title.includes(normalizedQuery)) score += 50;

  if (meta.includes(normalizedQuery)) score += 35;
  if (subtitle.includes(normalizedQuery)) score += 20;

  // Prefer saved scans & materials slightly over generic actions when both match
  if (item.kind === "material") score += 8;
  if (item.kind === "scan") score += 6;
  if (item.kind === "section") score += 4;

  return score;
}

export function searchUniversalIndex(
  items: readonly UniversalSearchItem[],
  query: string
): UniversalSearchItem[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...items];

  const scored: Array<{ item: UniversalSearchItem; score: number }> = [];
  for (const item of items) {
    const score = scoreSearchItem(item, normalized);
    if (score >= 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((entry) => entry.item);
}

const VALID_VISIT_TYPES = new Set<RecentVisitType>(["section", "material", "scan"]);

export function loadRecentVisits(
  storage: Pick<Storage, "getItem"> | null
): RecentVisitItem[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(RECENT_VISITS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RecentVisitItem =>
          Boolean(
            item &&
              typeof item === "object" &&
              typeof item.key === "string" &&
              typeof item.title === "string" &&
              typeof item.section === "string" &&
              VALID_VISIT_TYPES.has(item.type)
          )
      )
      .slice(0, MAX_RECENT_VISITS);
  } catch {
    return [];
  }
}

export function saveRecentVisits(
  storage: Pick<Storage, "setItem"> | null,
  visits: readonly RecentVisitItem[]
): void {
  if (!storage) return;
  try {
    storage.setItem(
      RECENT_VISITS_STORAGE_KEY,
      JSON.stringify(visits.slice(0, MAX_RECENT_VISITS))
    );
  } catch {
    // Ignore storage errors
  }
}

export function recordRecentVisit(
  current: readonly RecentVisitItem[],
  entry: Omit<RecentVisitItem, "visitedAtIso"> & { visitedAtIso?: string }
): RecentVisitItem[] {
  const nextItem: RecentVisitItem = {
    ...entry,
    visitedAtIso: entry.visitedAtIso ?? new Date().toISOString(),
  };
  const filtered = current.filter((item) => item.key !== nextItem.key);
  return [nextItem, ...filtered].slice(0, MAX_RECENT_VISITS);
}

export function pruneMissingSavedScanVisits(
  visits: readonly RecentVisitItem[],
  savedSessionIds: ReadonlySet<string>
): RecentVisitItem[] {
  return visits.filter(
    (visit) => visit.type !== "scan" || (visit.sessionId ? savedSessionIds.has(visit.sessionId) : false)
  );
}

export function clearRecentVisits(
  storage: Pick<Storage, "removeItem"> | null
): void {
  if (!storage) return;
  try {
    storage.removeItem(RECENT_VISITS_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
