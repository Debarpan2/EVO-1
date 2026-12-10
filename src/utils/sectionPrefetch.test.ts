import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  IDLE_PREFETCH_ORDER,
  createSectionPrefetcher,
  markSectionVisited,
  resolveIdlePrefetchPolicy,
} from "./sectionPrefetch";
import {
  CLOUD_SCANS_CACHE_TTL_MS,
  createUserScopedRequestCache,
  getSavedCloudScansCacheSnapshot,
  invalidateSavedCloudScansCache,
} from "../services/supabaseScans";

describe("sectionPrefetch & navigation keep-alive utilities", () => {
  it("deduplicates concurrent and repeat prefetches for the same section", async () => {
    let calls = 0;
    const prefetcher = createSectionPrefetcher({
      materials: [
        async () => {
          calls += 1;
          await new Promise((r) => setTimeout(r, 10));
        },
      ],
    });

    await Promise.all([
      prefetcher.prefetch("materials"),
      prefetcher.prefetch("materials"),
      prefetcher.prefetch("materials"),
    ]);
    await prefetcher.prefetch("materials");

    assert.equal(calls, 1);
    assert.equal(prefetcher.hasStarted("materials"), true);
  });

  it("loads all companion chunks for multi-bundle targets like centres", async () => {
    const loaded: string[] = [];
    const prefetcher = createSectionPrefetcher({
      centres: [
        async () => {
          loaded.push("RecyclingCentersSection");
        },
        async () => {
          loaded.push("LeafletMapPreview");
        },
      ],
    });

    await prefetcher.prefetch("centres");
    assert.deepEqual(loaded.sort(), ["LeafletMapPreview", "RecyclingCentersSection"]);
  });

  it("recovers cleanly if a prefetch chunk fails transiently so a later retry succeeds", async () => {
    let attempts = 0;
    const prefetcher = createSectionPrefetcher({
      dashboard: [
        async () => {
          attempts += 1;
          if (attempts === 1) {
            throw new Error("Simulated offline chunk error");
          }
        },
      ],
    });

    await prefetcher.prefetch("dashboard");
    assert.equal(attempts, 1);
    assert.equal(prefetcher.hasStarted("dashboard"), false);

    await prefetcher.prefetch("dashboard");
    assert.equal(attempts, 2);
    assert.equal(prefetcher.hasStarted("dashboard"), true);
  });

  it("markSectionVisited preserves Set reference when section was already visited", () => {
    const initial = new Set<"home" | "dashboard">(["home"]);
    const same = markSectionVisited(initial, "home");
    assert.strictEqual(same, initial);

    const expanded = markSectionVisited(initial, "dashboard");
    assert.notStrictEqual(expanded, initial);
    assert.equal(expanded.has("home"), true);
    assert.equal(expanded.has("dashboard"), true);
    assert.equal(initial.has("dashboard"), false);
  });

  it("IDLE_PREFETCH_ORDER covers all lazy sections without duplicating home", () => {
    assert.equal(IDLE_PREFETCH_ORDER.includes("home"), false);
    assert.deepEqual(
      [...IDLE_PREFETCH_ORDER].sort(),
      ["centres", "dashboard", "ewaste", "materials", "mission", "saved-scans", "scanner"]
    );
  });

  it("disables idle prefetch on Save-Data and 2G/slow-2G networks", () => {
    const saveDataPolicy = resolveIdlePrefetchPolicy("home", { saveData: true, effectiveType: "4g" });
    assert.equal(saveDataPolicy.enabled, false);
    assert.equal(saveDataPolicy.tier, "disabled");
    assert.equal(saveDataPolicy.waves.length, 0);

    const slow2gPolicy = resolveIdlePrefetchPolicy("home", { effectiveType: "slow-2g" });
    assert.equal(slow2gPolicy.enabled, false);
    assert.equal(slow2gPolicy.tier, "disabled");

    const twoGPolicy = resolveIdlePrefetchPolicy("home", { effectiveType: "2g" });
    assert.equal(twoGPolicy.enabled, false);
    assert.equal(twoGPolicy.tier, "disabled");
  });

  it("limits idle prefetch on 3G or low-end hardware and excludes heavy scanner/centres chunks", () => {
    const policy3g = resolveIdlePrefetchPolicy("home", {
      effectiveType: "3g",
      hardwareConcurrency: 8,
      deviceMemory: 8,
    });
    assert.equal(policy3g.enabled, true);
    assert.equal(policy3g.tier, "constrained");
    assert.equal(policy3g.waves.length, 1);
    assert.ok(policy3g.waves[0].delayMs >= 1500);
    assert.equal(policy3g.waves[0].targets.includes("scanner"), false);
    assert.equal(policy3g.waves[0].targets.includes("centres"), false);

    const lowRamPolicy = resolveIdlePrefetchPolicy("home", {
      effectiveType: "4g",
      hardwareConcurrency: 4,
      deviceMemory: 4,
    });
    assert.equal(lowRamPolicy.tier, "constrained");
    assert.equal(lowRamPolicy.waves[0].targets.includes("scanner"), false);
  });

  it("uses two staggered idle waves on fast desktop/4G connections", () => {
    const desktopPolicy = resolveIdlePrefetchPolicy("home", {
      effectiveType: "4g",
      hardwareConcurrency: 8,
      deviceMemory: 8,
    });
    assert.equal(desktopPolicy.enabled, true);
    assert.equal(desktopPolicy.tier, "standard");
    assert.equal(desktopPolicy.waves.length, 2);
    assert.ok(desktopPolicy.waves[1].delayMs > desktopPolicy.waves[0].delayMs);
  });

  it("exposes valid TTL and invalidation controls for saved cloud scans cache", () => {
    assert.ok(CLOUD_SCANS_CACHE_TTL_MS >= 60_000 && CLOUD_SCANS_CACHE_TTL_MS <= 10 * 60_000);
    invalidateSavedCloudScansCache();
    const snap = getSavedCloudScansCacheSnapshot();
    assert.equal(snap.hasEntry, false);
    assert.equal(snap.recordCount, 0);
  });
});

