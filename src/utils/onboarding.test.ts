import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BATCH_SCANNING_STEPS,
  clampTourStepIndex,
  computeFloatingCardPosition,
  computeSpotlightVisualMetrics,
  DEFAULT_ONBOARDING_STATE,
  EMPTY_SCANNER_PRESENTATION_SNAPSHOT,
  getLivePresentationFeedback,
  getTourProgressPercent,
  getTourStepsForMode,
  GUIDED_TOUR_STEPS,
  loadOnboardingState,
  ONBOARDING_STORAGE_KEY,
  parseCssBorderRadiusPx,
  PRESENTATION_STAGES,
  QUICK_TOUR_STEPS,
  resolveDynamicTargetSelectors,
  saveOnboardingState,
  shouldShowWelcomeOnLoad,
  type ScannerPresentationSnapshot,
} from "./onboarding.ts";

function createMemoryStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe("onboarding & judge presentation architecture", () => {
  it("defines 12 bilingual presentation stages with the real AI Scanner as the centerpiece", () => {
    assert.equal(PRESENTATION_STAGES.length, 12);
    assert.equal(QUICK_TOUR_STEPS.length, 5);
    assert.equal(GUIDED_TOUR_STEPS, QUICK_TOUR_STEPS);
    assert.equal(getTourStepsForMode("presentation"), PRESENTATION_STAGES);
    assert.equal(getTourStepsForMode("quick"), QUICK_TOUR_STEPS);

    const scannerStages = PRESENTATION_STAGES.filter((s) => s.section === "scanner");
    assert.equal(scannerStages.length, 8, "8 of 12 stages should focus directly on the real AI Scanner");

    // Verify Normal Mode precedes Advanced Mode and Scan Report has its own dedicated stage
    const idxNormal = PRESENTATION_STAGES.findIndex((s) => s.id === "pres-normal-mode");
    const idxAdvanced = PRESENTATION_STAGES.findIndex((s) => s.id === "pres-advanced-mode");
    const idxReport = PRESENTATION_STAGES.findIndex((s) => s.id === "pres-scan-report");
    const idxMaterials = PRESENTATION_STAGES.findIndex((s) => s.id === "pres-materials-guide");
    const idxCentres = PRESENTATION_STAGES.findIndex((s) => s.id === "pres-recycling-centres");
    const idxDashboard = PRESENTATION_STAGES.findIndex((s) => s.id === "pres-dashboard-analytics");
    const idxSummary = PRESENTATION_STAGES.findIndex((s) => s.id === "pres-missions-summary");

    assert.ok(idxNormal >= 0 && idxAdvanced > idxNormal);
    assert.ok(idxReport > idxAdvanced);
    assert.ok(idxMaterials > idxReport && idxCentres > idxMaterials);
    assert.ok(idxDashboard > idxCentres && idxSummary > idxDashboard);
    assert.equal(PRESENTATION_STAGES[idxSummary].isSummaryStage, true);

    for (const step of [...PRESENTATION_STAGES, ...QUICK_TOUR_STEPS, ...BATCH_SCANNING_STEPS]) {
      assert.ok(step.title.trim().length > 0);
      assert.ok(step.titleBn.trim().length > 0);
      assert.ok(step.description.trim().length > 0);
      assert.ok(step.descriptionBn.trim().length > 0);
      assert.ok(step.targetSelector.includes("data-tour="));
    }
  });

  it("defines the 7-step ADVANCED BATCH SCANNING AND E-WASTE MANAGEMENT tutorial targeting real controls", () => {
    assert.equal(BATCH_SCANNING_STEPS.length, 7);
    assert.equal(getTourStepsForMode("batch"), BATCH_SCANNING_STEPS);

    const expectedTitles = [
      "STEP 1 – UPLOAD UP TO 6 IMAGES",
      "STEP 2 – UNDERSTAND IMAGE QUALITY WARNINGS",
      "STEP 3 – CONTROL INDIVIDUAL SCANS",
      "STEP 4 – TRACK BATCH PROGRESS",
      "STEP 5 – VIEW INDIVIDUAL AND COMBINED REPORTS",
      "STEP 6 – EXPLORE THE E-WASTE STREAM",
      "STEP 7 – MANAGE ELECTRONIC WASTE",
    ];

    BATCH_SCANNING_STEPS.forEach((step, idx) => {
      assert.equal(step.mode, "batch");
      assert.equal(step.section, idx < 5 ? "scanner" : "ewaste");
      assert.equal(step.chapter, "ADVANCED BATCH SCANNING AND E-WASTE MANAGEMENT");
      assert.equal(step.title, expectedTitles[idx]);
    });
  });

  it("loads, persists, and evaluates initial welcome visibility cleanly", () => {
    const storage = createMemoryStorage();
    const initial = loadOnboardingState(storage);
    assert.deepEqual(initial, DEFAULT_ONBOARDING_STATE);
    assert.equal(shouldShowWelcomeOnLoad({ state: initial }), true);
    assert.equal(shouldShowWelcomeOnLoad({ state: initial, search: "?notour=1" }), false);
    assert.equal(shouldShowWelcomeOnLoad({ state: initial, hasPriorActivity: true }), false);
    assert.equal(
      shouldShowWelcomeOnLoad({ state: initial, hasPriorActivity: true, search: "?welcome=1" }),
      true
    );

    const saved = saveOnboardingState(storage, {
      ...initial,
      welcomeStatus: "completed",
      presentationStatus: "completed",
      tourStatus: "completed",
    });
    assert.equal(saved.welcomeStatus, "completed");
    assert.ok(saved.updatedAtIso);

    const reloaded = loadOnboardingState(storage);
    assert.equal(reloaded.welcomeStatus, "completed");
    assert.equal(reloaded.presentationStatus, "completed");
    assert.equal(shouldShowWelcomeOnLoad({ state: reloaded }), false);

    // Corrupted JSON falls back cleanly
    const broken = createMemoryStorage({ [ONBOARDING_STORAGE_KEY]: "{bad json" });
    assert.deepEqual(loadOnboardingState(broken), DEFAULT_ONBOARDING_STATE);
  });

  it("clamps step indices and calculates progress percentages accurately", () => {
    assert.equal(clampTourStepIndex(-5, 12), 0);
    assert.equal(clampTourStepIndex(99, 12), 11);
    assert.equal(clampTourStepIndex(4.8, 12), 4);
    assert.equal(getTourProgressPercent(0, 12), 8);
    assert.equal(getTourProgressPercent(5, 12), 50);
    assert.equal(getTourProgressPercent(11, 12), 100);
    assert.equal(getTourProgressPercent(0, 0), 0);
  });

  it("resolves dynamic spotlight selectors cleanly from live scanner state", () => {
    const liveScanStep = PRESENTATION_STAGES.find((s) => s.id === "pres-live-scan")!;
    const interactiveStep = PRESENTATION_STAGES.find((s) => s.id === "pres-interactive-detection")!;
    const advancedStep = PRESENTATION_STAGES.find((s) => s.id === "pres-advanced-mode")!;
    const reportStep = PRESENTATION_STAGES.find((s) => s.id === "pres-scan-report")!;

    // Before scan runs: points at 5-Item Scene button
    assert.equal(
      resolveDynamicTargetSelectors(liveScanStep, EMPTY_SCANNER_PRESENTATION_SNAPSHOT)[0],
      '[data-tour="sample-multi-scene"]'
    );

    // Once scan is active or complete: glides to live AI vision viewport
    const scannedSnap: ScannerPresentationSnapshot = {
      ...EMPTY_SCANNER_PRESENTATION_SNAPSHOT,
      hasImage: true,
      totalObjects: 5,
      detectedCategoriesCount: 4,
      averageConfidencePct: 91,
      selectedObjectId: "obj-1",
      selectedObjectLabel: "Clear PET Bottle",
      selectedObjectCategory: "Plastic",
      experienceMode: "beginner",
    };
    assert.equal(
      resolveDynamicTargetSelectors(liveScanStep, scannedSnap)[0],
      '[data-tour="vision-viewport"]'
    );

    // Interactive stage spotlights exact selected bounding box
    assert.equal(
      resolveDynamicTargetSelectors(interactiveStep, scannedSnap)[0],
      '[data-tour="selected-bbox"]'
    );

    // Advanced stage spotlights mode toggle when in Normal mode, and vision layer toolbar once in Advanced mode
    assert.equal(
      resolveDynamicTargetSelectors(advancedStep, scannedSnap)[0],
      '[data-tour="scanner-mode-and-history"]'
    );
    assert.equal(
      resolveDynamicTargetSelectors(advancedStep, { ...scannedSnap, experienceMode: "advanced" })[0],
      '[data-tour="vision-layer-toolbar"]'
    );

    // Report stage spotlights actions bar normally, and saved-scans panel when tray is open
    assert.equal(
      resolveDynamicTargetSelectors(reportStep, scannedSnap)[0],
      '[data-tour="scan-result-actions"]'
    );
    assert.equal(
      resolveDynamicTargetSelectors(reportStep, { ...scannedSnap, showHistoryTray: true })[0],
      '[data-tour="saved-scans-panel"]'
    );
  });

  it("generates truthful live feedback for Normal, Advanced, and Scan Report stages", () => {
    const normalStep = PRESENTATION_STAGES.find((s) => s.id === "pres-normal-mode")!;
    const advancedStep = PRESENTATION_STAGES.find((s) => s.id === "pres-advanced-mode")!;
    const reportStep = PRESENTATION_STAGES.find((s) => s.id === "pres-scan-report")!;

    const busyFb = getLivePresentationFeedback(
      normalStep,
      { ...EMPTY_SCANNER_PRESENTATION_SNAPSHOT, isBusy: true, pipelineLabel: "Running Gemini Vision" },
      "en"
    );
    assert.equal(busyFb?.tone, "busy");
    assert.ok(busyFb?.message.includes("Running Gemini Vision"));

    const advancedFb = getLivePresentationFeedback(
      advancedStep,
      {
        ...EMPTY_SCANNER_PRESENTATION_SNAPSHOT,
        hasImage: true,
        totalObjects: 5,
        experienceMode: "advanced",
        showBoxes: true,
        showMask: true,
        showEdges: true,
      },
      "en"
    );
    assert.equal(advancedFb?.tone, "success");
    assert.ok(advancedFb?.message.includes("0 re-scans"));
    assert.ok(advancedFb?.message.includes("ONNX Mask"));

    const reportOpenFb = getLivePresentationFeedback(
      reportStep,
      {
        ...EMPTY_SCANNER_PRESENTATION_SNAPSHOT,
        hasImage: true,
        totalObjects: 5,
        reportPreviewOpen: true,
      },
      "en"
    );
    assert.equal(reportOpenFb?.tone, "success");
    assert.ok(reportOpenFb?.message.includes("Structured, .txt & JSON"));
  });

  it("parses computed border-radius and adapts spotlight metrics to real target shapes", () => {
    assert.equal(parseCssBorderRadiusPx("16px"), 16);
    assert.equal(parseCssBorderRadiusPx("12px 12px 0px 0px"), 12);
    assert.equal(parseCssBorderRadiusPx("50%"), 9999);
    assert.equal(parseCssBorderRadiusPx("", 14), 14);

    // Compact pill button gets capped pill radius
    const pillMetrics = computeSpotlightVisualMetrics(
      { top: 100, left: 200, width: 120, height: 36, right: 320, bottom: 136 },
      9999,
      "control",
      1440,
      900
    );
    assert.equal(pillMetrics.padding, 6);
    assert.equal(pillMetrics.borderRadius, Math.floor((36 + 12) / 2));

    // Card panel preserves rounded-2xl geometry
    const cardMetrics = computeSpotlightVisualMetrics(
      { top: 80, left: 300, width: 640, height: 420, right: 940, bottom: 500 },
      16,
      "panel",
      1440,
      900
    );
    assert.equal(cardMetrics.padding, 9);
    assert.equal(cardMetrics.borderRadius, 22);

    // Bounding box uses tight 5px padding and clean corner radius
    const bboxMetrics = computeSpotlightVisualMetrics(
      { top: 200, left: 400, width: 140, height: 180, right: 540, bottom: 380 },
      6,
      "bbox",
      1440,
      900
    );
    assert.equal(bboxMetrics.padding, 5);
    assert.ok(bboxMetrics.borderRadius >= 6 && bboxMetrics.borderRadius <= 12);
  });

  it("computes non-overlapping floating coaching card positions across desktop and mobile", () => {
    const rightPos = computeFloatingCardPosition(
      { top: 120, left: 260, width: 320, height: 220, right: 580, bottom: 340 },
      1440,
      900,
      408,
      320,
      "right"
    );
    assert.equal(rightPos.placement, "right");
    assert.ok(rightPos.left >= 580 + 16);

    const centerPos = computeFloatingCardPosition(null, 1440, 900, 560, 420, "center");
    assert.equal(centerPos.placement, "center");
    assert.ok(centerPos.left > 300 && centerPos.top > 100);

    const mobileLowPos = computeFloatingCardPosition(
      { top: 560, left: 16, width: 358, height: 180, right: 374, bottom: 740 },
      390,
      844,
      362,
      300,
      "bottom"
    );
    assert.equal(mobileLowPos.placement, "top");
    assert.equal(mobileLowPos.top, 16);

    // Below-the-fold target must never push the coaching card past the bottom of the viewport
    const belowFoldPos = computeFloatingCardPosition(
      { top: 1235, left: 260, width: 320, height: 48, right: 580, bottom: 1283 },
      1440,
      900,
      408,
      479,
      "top"
    );
    assert.ok(belowFoldPos.top >= 16);
    assert.ok(belowFoldPos.top + 479 <= 900 - 16);

    // Wide/tall target leaving space at top: fallback picks minimum-overlap region instead of blindly bottom-right
    const wideLowPanelPos = computeFloatingCardPosition(
      { top: 380, left: 260, width: 920, height: 480, right: 1180, bottom: 860 },
      1440,
      900,
      408,
      300,
      "left"
    );
    assert.ok(wideLowPanelPos.top >= 16);
    assert.ok(wideLowPanelPos.top + 300 <= 380 + 20, "places card above wide low panel to minimize overlap");
  });
});
