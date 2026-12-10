import { Type } from "@google/genai";
import {
  extractItemsArrayFromParsed,
  inferSceneBoxSpace,
  normalizeBox2dFlexible,
  normalizeEvoCategory,
} from "./geminiResponseParser.ts";

export const ALLOWED_WASTE_CATEGORIES = [
  "Cardboard",
  "Metal",
  "Plastic",
  "Paper",
  "Organic",
  "Glass",
  "Textile",
  "Other",
] as const;

export type CanonicalWasteCategory = (typeof ALLOWED_WASTE_CATEGORIES)[number];

export const MAX_VISION_BATCH_IMAGES = 6;
export const MAX_SINGLE_IMAGE_BASE64_CHARS = 8 * 1024 * 1024;
// Gemini synchronous inline multimodal limit is 20 MB total payload; cap decoded inline images safely at 18 MB (~24 MB base64)
export const MAX_BATCH_TOTAL_BASE64_CHARS = 24 * 1024 * 1024;

export interface CategoryGuidanceDefaults {
  disposal_instructions: string;
  can_be_recycled: string;
  can_be_reused: boolean;
  preparation_steps: string[];
  how_to_recycle: string;
  reuse_guidance: string;
  environmental_impact: string;
}

export const CATEGORY_GUIDANCE_DEFAULTS: Record<
  CanonicalWasteCategory,
  CategoryGuidanceDefaults
> = {
  Cardboard: {
    disposal_instructions: "Empty, flatten dry cardboard, and place in the paper/cardboard recycling bin.",
    can_be_recycled: "Recyclable (Dry Paper & Cardboard Stream)",
    can_be_reused: true,
    preparation_steps: ["Empty completely", "Remove tape/plastic liners", "Flatten dry box"],
    how_to_recycle: "Place clean, dry flattened cardboard into the dry paper/cardboard bin.",
    reuse_guidance: "Reuse sturdy dry cartons for storage or shipping.",
    environmental_impact: "Landfilling cardboard wastes recoverable wood fiber and generates methane.",
  },
  Metal: {
    disposal_instructions: "Empty, rinse lightly, and place in the metal recycling bin.",
    can_be_recycled: "Recyclable (Metal Stream)",
    can_be_reused: false,
    preparation_steps: ["Empty liquid", "Quick rinse", "Place dry in metal recycling"],
    how_to_recycle: "Recycle clean aluminium and steel containers through local metal recovery.",
    reuse_guidance: "",
    environmental_impact: "Recycling metal saves substantial mining and smelting energy.",
  },
  Plastic: {
    disposal_instructions: "Empty, rinse lightly, and place in the dry plastic recycling bin per local rules.",
    can_be_recycled: "Recyclable (Check Local Plastic Rules)",
    can_be_reused: true,
    preparation_steps: ["Empty contents", "Rinse lightly and dry", "Replace cap if accepted locally"],
    how_to_recycle: "Sort clean plastic containers into dry recycling per local resin rules.",
    reuse_guidance: "Clean rigid containers can be reused for non-food storage.",
    environmental_impact: "Unrecycled plastics persist for centuries and break down into microplastics.",
  },
  Paper: {
    disposal_instructions: "Keep clean and dry, then place flat in the dry paper recycling bin.",
    can_be_recycled: "Recyclable (Dry Paper Stream)",
    can_be_reused: true,
    preparation_steps: ["Keep clean and dry", "Remove plastic clips or bindings", "Stack flat"],
    how_to_recycle: "Place clean, grease-free paper into dry paper recycling.",
    reuse_guidance: "Reuse blank backs of sheets as scrap note paper.",
    environmental_impact: "Recycling paper lowers tree harvesting and pulping water use.",
  },
  Organic: {
    disposal_instructions: "Drain excess liquid and place in the wet/organic waste or home compost bin.",
    can_be_recycled: "Compostable (Organic Stream)",
    can_be_reused: false,
    preparation_steps: ["Remove stickers or packaging", "Drain excess liquid", "Place in wet/compost bin"],
    how_to_recycle: "Compost at home or place in municipal wet/organic waste collection.",
    reuse_guidance: "",
    environmental_impact: "Landfilled food waste generates potent methane instead of nutrient-rich compost.",
  },
  Glass: {
    disposal_instructions: "Empty, rinse clean, remove metal lids, and place intact in glass recycling.",
    can_be_recycled: "Recyclable (Glass Stream)",
    can_be_reused: true,
    preparation_steps: ["Empty and rinse clean", "Remove metal lids", "Handle carefully to avoid breakage"],
    how_to_recycle: "Place intact rinsed glass bottles and jars into local glass recycling.",
    reuse_guidance: "Wash intact glass jars for pantry or craft storage.",
    environmental_impact: "Glass is endlessly recyclable and lowers raw silica extraction.",
  },
  Textile: {
    disposal_instructions: "Keep clean and dry; donate wearable items or drop off at a textile recycling bank.",
    can_be_recycled: "Donate / Textile Take-Back",
    can_be_reused: true,
    preparation_steps: ["Keep clean and dry", "Bag wearable items separately", "Use textile drop-off"],
    how_to_recycle: "Donate wearable items or use authorised municipal textile recycling banks.",
    reuse_guidance: "Repair, donate, or repurpose worn cotton cloth as cleaning rags.",
    environmental_impact: "Textile disposal wastes water and synthetic fibers in landfills.",
  },
  Other: {
    disposal_instructions: "Keep out of regular bins and take to an authorised e-waste or special waste drop-off.",
    can_be_recycled: "Check Authorised Special / E-Waste Drop-Off",
    can_be_reused: false,
    preparation_steps: ["Keep out of regular bins", "Store safely dry", "Take to certified collection point"],
    how_to_recycle: "Use certified e-waste, battery, or municipal special waste collection.",
    reuse_guidance: "",
    environmental_impact: "Improper disposal can leach heavy metals or toxic substances into soil and water.",
  },
};

