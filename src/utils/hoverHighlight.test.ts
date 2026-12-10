import test from "node:test";
import assert from "node:assert/strict";
import {
  darkenHexColor,
  getBoundingBoxVisualStyle,
  NON_HOVERED_BOX_OPACITY,
  NON_HOVERED_LABEL_OPACITY,
} from "./hoverHighlight";

test("darkenHexColor darkens hex within same color family without turning black", () => {
  const darkerBlue = darkenHexColor("#38BDF8", 0.38);
  assert.match(darkerBlue, /^#[0-9A-F]{6}$/);
  assert.notEqual(darkerBlue, "#38BDF8");
  const r = parseInt(darkerBlue.slice(1, 3), 16);
  const g = parseInt(darkerBlue.slice(3, 5), 16);
  const b = parseInt(darkerBlue.slice(5, 7), 16);
  assert.ok(b > g && g > r, `Expected blue color family preserved, got ${darkerBlue}`);
  assert.ok(b < 0xf8 && b > 80, `Expected visibly darker shade, got ${darkerBlue}`);
});

test("getBoundingBoxVisualStyle keeps all objects opaque at rest and makes non-hovered objects translucent on hover", () => {
  const normal = getBoundingBoxVisualStyle({
    baseColor: "#F59E0B",
    isHovered: false,
    isSelected: false,
    hasAnyHovered: false,
  });
  const selectedOnly = getBoundingBoxVisualStyle({
    baseColor: "#F59E0B",
    isHovered: false,
    isSelected: true,
    hasAnyHovered: false,
  });
  const hoveredTarget = getBoundingBoxVisualStyle({
    baseColor: "#F59E0B",
    isHovered: true,
    isSelected: false,
    hasAnyHovered: true,
  });
  const nonHoveredSibling = getBoundingBoxVisualStyle({
    baseColor: "#2563EB",
    isHovered: false,
    isSelected: true,
    hasAnyHovered: true,
  });

  // Interior stays transparent across all states
  assert.equal(normal.fill, "transparent");
  assert.equal(normal.fillOpacity, 0);
  assert.equal(hoveredTarget.fill, "transparent");
  assert.equal(hoveredTarget.fillOpacity, 0);
  assert.equal(nonHoveredSibling.fill, "transparent");
  assert.equal(nonHoveredSibling.fillOpacity, 0);

  // At rest all boxes & labels are fully opaque
  assert.equal(normal.boxOpacity, 1);
  assert.equal(normal.labelOpacity, 1);
  assert.equal(selectedOnly.boxOpacity, 1);

  // During hover: hovered object stays fully opaque with darkened outline; siblings turn translucent
  assert.equal(hoveredTarget.boxOpacity, 1);
  assert.equal(hoveredTarget.labelOpacity, 1);
  assert.notEqual(hoveredTarget.stroke, "#F59E0B");
  assert.ok(hoveredTarget.strokeWidth > selectedOnly.strokeWidth);

  assert.equal(nonHoveredSibling.boxOpacity, NON_HOVERED_BOX_OPACITY);
  assert.equal(nonHoveredSibling.labelOpacity, NON_HOVERED_LABEL_OPACITY);
  assert.ok(nonHoveredSibling.boxOpacity < 0.5);
  assert.ok(nonHoveredSibling.labelOpacity < 0.5);
});
