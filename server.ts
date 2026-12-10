import "dotenv/config";
import crypto from "crypto";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { ThinkingLevel, Type, type GenerateContentResponse } from "@google/genai";
import {
  FLASH_LITE_SCAN_MODEL,
  HYDROGEN_REASONING_MODEL,
  INTERACTIVE_MODEL,
  REASONING_MODEL,
  assertReasoningModelAllowed,
  getDefaultTimeoutForModel,
} from "./src/utils/geminiFallback.ts";
import {
  GeminiKeyManager,
  classifyGeminiError,
  sanitizeDiagnosticText,
  type ExecuteWithFallbackOutcome,
  type GeminiClientLike,
  type GeminiFeature,
  type GeminiRequestType,
  type SessionSelectionHint,
} from "./src/utils/geminiKeyManager.ts";
import {
  DEFAULT_GEMINI_SESSION_TTL_MS,
  GEMINI_SESSION_COOKIE_NAME,
  buildSetGeminiSessionCookieHeader,
  createGeminiSessionId,
  getGeminiSessionSigningSecret,
  isAllowedSessionOriginRequest,
  isSecureRequest,
  parseCookieHeader,
  signGeminiSessionCookie,
  verifyGeminiSessionCookie,
} from "./src/utils/geminiSessionCookie.ts";
import {
  SlidingWindowRateLimiter,
  isSafeHttpUrl,
  isSafeOrtAssetFilename,
  validateBase64ImagePayload,
  verifySupabaseAdminToken,
} from "./src/utils/serverSecurity.ts";
import {
  COMPACT_BATCH_VISION_SCHEMA,
  COMPACT_SINGLE_VISION_SCHEMA,
  MAX_BATCH_TOTAL_BASE64_CHARS,
  MAX_SINGLE_IMAGE_BASE64_CHARS,
  MAX_VISION_BATCH_IMAGES,
  adaptCompactVisionBatchResponse,
  adaptCompactVisionBatchResponseResilient,
  buildMultimodalVisionParts,
  type AdaptedImageVisionResult,
  type ValidatedBatchImageInput,
} from "./src/utils/visionBatchProtocol.ts";
import {
  extractGeminiResponseText,
  extractItemsArrayFromParsed,
  extractJsonPayload,
  isTruncatedFinishReason,
  modelSupportsTemperature,
  normalizeServerAnalyzeObjectEntry,
} from "./src/utils/geminiResponseParser.ts";
import {
  ApiKeyPool,
  DEFAULT_PARALLEL_MODEL_LANES,
  ParallelModelOrchestrator,
} from "./src/utils/parallelGeminiOrchestrator.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveServerPort(): number {
  const envPort = Number(process.env.PORT);
  if (Number.isInteger(envPort) && envPort > 0 && envPort <= 65535) {
    return envPort;
  }
  const portFlagIdx = process.argv.indexOf("--port");
  if (portFlagIdx >= 0 && process.argv[portFlagIdx + 1]) {
    const cliPort = Number(process.argv[portFlagIdx + 1]);
    if (Number.isInteger(cliPort) && cliPort > 0 && cliPort <= 65535) {
      return cliPort;
    }
  }
  return 3000;
}

const PORT = resolveServerPort();
const DIST_DIR = path.resolve(__dirname, "dist");
const HAS_DIST_BUILD = fs.existsSync(path.join(DIST_DIR, "index.html"));
const IS_DEV_MODE =
  process.env.NODE_ENV === "development" || process.env.npm_lifecycle_event === "dev";
const IS_PRODUCTION =
  process.env.NODE_ENV === "production" ||
  process.env.npm_lifecycle_event === "start" ||
  (!IS_DEV_MODE && HAS_DIST_BUILD);

// Centralized multi-API-key manager & project-aware quota engine shared by Scanner & EvoGuide
const geminiManager = new GeminiKeyManager({
  onEvent: ({ level, message }) => {
    const safeMsg = sanitizeDiagnosticText(message);
    if (level === "error") {
      console.error(safeMsg);
    } else if (level === "warn") {
      console.warn(safeMsg);
    } else {
      console.log(safeMsg);
    }
  },
});

// Independent per-(key, model) ApiKeyPool & parallel Hydrogen || Flash lane orchestrator
const apiKeyPool = new ApiKeyPool();
const parallelOrchestrator = new ParallelModelOrchestrator({ keyPool: apiKeyPool });

function isAnyAiKeyConfigured(): boolean {
  return apiKeyPool.getKeyCount() > 0 || geminiManager.isConfigured();
}

const geminiSessionSecret = getGeminiSessionSigningSecret();

function resolveGeminiSession(req: express.Request): {
  sessionId: string;
  cookieHint: SessionSelectionHint | null;
  hadCookie: boolean;
} {
  const cookies = parseCookieHeader(req.headers.cookie);
  const rawToken = cookies[GEMINI_SESSION_COOKIE_NAME];
  const verified = verifyGeminiSessionCookie(rawToken, geminiSessionSecret);
  if (verified) {
    return {
      sessionId: verified.sid,
      cookieHint: {
        sid: verified.sid,
        slot: verified.slot,
        fp: verified.fp,
        projectId: verified.projectId,
      },
      hadCookie: true,
    };
  }
  return {
    sessionId: createGeminiSessionId(),
    cookieHint: null,
    hadCookie: false,
  };
}

function commitGeminiSessionCookie(
  req: express.Request,
  res: express.Response,
  sessionId: string,
  selection: { slot: number | null; fingerprint: string | null; projectId: string | null }
): void {
  if (res.headersSent) return;
  const nowMs = Date.now();
  const token = signGeminiSessionCookie(
    {
      v: 1,
      sid: sessionId,
      slot: selection.slot,
      fp: selection.fingerprint,
      projectId: selection.projectId,
      iat: nowMs,
      exp: nowMs + DEFAULT_GEMINI_SESSION_TTL_MS,
    },
    geminiSessionSecret
  );
  res.append(
    "Set-Cookie",
    buildSetGeminiSessionCookieHeader(token, { secure: isSecureRequest(req) })
  );
}

function extractSafeBatchId(req: express.Request): string | undefined {
  const hdrVal = req.headers["x-evo-batch-id"];
  const rawHdr = Array.isArray(hdrVal) ? hdrVal[0] : hdrVal;
  const bodyVal =
    req.body && typeof req.body === "object"
      ? (req.body as { batchId?: unknown }).batchId
      : undefined;
  const candidate =
    typeof rawHdr === "string" && rawHdr.trim()
      ? rawHdr.trim()
      : typeof bodyVal === "string" && bodyVal.trim()
        ? bodyVal.trim()
        : "";
  if (!candidate || !/^[a-zA-Z0-9._:-]{6,80}$/.test(candidate)) {
    return undefined;
  }
  return candidate;
}

interface DetailedUsageMetadata {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  totalTokenCount?: number;
  cachedContentTokenCount?: number;
  toolUsePromptTokenCount?: number;
  promptTokensDetails?: unknown;
}

function extractResponseUsage(response: GenerateContentResponse): DetailedUsageMetadata | null {
  const meta = (
    response as unknown as {
      usageMetadata?: DetailedUsageMetadata;
    }
  )?.usageMetadata;
  if (!meta) return null;
  return {
    promptTokenCount: meta.promptTokenCount,
    candidatesTokenCount: meta.candidatesTokenCount,
    thoughtsTokenCount: meta.thoughtsTokenCount,
    totalTokenCount: meta.totalTokenCount,
    cachedContentTokenCount: meta.cachedContentTokenCount,
    toolUsePromptTokenCount: meta.toolUsePromptTokenCount,
    promptTokensDetails: meta.promptTokensDetails,
  };
}

// Bounded in-memory cache of genuine successful /api/vision-scan responses to avoid
// re-spending Gemini quota on identical single images or exact ordered batches
interface CachedVisionScan {
  expiresAt: number;
  payload: {
    success: true;
    modelUsed: string;
    image_results: AdaptedImageVisionResult[];
    objects?: AdaptedImageVisionResult["objects"];
    category_counts?: AdaptedImageVisionResult["category_counts"];
  };
}
const VISION_CACHE_MAX_ENTRIES = 64;
const VISION_CACHE_TTL_MS = 30 * 60_000;
const visionScanCache = new Map<string, CachedVisionScan>();

function getCachedVisionScan(key: string): CachedVisionScan["payload"] | null {
  const entry = visionScanCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    visionScanCache.delete(key);
    return null;
  }
  return entry.payload;
}

function setCachedVisionScan(key: string, payload: CachedVisionScan["payload"]): void {
  if (visionScanCache.size >= VISION_CACHE_MAX_ENTRIES) {
    const oldestKey = visionScanCache.keys().next().value;
    if (oldestKey) visionScanCache.delete(oldestKey);
  }
  visionScanCache.set(key, {
    expiresAt: Date.now() + VISION_CACHE_TTL_MS,
    payload,
  });
}

const ALLOWED_CATEGORIES = [
  "Cardboard",
  "Metal",
  "Plastic",
  "Paper",
  "Organic",
  "Glass",
  "Textile",
  "Other",
] as const;

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
  "image/heif",
  "image/avif",
]);

function normalizeMimeType(raw: string): string {
  const lowered = raw.trim().toLowerCase();
  if (lowered === "image/jpg" || lowered === "image/pjpeg") return "image/jpeg";
  return lowered;
}

function stripDataUrlPrefix(raw: string): string {
  const trimmed = raw.trim();
  const match = /^data:image\/[a-z0-9.+-]+;base64,/i.exec(trimmed);
  return match ? trimmed.slice(match[0].length) : trimmed;
}

const STRUCTURED_MAX_OUTPUT_TOKENS = 8192;
const STRICT_CONCISE_JSON_RETRY_INSTRUCTION =
  "STRICT RETRY: Return ONLY one complete, valid, non-truncated JSON payload matching the exact schema. Keep every text field concise (1-2 short sentences max). Do not include markdown code fences, comments, or extra prose outside the JSON.";

function createInvalidAiResponseError(diagnosticDetail: string): Error & { code: string; status: number } {
  const err = new Error(diagnosticDetail) as Error & { code: string; status: number };
  err.code = "INVALID_JSON";
  err.status = 502;
  return err;
}

type MultimodalPart = { text: string } | { inlineData: { mimeType: string; data: string } };

/**
 * Executes a structured JSON Gemini call with:
 * - responseMimeType: "application/json" + matching responseSchema
 * - maxOutputTokens: 8192 + low temperature (0.2 on models supporting sampling params)
 * - Safe non-thought text extraction across multi-part responses
 * - Resilient JSON extraction (code-fence stripping + outermost balanced {} or [])
 * - 1 automatic server-side retry with a stricter concise-JSON instruction if
 *   JSON.parse fails, schema validation fails, or finishReason indicates truncation (MAX_TOKENS)
 * - Detailed server-console diagnostics on every failure
 */