export interface ValidatedBatchImageInput {
  image_id: string;
  imageBase64: string;
  mimeType: string;
}

export interface HydratedVisionObject {
  label: string;
  category: CanonicalWasteCategory;
  confidence: number;
  is_uncertain: boolean;
  box_2d: [number, number, number, number];
  material_type: string;
  condition_notes?: string;
  disposal_instructions: string;
  hazardous_warning?: string;
  preparation_steps: string[];
  can_be_recycled: string;
  how_to_recycle: string;
  can_be_reused: boolean;
  reuse_guidance: string;
  environmental_impact: string;
}

export interface AdaptedImageVisionResult {
  image_id: string;
  objects: HydratedVisionObject[];
  category_counts: Record<CanonicalWasteCategory, number>;
}

/**
 * Compressed shared vision prompt (~198 tokens single, ~234 tokens grouped batch).
 * Eliminates repeated schema instructions, verbose background prose, scene overviews,
 * and repetitive disposal text while preserving detection recall, 8-category accuracy,
 * small/overlapping object detection, background rejection, and image-ID isolation.
 */
export function buildOptimizedVisionPrompt(params: {
  language: string;
  isBatch: boolean;
}): string {
  const { language, isBatch } = params;
  if (isBatch) {
    return (
      `Detect every distinct foreground waste item per image (max 12/image), including small or overlapping items. Ignore surfaces/backgrounds (tables, floors, walls, hands).\n` +
      `Each image follows "Image ID: <id>". Return one entry per id in r; keep each box b=[ymin,xmin,ymax,xmax] (0..1000) strictly relative to its own image—never mix objects across images.\n` +
      `Categories: Cardboard (corrugated/cartons), Metal (cans/tins/foil), Plastic (bottles/tubs/bags/wrappers), Paper (sheets/newspapers/kraft), Organic (food/peels/grounds/shells/leaves), Glass (bottles/jars), Textile (cloth/shoes), Other (e-waste/cables/phones/headphones/batteries/ceramics/hazardous).\n` +
      `Lower p if ambiguous; set u=true only if uncertain. Omit n (residue/damage/ambiguity) and h (genuine e-waste/battery/sharp/chemical hazard) unless relevant. Write text in ${language}; keep c English. Return compact JSON.`
    );
  }

  return (
    `Detect every distinct foreground waste item (max 12), including small or overlapping items. Ignore surfaces/backgrounds (tables, floors, walls, hands).\n` +
    `Categories: Cardboard (corrugated/cartons), Metal (cans/tins/foil), Plastic (bottles/tubs/bags/wrappers), Paper (sheets/newspapers/kraft), Organic (food/peels/grounds/shells/leaves), Glass (bottles/jars), Textile (cloth/shoes), Other (e-waste/cables/phones/headphones/batteries/ceramics/hazardous).\n` +
    `Use tight box b=[ymin,xmin,ymax,xmax] in 0..1000. Lower p if ambiguous; set u=true only if uncertain. Omit n (residue/damage/ambiguity) and h (genuine e-waste/battery/sharp/chemical hazard) unless relevant. Write text in ${language}; keep c English. Return compact JSON.`
  );
}

