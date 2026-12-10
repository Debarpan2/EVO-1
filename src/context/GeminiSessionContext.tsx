import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

const GEMINI_ACTIVE_SLOT_EVENT = "evo:gemini-active-slot";

/**
 * Broadcasts the currently active non-sensitive Gemini API key slot index (1–5)
 * so UI indicators update immediately when backend failover switches keys mid-request.
 */
export function notifyActiveGeminiSlot(slot: number | null | undefined): void {
  if (typeof window === "undefined") return;
  if (typeof slot !== "number" || !Number.isInteger(slot) || slot < 1 || slot > 5) return;
  window.dispatchEvent(new CustomEvent(GEMINI_ACTIVE_SLOT_EVENT, { detail: { slot } }));
}

export type GeminiSessionUIStatus =
  | "idle"
  | "checking"
  | "switching"
  | "ready"
  | "no_usable_key"
  | "temporarily_unavailable";

export type PublicGeminiKeySlotStatus = "ready" | "quota_paused" | "unavailable";

export interface PublicGeminiKeySlot {
  slot: number;
  status: PublicGeminiKeySlotStatus;
  isActive: boolean;
  quotaResetAt: string | null;
}

export interface GeminiBatchLockResult {
  ok: boolean;
  batchId: string;
  activeSlot: number | null;
  activeProjectId: string | null;
  error?: string;
  code?: string;
}

export interface SelectApiKeyResult {
  ok: boolean;
  activeSlot: number | null;
  message?: string;
}

export interface GeminiSessionContextValue {
  status: GeminiSessionUIStatus;
  message: string;
  activeSlot: number | null;
  availableSlots: PublicGeminiKeySlot[];
  isSwitchingKey: boolean;
  switchError: string | null;
  fromCache: boolean;
  switched: boolean;
  checkedAt: string | null;
  hasRunInitialPreflight: boolean;
  ensurePreflight: () => Promise<void>;
  retryPreflight: () => Promise<void>;
  refreshSessionSlots: () => Promise<void>;
  selectApiKey: (slot: number) => Promise<SelectApiKeyResult>;
  clearSwitchError: () => void;
  reportActiveSlot: (slot: number | null | undefined) => void;
  acquireBatchLock: (batchId?: string) => Promise<GeminiBatchLockResult>;
}

const DEFAULT_CONTEXT_VALUE: GeminiSessionContextValue = {
  status: "idle",
  message: "",
  activeSlot: null,
  availableSlots: [],
  isSwitchingKey: false,
  switchError: null,
  fromCache: false,
  switched: false,
  checkedAt: null,
  hasRunInitialPreflight: false,
  ensurePreflight: async () => {},
  retryPreflight: async () => {},
  refreshSessionSlots: async () => {},
  selectApiKey: async () => ({ ok: false, activeSlot: null, message: "Session unavailable." }),
  clearSwitchError: () => {},
  reportActiveSlot: () => {},
  acquireBatchLock: async (batchId) => ({
    ok: true,
    batchId: batchId ?? `batch_${Date.now()}`,
    activeSlot: null,
    activeProjectId: null,
  }),
};

const GeminiSessionContext = createContext<GeminiSessionContextValue>(DEFAULT_CONTEXT_VALUE);

const EVO_REQUEST_HEADERS: Record<string, string> = {
  "Content-Type": "application/json",
  "X-Requested-With": "EVO-Client",
};

interface PreflightApiResponse {
  ok?: boolean;
  status?: "ready" | "no_usable_key" | "temporarily_unavailable";
  message?: string;
  switched?: boolean;
  fromCache?: boolean;
  activeSlot?: number | null;
  checkedAt?: string | null;
  availableSlots?: PublicGeminiKeySlot[];
}

interface SessionApiResponse {
  ok?: boolean;
  hasSelection?: boolean;
  status?: "ready" | "no_usable_key" | "temporarily_unavailable" | "unchecked";
  message?: string;
  activeSlot?: number | null;
  probeFresh?: boolean;
  checkedAt?: string | null;
  availableSlots?: PublicGeminiKeySlot[];
}

interface SelectKeyApiResponse {
  ok?: boolean;
  status?: "ready" | "no_usable_key" | "temporarily_unavailable";
  code?: string;
  message?: string;
  activeSlot?: number | null;
  checkedAt?: string | null;
  availableSlots?: PublicGeminiKeySlot[];
}

