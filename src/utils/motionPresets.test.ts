import test from "node:test";
import assert from "node:assert/strict";
import {
  ECO_EASE,
  ECO_VIEWPORT,
  computeArcDashOffset,
  computeCircumference,
  computeStaggerDelay,
  resolveSectionRevealVariants,
} from "./motionPresets";

test("computeStaggerDelay increases monotonically and respects maxDelay cap", () => {
  assert.equal(computeStaggerDelay(0, 0.04, 0.05, 0.3), 0.04);
  assert.equal(computeStaggerDelay(2, 0.04, 0.05, 0.3), 0.14);
  assert.equal(computeStaggerDelay(12, 0.04, 0.05, 0.3), 0.3);
  assert.equal(computeStaggerDelay(-3, 0.02, 0.05, 0.2), 0.02);
});

test("computeCircumference and computeArcDashOffset compute accurate SVG gauge geometry", () => {
  const c = computeCircumference(100);
  assert.ok(Math.abs(c - 628.319) < 0.01);
  assert.equal(computeCircumference(0), 0);
  assert.equal(computeArcDashOffset(0, c), c);
  assert.equal(computeArcDashOffset(1, c), 0);
  assert.ok(Math.abs(computeArcDashOffset(0.25, c) - c * 0.75) < 0.01);
  assert.equal(computeArcDashOffset(2, c), 0);
  assert.equal(computeArcDashOffset(-1, c), c);
});

test("ECO_EASE and ECO_VIEWPORT keep non-blocking viewport reveal defaults", () => {
  assert.deepEqual(ECO_EASE, [0.16, 1, 0.3, 1]);
  assert.equal(ECO_VIEWPORT.once, true);
  assert.ok(ECO_VIEWPORT.amount <= 0.1);
});

test("resolveSectionRevealVariants snaps hidden state when reduced motion is enabled", () => {
  const normal = resolveSectionRevealVariants(false);
  assert.equal(normal.hidden.opacity, 0);
  assert.equal(normal.hidden.y, 18);

  const reduced = resolveSectionRevealVariants(true);
  assert.equal(reduced.hidden.opacity, 1);
  assert.equal(reduced.hidden.y, 0);
});