/**
 * Compact Gemini structured-output schema using short internal keys adapted server-side
 * to the canonical frontend contract.
 * - Omits scene overview ("summary"), "is_background_surface", and "disposal_instructions".
 * - Marks optional fields (u, n, h) non-required so Gemini omits empty/false defaults.
 */
const COMPACT_OBJECT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    l: {
      type: Type.STRING,
      description: "Specific waste item label (2-4 words).",
    },
    c: {
      type: Type.STRING,
      enum: [...ALLOWED_WASTE_CATEGORIES],
      description: "Exact 8-category waste class.",
    },
    m: {
      type: Type.STRING,
      description: "Short specific material or resin (2-3 words).",
    },
    p: {
      type: Type.NUMBER,
      description: "Calibrated confidence score 0..1.",
    },
    b: {
      type: Type.ARRAY,
      items: { type: Type.NUMBER },
      description: "Tight [ymin, xmin, ymax, xmax] scaled 0..1000 relative to this image.",
    },
    u: {
      type: Type.BOOLEAN,
      description: "Include true ONLY if material or object identity is uncertain.",
    },
    n: {
      type: Type.STRING,
      description: "Include ONLY for notable contamination, damage, or ambiguity (<=8 words).",
    },
    h: {
      type: Type.STRING,
      description: "Include ONLY for genuine e-waste, battery, sharp, or chemical hazard warnings.",
    },
  },
  required: ["l", "c", "m", "p", "b"],
};

export const COMPACT_SINGLE_VISION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    o: {
      type: Type.ARRAY,
      description: "Distinct foreground waste objects in this image.",
      items: COMPACT_OBJECT_SCHEMA,
    },
  },
  required: ["o"],
};

export const COMPACT_BATCH_VISION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    r: {
      type: Type.ARRAY,
      description: "Independent detection results for each provided image_id.",
      items: {
        type: Type.OBJECT,
        properties: {
          id: {
            type: Type.STRING,
            description: "Exact Image ID string preceding the image.",
          },
          o: {
            type: Type.ARRAY,
            description: "Distinct foreground waste objects in this image only.",
            items: COMPACT_OBJECT_SCHEMA,
          },
        },
        required: ["id", "o"],
      },
    },
  },
  required: ["r"],
};

/**
 * Builds the synchronous multimodal `parts` array containing:
 * - Each image explicitly labeled with `Image ID: <id>` right before its inlineData part
 * - ONE shared compressed vision prompt appended once at the end.
 */
export function buildMultimodalVisionParts(params: {
  images: readonly ValidatedBatchImageInput[];
  language: string;
}): Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> {
  const { images, language } = params;
  const isBatch = images.length > 1;
  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

  if (isBatch) {
    for (const img of images) {
      parts.push({ text: `Image ID: ${img.image_id}` });
      parts.push({
        inlineData: {
          mimeType: img.mimeType,
          data: img.imageBase64,
        },
      });
    }
  } else if (images.length === 1) {
    parts.push({
      inlineData: {
        mimeType: images[0].mimeType,
        data: images[0].imageBase64,
      },
    });
  }

  parts.push({
    text: buildOptimizedVisionPrompt({ language, isBatch }),
  });

  return parts;
}

export function createZeroCategoryCounts(): Record<CanonicalWasteCategory, number> {
  return {
    Cardboard: 0,
    Metal: 0,
    Plastic: 0,
    Paper: 0,
    Organic: 0,
    Glass: 0,
    Textile: 0,
    Other: 0,
  };
}

function coerceCanonicalCategory(raw: unknown): CanonicalWasteCategory {
  return normalizeEvoCategory(raw);
}

function normalizeCompactBox(
  raw: unknown,
  sceneSpace?: ReturnType<typeof inferSceneBoxSpace>
): [number, number, number, number] | null {
  return normalizeBox2dFlexible(raw, sceneSpace);
}