function sanitizeAvailableSlots(
  raw: unknown,
  fallbackActiveSlot: number | null
): PublicGeminiKeySlot[] {
  if (!Array.isArray(raw)) {
    return fallbackActiveSlot !== null
      ? [{ slot: fallbackActiveSlot, status: "ready", isActive: true, quotaResetAt: null }]
      : [];
  }
  return raw
    .filter(
      (item): item is PublicGeminiKeySlot =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as PublicGeminiKeySlot).slot === "number" &&
        Number.isInteger((item as PublicGeminiKeySlot).slot) &&
        (item as PublicGeminiKeySlot).slot >= 1 &&
        (item as PublicGeminiKeySlot).slot <= 5
    )
    .map((item) => ({
      slot: item.slot,
      status:
        item.status === "quota_paused" || item.status === "unavailable" ? item.status : "ready",
      isActive:
        typeof item.isActive === "boolean"
          ? item.isActive
          : fallbackActiveSlot !== null && item.slot === fallbackActiveSlot,
      quotaResetAt: typeof item.quotaResetAt === "string" ? item.quotaResetAt : null,
    }));
}

function generateClientBatchId(): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
      : Math.random().toString(36).slice(2, 12);
  return `batch_${Date.now().toString(36)}_${rand}`;
}

export const GeminiSessionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [status, setStatus] = useState<GeminiSessionUIStatus>("idle");
  const [message, setMessage] = useState<string>("");
  const [activeSlot, setActiveSlot] = useState<number | null>(null);
  const [availableSlots, setAvailableSlots] = useState<PublicGeminiKeySlot[]>([]);
  const [isSwitchingKey, setIsSwitchingKey] = useState<boolean>(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [fromCache, setFromCache] = useState<boolean>(false);
  const [switched, setSwitched] = useState<boolean>(false);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [hasRunInitialPreflight, setHasRunInitialPreflight] = useState<boolean>(false);

  // Module/provider-level deduplication refs so navigating between pages NEVER re-triggers preflight
  const initialCompletedRef = useRef<boolean>(false);
  const inflightRef = useRef<Promise<void> | null>(null);

  const applySlotsFromResponse = useCallback(
    (rawSlots: unknown, nextActiveSlot: number | null) => {
      if (Array.isArray(rawSlots)) {
        setAvailableSlots(sanitizeAvailableSlots(rawSlots, nextActiveSlot));
      } else if (nextActiveSlot !== null) {
        setAvailableSlots((prev) => {
          if (prev.length === 0) {
            return [{ slot: nextActiveSlot, status: "ready", isActive: true, quotaResetAt: null }];
          }
          const exists = prev.some((s) => s.slot === nextActiveSlot);
          const updated = prev.map((s) => ({ ...s, isActive: s.slot === nextActiveSlot }));
          return exists
            ? updated
            : [
                ...updated,
                {
                  slot: nextActiveSlot,
                  status: "ready" as const,
                  isActive: true,
                  quotaResetAt: null,
                },
              ].sort((a, b) => a.slot - b.slot);
        });
      }
    },
    []
  );

  const runPreflightRequest = useCallback(
    async (forceProbe: boolean): Promise<void> => {
      if (!forceProbe && inflightRef.current) {
        return inflightRef.current;
      }

      const task = (async () => {
        setStatus("checking");
        setMessage("Checking Gemini connection...");

        try {
          if (!forceProbe) {
            try {
              const sessionRes = await fetch("/api/gemini/session", {
                method: "GET",
                credentials: "same-origin",
                headers: { "X-Requested-With": "EVO-Client" },
              });
              if (sessionRes.ok) {
                const sessionData = (await sessionRes.json()) as SessionApiResponse;
                if (sessionData.ok && sessionData.status === "ready") {
                  const nextSlot = sessionData.activeSlot ?? null;
                  setStatus("ready");
                  setMessage(sessionData.message || "Gemini connection ready.");
                  setActiveSlot(nextSlot);
                  applySlotsFromResponse(sessionData.availableSlots, nextSlot);
                  setFromCache(true);
                  setSwitched(false);
                  setCheckedAt(sessionData.checkedAt ?? null);
                  setHasRunInitialPreflight(true);
                  initialCompletedRef.current = true;
                  return;
                }
                if (sessionData.status === "no_usable_key") {
                  setStatus("no_usable_key");
                  setMessage(sessionData.message || "No usable Gemini credential available.");
                  setActiveSlot(null);
                  applySlotsFromResponse(sessionData.availableSlots, null);
                  setFromCache(false);
                  setSwitched(false);
                  setCheckedAt(sessionData.checkedAt ?? null);
                  setHasRunInitialPreflight(true);
                  initialCompletedRef.current = true;
                  return;
                }
                if (sessionData.status === "temporarily_unavailable") {
                  const nextSlot = sessionData.activeSlot ?? null;
                  setStatus("temporarily_unavailable");
                  setMessage(sessionData.message || "Gemini service temporarily unavailable.");
                  setActiveSlot(nextSlot);
                  applySlotsFromResponse(sessionData.availableSlots, nextSlot);
                  setFromCache(false);
                  setSwitched(false);
                  setCheckedAt(sessionData.checkedAt ?? null);
                  setHasRunInitialPreflight(true);
                  initialCompletedRef.current = true;
                  return;
                }
              }
            } catch {
              // Fall through to POST /api/gemini/preflight
            }
          }

          const res = await fetch("/api/gemini/preflight", {
            method: "POST",
            credentials: "same-origin",
            headers: EVO_REQUEST_HEADERS,
            body: JSON.stringify({ forceProbe }),
          });

          let data: PreflightApiResponse = {};
          try {
            data = (await res.json()) as PreflightApiResponse;
          } catch {
            data = {};
          }

          if (data.ok && data.status === "ready") {
            const nextSlot = data.activeSlot ?? null;
            if (data.switched) {
              setStatus("switching");
              setMessage("Switching to another configured credential...");
              await new Promise((r) => setTimeout(r, 250));
            }
            setStatus("ready");
            setMessage(data.message || "Gemini connection ready.");
            setActiveSlot(nextSlot);
            applySlotsFromResponse(data.availableSlots, nextSlot);
            setFromCache(Boolean(data.fromCache));
            setSwitched(Boolean(data.switched));
            setCheckedAt(data.checkedAt ?? null);
            setHasRunInitialPreflight(true);
            initialCompletedRef.current = true;
            return;
          }

          if (data.status === "no_usable_key") {
            setStatus("no_usable_key");
            setMessage(data.message || "No usable Gemini credential available.");
            setActiveSlot(null);
            applySlotsFromResponse(data.availableSlots, null);
            setFromCache(false);
            setSwitched(false);
            setCheckedAt(data.checkedAt ?? null);
            setHasRunInitialPreflight(true);
            initialCompletedRef.current = true;
            return;
          }

          const nextSlot = data.activeSlot ?? null;
          setStatus("temporarily_unavailable");
          setMessage(data.message || "Gemini service temporarily unavailable.");
          setActiveSlot(nextSlot);
          applySlotsFromResponse(data.availableSlots, nextSlot);
          setFromCache(false);
          setSwitched(false);
          setCheckedAt(data.checkedAt ?? null);
          setHasRunInitialPreflight(true);
          initialCompletedRef.current = true;
        } catch {
          setStatus("temporarily_unavailable");
          setMessage("Gemini service temporarily unavailable.");
          setHasRunInitialPreflight(true);
          initialCompletedRef.current = true;
        } finally {
          inflightRef.current = null;
        }
      })();

      inflightRef.current = task;
      return task;
    },
    [applySlotsFromResponse]
  );

  const ensurePreflight = useCallback(async () => {
    if (initialCompletedRef.current) return;
    await runPreflightRequest(false);
  }, [runPreflightRequest]);

  const retryPreflight = useCallback(async () => {
    await runPreflightRequest(true);
  }, [runPreflightRequest]);

  const refreshSessionSlots = useCallback(async () => {
    try {
      const res = await fetch("/api/gemini/session", {
        method: "GET",
        credentials: "same-origin",
        headers: { "X-Requested-With": "EVO-Client" },
      });
      if (!res.ok) return;
      const data = (await res.json()) as SessionApiResponse;
      const nextSlot = data.activeSlot ?? null;
      if (data.ok && data.status === "ready") {
        setStatus("ready");
        setMessage(data.message || "Gemini connection ready.");
      }
      if (nextSlot !== null) {
        setActiveSlot(nextSlot);
      }
      applySlotsFromResponse(data.availableSlots, nextSlot);
      if (data.checkedAt) setCheckedAt(data.checkedAt);
    } catch {
      // Non-fatal background refresh
    }
  }, [applySlotsFromResponse]);

  const clearSwitchError = useCallback(() => {
    setSwitchError(null);
  }, []);

  const selectApiKey = useCallback(
    async (slot: number): Promise<SelectApiKeyResult> => {
      if (!Number.isInteger(slot) || slot < 1 || slot > 5) {
        const msg = "Please choose a valid API key slot.";
        setSwitchError(msg);
        return { ok: false, activeSlot, message: msg };
      }

      setIsSwitchingKey(true);
      setSwitchError(null);

      try {
        const res = await fetch("/api/gemini/select-key", {
          method: "POST",
          credentials: "same-origin",
          headers: EVO_REQUEST_HEADERS,
          body: JSON.stringify({ slot }),
        });

        let data: SelectKeyApiResponse = {};
        try {
          data = (await res.json()) as SelectKeyApiResponse;
        } catch {
          data = {};
        }

        const nextSlot =
          typeof data.activeSlot === "number" ? data.activeSlot : activeSlot;

        if (Array.isArray(data.availableSlots)) {
          applySlotsFromResponse(data.availableSlots, nextSlot);
        }

        if (res.ok && data.ok && typeof data.activeSlot === "number") {
          setActiveSlot(data.activeSlot);
          setStatus("ready");
          setMessage(data.message || "Gemini connection ready.");
          setSwitched(true);
          setFromCache(false);
          if (data.checkedAt) setCheckedAt(data.checkedAt);
          setHasRunInitialPreflight(true);
          initialCompletedRef.current = true;
          return { ok: true, activeSlot: data.activeSlot, message: data.message };
        }

        const errMsg = data.message || `Could not switch to API Key ${slot}.`;
        setSwitchError(errMsg);
        return { ok: false, activeSlot: nextSlot, message: errMsg };
      } catch {
        const errMsg = "Unable to switch API key right now. Please try again.";
        setSwitchError(errMsg);
        return { ok: false, activeSlot, message: errMsg };
      } finally {
        setIsSwitchingKey(false);
      }
    },
    [activeSlot, applySlotsFromResponse]
  );

  const acquireBatchLock = useCallback(
    async (providedBatchId?: string): Promise<GeminiBatchLockResult> => {
      const batchId = providedBatchId || generateClientBatchId();
      try {
        const res = await fetch("/api/gemini/batch-lock", {
          method: "POST",
          credentials: "same-origin",
          headers: EVO_REQUEST_HEADERS,
          body: JSON.stringify({ batchId }),
        });

        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          batchId?: string;
          activeSlot?: number | null;
          activeProjectId?: string | null;
          error?: string;
          code?: string;
        };

        if (res.ok && data.ok) {
          if (typeof data.activeSlot === "number") {
            setActiveSlot(data.activeSlot);
            applySlotsFromResponse(undefined, data.activeSlot);
            if (status === "idle" || status === "checking") {
              setStatus("ready");
              setMessage("Gemini connection ready.");
            }
          }
          return {
            ok: true,
            batchId: data.batchId || batchId,
            activeSlot: data.activeSlot ?? null,
            activeProjectId: data.activeProjectId ?? null,
          };
        }

        if (data.code === "AUTH_ERROR" || data.code === "PROJECT_CONFIG_ERROR") {
          setStatus("no_usable_key");
          setMessage("No usable Gemini credential available.");
        }

        return {
          ok: false,
          batchId,
          activeSlot: null,
          activeProjectId: null,
          error: data.error || "No usable Gemini credential available.",
          code: data.code,
        };
      } catch {
        return {
          ok: false,
          batchId,
          activeSlot: null,
          activeProjectId: null,
          error: "Gemini service temporarily unavailable.",
          code: "NETWORK_ERROR",
        };
      }
    },
    [applySlotsFromResponse, status]
  );

  const reportActiveSlot = useCallback(
    (slot: number | null | undefined) => {
      if (typeof slot !== "number" || !Number.isInteger(slot) || slot < 1 || slot > 5) return;
      setActiveSlot((prev) => {
        if (prev !== null && prev !== slot) {
          setSwitched(true);
        }
        return slot;
      });
      applySlotsFromResponse(undefined, slot);
      setStatus((prev) =>
        prev === "idle" || prev === "checking" || prev === "temporarily_unavailable" ? "ready" : prev
      );
      setMessage((prev) => prev || "Gemini connection ready.");
    },
    [applySlotsFromResponse]
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handler = (event: Event) => {
      const slot = (event as CustomEvent<{ slot?: number }>).detail?.slot;
      reportActiveSlot(slot);
    };
    window.addEventListener(GEMINI_ACTIVE_SLOT_EVENT, handler);
    return () => window.removeEventListener(GEMINI_ACTIVE_SLOT_EVENT, handler);
  }, [reportActiveSlot]);

  const value = useMemo<GeminiSessionContextValue>(
    () => ({
      status,
      message,
      activeSlot,
      availableSlots,
      isSwitchingKey,
      switchError,
      fromCache,
      switched,
      checkedAt,
      hasRunInitialPreflight,
      ensurePreflight,
      retryPreflight,
      refreshSessionSlots,
      selectApiKey,
      clearSwitchError,
      reportActiveSlot,
      acquireBatchLock,
    }),
    [
      status,
      message,
      activeSlot,
      availableSlots,
      isSwitchingKey,
      switchError,
      fromCache,
      switched,
      checkedAt,
      hasRunInitialPreflight,
      ensurePreflight,
      retryPreflight,
      refreshSessionSlots,
      selectApiKey,
      clearSwitchError,
      reportActiveSlot,
      acquireBatchLock,
    ]
  );

  return <GeminiSessionContext.Provider value={value}>{children}</GeminiSessionContext.Provider>;
};

export function useGeminiSession(): GeminiSessionContextValue {
  return useContext(GeminiSessionContext);
}