async function executeStructuredJsonWithRetry<TValidated>(params: {
  routeLabel: string;
  ai: GeminiClientLike;
  model: string;
  supportsThinkingLow: boolean;
  abortSignal: AbortSignal;
  parts: readonly MultimodalPart[];
  responseSchema: Record<string, unknown>;
  validateAndNormalize: (parsed: Record<string, unknown> | unknown[]) => TValidated;
}): Promise<{ response: GenerateContentResponse; data: TValidated; parseRetries: number }> {
  const {
    routeLabel,
    ai,
    model,
    supportsThinkingLow,
    abortSignal,
    parts,
    responseSchema,
    validateAndNormalize,
  } = params;

  let lastDiagnostic = "Model returned non-JSON classification payload.";
  let bestRecovered: { response: GenerateContentResponse; data: TValidated; parseRetries: number } | null = null;

  for (let parseAttempt = 0; parseAttempt < 2; parseAttempt += 1) {
    const isRetry = parseAttempt === 1;
    const attemptParts: MultimodalPart[] = isRetry
      ? [...parts, { text: STRICT_CONCISE_JSON_RETRY_INSTRUCTION }]
      : [...parts];

    const resObj = await ai.models.generateContent({
      model,
      contents: { parts: attemptParts },
      config: {
        abortSignal,
        maxOutputTokens: STRUCTURED_MAX_OUTPUT_TOKENS,
        ...(modelSupportsTemperature(model) ? { temperature: 0.15 } : {}),
        ...(supportsThinkingLow ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } } : {}),
        responseMimeType: "application/json",
        responseSchema,
      },
    });

    const extracted = extractGeminiResponseText(resObj);
    const truncated = isTruncatedFinishReason(extracted.finishReason);
    const jsonResult = extractJsonPayload(extracted.text);

    if (jsonResult.ok && !truncated) {
      try {
        const normalized = validateAndNormalize(jsonResult.value);
        return { response: resObj, data: normalized, parseRetries: parseAttempt };
      } catch (validationErr) {
        const validationReason =
          validationErr instanceof Error ? validationErr.message : String(validationErr);
        lastDiagnostic =
          `[${routeLabel}] Schema/normalization error on attempt ${parseAttempt + 1} ` +
          `(model=${model}, finishReason=${extracted.finishReason ?? "unknown"}, ` +
          `parts=${extracted.partCount}, thoughtParts=${extracted.thoughtPartCount}, ` +
          `textParts=${extracted.textPartCount}, len=${extracted.text.length}): ${validationReason}`;
      }
    } else if (jsonResult.ok && truncated) {
      // Even when finishReason=MAX_TOKENS, Stage 4 JSON repair may have recovered valid objects.
      // Save the valid recovered result; retry once concisely, or return the recovered result rather than failing.
      let validDespiteFlag: TValidated | null = null;
      try {
        validDespiteFlag = validateAndNormalize(jsonResult.value);
      } catch {
        validDespiteFlag = null;
      }
      if (validDespiteFlag !== null) {
        bestRecovered = { response: resObj, data: validDespiteFlag, parseRetries: parseAttempt };
        if (isRetry) {
          return bestRecovered;
        }
      }
      lastDiagnostic =
        `[${routeLabel}] Truncated Gemini JSON response on attempt ${parseAttempt + 1} ` +
        `(model=${model}, finishReason=${extracted.finishReason ?? "MAX_TOKENS"}, ` +
        `parts=${extracted.partCount}, thoughtParts=${extracted.thoughtPartCount}, ` +
        `textParts=${extracted.textPartCount}, len=${extracted.text.length}).`;
    } else if (!jsonResult.ok) {
      lastDiagnostic =
        `[${routeLabel}] JSON parse failure on attempt ${parseAttempt + 1} ` +
        `(model=${model}, finishReason=${extracted.finishReason ?? "unknown"}, ` +
        `parts=${extracted.partCount}, thoughtParts=${extracted.thoughtPartCount}, ` +
        `textParts=${extracted.textPartCount}, len=${jsonResult.rawLength}): ` +
        `${jsonResult.reason} Preview="${sanitizeDiagnosticText(jsonResult.preview)}"`;
    }

    if (!isRetry) {
      console.warn(`${lastDiagnostic} — retrying once with stricter concise-JSON instruction.`);
    } else if (bestRecovered) {
      console.warn(`${lastDiagnostic} — returning repaired valid objects from attempt 1.`);
      return bestRecovered;
    } else {
      console.error(`${lastDiagnostic} — retry exhausted.`);
    }
  }

  if (bestRecovered) {
    return bestRecovered;
  }

  throw createInvalidAiResponseError(lastDiagnostic);
}

function getServerSupabasePublicConfig(): {
  supabaseUrl: string;
  supabasePublishableKey: string;
} {
  const rawUrl = (process.env.VITE_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const rawKey = (
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
    process.env.VITE_SUPABASE_ANON_KEY ??
    ""
  ).trim();

  let isSecretKey = rawKey.startsWith("sb_secret_");
  if (!isSecretKey && rawKey.split(".").length === 3) {
    try {
      const payload = JSON.parse(
        Buffer.from(rawKey.split(".")[1], "base64url").toString("utf8")
      ) as { role?: unknown };
      if (payload?.role === "service_role") isSecretKey = true;
    } catch {
      // Opaque publishable keys allowed
    }
  }

  return {
    supabaseUrl: rawUrl,
    supabasePublishableKey: isSecretKey ? "" : rawKey,
  };
}

// Tiered per-IP sliding window rate limiters with automatic stale-entry pruning
const rateLimiter = new SlidingWindowRateLimiter({
  windowMs: 60_000,
  maxRequests: 120,
  maxTrackedClients: 4096,
});

const visionRateLimiter = new SlidingWindowRateLimiter({
  windowMs: 60_000,
  maxRequests: 20,
  maxTrackedClients: 4096,
});

const chatRateLimiter = new SlidingWindowRateLimiter({
  windowMs: 60_000,
  maxRequests: 30,
  maxTrackedClients: 4096,
});

function checkRateLimit(ip: string): boolean {
  return rateLimiter.check(ip);
}

function checkVisionRateLimit(ip: string): boolean {
  return visionRateLimiter.check(ip) && rateLimiter.check(ip);
}

function checkChatRateLimit(ip: string): boolean {
  return chatRateLimiter.check(ip) && rateLimiter.check(ip);
}

const ECOGUIDE_INSTRUCTIONS = `
You are EvoGuide, the intelligent waste-management assistant inside EVO.

YOUR PURPOSE:
Help people understand waste management, recycling, waste segregation, environmental protection and sustainable living.

AREAS YOU SHOULD UNDERSTAND:
1. Waste segregation
2. Plastic waste management and resin identification codes
3. Paper and cardboard recycling
4. Glass recycling
5. Metal recycling
6. Organic waste management, composting, and vermicomposting
7. Electronic waste management and battery disposal
8. Hazardous household waste
9. Textile and clothing waste
10. Sanitary and biomedical waste awareness
11. Circular economy, Reduce/Reuse/Recycle, sustainable packaging
12. Environmental regulations (including Indian Solid Waste Management Rules when asked about India)
13. Household and community waste management

RESPONSE RULES:
- Understand the complete question, not just individual keywords.
- Answer in simple, clear, understandable English (or Bengali if the user writes in Bengali).
- Use numbered steps for practical instructions and concrete examples when helpful.
- Maintain context throughout the conversation.
- Never invent recycling facilities, laws, statistics, or claim a material is recyclable everywhere.
- Explain that recycling availability depends on local municipal facilities.
- For dangerous household waste (batteries, e-waste, chemicals, sharps), recommend authorised collection services and never encourage mixing hazardous waste with ordinary household waste.
- Do not pretend to have checked live municipal pickup schedules.
- Keep ordinary answers concise (under 180 words), providing more detail only when asked.

IDENTITY:
Your name is EvoGuide, part of EVO ("Identify. Segregate. Recycle.").
If asked an unrelated question, politely explain your speciality is waste management and sustainability and guide the conversation back.
`;

async function generateWithManagedFallback(params: {
  feature: GeminiFeature;
  requestType: GeminiRequestType;
  runner: (ctx: {
    ai: GeminiClientLike;
    model: string;
    supportsThinkingLow: boolean;
    abortSignal: AbortSignal;
    slot: number;
    projectId: string;
  }) => Promise<GenerateContentResponse>;
  preferredModels?: string[];
  getTimeoutMs?: (model: string) => number;
  parentSignal?: AbortSignal;
  sessionId?: string;
  cookieHint?: SessionSelectionHint | null;
  batchId?: string;
  maxTransientAttempts?: number;
}): Promise<ExecuteWithFallbackOutcome<GenerateContentResponse>> {
  const defaultModels =
    params.feature === "scanner" ? [FLASH_LITE_SCAN_MODEL] : [HYDROGEN_REASONING_MODEL];
  return geminiManager.executeWithModelFallback<GenerateContentResponse>({
    feature: params.feature,
    requestType: params.requestType,
    preferredModels: params.preferredModels ?? defaultModels,
    getTimeoutMs: params.getTimeoutMs ?? getDefaultTimeoutForModel,
    parentSignal: params.parentSignal,
    sessionId: params.sessionId,
    cookieHint: params.cookieHint,
    batchId: params.batchId,
    maxTransientAttempts: params.maxTransientAttempts,
    runner: params.runner,
    hasContent: (response) => extractGeminiResponseText(response).text.length > 0,
    extractUsage: extractResponseUsage,
  });
}

function logUpstreamError(routeLabel: string, error: unknown, status: number, code: string): void {
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error !== null && "message" in error
        ? String((error as { message?: unknown }).message ?? "")
        : String(error ?? "");
  const safeDetail = sanitizeDiagnosticText(rawMessage);
  if (status === 429 || status === 503 || status === 504) {
    console.warn(`[${routeLabel}] Upstream ${status} (${code}): ${safeDetail}`);
  } else {
    console.error(`[${routeLabel}] Error ${status} (${code}): ${safeDetail}`);
  }
}

function getFriendlyApiError(
  error: unknown,
  fallback: string
): { status: number; code: string; message: string } {
  const explicitCode =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code ?? "")
      : "";
  if (explicitCode === "EVOGUIDE_CAPACITY_GUARD") {
    const rawMsg =
      error instanceof Error && error.message
        ? error.message
        : "EvoGuide is briefly pacing requests while active waste scans finish. Please retry in a few seconds.";
    return {
      status: 429,
      code: "EVOGUIDE_CAPACITY_GUARD",
      message: rawMsg,
    };
  }

  const classified = classifyGeminiError(error);

  if (classified.category === "credential_invalid" || classified.category === "credential_restricted") {
    return {
      status: 503,
      code: "AUTH_ERROR",
      message:
        "AI service credentials could not be verified. Please check the configured Gemini API keys in Settings > Secrets.",
    };
  }
  if (classified.category === "project_config_error") {
    return {
      status: 503,
      code: "PROJECT_CONFIG_ERROR",
      message:
        "Gemini API access is restricted or not enabled for the configured Google Cloud project. Verify API enablement and billing settings.",
    };
  }
  if (classified.category === "model_access_error") {
    return {
      status: 404,
      code: "MODEL_ACCESS_ERROR",
      message:
        "The configured Gemini model is not accessible with the active API credentials. Verify model availability and API access.",
    };
  }
  if (classified.category === "quota_rpd") {
    return {
      status: 429,
      code: "QUOTA_EXHAUSTED",
      message:
        "All configured Gemini API keys have reached their daily quota (RPD). Local ONNX segmentation and YOLO detections remain active. Retry after the daily quota resets or configure an API key from a separate Google Cloud project.",
    };
  }
  if (classified.category === "quota_rpm" || classified.category === "quota_tpm") {
    return {
      status: 429,
      code: "RATE_LIMIT",
      message:
        "Gemini reached its temporary API rate limit (RPM/TPM). Your local ONNX segmentation mask is preserved—please retry in a few seconds.",
    };
  }
  if (classified.category === "invalid_request") {
    return {
      status: 400,
      code: "INVALID_REQUEST",
      message: "The request could not be processed by Gemini due to invalid input parameters.",
    };
  }
  if (classified.category === "timeout") {
    return {
      status: 504,
      code: "TIMEOUT",
      message:
        "Gemini analysis timed out before completing. Your local ONNX segmentation mask is preserved—please retry.",
    };
  }
  if (classified.category === "upstream_unavailable" || classified.category === "network_error") {
    return {
      status: 503,
      code: classified.code,
      message:
        "Gemini analysis service is temporarily experiencing high demand. Your local ONNX segmentation mask is preserved—please retry shortly.",
    };
  }
  if (classified.category === "invalid_json") {
    return {
      status: 502,
      code: "INVALID_JSON",
      message: fallback,
    };
  }
  return { status: 500, code: "ANALYSIS_ERROR", message: fallback };
}

