import test from "node:test";
import assert from "node:assert/strict";
import {
  APP_SECTION_IDS,
  SIDEBAR_COMPACT_STORAGE_KEY,
  SIDEBAR_NAV_ITEMS,
  SIDEBAR_STORAGE_KEY,
  buildWorkspaceBreadcrumbs,
  getDefaultSectionForGroup,
  getSectionGroup,
  getSectionsForGroup,
  isValidSectionId,
  loadSidebarCollapsed,
  loadSidebarCompact,
  parseSectionFromHash,
  resolveSectionFromShortcut,
  resolveVisibleSection,
  saveSidebarCollapsed,
  saveSidebarCompact,
  toggleSidebarCollapsed,
  toggleSidebarCompact,
} from "./navigation";

test("SIDEBAR_NAV_ITEMS defines all 8 canonical sections partitioned cleanly into workspace and impact", () => {
  assert.deepEqual(
    SIDEBAR_NAV_ITEMS.map((item) => item.id),
    ["home", "scanner", "materials", "saved-scans", "ewaste", "dashboard", "centres", "mission"]
  );
  assert.equal(APP_SECTION_IDS.length, 8);
  assert.deepEqual(
    getSectionsForGroup("workspace").map((i) => i.id),
    ["home", "scanner", "materials", "saved-scans", "ewaste"]
  );
  assert.deepEqual(
    getSectionsForGroup("impact").map((i) => i.id),
    ["dashboard", "centres", "mission"]
  );
});

test("getSectionGroup and getDefaultSectionForGroup map every view to its parent area", () => {
  assert.equal(getSectionGroup("home"), "workspace");
  assert.equal(getSectionGroup("scanner"), "workspace");
  assert.equal(getSectionGroup("materials"), "workspace");
  assert.equal(getSectionGroup("saved-scans"), "workspace");
  assert.equal(getSectionGroup("ewaste"), "workspace");
  assert.equal(getSectionGroup("dashboard"), "impact");
  assert.equal(getSectionGroup("centres"), "impact");
  assert.equal(getSectionGroup("mission"), "impact");
  assert.equal(getDefaultSectionForGroup("workspace"), "home");
  assert.equal(getDefaultSectionForGroup("impact"), "dashboard");
});

test("parseSectionFromHash resolves deep links and aliases safely", () => {
  assert.equal(parseSectionFromHash("#scanner"), "scanner");
  assert.equal(parseSectionFromHash("#saved-scans"), "saved-scans");
  assert.equal(parseSectionFromHash("#scans"), "saved-scans");
  assert.equal(parseSectionFromHash("#ewaste"), "ewaste");
  assert.equal(parseSectionFromHash("#e-waste"), "ewaste");
  assert.equal(parseSectionFromHash("#dashboard"), "dashboard");
  assert.equal(parseSectionFromHash("#missions"), "mission");
  assert.equal(parseSectionFromHash("#centers"), "centres");
  assert.equal(parseSectionFromHash("#invalid"), "home");
  assert.equal(parseSectionFromHash(""), "home");
});

test("resolveSectionFromShortcut maps keys 1-8 to canonical sections preserving 1-7", () => {
  assert.equal(resolveSectionFromShortcut("1"), "home");
  assert.equal(resolveSectionFromShortcut("2"), "scanner");
  assert.equal(resolveSectionFromShortcut("3"), "materials");
  assert.equal(resolveSectionFromShortcut("4"), "dashboard");
  assert.equal(resolveSectionFromShortcut("5"), "centres");
  assert.equal(resolveSectionFromShortcut("6"), "mission");
  assert.equal(resolveSectionFromShortcut("7"), "ewaste");
  assert.equal(resolveSectionFromShortcut("8"), "saved-scans");
  assert.equal(resolveSectionFromShortcut("9"), null);
});

test("isValidSectionId validates only canonical section identifiers", () => {
  assert.equal(isValidSectionId("home"), true);
  assert.equal(isValidSectionId("scanner"), true);
  assert.equal(isValidSectionId("saved-scans"), true);
  assert.equal(isValidSectionId("ewaste"), true);
  assert.equal(isValidSectionId("mission"), true);
  assert.equal(isValidSectionId("unknown"), false);
  assert.equal(isValidSectionId(""), false);
});

test("loadSidebarCollapsed reads persisted boolean cleanly and defaults to false", () => {
  assert.equal(loadSidebarCollapsed(null), false);
  assert.equal(loadSidebarCollapsed({ getItem: () => null }), false);
  assert.equal(loadSidebarCollapsed({ getItem: () => "false" }), false);
  assert.equal(loadSidebarCollapsed({ getItem: () => "true" }), true);
  assert.equal(
    loadSidebarCollapsed({
      getItem: () => {
        throw new Error("denied");
      },
    }),
    false
  );
});

test("saveSidebarCollapsed stores collapsed flag safely", () => {
  const store = new Map<string, string>();
  const mockStorage = {
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
  saveSidebarCollapsed(mockStorage, true);
  assert.equal(store.get(SIDEBAR_STORAGE_KEY), "true");
  saveSidebarCollapsed(mockStorage, false);
  assert.equal(store.get(SIDEBAR_STORAGE_KEY), "false");

  assert.doesNotThrow(() => {
    saveSidebarCollapsed(
      {
        setItem: () => {
          throw new Error("QuotaExceededError");
        },
      },
      true
    );
  });
});

test("toggleSidebarCollapsed flips boolean state cleanly", () => {
  assert.equal(toggleSidebarCollapsed(false), true);
  assert.equal(toggleSidebarCollapsed(true), false);
});

test("compact sidebar persistence helpers load, save, and toggle cleanly", () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
  assert.equal(loadSidebarCompact(mockStorage), false);
  saveSidebarCompact(mockStorage, true);
  assert.equal(store.get(SIDEBAR_COMPACT_STORAGE_KEY), "true");
  assert.equal(loadSidebarCompact(mockStorage), true);
  assert.equal(toggleSidebarCompact(false), true);
  assert.equal(toggleSidebarCompact(true), false);
});

test("resolveVisibleSection prioritizes canonical section order", () => {
  assert.equal(resolveVisibleSection(["materials", "scanner"]), "scanner");
  assert.equal(resolveVisibleSection(["mission"]), "mission");
  assert.equal(resolveVisibleSection([], "dashboard"), "dashboard");
});

test("buildWorkspaceBreadcrumbs builds contextual trails for materials and scanner", () => {
  const materialsTrail = buildWorkspaceBreadcrumbs({
    activeSection: "materials",
    groupLabel: "Workspace",
    sectionLabel: "Materials",
    selectedMaterialLabel: "Plastic",
    selectedMaterialCode: "M-03",
  });
  assert.deepEqual(
    materialsTrail.map((n) => n.label),
    ["Workspace", "Materials", "Plastic (M-03)"]
  );
  assert.equal(materialsTrail[2].isCurrent, true);
  assert.equal(materialsTrail[1].isCurrent, false);

  const scannerTrail = buildWorkspaceBreadcrumbs({
    activeSection: "scanner",
    groupLabel: "Workspace",
    sectionLabel: "AI Scanner",
    activeScanLabel: "5-Item Scene",
    activeScanObjectLabel: "OBJ-01 · PET Bottle",
  });
  assert.deepEqual(
    scannerTrail.map((n) => n.label),
    ["Workspace", "AI Scanner", "5-Item Scene", "OBJ-01 · PET Bottle"]
  );
  assert.equal(scannerTrail[3].isCurrent, true);
});