const SERVER_BACKGROUND_LABEL_REGEX =
  /^(table|desk|floor|wall|ground|counter|countertop|surface|background|backdrop|wood table|wooden table|wooden desk|stone surface|concrete surface|grass|soil|hand|hands|finger|fingers|arm|shadow|shadows|room|ceiling|shelf|carpet|tile|tiles|empty space)$/i;

function hydrateDisposalInstruction(
  category: CanonicalWasteCategory,
  label: string,
  materialType: string,
  hazardousWarning?: string,
  conditionNotes?: string
): string {
  const defaults = CATEGORY_GUIDANCE_DEFAULTS[category];
  const combined = `${label} ${materialType} ${hazardousWarning ?? ""}`.toLowerCase();

  if (/(battery|lithium|li-ion|cell)/i.test(combined)) {
    return "Do not bin; tape terminals if exposed and drop off at an authorised battery/e-waste collection point.";
  }
  if (
    category === "Other" &&
    /(phone|smartphone|cable|charger|headphone|earphone|earbud|laptop|circuit|electronic|e-waste|wire|usb|keyboard|mouse|adapter)/i.test(
      combined
    )
  ) {
    return "Keep out of household bins and drop off at a certified e-waste recycling centre.";
  }
  if (category === "Glass" && /(broken|shatter|sharp|crack)/i.test(`${combined} ${conditionNotes ?? ""}`)) {
    return "Wrap broken glass carefully in thick paper/cardboard and dispose according to local safety rules.";
  }
  if (conditionNotes && /(residue|grease|food|liquid|dirty|soiled|wet)/i.test(conditionNotes)) {
    if (category === "Plastic" || category === "Glass" || category === "Metal") {
      return `Rinse residue thoroughly before placing in the ${category.toLowerCase()} recycling stream.`;
    }
    if (category === "Cardboard" || category === "Paper") {
      return "Separate clean dry sections for recycling; discard grease-soaked or soiled parts per local rules.";
    }
  }
  return defaults.disposal_instructions;
}

function hydrateHazardWarning(
  category: CanonicalWasteCategory,
  label: string,
  materialType: string,
  rawHazard?: string
): string | undefined {
  if (rawHazard && rawHazard.trim()) {
    return rawHazard.trim();
  }
  const combined = `${label} ${materialType}`.toLowerCase();
  if (/(battery|lithium|li-ion)/i.test(combined)) {
    return "Contains battery — keep out of regular bins; use authorised e-waste/battery drop-off.";
  }
  if (
    category === "Other" &&
    /(phone|smartphone|laptop|tablet|headphone|earphone|charger|cable|electronic|e-waste)/i.test(
      combined
    )
  ) {
    return "Electronic waste — drop off at a certified e-waste recycling point.";
  }
  return undefined;
}

/**
 * Adapts compact (short-key) or canonical Gemini object arrays into the full
 * backward-compatible EVO object contract with server-hydrated disposal guidance
 * and deterministic category counts.
 */
