import type { GenerateContentResponse } from "@google/genai";

export const CANONICAL_EVO_CATEGORIES = [
  "Cardboard",
  "Metal",
  "Plastic",
  "Paper",
  "Organic",
  "Glass",
  "Textile",
  "Other",
] as const;

export type CanonicalEvoCategory = (typeof CANONICAL_EVO_CATEGORIES)[number];

export interface ExtractedGeminiResponse {
  text: string;
  finishReason: string | null;
  partCount: number;
  thoughtPartCount: number;
  textPartCount: number;
  usedFallbackTextGetter: boolean;
}

interface CandidatePartLike {
  text?: unknown;
  thought?: unknown;
}

interface CandidateLike {
  finishReason?: unknown;
  content?: {
    parts?: CandidatePartLike[];
  };
}

/**
 * Safely extracts the non-thought text payload from a Gemini GenerateContentResponse.
 *
 * When a model emits both thought/reasoning parts (`part.thought === true`) and
 * final output text parts, `response.text` can be empty or omit parts depending on
 * SDK/response shape. Inspecting `candidates[0].content.parts` first guarantees we
 * extract only non-thought text parts while preserving rich diagnostics (`finishReason`,
 * part counts) for server logs.
 */
export function extractGeminiResponseText(
  response: GenerateContentResponse | Record<string, unknown> | null | undefined
): ExtractedGeminiResponse {
  if (!response || typeof response !== "object") {
    return {
      text: "",
      finishReason: null,
      partCount: 0,
      thoughtPartCount: 0,
      textPartCount: 0,
      usedFallbackTextGetter: false,
    };
  }

  const resp = response as {
    text?: unknown;
    candidates?: CandidateLike[];
  };
  const firstCandidate = Array.isArray(resp.candidates) ? resp.candidates[0] : undefined;
  const finishReason =
    typeof firstCandidate?.finishReason === "string" && firstCandidate.finishReason.trim()
      ? firstCandidate.finishReason.trim()
      : null;

  const parts = Array.isArray(firstCandidate?.content?.parts)
    ? firstCandidate.content.parts
    : [];

  let thoughtPartCount = 0;
  let textPartCount = 0;
  const nonThoughtTexts: string[] = [];

  for (const part of parts) {
    if (!part || typeof part !== "object") continue;
    if (part.thought === true) {
      thoughtPartCount += 1;
      continue;
    }
    if (typeof part.text === "string" && part.text.length > 0) {
      textPartCount += 1;
      nonThoughtTexts.push(part.text);
    }
  }

  if (nonThoughtTexts.length > 0) {
    return {
      text: nonThoughtTexts.join("").trim(),
      finishReason,
      partCount: parts.length,
      thoughtPartCount,
      textPartCount,
      usedFallbackTextGetter: false,
    };
  }

  let fallbackText = "";
  try {
    if (typeof resp.text === "string") {
      fallbackText = resp.text.trim();
    }
  } catch {
    fallbackText = "";
  }

  return {
    text: fallbackText,
    finishReason,
    partCount: parts.length,
    thoughtPartCount,
    textPartCount,
    usedFallbackTextGetter: fallbackText.length > 0,
  };
}

export function isTruncatedFinishReason(finishReason: string | null | undefined): boolean {
  if (!finishReason) return false;
  const upper = finishReason.trim().toUpperCase();
  return upper === "MAX_TOKENS" || upper === "LENGTH";
}

export type JsonExtractionResult =
  | {
      ok: true;
      value: Record<string, unknown> | unknown[];
      method:
        | "direct"
        | "fenced"
        | "balanced-object"
        | "balanced-array"
        | "repaired-trailing-comma"
        | "repaired-truncated";
    }
  | {
      ok: false;
      reason: string;
      rawLength: number;
      preview: string;
    };

/**
 * Strips leading/trailing markdown code fences (```json ... ```) cleanly,
 * including cases where conversational prose appears outside a fenced block.
 */
