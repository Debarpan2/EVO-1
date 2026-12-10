import type { AppSectionId } from "./navigation";

export type PrefetchTargetId = AppSectionId | "intelligence";
export type ChunkLoader = () => Promise<unknown>;

export interface SectionPrefetcher {
  prefetch: (target: PrefetchTargetId) => Promise<void>;
  prefetchMany: (targets: readonly PrefetchTargetId[]) => Promise<void>;
  hasStarted: (target: PrefetchTargetId) => boolean;
  reset: () => void;
}

/**
 * Creates a deduplicated dynamic-import prefetcher.
 * Each section chunk loader runs at most once per session; failed loads clear
 * their cache entry so a later retry (e.g. after regaining connectivity) succeeds.
 */
export function createSectionPrefetcher(
  loaders: Partial<Record<PrefetchTargetId, readonly ChunkLoader[]>>
): SectionPrefetcher {
  const inflight = new Map<PrefetchTargetId, Promise<void>>();

  const prefetch = (target: PrefetchTargetId): Promise<void> => {
    const existing = inflight.get(target);
    if (existing) return existing;

    const targetLoaders = loaders[target];
    if (!targetLoaders || targetLoaders.length === 0) {
      return Promise.resolve();
    }

    const promise = Promise.all(
      targetLoaders.map((load) =>
        load().catch(() => {
          // Swallow prefetch errors so hover/idle warming never triggers unhandled rejections;
          // allow future retry if the chunk failed due to a transient network blip.
          inflight.delete(target);
        })
      )
    ).then(() => undefined);

    inflight.set(target, promise);
    return promise;
  };

  const prefetchMany = async (targets: readonly PrefetchTargetId[]): Promise<void> => {
    await Promise.all(targets.map((target) => prefetch(target)));
  };

  return {
    prefetch,
    prefetchMany,
    hasStarted: (target) => inflight.has(target),
    reset: () => inflight.clear(),
  };
}

/**
 * Pure helper to add a section to the visited-sections set without allocating
 * a new Set reference when the section has already been visited.
 */
export function markSectionVisited(
  visited: ReadonlySet<AppSectionId>,
  section: AppSectionId
): ReadonlySet<AppSectionId> {
  if (visited.has(section)) {
    return visited;
  }
  const next = new Set(visited);
  next.add(section);
  return next;
}

/**
 * Production dynamic-import map for lazy EVO AI section bundles.
 * Note: Importing ScannerSection warms its JS module only; heavy ONNX Runtime
 * WebAssembly & YOLO model downloads remain strictly lazy until Scanner mounts.
 */
const DEFAULT_SECTION_LOADERS: Partial<Record<PrefetchTargetId, readonly ChunkLoader[]>> = {
  scanner: [() => import("../components/ScannerSection")],
  materials: [() => import("../components/MaterialsSection")],
  "saved-scans": [() => import("../components/SavedScansSection")],
  ewaste: [() => import("../components/EWasteSection")],
  dashboard: [() => import("../components/DashboardSection")],
  centres: [
    () => import("../components/RecyclingCentersSection"),
    () => import("../components/LeafletMapPreview"),
  ],
  mission: [() => import("../components/MissionAndFaqSection")],
  intelligence: [() => import("../components/intelligence/EvoIntelligenceSection")],
};

export const IDLE_PREFETCH_ORDER: readonly AppSectionId[] = [
  "materials",
  "dashboard",
  "saved-scans",
  "ewaste",
  "centres",
  "mission",
  "scanner",
];

const appSectionPrefetcher = createSectionPrefetcher(DEFAULT_SECTION_LOADERS);

export function prefetchSectionChunk(target: PrefetchTargetId): void {
  void appSectionPrefetcher.prefetch(target);
}

export function prefetchAllNavigationChunks(): void {
  void appSectionPrefetcher.prefetchMany(IDLE_PREFETCH_ORDER);
}

export interface IdlePrefetchEnvironment {
  saveData?: boolean;
  effectiveType?: string | null;
  hardwareConcurrency?: number | null;
  deviceMemory?: number | null;
}

export interface IdlePrefetchWave {
  delayMs: number;
  targets: readonly AppSectionId[];
}

export interface IdlePrefetchPolicy {
  enabled: boolean;
  tier: "disabled" | "constrained" | "standard";
  waves: readonly IdlePrefetchWave[];
}

