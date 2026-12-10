export type AppSectionId =
  | "home"
  | "scanner"
  | "materials"
  | "saved-scans"
  | "ewaste"
  | "dashboard"
  | "centres"
  | "mission";

export const APP_SECTION_IDS: readonly AppSectionId[] = [
  "home",
  "scanner",
  "materials",
  "saved-scans",
  "ewaste",
  "dashboard",
  "centres",
  "mission",
] as const;

export type SidebarGroupId = "workspace" | "impact";

export interface SidebarNavItem {
  id: AppSectionId;
  group: SidebarGroupId;
  shortcut: string;
}

export const SIDEBAR_NAV_ITEMS: readonly SidebarNavItem[] = [
  { id: "home", group: "workspace", shortcut: "1" },
  { id: "scanner", group: "workspace", shortcut: "2" },
  { id: "materials", group: "workspace", shortcut: "3" },
  { id: "saved-scans", group: "workspace", shortcut: "8" },
  { id: "ewaste", group: "workspace", shortcut: "7" },
  { id: "dashboard", group: "impact", shortcut: "4" },
  { id: "centres", group: "impact", shortcut: "5" },
  { id: "mission", group: "impact", shortcut: "6" },
] as const;

export const SIDEBAR_STORAGE_KEY = "ecosort_sidebar_collapsed_v1";
export const SIDEBAR_COMPACT_STORAGE_KEY = "ecosort_sidebar_compact_v1";

export interface StorageReader {
  getItem(key: string): string | null;
}

export interface StorageWriter {
  setItem(key: string, value: string): void;
}

export function isValidSectionId(value: string): value is AppSectionId {
  return (APP_SECTION_IDS as readonly string[]).includes(value);
}

export function getSectionGroup(section: AppSectionId): SidebarGroupId {
  const match = SIDEBAR_NAV_ITEMS.find((item) => item.id === section);
  return match ? match.group : "workspace";
}

export function getSectionsForGroup(group: SidebarGroupId): readonly SidebarNavItem[] {
  return SIDEBAR_NAV_ITEMS.filter((item) => item.group === group);
}

export function getDefaultSectionForGroup(group: SidebarGroupId): AppSectionId {
  return group === "workspace" ? "home" : "dashboard";
}

export function parseSectionFromHash(
  hash: string,
  fallback: AppSectionId = "home"
): AppSectionId {
  const cleaned = hash.replace(/^#/, "").trim().toLowerCase();
  if (cleaned === "missions") return "mission";
  if (cleaned === "centers") return "centres";
  if (cleaned === "e-waste") return "ewaste";
  if (cleaned === "saved" || cleaned === "scans" || cleaned === "history") return "saved-scans";
  return isValidSectionId(cleaned) ? cleaned : fallback;
}

export function resolveSectionFromShortcut(key: string): AppSectionId | null {
  const match = SIDEBAR_NAV_ITEMS.find((item) => item.shortcut === key);
  return match ? match.id : null;
}

export function loadSidebarCollapsed(storage: StorageReader | null): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(SIDEBAR_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function saveSidebarCollapsed(
  storage: StorageWriter | null,
  collapsed: boolean
): void {
  if (!storage) return;
  try {
    storage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? "true" : "false");
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function toggleSidebarCollapsed(current: boolean): boolean {
  return !current;
}

export function loadSidebarCompact(storage: StorageReader | null): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(SIDEBAR_COMPACT_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function saveSidebarCompact(
  storage: StorageWriter | null,
  compact: boolean
): void {
  if (!storage) return;
  try {
    storage.setItem(SIDEBAR_COMPACT_STORAGE_KEY, compact ? "true" : "false");
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function toggleSidebarCompact(current: boolean): boolean {
  return !current;
}

export function resolveVisibleSection(
  intersectingIds: string[],
  fallback: AppSectionId = "home"
): AppSectionId {
  for (const candidate of APP_SECTION_IDS) {
    if (intersectingIds.includes(candidate)) {
      return candidate;
    }
  }
  return fallback;
}

export interface BreadcrumbNode {
  id: string;
  label: string;
  targetSection?: AppSectionId;
  targetGroup?: SidebarGroupId;
  isCurrent?: boolean;
}

export interface BreadcrumbContextInput {
  activeSection: AppSectionId;
  groupLabel: string;
  sectionLabel: string;
  selectedMaterialLabel?: string;
  selectedMaterialCode?: string;
  activeScanLabel?: string | null;
  activeScanObjectLabel?: string | null;
  dashboardTabLabel?: string | null;
  dashboardCategoryLabel?: string | null;
  centresCategoryLabel?: string | null;
  missionTabLabel?: string | null;
}

export function buildWorkspaceBreadcrumbs(
  input: BreadcrumbContextInput
): BreadcrumbNode[] {
  const group = getSectionGroup(input.activeSection);
  const nodes: BreadcrumbNode[] = [
    {
      id: `group-${group}`,
      label: input.groupLabel,
      targetGroup: group,
    },
    {
      id: `section-${input.activeSection}`,
      label: input.sectionLabel,
      targetSection: input.activeSection,
      isCurrent: true,
    },
  ];

  const markLastCurrent = () => {
    for (let i = 0; i < nodes.length; i++) {
      nodes[i].isCurrent = i === nodes.length - 1;
    }
  };

  if (input.activeSection === "materials" && input.selectedMaterialLabel) {
    nodes.push({
      id: "detail-material",
      label: input.selectedMaterialCode
        ? `${input.selectedMaterialLabel} (${input.selectedMaterialCode})`
        : input.selectedMaterialLabel,
    });
    markLastCurrent();
  } else if (input.activeSection === "scanner" && input.activeScanLabel) {
    nodes.push({
      id: "detail-scan",
      label: input.activeScanLabel,
    });
    if (input.activeScanObjectLabel) {
      nodes.push({
        id: "detail-scan-object",
        label: input.activeScanObjectLabel,
      });
    }
    markLastCurrent();
  } else if (input.activeSection === "dashboard" && input.dashboardTabLabel) {
    nodes.push({
      id: "detail-dashboard-tab",
      label: input.dashboardTabLabel,
    });
    if (input.dashboardCategoryLabel) {
      nodes.push({
        id: "detail-dashboard-category",
        label: input.dashboardCategoryLabel,
      });
    }
    markLastCurrent();
  } else if (input.activeSection === "centres" && input.centresCategoryLabel) {
    nodes.push({
      id: "detail-centres-category",
      label: input.centresCategoryLabel,
    });
    markLastCurrent();
  } else if (input.activeSection === "mission" && input.missionTabLabel) {
    nodes.push({
      id: "detail-mission-tab",
      label: input.missionTabLabel,
    });
    markLastCurrent();
  }

  return nodes;
}