function stripMarkdownCodeFences(raw: string): { text: string; hadFence: boolean } {
  const trimmed = raw.trim();
  const fullFence = /^```(?:json|javascript|js)?\s*\n?([\s\S]*?)\n?\s*```$/i.exec(trimmed);
  if (fullFence) {
    return { text: fullFence[1].trim(), hadFence: true };
  }
  // Extract an embedded ```json ... ``` block if surrounded by prose
  const embeddedFence = /```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/i.exec(trimmed);
  if (embeddedFence && embeddedFence[1].trim().length > 0) {
    return { text: embeddedFence[1].trim(), hadFence: true };
  }
  // Strip an unclosed leading ```json fence (e.g. if response truncated before closing ```)
  const leadingFence = /^```(?:json)?\s*\n?/i;
  if (leadingFence.test(trimmed)) {
    return { text: trimmed.replace(leadingFence, "").replace(/\s*```$/i, "").trim(), hadFence: true };
  }
  return { text: trimmed, hadFence: false };
}

/**
 * String-aware balanced delimiter scanner: finds the outermost balanced `{ ... }`
 * or `[ ... ]` slice starting at the earliest valid opening delimiter.
 */
function findBalancedJsonSlice(
  input: string,
  openChar: "{" | "[",
  closeChar: "}" | "]"
): string | null {
  let startIdx = input.indexOf(openChar);
  while (startIdx !== -1) {
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = startIdx; i < input.length; i += 1) {
      const ch = input[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === openChar) {
        depth += 1;
      } else if (ch === closeChar) {
        depth -= 1;
        if (depth === 0) {
          return input.slice(startIdx, i + 1);
        }
      }
    }

    startIdx = input.indexOf(openChar, startIdx + 1);
  }
  return null;
}

/**
 * Resiliently parses JSON from Gemini text output:
 * 1. Strips markdown code fences (```json / ```).
 * 2. Attempts direct JSON.parse().
 * 3. Extracts the outermost balanced JSON object `{ ... }` or array `[ ... ]`
 *    (respecting string literals and escaped quotes) before failing.
 */
export function extractJsonPayload(rawText: string): JsonExtractionResult {
  const safeRaw = typeof rawText === "string" ? rawText : "";
  const preview = safeRaw.trim().slice(0, 180).replace(/\s+/g, " ");

  if (!safeRaw.trim()) {
    return {
      ok: false,
      reason: "Model returned an empty text payload.",
      rawLength: safeRaw.length,
      preview,
    };
  }

  const { text: stripped, hadFence } = stripMarkdownCodeFences(safeRaw);
  let directParseError = "";

  try {
    const parsed = JSON.parse(stripped);
    if (parsed && typeof parsed === "object") {
      return {
        ok: true,
        value: parsed as Record<string, unknown> | unknown[],
        method: hadFence ? "fenced" : "direct",
      };
    }
    directParseError = `Top-level JSON value was ${typeof parsed}, expected object or array.`;
  } catch (err) {
    directParseError = err instanceof Error ? err.message : String(err);
  }

  // If the payload starts directly with JSON (`{` or `[`) and failed direct parse,
  // run Stage 4a (trailing commas) and Stage 4b (truncated multi-object array recovery)
  // BEFORE scanning inner balanced slices so an unclosed outer `{ "objects": [...]`
  // never silently collapses to only its first nested `{ ... }` element.
  const repairedTrailingEarly = stripTrailingCommasStringAware(stripped);
  if (repairedTrailingEarly !== stripped) {
    try {
      const parsed = JSON.parse(repairedTrailingEarly);
      if (parsed && typeof parsed === "object") {
        return {
          ok: true,
          value: parsed as Record<string, unknown> | unknown[],
          method: "repaired-trailing-comma",
        };
      }
    } catch (err) {
      directParseError = err instanceof Error ? err.message : String(err);
    }
  }

  if (stripped.startsWith("{") || stripped.startsWith("[")) {
    const outerOpen = stripped[0] as "{" | "[";
    const outerClose = outerOpen === "{" ? "}" : "]";
    const outerComplete = findBalancedJsonSlice(stripped, outerOpen, outerClose);
    const startsAtZero = outerComplete !== null && stripped.startsWith(outerComplete);
    if (!startsAtZero) {
      const repairedTruncatedEarly = recoverTruncatedJsonPayload(repairedTrailingEarly);
      if (repairedTruncatedEarly) {
        return {
          ok: true,
          value: repairedTruncatedEarly,
          method: "repaired-truncated",
        };
      }
    }
  }

  // Try balanced outermost object `{ ... }` and array `[ ... ]`, preferring whichever opens first
  const rawCandidates: Array<{
    open: "{" | "[";
    close: "}" | "]";
    method: "balanced-object" | "balanced-array";
    idx: number;
  }> = [
    { open: "{", close: "}", method: "balanced-object", idx: stripped.indexOf("{") },
    { open: "[", close: "]", method: "balanced-array", idx: stripped.indexOf("[") },
  ];
  const candidates = rawCandidates
    .filter((c) => c.idx >= 0)
    .sort((a, b) => a.idx - b.idx);

  let lastSliceError = directParseError;

  for (const cand of candidates) {
    const slice = findBalancedJsonSlice(stripped, cand.open, cand.close);
    if (!slice) continue;
    try {
      const parsed = JSON.parse(slice);
      if (parsed && typeof parsed === "object") {
        return {
          ok: true,
          value: parsed as Record<string, unknown> | unknown[],
          method: cand.method,
        };
      }
    } catch (err) {
      lastSliceError = err instanceof Error ? err.message : String(err);
    }
  }

  // Final fallback: indexOf / lastIndexOf on original rawText in case an embedded fence was partial
  const firstBrace = safeRaw.indexOf("{");
  const lastBrace = safeRaw.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(safeRaw.slice(firstBrace, lastBrace + 1));
      if (parsed && typeof parsed === "object") {
        return {
          ok: true,
          value: parsed as Record<string, unknown> | unknown[],
          method: "balanced-object",
        };
      }
    } catch (err) {
      lastSliceError = err instanceof Error ? err.message : String(err);
    }
  }

  const firstBracket = safeRaw.indexOf("[");
  const lastBracket = safeRaw.lastIndexOf("]");
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    try {
      const parsed = JSON.parse(safeRaw.slice(firstBracket, lastBracket + 1));
      if (Array.isArray(parsed)) {
        return {
          ok: true,
          value: parsed,
          method: "balanced-array",
        };
      }
    } catch (err) {
      lastSliceError = err instanceof Error ? err.message : String(err);
    }
  }

  // Stage 4b fallback for prose-prefixed truncated payloads
  const repairedTruncated = recoverTruncatedJsonPayload(repairedTrailingEarly);
  if (repairedTruncated) {
    return {
      ok: true,
      value: repairedTruncated,
      method: "repaired-truncated",
    };
  }

  return {
    ok: false,
    reason: `JSON.parse failed (${lastSliceError || "malformed or truncated JSON"}).`,
    rawLength: safeRaw.length,
    preview,
  };
}

/**
 * Alias for `extractJsonPayload` providing multi-stage fence stripping,
 * balanced extraction, trailing-comma repair, and truncated-array recovery.
 */
export const safeExtractAndParseJson = extractJsonPayload;

/**
 * Removes trailing commas before `}` or `]` outside string literals and
 * escapes bare newline/tab control characters inside string literals.
 */
function stripTrailingCommasStringAware(input: string): string {
  let out = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
      } else if (ch === "\\") {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        out += ch;
        inString = false;
      } else if (ch === "\n") {
        out += "\\n";
      } else if (ch === "\r") {
        out += "\\r";
      } else if (ch === "\t") {
        out += "\\t";
      } else {
        out += ch;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === ",") {
      // Look ahead past whitespace to see if next non-whitespace token is `}` or `]`
      let j = i + 1;
      while (j < input.length && /\s/.test(input[j])) j += 1;
      if (j < input.length && (input[j] === "}" || input[j] === "]")) {
        continue;
      }
    }

    out += ch;
  }

  return out;
}

/**
 * Recovers complete object items from a truncated JSON response (e.g. MAX_TOKENS mid-array)
 * by scanning for balanced `{ ... }` entries inside known array wrappers or closing
 * cleanly truncated delimiter stacks.
 */
function recoverTruncatedJsonPayload(
  input: string
): Record<string, unknown> | unknown[] | null {
  const firstOpenIdx = Math.min(
    input.indexOf("{") >= 0 ? input.indexOf("{") : Number.MAX_SAFE_INTEGER,
    input.indexOf("[") >= 0 ? input.indexOf("[") : Number.MAX_SAFE_INTEGER
  );
  if (firstOpenIdx === Number.MAX_SAFE_INTEGER) return null;
  const slice = input.slice(firstOpenIdx).trim();

  // Attempt 1: If truncated cleanly right after a complete value, close open delimiters
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (let i = 0; i < slice.length; i += 1) {
    const ch = slice[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") stack.push("}");
    else if (ch === "[") stack.push("]");
    else if ((ch === "}" || ch === "]") && stack.length > 0 && stack[stack.length - 1] === ch) {
      stack.pop();
    }
  }

  const cleanedTail = slice.replace(/,\s*$/, "");
  if (!inString && stack.length > 0 && cleanedTail.endsWith("}")) {
    const candidate = cleanedTail + stack.reverse().join("");
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object") {
        return parsed as Record<string, unknown> | unknown[];
      }
    } catch {
      // Fall through to element-by-element array recovery
    }
  }

  // Attempt 2: Recover all complete `{ ... }` entries from known wrapper arrays
  const arrayKeyMatch = /"(o|objects|items|detections|results|analyses|r|image_results)"\s*:\s*\[/i.exec(
    slice
  );
  const arrayStartIdx = arrayKeyMatch
    ? arrayKeyMatch.index + arrayKeyMatch[0].length
    : slice.startsWith("[")
      ? 1
      : -1;

  if (arrayStartIdx < 0) return null;

  const completeObjects: unknown[] = [];
  let cursor = arrayStartIdx;
  while (cursor < slice.length) {
    const objStart = slice.indexOf("{", cursor);
    if (objStart < 0) break;
    const objSlice = findBalancedJsonSlice(slice.slice(objStart), "{", "}");
    if (!objSlice) break;
    try {
      const parsedObj = JSON.parse(stripTrailingCommasStringAware(objSlice));
      if (parsedObj && typeof parsedObj === "object" && !Array.isArray(parsedObj)) {
        completeObjects.push(parsedObj);
      }
    } catch {
      // Skip malformed entry
    }
    cursor = objStart + objSlice.length;
  }

  if (completeObjects.length === 0) return null;

  if (arrayKeyMatch) {
    const key = arrayKeyMatch[1];
    return { [key]: completeObjects };
  }
  return completeObjects;
}

/**
 * Unwraps an item list from common Gemini wrapper keys:
 * `{ o: [...] }`, `{ objects: [...] }`, `{ items: [...] }`, `{ detections: [...] }`,
 * `{ results: [...] }`, `{ analyses: [...] }`, or a bare top-level array `[...]`.
 */
export function extractItemsArrayFromParsed(
  parsed: unknown,
  preferredKeys: readonly string[] = ["o", "objects", "items", "detections", "results", "analyses"]
): unknown[] | null {
  if (Array.isArray(parsed)) {
    return parsed;
  }
  if (!parsed || typeof parsed !== "object") {
    return null;
  }
  const rec = parsed as Record<string, unknown>;
  for (const key of preferredKeys) {
    if (Array.isArray(rec[key])) {
      return rec[key] as unknown[];
    }
  }
  return null;
}

/**
 * Case-insensitively normalizes any raw waste category string into EVO's exact
 * 8 canonical categories, defaulting unknown values to "Other".
 */
export function normalizeEvoCategory(raw: unknown): CanonicalEvoCategory {
  if (typeof raw !== "string") return "Other";
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned || cleaned === "other" || cleaned === "others") return "Other";

  for (const cat of CANONICAL_EVO_CATEGORIES) {
    if (cat.toLowerCase() === cleaned) return cat;
  }

  if (/(cardboard|corrugat|carton|shipping box|shoe box|boxboard|\bbox\b)/.test(cleaned)) {
    return "Cardboard";
  }
  if (/(metal|alumin|steel|tin|iron|copper|brass|foil|soda can|beverage can)/.test(cleaned)) {
    return "Metal";
  }
  if (/(plastic|pet|hdpe|ldpe|poly|polymer|acrylic|nylon|styrofoam|pvc|wrapper)/.test(cleaned)) {
    return "Plastic";
  }
  if (/(paper|newspaper|magazine|notebook|document|receipt|envelope|flyer|kraft)/.test(cleaned)) {
    return "Paper";
  }
  if (/(organic|compost|biodegrad|food|fruit|vegetable|banana|peel|leaf|leaves|wood|plant|coffee|tea)/.test(cleaned)) {
    return "Organic";
  }
  if (/(glass|jar|wine bottle|beer bottle|soda-lime)/.test(cleaned)) {
    return "Glass";
  }
  if (/(textile|fabric|cloth|garment|shirt|jeans|cotton|wool|shoe|apparel|towel|linen)/.test(cleaned)) {
    return "Textile";
  }

  return "Other";
}

function extractRawBoxNumbers(raw: unknown): [number, number, number, number] | null {
  if (Array.isArray(raw) && raw.length >= 4) {
    const nums = raw.slice(0, 4).map((v) => Number(v));
    if (nums.every((n) => Number.isFinite(n))) {
      return [nums[0], nums[1], nums[2], nums[3]];
    }
    return null;
  }
  if (raw && typeof raw === "object") {
    const rec = raw as Record<string, unknown>;
    const ymin = Number(rec.ymin ?? rec.y1 ?? rec.top ?? rec.y_min);
    const xmin = Number(rec.xmin ?? rec.x1 ?? rec.left ?? rec.x_min);
    const ymax = Number(rec.ymax ?? rec.y2 ?? rec.bottom ?? rec.y_max);
    const xmax = Number(rec.xmax ?? rec.x2 ?? rec.right ?? rec.x_max);
    if ([ymin, xmin, ymax, xmax].every((n) => Number.isFinite(n))) {
      return [ymin, xmin, ymax, xmax];
    }
    // Support { x, y, width, height } or { x, y, w, h } coordinate objects
    const x = Number(rec.x);
    const y = Number(rec.y);
    const w = Number(rec.width ?? rec.w);
    const h = Number(rec.height ?? rec.h);
    if ([x, y, w, h].every((n) => Number.isFinite(n)) && w > 0 && h > 0) {
      return [y, x, y + h, x + w];
    }
  }
  return null;
}

export type BoxCoordinateSpace = "unit" | "percent" | "thousand";

/**
 * Inspects all boxes in one image response to infer whether Gemini emitted
 * `[0..1]`, `[0..100]`, or `[0..1000]` coordinates consistently across the scene.
 */
export function inferSceneBoxSpace(rawBoxes: readonly unknown[]): BoxCoordinateSpace | undefined {
  let maxVal = -Infinity;
  let validCount = 0;

  for (const raw of rawBoxes) {
    const nums = extractRawBoxNumbers(raw);
    if (!nums) continue;
    validCount += 1;
    for (const n of nums) {
      if (n > maxVal) maxVal = n;
    }
  }

  if (validCount === 0 || !Number.isFinite(maxVal)) return undefined;
  if (maxVal <= 1.05) return "unit";
  if (maxVal > 100.5) return "thousand";
  return undefined;
}

/**
 * Safely normalizes bounding-box coordinates into EVO's `[ymin, xmin, ymax, xmax]`
 * integer `0..1000` space whether Gemini returns `[0..1]`, `[0..100]`, or `[0..1000]`.
 */
export function normalizeBox2dFlexible(
  raw: unknown,
  sceneSpaceHint?: BoxCoordinateSpace
): [number, number, number, number] | null {
  const nums = extractRawBoxNumbers(raw);
  if (!nums) return null;

  const maxVal = Math.max(...nums);
  const rawH = Math.abs(nums[2] - nums[0]);
  const rawW = Math.abs(nums[3] - nums[1]);

  let scale = 1;
  if (sceneSpaceHint === "unit" || maxVal <= 1.05) {
    scale = 1000;
  } else if (sceneSpaceHint === "thousand" || maxVal > 100.5) {
    scale = 1;
  } else if (sceneSpaceHint === "percent") {
    scale = 10;
  } else {
    // Ambiguous 1.05 < maxVal <= 100.5 range:
    // Treat as [0..100] percentage box only when both spans are >= 3% so degenerate
    // tiny 0..1000 boxes like [10, 10, 12, 12] (2x2) are still cleanly rejected.
    if (rawW >= 3 && rawH >= 3) {
      scale = 10;
    } else {
      scale = 1;
    }
  }

  const y1 = Math.max(0, Math.min(1000, Math.round(nums[0] * scale)));
  const x1 = Math.max(0, Math.min(1000, Math.round(nums[1] * scale)));
  const y2 = Math.max(0, Math.min(1000, Math.round(nums[2] * scale)));
  const x2 = Math.max(0, Math.min(1000, Math.round(nums[3] * scale)));

  const ymin = Math.min(y1, y2);
  const ymax = Math.max(y1, y2);
  const xmin = Math.min(x1, x2);
  const xmax = Math.max(x1, x2);

  if (xmax - xmin < 10 || ymax - ymin < 10) return null;
  return [ymin, xmin, ymax, xmax];
}

/**
 * Returns true if the given model accepts `temperature` in `generateContent` config.
 * Gemini 4 series models reject deprecated sampling parameters (`temperature`, `topP`, `topK`).
 */
export function modelSupportsTemperature(model: string): boolean {
  const lower = model.trim().toLowerCase();
  if (!lower) return false;
  return !lower.startsWith("gemini-4-");
}

export interface NormalizedAnalyzeObjectEntry {
  objectId: string;
  refinedTitle: string;
  materialType: string;
  materialDetails: string;
  uncertaintyNote: string;
  wasteClassification: string;
  dashboardCategory: CanonicalEvoCategory;
  isUncertain: boolean;
  disposalInstructions: string;
  preparationSteps: string[];
  canBeRecycled: string;
  howToRecycle: string;
  specialCollectionRequired: boolean;
  specialCollectionNote: string;
  canBeReused: boolean;
  reuseGuidance: string;
  environmentalImpact: string;
  whyDisposalMatters: string;
  howRecyclingHelps: string;
  practicalRecommendations: string[];
  hazardousWarning: string;
}

function pickFirstString(
  rec: Record<string, unknown>,
  keys: readonly string[],
  fallback = ""
): string {
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  return fallback;
}

function pickFirstStringArray(
  rec: Record<string, unknown>,
  keys: readonly string[],
  max = 5
): string[] {
  for (const key of keys) {
    const val = rec[key];
    if (Array.isArray(val)) {
      return val
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.trim())
        .slice(0, max);
    }
    if (typeof val === "string" && val.trim()) {
      return val
        .split(/[;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, max);
    }
  }
  return [];
}

function pickFirstBoolean(
  rec: Record<string, unknown>,
  keys: readonly string[],
  fallback = false
): boolean {
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === "boolean") return val;
    if (typeof val === "string") {
      const lower = val.trim().toLowerCase();
      if (lower === "true" || lower === "yes") return true;
      if (lower === "false" || lower === "no") return false;
    }
  }
  return fallback;
}

/**
 * Normalizes a single object analysis entry from `/api/analyze-objects` (or `/api/analyze`),
 * tolerating missing, null, or differently-named (camelCase / snake_case) A–F fields
 * with safe fallback strings and empty arrays instead of rejecting the response.
 */
export function normalizeServerAnalyzeObjectEntry(
  raw: unknown,
  fallbackObjectId: string,
  fallbackLabel = "Detected Waste Item"
): NormalizedAnalyzeObjectEntry {
  const rec = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};

  const objectId = pickFirstString(
    rec,
    ["objectId", "object_id", "id", "proposalId", "proposal_id"],
    fallbackObjectId
  );

  const refinedTitle = pickFirstString(
    rec,
    ["refinedTitle", "refined_title", "label", "itemName", "item_name", "name", "title"],
    fallbackLabel
  );

  const rawCategory = pickFirstString(
    rec,
    ["dashboardCategory", "dashboard_category", "category", "wasteCategory", "waste_category"],
    ""
  );
  const rawMaterialType = pickFirstString(
    rec,
    ["materialType", "material_type", "material"],
    ""
  );
  const dashboardCategory = normalizeEvoCategory(
    rawCategory || rawMaterialType || refinedTitle
  );

  const defaultWasteClassification =
    dashboardCategory === "Organic"
      ? "Biodegradable"
      : dashboardCategory === "Textile"
        ? "Reusable"
        : dashboardCategory === "Other"
          ? "Non-recyclable"
          : "Recyclable";

  const wasteClassification = pickFirstString(
    rec,
    ["wasteClassification", "waste_classification", "classification", "stream"],
    defaultWasteClassification
  );

  const isUncertain =
    pickFirstBoolean(rec, ["isUncertain", "is_uncertain", "uncertain"], false) ||
    wasteClassification.toLowerCase().includes("uncertain") ||
    rawMaterialType.toLowerCase().includes("uncertain");

  const materialType =
    rawMaterialType || (isUncertain ? "Material identification uncertain." : dashboardCategory);

  return {
    objectId,
    refinedTitle,
    materialType,
    materialDetails: pickFirstString(
      rec,
      ["materialDetails", "material_details", "conditionNotes", "condition_notes", "explanation"],
      ""
    ),
    uncertaintyNote: pickFirstString(
      rec,
      ["uncertaintyNote", "uncertainty_note"],
      ""
    ),
    wasteClassification,
    dashboardCategory,
    isUncertain,
    disposalInstructions: pickFirstString(
      rec,
      ["disposalInstructions", "disposal_instructions", "disposalMethod", "disposal_method", "disposal"],
      "Check your local municipal waste guidelines before placing this item in recycling or general waste."
    ),
    preparationSteps: pickFirstStringArray(
      rec,
      ["preparationSteps", "preparation_steps", "steps"],
      4
    ),
    canBeRecycled: pickFirstString(
      rec,
      ["canBeRecycled", "can_be_recycled", "recyclability"],
      "Depends on local facility"
    ),
    howToRecycle: pickFirstString(
      rec,
      ["howToRecycle", "how_to_recycle"],
      ""
    ),
    specialCollectionRequired: pickFirstBoolean(
      rec,
      ["specialCollectionRequired", "special_collection_required"],
      dashboardCategory === "Other"
    ),
    specialCollectionNote: pickFirstString(
      rec,
      ["specialCollectionNote", "special_collection_note"],
      ""
    ),
    canBeReused: pickFirstBoolean(
      rec,
      ["canBeReused", "can_be_reused"],
      false
    ),
    reuseGuidance: pickFirstString(
      rec,
      ["reuseGuidance", "reuse_guidance", "reuseIdea", "reuse_idea"],
      ""
    ),
    environmentalImpact: pickFirstString(
      rec,
      ["environmentalImpact", "environmental_impact"],
      ""
    ),
    whyDisposalMatters: pickFirstString(
      rec,
      ["whyDisposalMatters", "why_disposal_matters"],
      ""
    ),
    howRecyclingHelps: pickFirstString(
      rec,
      ["howRecyclingHelps", "how_recycling_helps"],
      ""
    ),
    practicalRecommendations: pickFirstStringArray(
      rec,
      ["practicalRecommendations", "practical_recommendations", "recommendations"],
      4
    ),
    hazardousWarning: pickFirstString(
      rec,
      ["hazardousWarning", "hazardous_warning", "hazardWarning", "hazard_warning"],
      ""
    ),
  };
}
