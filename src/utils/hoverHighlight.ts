/**
 * Hover Focus & Outline Highlight helpers for Multi-Object bounding boxes
 * and segmentation outlines.
 *
 * VISUAL BEHAVIOR:
 * - Hovering a bounding box or its synchronized result card darkens that
 *   object's outline stroke within the same color family and keeps it at full opacity.
 * - While an object is hovered, all other (non-hovered) objects become smoothly
 *   translucent so the user can focus cleanly on the hovered object.
 * - Box interiors remain transparent (`fill: "transparent"`, `fillOpacity: 0`).
 * - Temporary hover (`isHovered`) and permanent selection (`isSelected`) stay separate.
 */

export function darkenHexColor(hex: string, amount = 0.38): string {
  const cleaned = (hex || "").trim();
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(cleaned);
  if (!match) {
    return "#065F46";
  }

  let raw = match[1];
  if (raw.length === 3) {
    raw = raw
      .split("")
      .map((ch) => ch + ch)
      .join("");
  }

  const clampedAmount = Math.max(0.1, Math.min(0.75, amount));
  const factor = 1 - clampedAmount;

  const r = Math.max(0, Math.min(255, Math.round(parseInt(raw.slice(0, 2), 16) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(parseInt(raw.slice(2, 4), 16) * factor)));
  const b = Math.max(0, Math.min(255, Math.round(parseInt(raw.slice(4, 6), 16) * factor)));

  const toHex = (n: number) => n.toString(16).padStart(2, "0").toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export const NON_HOVERED_BOX_OPACITY = 0.24;
export const NON_HOVERED_LABEL_OPACITY = 0.28;

export interface BoundingBoxVisualStyle {
  stroke: string;
  strokeWidth: number;
  fill: "transparent";
  fillOpacity: 0;
  boxOpacity: number;
  labelOpacity: number;
}

/**
 * Computes outline-only SVG box styling with hover focus translucency for non-hovered items
 * and strictly separated hover vs selection state.
 */
export function getBoundingBoxVisualStyle(params: {
  baseColor: string;
  isHovered: boolean;
  isSelected: boolean;
  hasAnyHovered?: boolean;
}): BoundingBoxVisualStyle {
  const { baseColor, isHovered, isSelected, hasAnyHovered = false } = params;
  const stroke = isHovered ? darkenHexColor(baseColor, 0.4) : baseColor;
  const strokeWidth = isHovered ? 3.8 : isSelected ? 3.0 : 2.2;
  const isDimmedByOtherHover = hasAnyHovered && !isHovered;

  return {
    stroke,
    strokeWidth,
    fill: "transparent",
    fillOpacity: 0,
    boxOpacity: isDimmedByOtherHover ? NON_HOVERED_BOX_OPACITY : 1,
    labelOpacity: isDimmedByOtherHover ? NON_HOVERED_LABEL_OPACITY : 1,
  };
}