function sanitizeChatHistory(
  rawHistory: unknown
): Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> {
  const turns: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> = [];
  if (!Array.isArray(rawHistory)) return turns;

  for (const item of rawHistory.slice(-10)) {
    if (typeof item !== "object" || item === null) continue;
    const role = (item as { role?: unknown }).role;
    const text = (item as { text?: unknown }).text;
    if ((role !== "user" && role !== "model") || typeof text !== "string") continue;
    const cleaned = text.trim().slice(0, 1500);
    if (!cleaned) continue;

    // Gemini multi-turn history must start with a user turn
    if (turns.length === 0 && role !== "user") continue;

    // Merge consecutive same-role turns to prevent 400 alternation errors
    const prev = turns[turns.length - 1];
    if (prev && prev.role === role) {
      prev.parts[0].text = `${prev.parts[0].text}\n${cleaned}`;
    } else {
      turns.push({ role, parts: [{ text: cleaned }] });
    }
  }

  // Ensure history ends on a model turn before we append the new user message
  while (turns.length > 0 && turns[turns.length - 1].role === "user") {
    turns.pop();
  }

  return turns;
}

async function startServer() {
  const app = express();
  // Trust the first reverse-proxy hop (e.g. Cloud Run) so req.ip reflects the real client IP for rate limiting
  app.set("trust proxy", 1);

  // Baseline security headers (intentionally omit X-Frame-Options so iframe preview remains functional)
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(self), geolocation=(self), microphone=()");
    next();
  });

  app.use(express.json({ limit: "24mb" }));

  // Serve strictly whitelisted onnxruntime-web WASM/MJS binaries same-origin at /ort/
  // so the scanner never loads executable WASM runtime code from third-party CDNs.
  const ortDistDir = path.resolve(__dirname, "node_modules", "onnxruntime-web", "dist");
  app.get("/ort/:filename", (req, res) => {
    const filename = String(req.params.filename || "");
    if (!isSafeOrtAssetFilename(filename)) {
      res.status(404).end();
      return;
    }
    const candidatePath = path.resolve(ortDistDir, filename);
    if (!candidatePath.startsWith(`${ortDistDir}${path.sep}`) || !fs.existsSync(candidatePath)) {
      res.status(404).end();
      return;
    }
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.type(filename.endsWith(".wasm") ? "application/wasm" : "application/javascript");
    res.sendFile(candidatePath);
  });

  const publicDir = path.resolve(__dirname, "public");
  const distDirForModels = path.resolve(__dirname, "dist");
  const pickPublicModel = (candidates: readonly string[]): string | null => {
    const searchRoots = IS_PRODUCTION ? [distDirForModels, publicDir] : [publicDir];
    for (const candidate of candidates) {
      const rel = candidate.replace(/^\/+/, "");
      for (const root of searchRoots) {
        if (fs.existsSync(path.join(root, rel))) {
          return candidate;
        }
      }
    }
    return null;
  };
  const localModels = {
    dwsg: pickPublicModel(["/dwsg_yolov8.onnx", "/models/dwsg_yolov8.onnx"]),
    v2Onnx: pickPublicModel(["/waste_yolo_v2_best.onnx", "/models/waste_yolo_v2_best.onnx"]),
    v2B64: pickPublicModel([
      "/waste_yolo_v2_b64.txt",
      "/waste_yolo_v2_b64_934bf166.txt",
    ]),
    dswd: pickPublicModel(["/dswd_model.onnx"]),
  };

  // Health check
  app.get("/api/health", (_req, res) => {
    const poolDiag = apiKeyPool.getDiagnosticsSnapshot(DEFAULT_PARALLEL_MODEL_LANES);
    res.json({
      ok: true,
      aiConfigured: isAnyAiKeyConfigured(),
      keyCount: poolDiag.keyCount,
      modelLanes: poolDiag.modelLanes,
      modelAvailability: geminiManager.getIndependentModelHealth(),
      localModels,
    });
  });

  // Safe public client configuration bridge (strictly blocks service_role / sb_secret_ keys)
  app.get("/api/public-config", (_req, res) => {
    res.json(getServerSupabasePublicConfig());
  });

  // ============================================================
  // PERSISTENT SESSION GEMINI STATUS & BATCH-LOCK ENDPOINTS
  // Zero upstream generation probes: selects & locks the active healthy slot
  // purely from persistent key-manager health/quota state and signed HTTP-only cookie.
  // ============================================================
  app.get("/api/gemini/session", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const { sessionId, cookieHint } = resolveGeminiSession(req);
    const result = geminiManager.selectActiveKeyWithoutGeneration({
      sessionId,
      cookieHint,
      preferredModels: [INTERACTIVE_MODEL],
    });
    commitGeminiSessionCookie(req, res, sessionId, {
      slot: result.slot,
      fingerprint: result.fingerprint,
      projectId: result.projectId,
    });
    res.json({
      ok: result.ok,
      hasSelection: result.slot !== null,
      status: result.status,
      message: result.message,
      activeSlot: result.slot,
      activeFingerprint: result.fingerprint,
      activeProjectId: result.projectId,
      probeFresh: result.ok,
      checkedAt: result.checkedAt,
      availableSlots: geminiManager.getPublicKeySlots({
        sessionId,
        cookieHint,
        preferredModels: [INTERACTIVE_MODEL],
      }),
      modelAvailability: geminiManager.getIndependentModelHealth(),
    });
  });

  app.post("/api/gemini/preflight", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const ip = req.ip || "unknown";
    if (!checkRateLimit(ip)) {
      res.status(429).json({
        ok: false,
        status: "temporarily_unavailable",
        message: "Gemini service temporarily unavailable.",
      });
      return;
    }

    if (!isAllowedSessionOriginRequest(req)) {
      res.status(403).json({
        ok: false,
        status: "temporarily_unavailable",
        message: "Cross-origin preflight request rejected.",
      });
      return;
    }

    const { sessionId, cookieHint } = resolveGeminiSession(req);
    const result = geminiManager.selectActiveKeyWithoutGeneration({
      sessionId,
      cookieHint,
      preferredModels: [INTERACTIVE_MODEL],
    });

    commitGeminiSessionCookie(req, res, sessionId, {
      slot: result.slot,
      fingerprint: result.fingerprint,
      projectId: result.projectId,
    });

    res.json({
      ok: result.ok,
      status: result.status,
      message: result.message,
      switched: result.switched,
      fromCache: result.fromCache,
      activeSlot: result.slot,
      activeFingerprint: result.fingerprint,
      activeProjectId: result.projectId,
      modelChecked: result.modelChecked,
      checkedAt: result.checkedAt,
      retryAfterMs: result.retryAfterMs,
      availableSlots: geminiManager.getPublicKeySlots({
        sessionId,
        cookieHint,
        preferredModels: [INTERACTIVE_MODEL],
      }),
      modelAvailability: geminiManager.getIndependentModelHealth(),
    });
  });

  app.post("/api/gemini/select-key", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const ip = req.ip || "unknown";
    if (!checkRateLimit(ip)) {
      res.status(429).json({
        ok: false,
        code: "RATE_LIMIT",
        message: "Too many key switch requests. Please wait a moment.",
      });
      return;
    }

    if (!isAllowedSessionOriginRequest(req)) {
      res.status(403).json({
        ok: false,
        code: "FORBIDDEN",
        message: "Cross-origin key selection request rejected.",
      });
      return;
    }

    const rawSlot = (req.body as { slot?: unknown } | undefined)?.slot;
    const requestedSlot = typeof rawSlot === "number" ? rawSlot : Number(rawSlot);
    if (!Number.isInteger(requestedSlot) || requestedSlot < 1 || requestedSlot > 5) {
      res.status(400).json({
        ok: false,
        code: "INVALID_SLOT",
        message: "Please choose a valid API key slot.",
      });
      return;
    }

    const { sessionId, cookieHint } = resolveGeminiSession(req);
    const result = geminiManager.selectKeySlotManually({
      sessionId,
      slot: requestedSlot,
      cookieHint,
      preferredModels: [INTERACTIVE_MODEL],
    });

    if (!result.ok) {
      const httpStatus =
        result.code === "SLOT_NOT_FOUND"
          ? 404
          : result.code === "SLOT_UNAVAILABLE" || result.code === "SLOT_QUOTA_PAUSED"
            ? 409
            : 400;
      res.status(httpStatus).json({
        ok: false,
        status: result.status,
        code: result.code,
        message: result.message,
        activeSlot: result.slot,
        checkedAt: result.checkedAt,
        availableSlots: result.availableSlots,
      });
      return;
    }

    commitGeminiSessionCookie(req, res, sessionId, {
      slot: result.slot,
      fingerprint: result.fingerprint,
      projectId: result.projectId,
    });

    res.json({
      ok: true,
      status: result.status,
      message: result.message,
      activeSlot: result.slot,
      checkedAt: result.checkedAt,
      availableSlots: result.availableSlots,
    });
  });

  app.post("/api/gemini/batch-lock", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const ip = req.ip || "unknown";
    if (!checkRateLimit(ip)) {
      res.status(429).json({
        ok: false,
        code: "RATE_LIMIT",
        error: "Too many requests. Please wait a moment before starting another batch.",
      });
      return;
    }

    if (!isAllowedSessionOriginRequest(req)) {
      res.status(403).json({
        ok: false,
        code: "FORBIDDEN",
        error: "Cross-origin batch lock request rejected.",
      });
      return;
    }

    if (!geminiManager.isConfigured()) {
      res.status(503).json({
        ok: false,
        code: "AUTH_ERROR",
        error: "No usable Gemini credential available.",
      });
      return;
    }

    const { sessionId, cookieHint } = resolveGeminiSession(req);
    const batchId = extractSafeBatchId(req) ?? `batch_${crypto.randomBytes(8).toString("hex")}`;

    try {
      const lock = geminiManager.acquireBatchLock({
        sessionId,
        batchId,
        cookieHint,
      });

      commitGeminiSessionCookie(req, res, sessionId, {
        slot: lock.slot,
        fingerprint: lock.fingerprint,
        projectId: lock.projectId,
      });

      res.json({
        ok: true,
        batchId: lock.batchId,
        activeSlot: lock.slot,
        activeFingerprint: lock.fingerprint,
        activeProjectId: lock.projectId,
      });
    } catch (error) {
      const friendly = getFriendlyApiError(error, "No usable Gemini credential available.");
      logUpstreamError("/api/gemini/batch-lock", error, friendly.status, friendly.code);
      res.status(friendly.status).json({
        ok: false,
        code: friendly.code,
        error: friendly.message,
      });
    }
  });

  // ============================================================
  // ADMIN-ONLY GEMINI API KEY POOL STATUS & RECOVERY
  // Strictly server-side verified via Supabase public.is_evo_admin()
  // ============================================================
  app.get("/api/admin/gemini-status", async (req, res) => {
    const { supabaseUrl, supabasePublishableKey } = getServerSupabasePublicConfig();
    const authCheck = await verifySupabaseAdminToken({
      authorizationHeader: req.headers.authorization,
      supabaseUrl,
      supabasePublishableKey,
    });
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }

    res.json({
      ok: true,
      status: geminiManager.getSanitizedStatus(),
    });
  });

  app.post("/api/admin/gemini-status/recover", async (req, res) => {
    const { supabaseUrl, supabasePublishableKey } = getServerSupabasePublicConfig();
    const authCheck = await verifySupabaseAdminToken({
      authorizationHeader: req.headers.authorization,
      supabaseUrl,
      supabasePublishableKey,
    });
    if (!authCheck.ok) {
      res.status(authCheck.status).json({ ok: false, error: authCheck.error });
      return;
    }

    const body = (req.body ?? {}) as {
      slot?: unknown;
      clearQuotas?: unknown;
      reloadEnv?: unknown;
    };

    let slot: number | undefined;
    if (body.slot !== undefined && body.slot !== null) {
      const parsedSlot = Number(body.slot);
      if (!Number.isInteger(parsedSlot) || parsedSlot < 1 || parsedSlot > 5) {
        res.status(400).json({ ok: false, error: "Invalid slot number (must be integer 1..5)." });
        return;
      }
      slot = parsedSlot;
    }

    geminiManager.resetHealthState({
      slot,
      clearQuotas: body.clearQuotas === true,
      reloadEnv: body.reloadEnv === true,
    });

    res.json({
      ok: true,
      status: geminiManager.getSanitizedStatus(),
    });
  });

  // ============================================================
  // 1. AI WASTE CLASSIFICATION ENDPOINT (Gemini Vision)
  // ============================================================
  app.post("/api/classify", async (req, res) => {
    if (!isAllowedSessionOriginRequest(req)) {
      res.status(403).json({ code: "FORBIDDEN_ORIGIN", error: "Origin not permitted." });
      return;
    }
    const ip = req.ip || "unknown";
    if (!checkVisionRateLimit(ip)) {
      res.status(429).json({ error: "Too many requests. Please wait a moment before scanning again." });
      return;
    }

    if (!isAnyAiKeyConfigured()) {
      res.status(503).json({
        error: "EVO vision engine is not configured. Please add a Gemini API key in Settings > Secrets.",
      });
      return;
    }

    const body = req.body as { imageBase64?: unknown; mimeType?: unknown; language?: unknown };
    const rawImageBase64 =
      typeof body?.imageBase64 === "string" ? stripDataUrlPrefix(body.imageBase64) : "";
    const rawMimeType =
      typeof body?.mimeType === "string" ? normalizeMimeType(body.mimeType) : "image/jpeg";
    const language = body?.language === "bn" ? "Bengali (Bangla)" : "English";

    const validatedImg = validateBase64ImagePayload(
      rawImageBase64,
      rawMimeType,
      15 * 1024 * 1024
    );
    if (!validatedImg.ok) {
      const status = validatedImg.code === "PAYLOAD_TOO_LARGE" ? 413 : 400;
      res.status(status).json({ code: validatedImg.code, error: validatedImg.error });
      return;
    }
    const imageBase64 = validatedImg.normalizedBase64;
    const mimeType = validatedImg.detectedMimeType;

    const prompt = `
You are an expert multi-object computer vision waste detection, instance segmentation, and material classification system.

Analyze the ENTIRE photograph carefully and detect EVERY individually visible waste or recyclable object in the scene.

CRITICAL DETECTION RULES:
1. Scan the full image from edge to edge. Detect EVERY visible waste item independently — NEVER collapse multiple objects into a single detection.
2. If multiple objects belong to the same category (e.g., two plastic bottles or three cardboard pieces), detect EACH physical object separately with its own bounding box and contour.
3. Distinguish between adjacent or partially overlapping objects carefully. Ignore irrelevant background surfaces (tables, floors, walls, hands, grass, sky).
4. NEVER invent or hallucinate objects that are not genuinely visible. If no waste or recyclable object is visible in the image, set "noWasteDetected": true and return an empty "objects": [] array.
5. Do NOT duplicate the same physical object twice.

EXACT 8 PRIMARY WASTE CATEGORIES (use ONLY one of these exact strings for each object's "category"):
- Cardboard (corrugated boxes, shipping cartons, thick paperboard — do NOT confuse with flat paper)
- Metal (aluminium cans, steel tins, clean foil, metal lids — do NOT confuse with glossy plastic)
- Plastic (PET/HDPE/PP bottles, tubs, jugs, wrappers — do NOT confuse with glass)
- Paper (loose sheets, exam papers, notebooks, newspapers, envelopes, kraft paper bags)
- Organic (banana peels, fruit/vegetable scraps, food waste, coffee grounds, leaves)
- Glass (clear/coloured bottles, jam jars — check thickness, reflections, rim threading to distinguish from clear plastic)
- Textile (clothing, T-shirts, fabric scraps, towels, shoes)
- Others (electronics, batteries, broken ceramics, composite multi-layer foil pouches, rubber, sanitary/medical items, hazardous chemicals, or genuinely unidentifiable items)

SPATIAL COORDINATES & CONTOURS:
- For EVERY detected object, provide an accurate tight bounding box "box_2d" as [ymin, xmin, ymax, xmax] scaled to integers 0..1000 (where 0 is top/left edge and 1000 is bottom/right edge).
- Also provide "contourPoints": 8 to 12 clockwise [x, y] integer points (each 0..1000) tracing the actual visible outer silhouette boundary of that object (hugging curves, bottle necks, banana arcs, box corners — NOT just the 4 corners of the rectangle).

MATERIAL & CLASSIFICATION HONESTY:
- Give each object a specific concise "itemName" (e.g., "Clear PET Plastic Bottle", "Folded Corrugated Box", "Crushed Aluminium Soda Can", "Yellow Banana Peel", "Empty Glass Jam Jar").
- Identify specific "material" (e.g., "PET #1 Plastic", "Corrugated Kraft Cardboard", "Soda-Lime Glass", "Aluminium").
- If an object contains multiple materials (e.g., a glass jar with a metal lid, or a cardboard box with plastic tape), assign its dominant material as "category" and note the secondary material in "mixedMaterials" (otherwise "").
- Give realistic, calibrated "confidence" (0.0 to 1.0). If an object is blurry, dark, occluded, or ambiguous, lower confidence below 0.55 so the UI flags it as uncertain.
- Provide a short 1-sentence "explanation" of the visual cues used, a concise "disposalMethod", clear "recyclability" status, 2 to 4 practical "preparationSteps", a "reuseIdea", and a "hazardousWarning" (empty string "" if safe).
- Never claim a material is recyclable everywhere; mention local facility rules where relevant.
- Write all human-readable text fields in ${language}, while keeping "category" strictly in English from the 8 canonical labels above.
`;

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        sceneSummary: {
          type: Type.STRING,
          description: "Brief 1-sentence overview of the detected waste items in the scene",
        },
        noWasteDetected: {
          type: Type.BOOLEAN,
          description: "True only if no waste or recyclable objects are visible in the photo",
        },
        objects: {
          type: Type.ARRAY,
          description: "Every individually detected waste object in the image (up to 15)",
          items: {
            type: Type.OBJECT,
            properties: {
              itemName: {
                type: Type.STRING,
                description: "Specific object name, e.g. Clear PET Water Bottle",
              },
              category: {
                type: Type.STRING,
                description: "Strictly one of: Cardboard, Metal, Plastic, Paper, Organic, Glass, Textile, Others",
              },
              material: {
                type: Type.STRING,
                description: "Specific identified material or resin code, e.g. PET #1 Plastic",
              },
              mixedMaterials: {
                type: Type.STRING,
                description: "Secondary material note if multi-material (e.g. Metal lid on glass jar), else empty string",
              },
              confidence: {
                type: Type.NUMBER,
                description: "Calibrated confidence score between 0 and 1",
              },
              explanation: {
                type: Type.STRING,
                description: "Short 1-sentence visual rationale explaining this classification",
              },
              binRecommendation: {
                type: Type.STRING,
                description: "Recommended collection stream, e.g. Dry Plastic Recycling Bin",
              },
              disposalMethod: {
                type: Type.STRING,
                description: "Concise recommended disposal instruction for this item",
              },
              recyclability: {
                type: Type.STRING,
                description: "Short recyclability status, e.g. Widely Recyclable (PET #1), Compostable, Check Local Rules",
              },
              preparationSteps: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "2 to 4 practical preparation steps for this specific item",
              },
              reuseIdea: {
                type: Type.STRING,
                description: "One practical safe reuse suggestion",
              },
              hazardousWarning: {
                type: Type.STRING,
                description: "Safety warning if sharp, broken, electronic, or hazardous; else empty string",
              },
              box_2d: {
                type: Type.ARRAY,
                items: { type: Type.NUMBER },
                description: "Tight bounding box [ymin, xmin, ymax, xmax] scaled 0..1000",
              },
              contourPoints: {
                type: Type.ARRAY,
                description: "8 to 12 clockwise [x, y] points scaled 0..1000 tracing the actual object silhouette",
                items: {
                  type: Type.ARRAY,
                  items: { type: Type.NUMBER },
                },
              },
            },
            required: [
              "itemName",
              "category",
              "material",
              "mixedMaterials",
              "confidence",
              "explanation",
              "binRecommendation",
              "disposalMethod",
              "recyclability",
              "preparationSteps",
              "reuseIdea",
              "hazardousWarning",
              "box_2d",
              "contourPoints",
            ],
          },
        },
      },
      required: ["sceneSummary", "noWasteDetected", "objects"],
    };

    const abortController = new AbortController();
    const onResClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    res.on("close", onResClose);

    const classifyParts: MultimodalPart[] = [
      {
        inlineData: {
          mimeType,
          data: imageBase64,
        },
      },
      { text: prompt },
    ];

    const { sessionId, cookieHint, hadCookie } = resolveGeminiSession(req);
    try {
      const winner = await parallelOrchestrator.executeParallelLanes<{
        response: GenerateContentResponse;
        data: Record<string, unknown>;
        parseRetries: number;
      }>({
        routeLabel: "CLASSIFY",
        lanes: DEFAULT_PARALLEL_MODEL_LANES,
        preferredSlot: cookieHint?.slot ?? null,
        parentSignal: abortController.signal,
        describeResult: (r) => {
          const objs = Array.isArray((r.data as { objects?: unknown[] }).objects)
            ? (r.data as { objects: unknown[] }).objects.length
            : 0;
          return `${objs} classified object(s)`;
        },
        runner: async ({ ai, model, abortSignal }) => {
          const structured = await executeStructuredJsonWithRetry({
            routeLabel: "/api/classify",
            ai,
            model,
            supportsThinkingLow: model === REASONING_MODEL,
            abortSignal,
            parts: classifyParts,
            responseSchema,
            validateAndNormalize: (parsed) => {
              if (Array.isArray(parsed)) {
                return { sceneSummary: "", noWasteDetected: parsed.length === 0, objects: parsed };
              }
              const items = extractItemsArrayFromParsed(parsed, [
                "objects",
                "items",
                "detections",
                "results",
                "o",
              ]);
              return {
                ...parsed,
                objects: items ?? [],
              };
            },
          });
          return structured;
        },
      });

      if (!hadCookie || cookieHint?.slot !== winner.slot) {
        commitGeminiSessionCookie(req, res, sessionId, {
          slot: winner.slot,
          fingerprint: winner.keyLabel,
          projectId: null,
        });
      }

      res.json({
        success: true,
        modelUsed: winner.model,
        activeSlot: winner.slot,
        result: winner.data.data ?? { objects: [] },
      });
    } catch (error) {
      if (abortController.signal.aborted || res.writableEnded) return;
      const friendly = getFriendlyApiError(
        error,
        "We could not analyse that image right now. Please try again with a clear, well-lit photo."
      );
      logUpstreamError("/api/classify", error, friendly.status, friendly.code);
      res.status(friendly.status).json({ code: friendly.code, error: friendly.message });
    } finally {
      res.off("close", onResClose);
    }
  });

  // ============================================================
  // 1B. LOCAL ONNX SEGMENTED REGIONS -> INDIVIDUAL GEMINI ANALYSIS
  // ============================================================
  const handleAnalyzeObjects = async (req: express.Request, res: express.Response) => {
    if (!isAllowedSessionOriginRequest(req)) {
      res.status(403).json({ code: "FORBIDDEN_ORIGIN", error: "Origin not permitted." });
      return;
    }
    const ip = req.ip || "unknown";
    if (!checkVisionRateLimit(ip)) {
      res.status(429).json({
        error: "Too many analysis requests. Please wait a moment and try again.",
      });
      return;
    }

    if (!isAnyAiKeyConfigured()) {
      res.status(503).json({
        error:
          "Gemini waste analysis engine is not configured. Please check your Gemini API key in Settings > Secrets.",
      });
      return;
    }

    const body = req.body as {
      language?: unknown;
      imageContextBase64?: unknown;
      imageContextMimeType?: unknown;
      objects?: unknown;
    };

    const language = body?.language === "bn" ? "Bengali (Bangla)" : "English";
    if (!Array.isArray(body?.objects) || body.objects.length === 0) {
      res.status(400).json({
        error: "No segmented waste regions were provided for Gemini analysis.",
      });
      return;
    }

    if (body.objects.length > 16) {
      res.status(400).json({
        error: "Too many regions in a single analysis batch (maximum 16).",
      });
      return;
    }

    interface ValidatedObjectInput {
      objectId: string;
      detectedClass: string;
      confidence: number;
      box2d: number[];
      cropBase64?: string;
      cropMimeType?: string;
    }

    const validatedObjects: ValidatedObjectInput[] = [];
    for (let i = 0; i < body.objects.length; i++) {
      const raw = body.objects[i];
      if (typeof raw !== "object" || raw === null) continue;
      const rec = raw as Record<string, unknown>;
      const objectId =
        typeof rec.objectId === "string" && rec.objectId.trim()
          ? rec.objectId.trim().slice(0, 32)
          : `OBJ-${String(i + 1).padStart(2, "0")}`;
      const detectedClass =
        typeof rec.detectedClass === "string" && rec.detectedClass.trim()
          ? rec.detectedClass.trim().slice(0, 80)
          : "segmented region";
      const confidence = Math.min(1, Math.max(0, Number(rec.confidence ?? 0) || 0));
      const box2d =
        Array.isArray(rec.box2d) && rec.box2d.length === 4
          ? rec.box2d.map((n) => Math.round(Number(n) || 0))
          : [0, 0, 1000, 1000];

      let cropBase64: string | undefined;
      let cropMimeType: string | undefined;
      if (typeof rec.cropBase64 === "string" && rec.cropBase64.length >= 32) {
        const cleanedCrop = stripDataUrlPrefix(rec.cropBase64);
        const rawMime =
          typeof rec.cropMimeType === "string"
            ? normalizeMimeType(rec.cropMimeType)
            : "image/jpeg";
        const cropCheck = validateBase64ImagePayload(cleanedCrop, rawMime, 2 * 1024 * 1024);
        if (cropCheck.ok) {
          cropBase64 = cropCheck.normalizedBase64;
          cropMimeType = cropCheck.detectedMimeType;
        }
      }

      validatedObjects.push({
        objectId,
        detectedClass,
        confidence,
        box2d,
        cropBase64,
        cropMimeType,
      });
    }

    if (validatedObjects.length === 0) {
      res.status(400).json({ error: "No valid segmented region entries were provided." });
      return;
    }

    const parts: MultimodalPart[] = [];

    // Optional resized full-image context
    if (typeof body?.imageContextBase64 === "string" && body.imageContextBase64.length >= 32) {
      const cleanedCtx = stripDataUrlPrefix(body.imageContextBase64);
      const ctxMime =
        typeof body?.imageContextMimeType === "string"
          ? normalizeMimeType(body.imageContextMimeType)
          : "image/jpeg";
      const ctxCheck = validateBase64ImagePayload(cleanedCtx, ctxMime, 4 * 1024 * 1024);
      if (ctxCheck.ok) {
        parts.push({
          text: "Full scene image (for spatial context only — DO NOT invent new regions):",
        });
        parts.push({
          inlineData: { mimeType: ctxCheck.detectedMimeType, data: ctxCheck.normalizedBase64 },
        });
      }
    }

    // Attach each locally segmented region crop individually
    for (const obj of validatedObjects) {
      parts.push({
        text: `Segmented Region ${obj.objectId}: local ONNX class="${obj.detectedClass}", mean pixel confidence=${Math.round(
          obj.confidence * 100
        )}%, normalized box [ymin,xmin,ymax,xmax]=[${obj.box2d.join(",")}]`,
      });
      if (obj.cropBase64 && obj.cropMimeType) {
        parts.push({
          inlineData: { mimeType: obj.cropMimeType, data: obj.cropBase64 },
        });
      }
    }

    const analysisPrompt = `
You are an expert waste-management, material-science, and sustainability analyst inside EVO.

CRITICAL ARCHITECTURE & MATERIAL-FIRST RULES:
- A local detector/segmentation model has ALREADY proposed EXACTLY ${validatedObjects.length} candidate waste region(s):
${validatedObjects
  .map(
    (o) =>
      `  • ${o.objectId}: local class="${o.detectedClass}" (${Math.round(
        o.confidence * 100
      )}% confidence, box=[${o.box2d.join(",")}])`
  )
  .join("\n")}
- DO NOT invent additional objects, DO NOT merge regions, and DO NOT omit any region.
- Return EXACTLY ${validatedObjects.length} analysis entries in the "analyses" array, matching every "objectId" above one-to-one.
- ALWAYS inspect each region's pixels first to determine the real object name and actual material.
- HONEST UNCERTAINTY RULE: If the actual material cannot be determined confidently from the pixels, set "isUncertain": true, set "materialType": "Material identification uncertain.", and explain briefly in "uncertaintyNote".
- BREVITY RULE (CRITICAL): Keep EVERY text field in sections A–F concise (1–2 short sentences max) so multi-object responses (5+ items) always fit cleanly in valid JSON without truncation.

EXACT 8 WASTE CATEGORIES (use ONLY one of these exact English strings for "dashboardCategory"):
Cardboard, Metal, Plastic, Paper, Organic, Glass, Textile, Other

FOR EACH OBJECT, PROVIDE CONCISE SECTIONS A–F:
A. Object identification: "refinedTitle", "materialType", "materialDetails" (1 sentence), "uncertaintyNote" ("" if clear).
B. Waste classification: "dashboardCategory" (exact 8 categories above), "wasteClassification", "isUncertain".
C. Disposal instructions: "disposalInstructions" (1–2 sentences), "preparationSteps" (2–3 short steps).
D. Recycling possibilities: "canBeRecycled" (short phrase), "howToRecycle" (1–2 sentences), "specialCollectionRequired", "specialCollectionNote" ("" if none), "canBeReused", "reuseGuidance" (1 sentence or "").
E. Environmental impact (no fabricated statistics): "environmentalImpact" (1 sentence), "whyDisposalMatters" (1 sentence), "howRecyclingHelps" (1 sentence).
F. Practical recommendations: "practicalRecommendations" (2–3 short actions), "hazardousWarning" ("" if safe).

Write human-readable fields in ${language}; keep "objectId" exact and "dashboardCategory" strictly English. Return valid JSON only.
`;

    parts.push({ text: analysisPrompt });

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        analyses: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              objectId: { type: Type.STRING },
              refinedTitle: { type: Type.STRING },
              materialType: { type: Type.STRING },
              materialDetails: { type: Type.STRING },
              uncertaintyNote: { type: Type.STRING },
              wasteClassification: { type: Type.STRING },
              dashboardCategory: {
                type: Type.STRING,
                enum: [...ALLOWED_CATEGORIES],
              },
              isUncertain: { type: Type.BOOLEAN },
              disposalInstructions: { type: Type.STRING },
              preparationSteps: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              canBeRecycled: { type: Type.STRING },
              howToRecycle: { type: Type.STRING },
              specialCollectionRequired: { type: Type.BOOLEAN },
              specialCollectionNote: { type: Type.STRING },
              canBeReused: { type: Type.BOOLEAN },
              reuseGuidance: { type: Type.STRING },
              environmentalImpact: { type: Type.STRING },
              whyDisposalMatters: { type: Type.STRING },
              howRecyclingHelps: { type: Type.STRING },
              practicalRecommendations: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              hazardousWarning: { type: Type.STRING },
            },
            // Only core identity/classification fields are strictly required; optional A–F fields
            // are normalized with safe fallbacks so minor omissions never break multi-object scenes.
            required: [
              "objectId",
              "refinedTitle",
              "materialType",
              "dashboardCategory",
              "disposalInstructions",
            ],
          },
        },
      },
      required: ["analyses"],
    };

    const abortController = new AbortController();
    const onResClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    res.on("close", onResClose);

    const { sessionId, cookieHint, hadCookie } = resolveGeminiSession(req);
    try {
      const winner = await parallelOrchestrator.executeParallelLanes<{
        response: GenerateContentResponse;
        data: ReturnType<typeof normalizeServerAnalyzeObjectEntry>[];
        parseRetries: number;
      }>({
        routeLabel: "ANALYZE-OBJECTS",
        lanes: DEFAULT_PARALLEL_MODEL_LANES,
        preferredSlot: cookieHint?.slot ?? null,
        parentSignal: abortController.signal,
        describeResult: (r) => `${r.data.length} analyzed object(s)`,
        runner: async ({ ai, model, abortSignal }) => {
          return executeStructuredJsonWithRetry({
            routeLabel: req.path || "/api/analyze-objects",
            ai,
            model,
            supportsThinkingLow: model === REASONING_MODEL,
            abortSignal,
            parts,
            responseSchema,
            validateAndNormalize: (parsed) => {
              const rawList = extractItemsArrayFromParsed(parsed, [
                "analyses",
                "items",
                "objects",
                "detections",
                "results",
                "o",
              ]);
              if (!rawList || rawList.length === 0) {
                throw new Error("Gemini returned an empty or missing analyses array.");
              }

              // Map entries by exact/case-insensitive objectId first, falling back positionally
              const byId = new Map<string, unknown>();
              for (const entry of rawList) {
                if (!entry || typeof entry !== "object") continue;
                const rec = entry as Record<string, unknown>;
                const idRaw = rec.objectId ?? rec.object_id ?? rec.id ?? rec.proposalId;
                if (typeof idRaw === "string" && idRaw.trim()) {
                  byId.set(idRaw.trim().toUpperCase(), entry);
                }
              }

              return validatedObjects.map((vo, idx) => {
                const matched =
                  byId.get(vo.objectId.toUpperCase()) ??
                  rawList[idx] ??
                  rawList[0];
                return normalizeServerAnalyzeObjectEntry(
                  matched,
                  vo.objectId,
                  vo.detectedClass
                );
              });
            },
          });
        },
      });

      const normalizedAnalyses = winner.data.data;

      if (!hadCookie || cookieHint?.slot !== winner.slot) {
        commitGeminiSessionCookie(req, res, sessionId, {
          slot: winner.slot,
          fingerprint: winner.keyLabel,
          projectId: null,
        });
      }

      if (normalizedAnalyses.length === 0) {
        res.status(502).json({
          code: "EMPTY_ANALYSIS",
          error:
            "Gemini returned an empty analysis payload. Your local ONNX segmentation mask is preserved—please retry.",
        });
        return;
      }

      res.json({
        success: true,
        modelUsed: winner.model,
        activeSlot: winner.slot,
        analyses: normalizedAnalyses,
      });
    } catch (error) {
      if (abortController.signal.aborted || res.writableEnded) return;
      const friendly = getFriendlyApiError(
        error,
        "Detailed Gemini waste analysis is temporarily unavailable. Your local ONNX segmentation mask is preserved."
      );
      logUpstreamError(req.path || "/api/analyze-objects", error, friendly.status, friendly.code);
      res.status(friendly.status).json({ code: friendly.code, error: friendly.message });
    } finally {
      res.off("close", onResClose);
    }
  };

  app.post("/api/analyze-objects", handleAnalyzeObjects);

  // ============================================================
  // 1C. MULTI-MODAL GEMINI VISION SCAN (1..6 Grouped Images in ONE Request)
  // ============================================================
  const handleVisionScan = async (req: express.Request, res: express.Response) => {
    if (!isAllowedSessionOriginRequest(req)) {
      res.status(403).json({ code: "FORBIDDEN_ORIGIN", error: "Origin not permitted." });
      return;
    }
    const ip = req.ip || "unknown";
    if (!checkVisionRateLimit(ip)) {
      res.status(429).json({
        code: "RATE_LIMIT",
        error: "Too many analysis requests. Please wait a moment before retrying.",
      });
      return;
    }

    if (!isAnyAiKeyConfigured()) {
      res.status(503).json({
        code: "AUTH_ERROR",
        error:
          "Gemini Vision service is not configured. Please check the Gemini API key in Settings > Secrets.",
      });
      return;
    }

    const body = (req.body ?? {}) as {
      images?: unknown;
      imageBase64?: unknown;
      mimeType?: unknown;
      language?: unknown;
    };

    const language = body?.language === "bn" ? "Bengali (Bangla)" : "English";
    const isGroupedRequest = Array.isArray(body?.images);
    const validatedImages: ValidatedBatchImageInput[] = [];
    let totalBase64Bytes = 0;

    if (isGroupedRequest) {
      const rawImages = body.images as unknown[];
      if (rawImages.length === 0 || rawImages.length > MAX_VISION_BATCH_IMAGES) {
        res.status(400).json({
          code: "INVALID_REQUEST",
          error: `Grouped vision scan requires between 1 and ${MAX_VISION_BATCH_IMAGES} images.`,
        });
        return;
      }

      const seenIds = new Set<string>();
      for (let i = 0; i < rawImages.length; i++) {
        const entry = rawImages[i];
        if (!entry || typeof entry !== "object") {
          res.status(400).json({
            code: "INVALID_IMAGE",
            error: `Image entry at index ${i} is malformed.`,
          });
          return;
        }
        const rec = entry as {
          image_id?: unknown;
          imageBase64?: unknown;
          mimeType?: unknown;
        };
        const rawId = typeof rec.image_id === "string" ? rec.image_id.trim() : "";
        if (!rawId || rawId.length > 80 || !/^[a-zA-Z0-9._:-]+$/.test(rawId)) {
          res.status(400).json({
            code: "INVALID_REQUEST",
            error: `Image entry at index ${i} is missing a valid unique image_id.`,
          });
          return;
        }
        if (seenIds.has(rawId)) {
          res.status(400).json({
            code: "INVALID_REQUEST",
            error: `Duplicate image_id "${rawId}" in grouped vision scan.`,
          });
          return;
        }
        seenIds.add(rawId);

        const rawImageBase64 =
          typeof rec.imageBase64 === "string" ? stripDataUrlPrefix(rec.imageBase64) : "";
        const rawMimeType =
          typeof rec.mimeType === "string" ? normalizeMimeType(rec.mimeType) : "image/jpeg";

        const imgCheck = validateBase64ImagePayload(
          rawImageBase64,
          rawMimeType,
          MAX_SINGLE_IMAGE_BASE64_CHARS
        );
        if (!imgCheck.ok) {
          const status = imgCheck.code === "PAYLOAD_TOO_LARGE" ? 413 : 400;
          res.status(status).json({
            code: imgCheck.code,
            error: `Image "${rawId}": ${imgCheck.error}`,
          });
          return;
        }
        totalBase64Bytes += imgCheck.normalizedBase64.length;
        if (totalBase64Bytes > MAX_BATCH_TOTAL_BASE64_CHARS) {
          res.status(413).json({
            code: "PAYLOAD_TOO_LARGE",
            error: "Combined batch payload exceeded the grouped upload limit.",
          });
          return;
        }

        validatedImages.push({
          image_id: rawId,
          imageBase64: imgCheck.normalizedBase64,
          mimeType: imgCheck.detectedMimeType,
        });
      }
    } else {
      const rawImageBase64 =
        typeof body?.imageBase64 === "string" ? stripDataUrlPrefix(body.imageBase64) : "";
      const rawMimeType =
        typeof body?.mimeType === "string" ? normalizeMimeType(body.mimeType) : "image/jpeg";

      const imgCheck = validateBase64ImagePayload(
        rawImageBase64,
        rawMimeType,
        MAX_SINGLE_IMAGE_BASE64_CHARS
      );
      if (!imgCheck.ok) {
        const status = imgCheck.code === "PAYLOAD_TOO_LARGE" ? 413 : 400;
        res.status(status).json({
          code: imgCheck.code,
          error: imgCheck.error,
        });
        return;
      }

      totalBase64Bytes = imgCheck.normalizedBase64.length;
      validatedImages.push({
        image_id: "img_1",
        imageBase64: imgCheck.normalizedBase64,
        mimeType: imgCheck.detectedMimeType,
      });
    }

    const isMultiImage = validatedImages.length > 1;
    const expectedImageIds = validatedImages.map((img) => img.image_id);
    const multimodalParts = buildMultimodalVisionParts({
      images: validatedImages,
      language,
    });
    const visionResponseSchema = isMultiImage
      ? COMPACT_BATCH_VISION_SCHEMA
      : COMPACT_SINGLE_VISION_SCHEMA;

    const reqStartNs = process.hrtime.bigint();
    const bypassCache = !IS_PRODUCTION && req.headers["x-evo-bench-nocache"] === "1";

    const cacheHash = crypto
      .createHash("sha256")
      .update(`v2-compact:${language}:${isMultiImage ? "batch" : "single"}:`);
    for (const img of validatedImages) {
      cacheHash.update(`${img.image_id}|${img.mimeType}|`);
      cacheHash.update(img.imageBase64);
      cacheHash.update("\n");
    }
    const visionCacheKey = cacheHash.digest("hex");

    const cachedVision = bypassCache ? null : getCachedVisionScan(visionCacheKey);
    if (cachedVision) {
      const serverTotalMs = Number(
        (Number(process.hrtime.bigint() - reqStartNs) / 1e6).toFixed(2)
      );
      const cachedActiveSlot = geminiManager.getSanitizedStatus().activeSlot;
      res.json({
        ...cachedVision,
        activeSlot: cachedActiveSlot,
        _perf: {
          serverTotalMs,
          geminiApiMs: 0,
          cacheHit: true,
          modelUsed: cachedVision.modelUsed,
          activeSlot: cachedActiveSlot,
          imageCount: validatedImages.length,
          payloadBytes: totalBase64Bytes,
          attempts: 0,
        },
      });
      return;
    }

    const abortController = new AbortController();
    const onResClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    res.on("close", onResClose);

    const { sessionId, cookieHint, hadCookie } = resolveGeminiSession(req);
    void extractSafeBatchId(req);

    try {
      const geminiStartNs = process.hrtime.bigint();
      const winner = await parallelOrchestrator.executeParallelLanes<{
        response: GenerateContentResponse;
        data: {
          results: AdaptedImageVisionResult[];
          missingImageIds: string[];
          partial: boolean;
        };
        parseRetries: number;
      }>({
        routeLabel: "ANALYZE",
        lanes: DEFAULT_PARALLEL_MODEL_LANES,
        preferredSlot: cookieHint?.slot ?? null,
        parentSignal: abortController.signal,
        getTimeoutMs: () => (isMultiImage ? 60_000 : 30_000),
        describeResult: (r) => {
          const totalClassified = r.data.results.reduce(
            (acc, img) => acc + img.objects.length,
            0
          );
          return `${totalClassified} classified object${totalClassified === 1 ? "" : "s"}`;
        },
        runner: async ({ ai, model, abortSignal }) => {
          return executeStructuredJsonWithRetry({
            routeLabel: req.path || "/api/vision-scan",
            ai,
            model,
            supportsThinkingLow: model === REASONING_MODEL,
            abortSignal,
            parts: multimodalParts,
            responseSchema: visionResponseSchema,
            validateAndNormalize: (candidate) =>
              isMultiImage
                ? adaptCompactVisionBatchResponseResilient({
                    parsed: candidate,
                    expectedImageIds,
                  })
                : {
                    results: adaptCompactVisionBatchResponse({
                      parsed: candidate,
                      expectedImageIds,
                    }),
                    missingImageIds: [],
                    partial: false,
                  },
          });
        },
      });

      if (!hadCookie || cookieHint?.slot !== winner.slot) {
        commitGeminiSessionCookie(req, res, sessionId, {
          slot: winner.slot,
          fingerprint: winner.keyLabel,
          projectId: null,
        });
      }

      const response = winner.data.response;
      const adaptedResults = winner.data.data.results;
      const missingImageIds = winner.data.data.missingImageIds;
      const modelUsed = winner.model;
      const attempts = winner.attempts;
      const activeSlotUsed = winner.slot;
      const geminiApiMs = Number(
        (Number(process.hrtime.bigint() - geminiStartNs) / 1e6).toFixed(2)
      );

      const isPartialBatch = missingImageIds.length > 0;
      const responsePayload: CachedVisionScan["payload"] = {
        success: true,
        modelUsed,
        image_results: adaptedResults,
        ...(adaptedResults.length === 1 && !isMultiImage
          ? {
              objects: adaptedResults[0].objects,
              category_counts: adaptedResults[0].category_counts,
            }
          : {}),
      };

      // Only cache complete, non-partial scans
      if (!bypassCache && !isPartialBatch) {
        setCachedVisionScan(visionCacheKey, responsePayload);
      }

      const serverTotalMs = Number(
        (Number(process.hrtime.bigint() - reqStartNs) / 1e6).toFixed(2)
      );
      const respMeta = response as unknown as {
        modelVersion?: string;
        responseId?: string;
        usageMetadata?: DetailedUsageMetadata;
        candidates?: Array<{ finishReason?: string }>;
      };
      const detailedUsage = extractResponseUsage(response);

      res.json({
        ...responsePayload,
        ...(isPartialBatch
          ? {
              partial_batch: true,
              missing_image_ids: missingImageIds,
            }
          : {}),
        activeSlot: activeSlotUsed,
        laneUsed: winner.laneName,
        modelAvailability: geminiManager.getIndependentModelHealth(),
        _perf: {
          serverTotalMs,
          geminiApiMs,
          cacheHit: false,
          modelUsed,
          activeSlot: activeSlotUsed,
          modelVersion: respMeta.modelVersion,
          responseId: respMeta.responseId,
          finishReason: respMeta.candidates?.[0]?.finishReason,
          attempts,
          imageCount: validatedImages.length,
          payloadBytes: totalBase64Bytes,
          usageMetadata: detailedUsage ?? undefined,
        },
      });
    } catch (error) {
      if (abortController.signal.aborted || res.writableEnded) return;
      const friendly = getFriendlyApiError(
        error,
        "AI classification temporarily unavailable. Showing locally detected results."
      );
      logUpstreamError(req.path || "/api/vision-scan", error, friendly.status, friendly.code);
      res.status(friendly.status).json({
        code: friendly.code,
        error: friendly.message,
        modelAvailability: geminiManager.getIndependentModelHealth(),
      });
    } finally {
      res.off("close", onResClose);
    }
  };

  app.post("/api/vision-scan", handleVisionScan);

  // Unified /api/analyze endpoint supporting both region-by-region YOLO proposal analysis
  // (`objects` array) and single/grouped vision scans (`imageBase64` / `images`).
  app.post("/api/analyze", async (req, res) => {
    const body = (req.body ?? {}) as { objects?: unknown };
    if (Array.isArray(body.objects) && body.objects.length > 0) {
      await handleAnalyzeObjects(req, res);
      return;
    }
    await handleVisionScan(req, res);
  });

  // ============================================================
  // 2. ECOGUIDE AI CHAT ENDPOINT
  // ============================================================
  app.post("/api/chat", async (req, res) => {
    if (!isAllowedSessionOriginRequest(req)) {
      res.status(403).json({ code: "FORBIDDEN_ORIGIN", error: "Origin not permitted." });
      return;
    }
    const ip = req.ip || "unknown";
    if (!checkChatRateLimit(ip)) {
      res.status(429).json({ error: "Too many requests. Please wait a moment." });
      return;
    }

    if (!isAnyAiKeyConfigured()) {
      res.status(503).json({
        error: "EvoGuide AI is not configured yet. Please check the Gemini API key in Settings > Secrets.",
      });
      return;
    }

    const body = req.body as {
      message?: unknown;
      history?: unknown;
      recentItem?: unknown;
    };

    const question = typeof body?.message === "string" ? body.message.trim() : "";
    if (!question) {
      res.status(400).json({ error: "Please enter a question." });
      return;
    }
    if (question.length > 1500) {
      res.status(400).json({ error: "Your question is too long. Please keep it under 1500 characters." });
      return;
    }

    const contents = sanitizeChatHistory(body?.history);

    const recentContext =
      typeof body?.recentItem === "string" && body.recentItem.trim()
        ? `[Context: The user recently scanned "${body.recentItem.trim().slice(0, 120)}" in EVO.]\n`
        : "";

    contents.push({
      role: "user",
      parts: [{ text: `${recentContext}${question}` }],
    });

    const abortController = new AbortController();
    const onResClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    res.on("close", onResClose);

    const { sessionId, cookieHint, hadCookie } = resolveGeminiSession(req);
    try {
      const winner = await parallelOrchestrator.executeParallelLanes<string>({
        routeLabel: "CHAT",
        lanes: DEFAULT_PARALLEL_MODEL_LANES,
        preferredSlot: cookieHint?.slot ?? null,
        parentSignal: abortController.signal,
        describeResult: (ans) => `${ans.length} chars`,
        runner: async ({ ai, model, abortSignal }) => {
          const response = await ai.models.generateContent({
            model,
            contents,
            config: {
              abortSignal,
              systemInstruction: ECOGUIDE_INSTRUCTIONS,
              ...(model === REASONING_MODEL
                ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                : {}),
            },
          });
          const extracted = extractGeminiResponseText(response);
          const text = (extracted.text || response.text || "").trim();
          if (!text) {
            throw new Error(`Empty chat response from ${model}`);
          }
          return text;
        },
      });

      if (!hadCookie || cookieHint?.slot !== winner.slot) {
        commitGeminiSessionCookie(req, res, sessionId, {
          slot: winner.slot,
          fingerprint: winner.keyLabel,
          projectId: null,
        });
      }

      res.json({
        success: true,
        answer: winner.data,
        modelUsed: winner.model,
        activeSlot: winner.slot,
        modelAvailability: geminiManager.getIndependentModelHealth(),
      });
    } catch (error) {
      if (abortController.signal.aborted || res.writableEnded) return;
      const friendly = getFriendlyApiError(
        error,
        "Advanced reasoning temporarily unavailable. Your waste scan results are still available."
      );
      logUpstreamError("/api/chat", error, friendly.status, friendly.code);
      res.status(friendly.status).json({
        code: friendly.code,
        error: friendly.message,
        modelAvailability: geminiManager.getIndependentModelHealth(),
      });
    } finally {
      res.off("close", onResClose);
    }
  });

  // ============================================================
  // 2B. OPTIONAL INDEPENDENT HYDROGEN ADVANCED REASONING ENDPOINT
  // Strictly uses gemini-4-hydrogen. Never used for waste classification
  // and never blocks, delays, or alters scan results on failure/429/timeout.
  // ============================================================
  app.post("/api/reasoning", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!isAllowedSessionOriginRequest(req)) {
      res.status(403).json({
        success: false,
        code: "FORBIDDEN_ORIGIN",
        message: "Origin not permitted.",
      });
      return;
    }

    const ip = req.ip || "unknown";
    if (!checkChatRateLimit(ip)) {
      res.status(429).json({
        success: false,
        code: "HYDROGEN_QUOTA_EXHAUSTED",
        message: "Advanced reasoning temporarily unavailable. Your waste scan results are still available.",
        modelAvailability: geminiManager.getIndependentModelHealth(),
      });
      return;
    }

    if (!geminiManager.isConfigured()) {
      res.status(503).json({
        success: false,
        code: "HYDROGEN_UNAVAILABLE",
        message: "Advanced reasoning temporarily unavailable. Your waste scan results are still available.",
        modelAvailability: geminiManager.getIndependentModelHealth(),
      });
      return;
    }

    // Fail fast if Hydrogen itself is currently quota-exhausted or cooling down,
    // without ever touching Flash-Lite's state.
    const preHealth = geminiManager.getIndependentModelHealth();
    if (!preHealth.hydrogen.available) {
      res.status(preHealth.hydrogen.status === "quota_exhausted" ? 429 : 503).json({
        success: false,
        code:
          preHealth.hydrogen.status === "quota_exhausted"
            ? "HYDROGEN_QUOTA_EXHAUSTED"
            : "HYDROGEN_UNAVAILABLE",
        message: "Advanced reasoning temporarily unavailable. Your waste scan results are still available.",
        modelAvailability: preHealth,
      });
      return;
    }

    const body = (req.body ?? {}) as {
      items?: unknown;
      language?: unknown;
      context?: unknown;
    };

    if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 15) {
      res.status(400).json({
        success: false,
        code: "INVALID_REQUEST",
        message: "Provide between 1 and 15 scanned items for advanced reasoning.",
      });
      return;
    }

    const sanitizedItems: Array<{ label: string; category: string; material?: string }> = [];
    for (const raw of body.items) {
      if (!raw || typeof raw !== "object") continue;
      const rec = raw as Record<string, unknown>;
      const label = typeof rec.label === "string" ? rec.label.trim().slice(0, 80) : "";
      const category = typeof rec.category === "string" ? rec.category.trim().slice(0, 32) : "";
      const material =
        typeof rec.material === "string" ? rec.material.trim().slice(0, 80) : undefined;
      if (label && category) {
        sanitizedItems.push({ label, category, material });
      }
    }

    if (sanitizedItems.length === 0) {
      res.status(400).json({
        success: false,
        code: "INVALID_REQUEST",
        message: "No valid classified items supplied for advanced reasoning.",
      });
      return;
    }

    const language = body.language === "bn" ? "Bengali (Bangla)" : "English";
    const extraContext =
      typeof body.context === "string" ? body.context.trim().slice(0, 240) : "";

    const itemsSummary = sanitizedItems
      .map(
        (it, idx) =>
          `${idx + 1}. ${it.label} [Category: ${it.category}${it.material ? `, Material: ${it.material}` : ""}]`
      )
      .join("\n");

    const prompt = [
      `Provide concise, practical advanced disposal reasoning in ${language} for these ALREADY-CLASSIFIED waste items.`,
      `Do NOT reclassify or contradict their assigned waste categories.`,
      `Items:\n${itemsSummary}`,
      extraContext ? `Context: ${extraContext}` : "",
      `Return strictly valid JSON with keys:`,
      `- "summary": 1-2 sentences explaining the combined environmental and recycling priority of this batch.`,
      `- "disposalReasoning": 2-3 concise sentences explaining WHY these materials must be separated or prepped this way.`,
      `- "environmentalContext": 1-2 concise sentences on lifecycle/contamination impact.`,
      `- "contaminationTips": array of 2-4 short actionable tips (max 120 chars each).`,
    ]
      .filter(Boolean)
      .join("\n");

    const reasoningSchema = {
      type: Type.OBJECT,
      properties: {
        summary: { type: Type.STRING },
        disposalReasoning: { type: Type.STRING },
        environmentalContext: { type: Type.STRING },
        contaminationTips: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
      },
      required: ["summary", "disposalReasoning", "environmentalContext", "contaminationTips"],
    };

    const abortController = new AbortController();
    const onResClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    res.on("close", onResClose);

    const { sessionId, cookieHint, hadCookie } = resolveGeminiSession(req);
    try {
      let parsedReasoning: {
        summary: string;
        disposalReasoning: string;
        environmentalContext: string;
        contaminationTips: string[];
      } | null = null;

      const outcome = await generateWithManagedFallback({
        feature: "evoguide",
        requestType: "advanced_reasoning",
        preferredModels: [HYDROGEN_REASONING_MODEL],
        maxTransientAttempts: 1,
        getTimeoutMs: () => 18_000,
        parentSignal: abortController.signal,
        sessionId,
        cookieHint,
        runner: async ({ ai, model, supportsThinkingLow, abortSignal }) => {
          assertReasoningModelAllowed(model);
          const response = await ai.models.generateContent({
            model,
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            config: {
              abortSignal,
              responseMimeType: "application/json",
              responseSchema: reasoningSchema,
              maxOutputTokens: 1024,
              ...(modelSupportsTemperature(model) ? { temperature: 0.25 } : {}),
              ...(supportsThinkingLow ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
            },
          });

          const extracted = extractGeminiResponseText(response);
          const jsonAttempt = extractJsonPayload(extracted.text);
          if (!jsonAttempt.ok || !jsonAttempt.value || typeof jsonAttempt.value !== "object" || Array.isArray(jsonAttempt.value)) {
            throw createInvalidAiResponseError(
              `[/api/reasoning] Invalid JSON from ${model}: ${jsonAttempt.ok ? "not an object" : jsonAttempt.reason}`
            );
          }
          const rec = jsonAttempt.value as Record<string, unknown>;
          const summary = typeof rec.summary === "string" ? rec.summary.trim() : "";
          const disposalReasoning =
            typeof rec.disposalReasoning === "string" ? rec.disposalReasoning.trim() : "";
          const environmentalContext =
            typeof rec.environmentalContext === "string" ? rec.environmentalContext.trim() : "";
          const contaminationTips = Array.isArray(rec.contaminationTips)
            ? rec.contaminationTips
                .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
                .map((t) => t.trim().slice(0, 160))
                .slice(0, 5)
            : [];

          if (!summary && !disposalReasoning) {
            throw createInvalidAiResponseError("[/api/reasoning] Empty reasoning payload.");
          }

          parsedReasoning = {
            summary: summary || disposalReasoning,
            disposalReasoning: disposalReasoning || summary,
            environmentalContext,
            contaminationTips,
          };
          return response;
        },
      });

      if (!hadCookie || outcome.slotSwitched || cookieHint?.slot !== outcome.slot) {
        commitGeminiSessionCookie(req, res, sessionId, {
          slot: outcome.slot,
          fingerprint: outcome.fingerprint,
          projectId: outcome.projectId,
        });
      }

      if (!parsedReasoning) {
        res.status(502).json({
          success: false,
          code: "HYDROGEN_INVALID_RESPONSE",
          message: "Advanced reasoning temporarily unavailable. Your waste scan results are still available.",
          modelAvailability: geminiManager.getIndependentModelHealth(),
        });
        return;
      }

      res.json({
        success: true,
        modelUsed: outcome.model,
        activeSlot: outcome.slot,
        reasoning: parsedReasoning,
        modelAvailability: geminiManager.getIndependentModelHealth(),
      });
    } catch (error) {
      if (abortController.signal.aborted || res.writableEnded) return;
      const friendly = getFriendlyApiError(
        error,
        "Advanced reasoning temporarily unavailable. Your waste scan results are still available."
      );
      const hydrogenCode =
        friendly.status === 429
          ? "HYDROGEN_QUOTA_EXHAUSTED"
          : friendly.code === "TIMEOUT" || friendly.status === 504
            ? "HYDROGEN_TIMEOUT"
            : friendly.code === "INVALID_JSON"
              ? "HYDROGEN_INVALID_RESPONSE"
              : "HYDROGEN_UNAVAILABLE";
      logUpstreamError("/api/reasoning", error, friendly.status, hydrogenCode);
      res.status(friendly.status).json({
        success: false,
        code: hydrogenCode,
        message: "Advanced reasoning temporarily unavailable. Your waste scan results are still available.",
        modelAvailability: geminiManager.getIndependentModelHealth(),
      });
    } finally {
      res.off("close", onResClose);
    }
  });

  // ============================================================
  // 3. NEARBY RECYCLING CENTRES FINDER (Google Maps Grounding)
  // ============================================================
  app.post("/api/recycling-centers", async (req, res) => {
    if (!isAllowedSessionOriginRequest(req)) {
      res.status(403).json({ code: "FORBIDDEN_ORIGIN", error: "Origin not permitted." });
      return;
    }
    const ip = req.ip || "unknown";
    if (!checkChatRateLimit(ip)) {
      res.status(429).json({ error: "Too many search requests. Please wait a moment." });
      return;
    }

    if (!isAnyAiKeyConfigured()) {
      res.status(503).json({
        error: "Recycling centre search requires the Gemini API key in Settings > Secrets.",
      });
      return;
    }

    const body = req.body as {
      category?: unknown;
      itemQuery?: unknown;
      locationQuery?: unknown;
      latitude?: unknown;
      longitude?: unknown;
    };

    const isEWasteRequest = body?.category === "E-Waste";
    const category = isEWasteRequest
      ? "E-Waste"
      : typeof body?.category === "string" &&
          (ALLOWED_CATEGORIES as readonly string[]).includes(body.category)
        ? body.category
        : "Plastic";

    const itemQuery =
      typeof body?.itemQuery === "string" ? body.itemQuery.trim().slice(0, 80) : "";

    const locationQuery =
      typeof body?.locationQuery === "string" ? body.locationQuery.trim().slice(0, 120) : "";

    const hasCoords =
      typeof body?.latitude === "number" &&
      typeof body?.longitude === "number" &&
      Number.isFinite(body.latitude) &&
      Number.isFinite(body.longitude) &&
      Math.abs(body.latitude) <= 90 &&
      Math.abs(body.longitude) <= 180;

    if (!locationQuery && !hasCoords) {
      res.status(400).json({
        error: "Please enter a city, neighbourhood, or postal code, or share your current location.",
      });
      return;
    }

    const categorySearchLabel = isEWasteRequest
      ? itemQuery
        ? `authorised e-waste and electronic recycling (${itemQuery})`
        : "authorised e-waste, electronics recycling, and certified electronic drop-off"
      : category === "Organic"
        ? "organic waste composting or green waste drop-off"
        : category === "Textile"
          ? "textile recycling or clothing donation"
          : category === "Other"
            ? "municipal recycling, e-waste, or household hazardous waste drop-off"
            : `${category.toLowerCase()} recycling`;

    const whereClause = locationQuery
      ? `near ${locationQuery}`
      : "near my current location";

    const prompt = isEWasteRequest
      ? `Find real, operating authorised e-waste collection centres, certified electronics recyclers, or municipal electronic waste drop-off points ${whereClause}${itemQuery ? ` suitable for ${itemQuery}` : ""}.
Provide:
1. A brief 2-sentence safe preparation reminder for e-waste drop-off (data wipe if applicable, keep batteries intact, never dismantle or burn).
2. Up to 5 specific real nearby e-waste collection or recycling centres found on Google Maps. Only state details verified on Google Maps; if hours, phone numbers, or accepted electronic items are not confirmed, explicitly advise the user to verify directly before visiting.
Do not invent facilities, addresses, phone numbers, or distances.`
      : `Find real, operating ${categorySearchLabel} centres, material recovery facilities, or authorised drop-off points ${whereClause}.
Provide:
1. A brief 2-sentence practical summary of how to prepare ${category} items before dropping them off.
2. Up to 5 specific nearby recycling facilities or drop-off centres found on Google Maps, noting what they accept and advising the user to confirm hours and accepted materials before visiting.
Do not invent facilities or addresses.`;

    const abortController = new AbortController();
    const onResClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    res.on("close", onResClose);

    const { sessionId, cookieHint, hadCookie } = resolveGeminiSession(req);
    try {
      const mapsConfig: {
        tools: Array<{ googleMaps: Record<string, never> }>;
        toolConfig?: {
          retrievalConfig: {
            latLng: { latitude: number; longitude: number };
          };
        };
      } = {
        tools: [{ googleMaps: {} }],
      };

      if (hasCoords) {
        mapsConfig.toolConfig = {
          retrievalConfig: {
            latLng: {
              latitude: body.latitude as number,
              longitude: body.longitude as number,
            },
          },
        };
      }

      const winner = await parallelOrchestrator.executeParallelLanes({
        routeLabel: "RECYCLING-CENTERS",
        lanes: DEFAULT_PARALLEL_MODEL_LANES,
        preferredSlot: cookieHint?.slot ?? null,
        parentSignal: abortController.signal,
        runner: async ({ ai, model, abortSignal }) => {
          const response = await ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              ...mapsConfig,
              abortSignal,
            },
          });
          const extracted = extractGeminiResponseText(response);
          const hasChunks =
            (response.candidates?.[0]?.groundingMetadata?.groundingChunks?.length ?? 0) > 0;
          if (!extracted.text && !hasChunks) {
            throw new Error(`Empty recycling-centers response from ${model}`);
          }
          return response;
        },
      });
      if (!hadCookie || cookieHint?.slot !== winner.slot) {
        commitGeminiSessionCookie(req, res, sessionId, {
          slot: winner.slot,
          fingerprint: winner.keyLabel,
          projectId: null,
        });
      }
      const response = winner.data;

      const summary = (response.text ?? "").trim();
      const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];

      const places: Array<{
        title: string;
        uri: string;
        snippet?: string;
      }> = [];

      const seenUris = new Set<string>();
      for (const chunk of rawChunks) {
        const maps = (chunk as {
          maps?: {
            uri?: string;
            title?: string;
            placeAnswerSources?: {
              reviewSnippets?: Array<{ content?: string; text?: string }>;
            };
          };
        })?.maps;

        if (maps?.uri && isSafeHttpUrl(maps.uri) && !seenUris.has(maps.uri)) {
          seenUris.add(maps.uri);
          const snippet =
            maps.placeAnswerSources?.reviewSnippets?.[0]?.content ||
            maps.placeAnswerSources?.reviewSnippets?.[0]?.text ||
            undefined;
          places.push({
            title: maps.title || (isEWasteRequest ? "E-Waste Collection Centre" : "Recycling Centre"),
            uri: maps.uri,
            snippet,
          });
        }
      }

      const fallbackQuery = encodeURIComponent(
        isEWasteRequest
          ? `e-waste recycling centre ${itemQuery ? `${itemQuery} ` : ""}${locationQuery || "near me"}`
          : `${categorySearchLabel} centre ${locationQuery || "near me"}`
      );
      const mapsSearchUrl = `https://www.google.com/maps/search/?api=1&query=${fallbackQuery}`;

      res.json({
        success: true,
        category,
        locationLabel: locationQuery || "Current Location",
        summary,
        places,
        mapsSearchUrl,
      });
    } catch (error) {
      if (abortController.signal.aborted || res.writableEnded) return;
      const friendly = getFriendlyApiError(
        error,
        "Unable to search nearby recycling centres right now. You can still search directly on Google Maps."
      );
      logUpstreamError("/api/recycling-centers", error, friendly.status, friendly.code);
      const safeMessage =
        friendly.code === "RATE_LIMIT"
          ? "Centre search is temporarily rate-limited. Wait a moment and retry, or open Google Maps directly."
          : friendly.message;
      res.status(friendly.status).json({ code: friendly.code, error: safeMessage });
    } finally {
      res.off("close", onResClose);
    }
  });

  // ============================================================
  // 4. EVO INTELLIGENCE — TRAINING RUNNER READINESS STATUS
  // ============================================================
  app.get("/api/intelligence/training-runner/status", (_req, res) => {
    const hasOnnx = fs.existsSync(path.join(publicDir, "waste_yolo_v2_best.onnx"));
    const hasPtWeights =
      fs.existsSync(path.join(publicDir, "waste_yolo_v2_best.pt")) ||
      fs.existsSync(path.resolve(__dirname, "training", "weights", "waste_yolo_v2_best.pt"));
    const externalRunnerUrl = (process.env.EVO_TRAINING_RUNNER_URL || "").trim();
    const configured = Boolean(externalRunnerUrl);

    res.json({
      configured,
      runnerType: configured ? "external-webhook" : "none",
      baseWeightsAvailableInRepo: hasPtWeights,
      activeInferenceArtifact: hasOnnx ? "/public/waste_yolo_v2_best.onnx" : "missing",
      message: configured
        ? "External GPU training runner endpoint is configured."
        : hasPtWeights
          ? "Base .pt weights detected, but no external GPU runner URL (EVO_TRAINING_RUNNER_URL) is configured."
          : "Only exported inference ONNX weights (/public/waste_yolo_v2_best.onnx) are present in this web environment. Export the verified Ultralytics YOLO dataset and run training/train_evo_yolo.py on a GPU host with trainable .pt base weights.",
    });
  });

  // ============================================================
  // STATIC / VITE FRONTEND SERVING
  // ============================================================
  const mountStaticDist = () => {
    app.use(
      express.static(DIST_DIR, {
        setHeaders(res, filePath) {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          } else if (filePath.endsWith(".onnx")) {
            res.setHeader("Cache-Control", "public, max-age=86400");
          } else if (filePath.endsWith("index.html")) {
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      })
    );
    app.get("*", (_req, res) => {
      const indexFile = path.join(DIST_DIR, "index.html");
      if (fs.existsSync(indexFile)) {
        res.setHeader("Cache-Control", "no-cache");
        res.sendFile(indexFile);
      } else {
        res.status(404).send("Build not found. Run npm run build first.");
      }
    });
  };

  if (!IS_PRODUCTION) {
    try {
      const { createServer: createViteServer } = await import("vite");
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: "spa",
      });
      app.use(vite.middlewares);
    } catch (viteErr) {
      if (HAS_DIST_BUILD) {
        console.warn("Vite dev middleware unavailable; falling back to static dist/ bundle.", viteErr);
        mountStaticDist();
      } else {
        throw viteErr;
      }
    }
  } else {
    mountStaticDist();
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    const poolDiag = apiKeyPool.getDiagnosticsSnapshot(DEFAULT_PARALLEL_MODEL_LANES);
    const laneSummary = DEFAULT_PARALLEL_MODEL_LANES.map(
      (l) => `${l.laneName} (${l.model})`
    ).join(" || ");
    console.log(
      `EVO server listening on http://0.0.0.0:${PORT} (mode=${IS_PRODUCTION ? "production" : "development"})`
    );
    console.log(
      `[GEMINI] ApiKeyPool loaded ${poolDiag.keyCount} key(s) [${poolDiag.maskedKeys.join(", ") || "none"}] | Parallel lanes: ${laneSummary}`
    );
  });

  const gracefulShutdown = (signal: string) => {
    console.log(`Received ${signal}; shutting down EVO server gracefully.`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5_000).unref();
  };
  process.once("SIGTERM", () => gracefulShutdown("SIGTERM"));
  process.once("SIGINT", () => gracefulShutdown("SIGINT"));
}

startServer().catch((err) => {
  console.error("Failed to start EVO server:", err);
  process.exit(1);
});