const CONSTRAINED_PREFETCH_TARGETS: readonly AppSectionId[] = [
  "materials",
  "dashboard",
  "saved-scans",
];

/**
 * Determines how aggressively to warm lazy JS section chunks during idle time.
 * - Save-Data / 2G / slow-2G: disabled (zero background bandwidth competition; loads on demand/hover only).
 * - 3G or low-end hardware (<=4 logical cores or <=4 GB RAM): single delayed wave for 3 lightweight
 *   navigation tabs only, excluding heavy ScannerSection and LeafletMapPreview chunks.
 * - Standard 4G / desktop: two gentle requestIdleCallback waves.
 */
export function resolveIdlePrefetchPolicy(
  activeSection: AppSectionId,
  env: IdlePrefetchEnvironment = {}
): IdlePrefetchPolicy {
  const effectiveType = (env.effectiveType ?? "").toLowerCase().trim();
  if (env.saveData === true || effectiveType === "slow-2g" || effectiveType === "2g") {
    return { enabled: false, tier: "disabled", waves: [] };
  }

  const isLowEndHardware =
    (typeof env.hardwareConcurrency === "number" &&
      env.hardwareConcurrency > 0 &&
      env.hardwareConcurrency <= 4) ||
    (typeof env.deviceMemory === "number" &&
      env.deviceMemory > 0 &&
      env.deviceMemory <= 4);

  if (effectiveType === "3g" || isLowEndHardware) {
    const lightTargets = CONSTRAINED_PREFETCH_TARGETS.filter((id) => id !== activeSection);
    return {
      enabled: lightTargets.length > 0,
      tier: "constrained",
      waves: lightTargets.length > 0 ? [{ delayMs: 1800, targets: lightTargets }] : [],
    };
  }

  const targets = IDLE_PREFETCH_ORDER.filter((id) => id !== activeSection);
  return {
    enabled: targets.length > 0,
    tier: "standard",
    waves: [
      { delayMs: 700, targets: targets.slice(0, 4) },
      { delayMs: 1600, targets: targets.slice(4) },
    ].filter((w) => w.targets.length > 0),
  };
}

function readBrowserPrefetchEnvironment(): IdlePrefetchEnvironment {
  if (typeof navigator === "undefined") return {};
  const nav = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
    deviceMemory?: number;
  };
  return {
    saveData: Boolean(nav.connection?.saveData),
    effectiveType: nav.connection?.effectiveType ?? null,
    hardwareConcurrency:
      typeof nav.hardwareConcurrency === "number" ? nav.hardwareConcurrency : null,
    deviceMemory: typeof nav.deviceMemory === "number" ? nav.deviceMemory : null,
  };
}

/**
 * Gently warms lazy section JS chunks during browser idle time after initial paint
 * while respecting Save-Data, slow mobile networks, and constrained hardware.
 */
export function scheduleIdleSectionPrefetch(
  activeSection: AppSectionId
): () => void {
  if (typeof window === "undefined") {
    return () => undefined;
  }

  const policy = resolveIdlePrefetchPolicy(
    activeSection,
    readBrowserPrefetchEnvironment()
  );
  if (!policy.enabled || policy.waves.length === 0) {
    return () => undefined;
  }

  let cancelled = false;
  const timers: number[] = [];
  const idleIds: number[] = [];

  const runBatch = (batch: readonly AppSectionId[]) => {
    if (cancelled) return;
    for (const id of batch) {
      prefetchSectionChunk(id);
    }
  };

  const scheduleStep = (delayMs: number, batch: readonly AppSectionId[]) => {
    const timerId = window.setTimeout(() => {
      if (cancelled) return;
      const ric = (
        window as Window & {
          requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        }
      ).requestIdleCallback;

      if (typeof ric === "function") {
        const idleId = ric(() => runBatch(batch), { timeout: 1500 });
        idleIds.push(idleId);
      } else {
        runBatch(batch);
      }
    }, delayMs);
    timers.push(timerId);
  };

  for (const wave of policy.waves) {
    scheduleStep(wave.delayMs, wave.targets);
  }

  return () => {
    cancelled = true;
    for (const t of timers) window.clearTimeout(t);
    const cancelRic = (
      window as Window & { cancelIdleCallback?: (id: number) => void }
    ).cancelIdleCallback;
    if (typeof cancelRic === "function") {
      for (const id of idleIds) cancelRic(id);
    }
  };
}
