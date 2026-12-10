import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateStreakDays,
  computeCategoryDistribution,
  computeWeeklyActivity,
  evaluateAchievements,
  formatDayKey,
  getDefaultEcoData,
  getEcoLevelInfo,
  loadEcoDataWithStatus,
  normalizeClassificationResult,
  recordClassification,
  validateImageFile,
} from "./ecoLogic";

test("validateImageFile rejects non-images, empty files, and oversized files", () => {
  assert.notEqual(validateImageFile({ type: "application/pdf", size: 1024 }), null);
  assert.notEqual(validateImageFile({ type: "image/jpeg", size: 0 }), null);
  assert.notEqual(validateImageFile({ type: "image/png", size: 12 * 1024 * 1024 }), null);
  assert.equal(validateImageFile({ type: "image/webp", size: 512_000 }), null);
});

test("normalizeClassificationResult flags low confidence and narrow margins accurately", () => {
  const confident = normalizeClassificationResult({
    itemName: "Clear PET Bottle",
    category: "Plastic",
    confidence: 0.92,
    predictions: [
      { className: "Plastic", probability: 0.92 },
      { className: "Glass", probability: 0.05 },
      { className: "Other", probability: 0.03 },
    ],
    preparationSteps: ["Rinse bottle", "Check resin code"],
  });
  assert.equal(confident.isUncertain, false);
  assert.equal(confident.category, "Plastic");
  assert.equal(confident.predictions.length, 3);

  const narrowMargin = normalizeClassificationResult({
    itemName: "Glossy Cup",
    category: "Paper",
    confidence: 0.56,
    predictions: [
      { className: "Paper", probability: 0.56 },
      { className: "Plastic", probability: 0.48 },
    ],
  });
  assert.equal(narrowMargin.isUncertain, true);

  const unknownFallback = normalizeClassificationResult({
    category: "UnrecognizedMaterial",
    confidence: 0.4,
  });
  assert.equal(unknownFallback.category, "Other");
  assert.equal(unknownFallback.isUncertain, true);
  assert.ok(unknownFallback.preparationSteps.length > 0);
});

test("recordClassification awards 10 points + 5 daily bonus once per day and skips uncertain/Other", () => {
  const day1 = new Date(2026, 10, 25, 10, 0, 0);
  const initial = getDefaultEcoData();

  // First confident scan today: +10 +5 = 15
  const r1 = recordClassification(
    initial,
    { itemName: "PET Bottle", category: "Plastic", confidence: 0.94, isUncertain: false },
    day1
  );
  assert.equal(r1.pointsEarned, 15);
  assert.equal(r1.dailyBonusAwarded, true);
  assert.equal(r1.nextData.score, 15);
  assert.equal(r1.nextData.counts.Plastic, 1);

  // Second confident scan same day: +10 only
  const r2 = recordClassification(
    r1.nextData,
    { itemName: "Soda Can", category: "Metal", confidence: 0.9, isUncertain: false },
    day1
  );
  assert.equal(r2.pointsEarned, 10);
  assert.equal(r2.dailyBonusAwarded, false);
  assert.equal(r2.nextData.score, 25);

  // Uncertain or Other scan: +0 points but still logged
  const r3 = recordClassification(
    r2.nextData,
    { itemName: "Blurry Item", category: "Other", confidence: 0.4, isUncertain: true },
    day1
  );
  assert.equal(r3.pointsEarned, 0);
  assert.equal(r3.nextData.score, 25);
  assert.equal(r3.nextData.history.length, 3);
});

test("getEcoLevelInfo calculates tiers and progress accurately", () => {
  const beginner = getEcoLevelInfo(50);
  assert.equal(beginner.title, "Beginner Eco Hero");
  assert.equal(beginner.progressPercent, 50);
  assert.equal(beginner.pointsToNext, 50);

  const explorer = getEcoLevelInfo(175);
  assert.equal(explorer.title, "Eco Explorer");
  assert.equal(explorer.progressPercent, 50);

  const legend = getEcoLevelInfo(750);
  assert.equal(legend.title, "Eco Legend");
  assert.equal(legend.progressPercent, 100);
  assert.equal(legend.nextTitle, null);
});

test("streak, distribution, weekly activity, and achievements reflect real logged scans", () => {
  let data = getDefaultEcoData();
  const d1 = new Date(2026, 10, 23, 9, 0);
  const d2 = new Date(2026, 10, 24, 9, 0);
  const d3 = new Date(2026, 10, 25, 9, 0);

  data = recordClassification(
    data,
    { itemName: "Bottle", category: "Plastic", confidence: 0.95, isUncertain: false },
    d1
  ).nextData;
  data = recordClassification(
    data,
    { itemName: "Box", category: "Cardboard", confidence: 0.91, isUncertain: false },
    d2
  ).nextData;
  data = recordClassification(
    data,
    { itemName: "Can", category: "Metal", confidence: 0.89, isUncertain: false },
    d3
  ).nextData;
  data = recordClassification(
    data,
    { itemName: "Peels", category: "Organic", confidence: 0.93, isUncertain: false },
    d3
  ).nextData;

  assert.equal(calculateStreakDays(data.history, d3), 3);

  const dist = computeCategoryDistribution(data);
  assert.equal(dist.total, 4);
  const plasticItem = dist.items.find((i) => i.category === "Plastic");
  assert.equal(plasticItem?.percentage, 25);

  const weekly = computeWeeklyActivity(data.history, d3);
  assert.equal(weekly.length, 7);
  assert.equal(weekly[6].dayKey, formatDayKey(d3));
  assert.equal(weekly[6].count, 2);
  assert.equal(weekly[5].count, 1);
  assert.equal(weekly[4].count, 1);
  assert.equal(weekly[0].count, 0);

  const achievements = evaluateAchievements(data, d3);
  const firstScan = achievements.find((a) => a.id === "first-scan");
  const variety = achievements.find((a) => a.id === "variety-sorter");
  const streakBadge = achievements.find((a) => a.id === "three-day-streak");
  const legendBadge = achievements.find((a) => a.id === "eco-legend");

  assert.equal(firstScan?.unlocked, true);
  assert.equal(variety?.unlocked, true);
  assert.equal(streakBadge?.unlocked, true);
  assert.equal(legendBadge?.unlocked, false);
  assert.equal(legendBadge?.progress, 4);
});

test("loadEcoDataWithStatus detects empty, valid, corrupted, and unavailable storage", () => {
  const unavailable = loadEcoDataWithStatus(null);
  assert.equal(unavailable.status, "unavailable");

  const empty = loadEcoDataWithStatus({ getItem: () => null });
  assert.equal(empty.status, "empty");
  assert.equal(empty.data.score, 0);

  const corrupted = loadEcoDataWithStatus({ getItem: () => "{broken-json" });
  assert.equal(corrupted.status, "corrupted");
  assert.ok(corrupted.errorDetail);

  const ok = loadEcoDataWithStatus({
    getItem: () => JSON.stringify({ score: 35, history: [], counts: { Plastic: 2 }, lastDailyBonus: null }),
  });
  assert.equal(ok.status, "ok");
  assert.equal(ok.data.score, 35);
  assert.equal(ok.data.counts.Plastic, 2);
});