describe("Supabase per-user cloud scans cache reliability", () => {
  type MockFetchRes =
    | { ok: true; userId: string; items: string[] }
    | { ok: false; error: string };

  it("caches per-user reads within TTL and expires cleanly after 5 minutes", async () => {
    let now = 1_000_000;
    let fetchCount = 0;
    const cache = createUserScopedRequestCache<MockFetchRes>(CLOUD_SCANS_CACHE_TTL_MS, () => now);

    const r1 = await cache.getOrFetch({
      resolveUser: async () => ({ ok: true, userId: "user-a" }),
      fetcher: async (uid) => {
        fetchCount += 1;
        return { ok: true, userId: uid, items: [`scan-${fetchCount}`] };
      },
    });
    assert.equal(r1.ok, true);
    assert.equal(fetchCount, 1);

    // Within 5-minute TTL -> served from cache (0 extra fetches)
    now += 4 * 60 * 1000;
    const r2 = await cache.getOrFetch({
      resolveUser: async () => ({ ok: true, userId: "user-a" }),
      fetcher: async (uid) => {
        fetchCount += 1;
        return { ok: true, userId: uid, items: [`scan-${fetchCount}`] };
      },
    });
    assert.deepEqual(r2, r1);
    assert.equal(fetchCount, 1);

    // Past 5-minute TTL -> refetches fresh records
    now += 2 * 60 * 1000;
    const r3 = await cache.getOrFetch({
      resolveUser: async () => ({ ok: true, userId: "user-a" }),
      fetcher: async (uid) => {
        fetchCount += 1;
        return { ok: true, userId: uid, items: [`scan-${fetchCount}`] };
      },
    });
    assert.equal(fetchCount, 2);
    assert.equal(r3.ok && r3.items[0], "scan-2");
  });

  it("enforces strict per-user isolation so switching accounts never exposes another user's records", async () => {
    let activeUser = "user-a";
    let fetchCount = 0;
    const cache = createUserScopedRequestCache<MockFetchRes>(CLOUD_SCANS_CACHE_TTL_MS);

    const aRes = await cache.getOrFetch({
      resolveUser: async () => ({ ok: true, userId: activeUser }),
      fetcher: async (uid) => {
        fetchCount += 1;
        return { ok: true, userId: uid, items: [`${uid}-private-scan`] };
      },
    });
    assert.equal(aRes.ok && aRes.items[0], "user-a-private-scan");
    assert.equal(cache.getSnapshot().userId, "user-a");

    // Switch to User B (even without explicit invalidate call, cache MUST isolate by userId)
    activeUser = "user-b";
    const bRes = await cache.getOrFetch({
      resolveUser: async () => ({ ok: true, userId: activeUser }),
      fetcher: async (uid) => {
        fetchCount += 1;
        return { ok: true, userId: uid, items: [`${uid}-private-scan`] };
      },
    });
    assert.equal(fetchCount, 2);
    assert.equal(bRes.ok && bRes.items[0], "user-b-private-scan");
    assert.equal(cache.getSnapshot().userId, "user-b");
  });

  it("deduplicates simultaneous standard fetches AND simultaneous explicit force refreshes", async () => {
    let fetchCount = 0;
    const cache = createUserScopedRequestCache<MockFetchRes>(CLOUD_SCANS_CACHE_TTL_MS);

    const run = (forceRefresh: boolean) =>
      cache.getOrFetch({
        forceRefresh,
        resolveUser: async () => ({ ok: true, userId: "user-a" }),
        fetcher: async (uid) => {
          fetchCount += 1;
          await new Promise((r) => setTimeout(r, 15));
          return { ok: true, userId: uid, items: [`v${fetchCount}`] };
        },
      });

    // 3 simultaneous standard calls -> strictly 1 upstream fetch
    const [s1, s2, s3] = await Promise.all([run(false), run(false), run(false)]);
    assert.equal(fetchCount, 1);
    assert.deepEqual(s1, s2);
    assert.deepEqual(s2, s3);

    // 2 simultaneous forceRefresh calls bypass cache AND coalesce into 1 fresh fetch
    const [f1, f2] = await Promise.all([run(true), run(true)]);
    assert.equal(fetchCount, 2);
    assert.equal(f1.ok && f1.items[0], "v2");
    assert.deepEqual(f1, f2);
  });

  it("prevents stale in-flight fetches started before save/delete/sign-out invalidation from polluting the cache", async () => {
    const cache = createUserScopedRequestCache<MockFetchRes>(CLOUD_SCANS_CACHE_TTL_MS);
    let releaseSlowFetch: () => void = () => {};
    let fetchCount = 0;

    // Start slow pre-mutation fetch
    const stalePromise = cache.getOrFetch({
      resolveUser: async () => ({ ok: true, userId: "user-a" }),
      fetcher: async (uid) => {
        fetchCount += 1;
        await new Promise<void>((resolve) => {
          releaseSlowFetch = resolve;
        });
        return { ok: true, userId: uid, items: ["stale-pre-delete-record"] };
      },
    });

    // Wait a tick for fetcher to start, then simulate delete/save/sign-out invalidation
    await new Promise((r) => setTimeout(r, 10));
    cache.invalidate();

    // Release the stale in-flight fetch
    releaseSlowFetch();
    await stalePromise;

    // Cache MUST remain empty because generation advanced while stalePromise was in-flight
    assert.equal(cache.getSnapshot().hasEntry, false);

    // Subsequent fetch gets fresh post-mutation data
    const fresh = await cache.getOrFetch({
      resolveUser: async () => ({ ok: true, userId: "user-a" }),
      fetcher: async (uid) => {
        fetchCount += 1;
        return { ok: true, userId: uid, items: ["fresh-post-delete-record"] };
      },
    });
    assert.equal(fetchCount, 2);
    assert.equal(fresh.ok && fresh.items[0], "fresh-post-delete-record");
  });

  it("never caches failed responses so subsequent retries recover cleanly", async () => {
    let attempts = 0;
    const cache = createUserScopedRequestCache<MockFetchRes>(CLOUD_SCANS_CACHE_TTL_MS);

    const errRes = await cache.getOrFetch({
      resolveUser: async () => ({ ok: true, userId: "user-a" }),
      fetcher: async () => {
        attempts += 1;
        return { ok: false, error: "Temporary network error" };
      },
    });
    assert.equal(errRes.ok, false);
    assert.equal(cache.getSnapshot().hasEntry, false);

    const okRes = await cache.getOrFetch({
      resolveUser: async () => ({ ok: true, userId: "user-a" }),
      fetcher: async (uid) => {
        attempts += 1;
        return { ok: true, userId: uid, items: ["recovered"] };
      },
    });
    assert.equal(attempts, 2);
    assert.equal(okRes.ok && okRes.items[0], "recovered");
    assert.equal(cache.getSnapshot().hasEntry, true);
  });
});
