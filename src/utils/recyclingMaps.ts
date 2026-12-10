import { MATERIAL_DATABASE, WASTE_CATEGORIES } from "../data/wasteDatabase";
import type { WasteCategory } from "../types/eco";
import type { YoloScanSession } from "../types/yolo";
import { coerceCategory } from "./ecoLogic";

export interface GeoCoordinates {
  latitude: number;
  longitude: number;
}

/**
 * Concise 1-line disposal and preparation tips tailored to each of the exact 8 waste categories.
 */
export const CATEGORY_DROP_OFF_HINTS: Record<WasteCategory, string> = {
  Cardboard: "Flatten boxes completely, remove tape, and keep dry away from grease.",
  Metal: "Empty and rinse cans/tins clean; crush aluminium cans if accepted locally.",
  Plastic: "Empty, rinse out food residue, and verify the #1–#7 resin code before drop-off.",
  Paper: "Keep clean, dry, and flat; separate shredded paper from loose office sheets.",
  Organic: "Drain excess liquids and remove stickers, plastic bags, or twist ties before composting.",
  Glass: "Rinse jars and bottles clean, remove metal lids, and keep intact (no ceramics).",
  Textile: "Bag clean, dry wearable items separately from torn fabric sent for fibre recycling.",
  Other: "Remove batteries/e-waste for dedicated hazardous drop-off; separate multi-layer packs.",
};

/**
 * Builds the official universal Google Maps Search URL (zero API key required)
 * tailored specifically to a waste category and optional location/GPS input.
 */
export function buildGoogleMapsRecyclingUrl(params: {
  category: WasteCategory;
  locationInput?: string;
  coords?: GeoCoordinates | null;
}): string {
  const guide = MATERIAL_DATABASE[params.category];
  const categoryName = guide.name;
  const trimmedLocation = (params.locationInput ?? "").trim();

  if (trimmedLocation.length > 0) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      `${categoryName} recycling center near ${trimmedLocation}`
    )}`;
  }

  if (
    params.coords &&
    Number.isFinite(params.coords.latitude) &&
    Number.isFinite(params.coords.longitude)
  ) {
    const lat = Number(params.coords.latitude.toFixed(6));
    const lng = Number(params.coords.longitude.toFixed(6));
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      `${categoryName} recycling center`
    )}&center=${lat},${lng}`;
  }

  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    `${categoryName} recycling center near me`
  )}`;
}

/**
 * Extracts unique detected WasteCategories from a scan session ordered by object count
 * (descending), then canonical 8-category order.
 */
export function getDetectedCategoriesFromSession(
  session: YoloScanSession | null | undefined
): WasteCategory[] {
  if (!session) return [];

  const counts = new Map<WasteCategory, number>();

  if (session.categoryCounts) {
    for (const cat of WASTE_CATEGORIES) {
      const count = Number(session.categoryCounts[cat] ?? 0);
      if (count > 0) {
        counts.set(cat, count);
      }
    }
  }

  if (counts.size === 0 && Array.isArray(session.objects)) {
    for (const obj of session.objects) {
      const cat: WasteCategory =
        obj.category ??
        obj.analysis?.dashboardCategory ??
        coerceCategory(obj.detectedClass);
      counts.set(cat, (counts.get(cat) ?? 0) + 1);
    }
  }

  return Array.from(counts.entries())
    .sort(
      (a, b) =>
        b[1] - a[1] ||
        WASTE_CATEGORIES.indexOf(a[0]) - WASTE_CATEGORIES.indexOf(b[0])
    )
    .map(([cat]) => cat);
}

/**
 * Formats a button label for a waste category's Google Maps recycling centre action.
 */
export function formatRecyclingCentreButtonLabel(category: WasteCategory): string {
  const name = MATERIAL_DATABASE[category].name;
  return `Find Nearest ${name} Recycling Centre`;
}
