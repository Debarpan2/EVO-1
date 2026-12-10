import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";

export type GeminiSessionUIStatus =
  | "idle"
  | "checking"
  | "switching"
  | "ready"
  | "no_usable_key"
  | "temporarily_unavailable";

export interface GeminiBatchLockResult {
  ok: boolean;
  batchId: string;
  activeSlot: number | null;
  activeProjectId: string | null;
  error?: string;
  code?: string;
}

export interface GeminiSessionContextValue {
  status: GeminiSessionUIStatus;
  message: string;
  activeSlot: number | null;
  fromCache: boolean;
  switched: boolean;
  checkedAt: string | null;
  hasRunInitialPreflight: boolean;
  ensurePreflight: () => Promise<void>;
  retryPreflight: () => Promise<void>;
  acquireBatchLock: (batchId?: string) => Promise<GeminiBatchLockResult>;
}

const DEFAULT_CONTEXT_VALUE: GeminiSessionContextValue = {
  status: "idle",
  message: "",
  activeSlot: null,
  fromCache: false,
  switched: false,
  checkedAt: null,
  hasRunInitialPreflight: false,
  ensurePreflight: async () => {},
  retryPreflight: async () => {},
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
}

interface SessionApiResponse {
  ok?: boolean;
  hasSelection?: boolean;
  status?: "ready" | "no_usable_key" | "temporarily_unavailable" | "unchecked";
  message?: string;
  activeSlot?: number | null;
  probeFresh?: boolean;
  checkedAt?: string | null;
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
  const [fromCache, setFromCache] = useState<boolean>(false);
  const [switched, setSwitched] = useState<boolean>(false);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [hasRunInitialPreflight, setHasRunInitialPreflight] = useState<boolean>(false);

  // Module/provider-level deduplication refs so navigating between pages NEVER re-triggers preflight
  const initialCompletedRef = useRef<boolean>(false);
  const inflightRef = useRef<Promise<void> | null>(null);

  const runPreflightRequest = useCallback(async (forceProbe: boolean): Promise<void> => {
    if (!forceProbe && inflightRef.current) {
      return inflightRef.current;
    }

    const task = (async () => {
      setStatus("checking");
      setMessage("Checking Gemini connection...");

      try {
        // On non-forced initial checks (including browser refresh), inspect the
        // persistent key-manager state via GET /api/gemini/session with ZERO upstream
        // Gemini generation requests.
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
                setStatus("ready");
                setMessage(sessionData.message || "Gemini connection ready.");
                setActiveSlot(sessionData.activeSlot ?? null);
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
                setFromCache(false);
                setSwitched(false);
                setCheckedAt(sessionData.checkedAt ?? null);
                setHasRunInitialPreflight(true);
                initialCompletedRef.current = true;
                return;
              }
              if (sessionData.status === "temporarily_unavailable") {
                setStatus("temporarily_unavailable");
                setMessage(sessionData.message || "Gemini service temporarily unavailable.");
                setActiveSlot(sessionData.activeSlot ?? null);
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
          if (data.switched) {
            setStatus("switching");
            setMessage("Switching to another configured credential...");
            await new Promise((r) => setTimeout(r, 250));
          }
          setStatus("ready");
          setMessage(data.message || "Gemini connection ready.");
          setActiveSlot(data.activeSlot ?? null);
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
          setFromCache(false);
          setSwitched(false);
          setCheckedAt(data.checkedAt ?? null);
          setHasRunInitialPreflight(true);
          initialCompletedRef.current = true;
          return;
        }

        setStatus("temporarily_unavailable");
        setMessage(data.message || "Gemini service temporarily unavailable.");
        setActiveSlot(data.activeSlot ?? null);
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
  }, []);

  const ensurePreflight = useCallback(async () => {
    if (initialCompletedRef.current) return;
    await runPreflightRequest(false);
  }, [runPreflightRequest]);

  const retryPreflight = useCallback(async () => {
    await runPreflightRequest(true);
  }, [runPreflightRequest]);

  const acquireBatchLock = useCallback(async (providedBatchId?: string): Promise<GeminiBatchLockResult> => {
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
  }, [status]);

  const value = useMemo<GeminiSessionContextValue>(
    () => ({
      status,
      message,
      activeSlot,
      fromCache,
      switched,
      checkedAt,
      hasRunInitialPreflight,
      ensurePreflight,
      retryPreflight,
      acquireBatchLock,
    }),
    [
      status,
      message,
      activeSlot,
      fromCache,
      switched,
      checkedAt,
      hasRunInitialPreflight,
      ensurePreflight,
      retryPreflight,
      acquireBatchLock,
    ]
  );

  return (
    <GeminiSessionContext.Provider value={value}>
      {children}
    </GeminiSessionContext.Provider>
  );
};

export function useGeminiSession(): GeminiSessionContextValue {
  return useContext(GeminiSessionContext);
}