export function adaptAndHydrateVisionObjects(rawObjects: unknown): {
  objects: HydratedVisionObject[];
  category_counts: Record<CanonicalWasteCategory, number>;
} {
  const list = Array.isArray(rawObjects) ? rawObjects : [];
  const objects: HydratedVisionObject[] = [];
  const category_counts = createZeroCategoryCounts();

  const sceneSpace = inferSceneBoxSpace(
    list.map((item) => {
      if (!item || typeof item !== "object") return null;
      const rec = item as Record<string, unknown>;
      return rec.b ?? rec.box_2d ?? rec.box2d ?? rec.bbox ?? rec.box;
    })
  );

  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (rec.is_background_surface === true) continue;

    const box = normalizeCompactBox(
      rec.b ?? rec.box_2d ?? rec.box2d ?? rec.bbox ?? rec.box,
      sceneSpace
    );
    if (!box) continue;

    const rawLabel =
      rec.l ?? rec.label ?? rec.itemName ?? rec.item_name ?? rec.refinedTitle ?? rec.refined_title ?? rec.name;
    const category = coerceCanonicalCategory(
      rec.c ?? rec.category ?? rec.dashboardCategory ?? rec.dashboard_category
    );
    const label =
      typeof rawLabel === "string" && rawLabel.trim()
        ? rawLabel.trim().slice(0, 80)
        : `${category} Item`;
    if (!label || SERVER_BACKGROUND_LABEL_REGEX.test(label)) continue;

    const defaults = CATEGORY_GUIDANCE_DEFAULTS[category];

    const rawMat = rec.m ?? rec.material_type ?? rec.materialType ?? rec.material;
    const material_type =
      typeof rawMat === "string" && rawMat.trim()
        ? rawMat.trim().slice(0, 80)
        : category;

    const rawConf = rec.p ?? rec.confidence ?? rec.score;
    const parsedConf = typeof rawConf === "number" ? rawConf : Number(rawConf);
    const numConf = Number.isFinite(parsedConf)
      ? parsedConf > 1 && parsedConf <= 100
        ? parsedConf / 100
        : parsedConf
      : 0.75;
    const confidence = Math.max(0, Math.min(1, Number(numConf.toFixed(3))));

    const rawUncertain = rec.u ?? rec.is_uncertain ?? rec.isUncertain;
    const is_uncertain = rawUncertain === true || confidence < 0.45;

    const rawNotes = rec.n ?? rec.condition_notes ?? rec.conditionNotes ?? rec.materialDetails ?? rec.material_details;
    const condition_notes =
      typeof rawNotes === "string" && rawNotes.trim() ? rawNotes.trim().slice(0, 140) : undefined;

    const rawHazard = rec.h ?? rec.hazardous_warning ?? rec.hazardousWarning;
    const hazardous_warning = hydrateHazardWarning(
      category,
      label,
      material_type,
      typeof rawHazard === "string" ? rawHazard : undefined
    );

    const rawDisposal = rec.disposal_instructions ?? rec.disposalInstructions ?? rec.disposalMethod;
    const disposal_instructions =
      typeof rawDisposal === "string" && rawDisposal.trim()
        ? rawDisposal.trim()
        : hydrateDisposalInstruction(
            category,
            label,
            material_type,
            hazardous_warning,
            condition_notes
          );

    const hydrated: HydratedVisionObject = {
      label,
      category,
      confidence,
      is_uncertain,
      box_2d: box,
      material_type,
      ...(condition_notes ? { condition_notes } : {}),
      disposal_instructions,
      ...(hazardous_warning ? { hazardous_warning } : {}),
      preparation_steps: defaults.preparation_steps,
      can_be_recycled: defaults.can_be_recycled,
      how_to_recycle: defaults.how_to_recycle,
      can_be_reused: defaults.can_be_reused,
      reuse_guidance: defaults.reuse_guidance,
      environmental_impact: defaults.environmental_impact,
    };

    objects.push(hydrated);
    category_counts[category] += 1;
  }

  return { objects, category_counts };
}

/**
 * Maps a parsed Gemini grouped-batch or single-image response strictly onto the requested
 * image IDs in exact request order. Accepts `{ o }`, `{ objects }`, `{ items }`, `{ detections }`,
 * or bare `[...]` arrays for single-image responses while preserving strict `image_id` integrity
 * for multi-image batches so results never mix across images.
 */
export function adaptCompactVisionBatchResponse(params: {
  parsed: Record<string, unknown> | unknown[];
  expectedImageIds: readonly string[];
}): AdaptedImageVisionResult[] {
  const { parsed, expectedImageIds } = params;

  // Bare top-level array `[...]` for single-image responses
  if (Array.isArray(parsed)) {
    if (expectedImageIds.length === 1) {
      const { objects, category_counts } = adaptAndHydrateVisionObjects(parsed);
      return [
        {
          image_id: expectedImageIds[0],
          objects,
          category_counts,
        },
      ];
    }
    throw new Error("Gemini grouped vision response omitted image_results array.");
  }

  // Single-image compact/canonical/alias wrappers: { o }, { objects }, { items }, { detections }
  if (
    expectedImageIds.length === 1 &&
    !Array.isArray(parsed.r) &&
    !Array.isArray(parsed.image_results)
  ) {
    const singleItems = extractItemsArrayFromParsed(parsed, [
      "o",
      "objects",
      "items",
      "detections",
      "analyses",
    ]);
    if (singleItems) {
      const { objects, category_counts } = adaptAndHydrateVisionObjects(singleItems);
      return [
        {
          image_id: expectedImageIds[0],
          objects,
          category_counts,
        },
      ];
    }
  }

  const rawEntries = Array.isArray(parsed.r)
    ? parsed.r
    : Array.isArray(parsed.image_results)
      ? parsed.image_results
      : Array.isArray(parsed.results)
        ? parsed.results
        : null;

  if (!rawEntries) {
    throw new Error("Gemini grouped vision response omitted image_results array.");
  }

  const expectedSet = new Set(expectedImageIds);
  const byId = new Map<string, unknown>();
  for (const entry of rawEntries) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const idRaw = rec.id ?? rec.image_id;
    if (typeof idRaw !== "string" || !idRaw.trim()) continue;
    const id = idRaw.trim();
    if (!expectedSet.has(id)) continue;
    if (byId.has(id)) {
      throw new Error(
        `Gemini grouped vision response contained duplicate image_id "${id}".`
      );
    }
    const itemsList =
      extractItemsArrayFromParsed(rec, ["o", "objects", "items", "detections", "analyses"]) ?? [];
    byId.set(id, itemsList);
  }

  const missingIds = expectedImageIds.filter((id) => !byId.has(id));
  if (missingIds.length > 0) {
    throw new Error(
      `Gemini grouped vision response omitted results for image ID(s): ${missingIds.join(", ")}.`
    );
  }

  return expectedImageIds.map((image_id) => {
    const { objects, category_counts } = adaptAndHydrateVisionObjects(byId.get(image_id));
    return {
      image_id,
      objects,
      category_counts,
    };
  });
}

export interface ResilientBatchVisionAdaptation {
  results: AdaptedImageVisionResult[];
  missingImageIds: string[];
  partial: boolean;
}

/**
 * Partial-failure-resilient variant for multi-image batches (2..6 images):
 * preserves all validly classified images while explicitly reporting any omitted
 * or malformed image IDs so only the failed image(s) fall back to local CV.
 * Throws only if zero expected images could be mapped or duplicate IDs are present.
 */
export function adaptCompactVisionBatchResponseResilient(params: {
  parsed: unknown;
  expectedImageIds: readonly string[];
}): ResilientBatchVisionAdaptation {
  const { parsed, expectedImageIds } = params;
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Gemini vision response was not a JSON object or array.");
  }
  if (expectedImageIds.length <= 1) {
    const strict = adaptCompactVisionBatchResponse({
      parsed: parsed as Record<string, unknown> | unknown[],
      expectedImageIds,
    });
    return { results: strict, missingImageIds: [], partial: false };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Gemini grouped vision response was not a JSON object.");
  }

  const recRoot = parsed as Record<string, unknown>;
  const rawEntries = Array.isArray(recRoot.r)
    ? recRoot.r
    : Array.isArray(recRoot.image_results)
      ? recRoot.image_results
      : Array.isArray(recRoot.results)
        ? recRoot.results
        : null;

  if (!rawEntries) {
    throw new Error("Gemini grouped vision response omitted image_results array.");
  }

  const expectedSet = new Set(expectedImageIds);
  const byId = new Map<string, unknown[]>();
  for (const entry of rawEntries) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const idRaw = rec.id ?? rec.image_id;
    if (typeof idRaw !== "string" || !idRaw.trim()) continue;
    const id = idRaw.trim();
    if (!expectedSet.has(id)) continue;
    if (byId.has(id)) {
      throw new Error(
        `Gemini grouped vision response contained duplicate image_id "${id}".`
      );
    }
    // Check that the entry explicitly carries a valid array (not malformed null/string/error)
    const itemsList = extractItemsArrayFromParsed(rec, [
      "o",
      "objects",
      "items",
      "detections",
      "analyses",
    ]);
    if (!itemsList) {
      // Treat malformed per-image entry as missing so that image falls back cleanly to local CV
      continue;
    }
    byId.set(id, itemsList);
  }

  const missingImageIds = expectedImageIds.filter((id) => !byId.has(id));
  if (byId.size === 0) {
    throw new Error(
      `Gemini grouped vision response omitted results for all image ID(s): ${missingImageIds.join(", ")}.`
    );
  }

  const results: AdaptedImageVisionResult[] = [];
  for (const image_id of expectedImageIds) {
    if (!byId.has(image_id)) continue;
    const { objects, category_counts } = adaptAndHydrateVisionObjects(byId.get(image_id));
    results.push({
      image_id,
      objects,
      category_counts,
    });
  }

  return {
    results,
    missingImageIds,
    partial: missingImageIds.length > 0,
  };
}
