import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  Calendar,
  CheckCircle2,
  Cloud,
  CloudOff,
  Columns2,
  Download,
  ExternalLink,
  Eye,
  Flag,
  FolderOpen,
  History,
  Image as ImageIcon,
  Layers,
  Loader2,
  RefreshCw,
  ScanLine,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { MATERIAL_DATABASE, WASTE_CATEGORIES } from "../data/wasteDatabase";
import {
  cloudRecordToYoloSession,
  deleteSavedCloudScan,
  fetchSavedCloudScans,
  invalidateSavedCloudScansCache,
  isSafeSignedUrl,
  refreshCloudScanSignedUrl,
  type SavedCloudScanRecord,
} from "../services/supabaseScans";
import type { Language, WasteCategory } from "../types/eco";
import type { YoloScanSession } from "../types/yolo";
import {
  filterSavedSessions,
  getSessionCategoryCounts,
} from "../utils/scannerExperience";
import { SavedScansSkeleton } from "./SectionSkeletons";
import { PredictionFeedbackForm } from "./PredictionFeedbackForm";
import type { ToastInput } from "./ToastBanner";

interface SavedScansSectionProps {
  language: Language;
  isOnline?: boolean;
  authUserId?: string | null;
  cloudSyncTick?: number;
  localSavedSessions: YoloScanSession[];
  onOpenSavedSession: (session: YoloScanSession) => void;
  onDeleteLocalSession: (sessionId: string) => void;
  onStartScan: () => void;
  onNotify?: (notice: ToastInput) => void;
}

type ArchiveTab = "cloud" | "local";
type DualViewMode = "side_by_side" | "annotated" | "original";

function resolveDownloadExtension(mimeType: string | null | undefined, fallbackPath: string): string {
  const mime = (mimeType || "").toLowerCase().trim();
  if (mime === "image/webp") return "webp";
  if (mime === "image/png") return "png";
  if (mime === "image/jpeg" || mime === "image/jpg") return "jpg";
  const match = fallbackPath.match(/\.([a-z0-9]+)$/i);
  return match ? match[1].toLowerCase() : "jpg";
}

function buildDownloadFilename(
  baseName: string,
  suffix: "original" | "ai-annotated",
  mimeType: string | null | undefined,
  storagePath: string
): string {
  const stem = (baseName || "waste-scan")
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "waste-scan";
  const ext = resolveDownloadExtension(mimeType, storagePath);
  return `${stem}-${suffix}.${ext}`;
}

function formatDisplayDate(iso: string, language: Language): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(language === "bn" ? "bn-BD" : undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatFileSize(bytes: number | null | undefined): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const SavedScansSection = memo(function SavedScansSection({
  language,
  isOnline = true,
  authUserId = null,
  cloudSyncTick = 0,
  localSavedSessions,
  onOpenSavedSession,
  onDeleteLocalSession,
  onStartScan,
  onNotify,
}: SavedScansSectionProps) {
  const isBn = language === "bn";

  const [activeTab, setActiveTab] = useState<ArchiveTab>("cloud");
  const [loadingCloud, setLoadingCloud] = useState<boolean>(true);
  const [cloudRecords, setCloudRecords] = useState<SavedCloudScanRecord[]>([]);
  const [cloudError, setCloudError] = useState<{
    reason: string;
    message: string;
    hint?: string;
  } | null>(null);
  const [signedUrlWarning, setSignedUrlWarning] = useState<string | null>(null);
  const [authUserMeta, setAuthUserMeta] = useState<{
    userId: string;
    isAnonymous: boolean;
  } | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<WasteCategory | "All">("All");
  const [batchFilter, setBatchFilter] = useState<string>("All");
  const [selectedRecord, setSelectedRecord] = useState<SavedCloudScanRecord | null>(null);
  const [modalViewMode, setModalViewMode] = useState<DualViewMode>("side_by_side");
  const [cardPreviewVariant, setCardPreviewVariant] = useState<
    Record<string, "annotated" | "original">
  >({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteErrorById, setDeleteErrorById] = useState<Record<string, string>>({});
  const [refreshingUrlIds, setRefreshingUrlIds] = useState<Record<string, boolean>>({});
  const [attemptedRefreshIds, setAttemptedRefreshIds] = useState<Record<string, boolean>>({});
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [feedbackModalRecord, setFeedbackModalRecord] = useState<SavedCloudScanRecord | null>(null);

  const hasLoadedOnceRef = useRef(false);
  const lastSyncTickRef = useRef(cloudSyncTick);
  const loadedUserIdRef = useRef<string | null>(null);
  const activeFetchIdRef = useRef(0);

  const loadCloudRecords = useCallback(
    async (options?: { forceRefresh?: boolean; silent?: boolean }) => {
      const fetchId = ++activeFetchIdRef.current;
      const forceRefresh = Boolean(options?.forceRefresh);
      const silent = Boolean(options?.silent);
      if (!silent) {
        setLoadingCloud(true);
      }
      setCloudError(null);
      setSignedUrlWarning(null);
      const result = await fetchSavedCloudScans({ forceRefresh });
      if (fetchId !== activeFetchIdRef.current) {
        return;
      }
      if (result.ok) {
        loadedUserIdRef.current = result.userId;
        setCloudRecords(result.records);
        setSignedUrlWarning(result.signedUrlWarning ?? null);
        setAuthUserMeta({
          userId: result.userId,
          isAnonymous: result.isAnonymous,
        });
        setSelectedRecord((prev) =>
          prev ? result.records.find((r) => r.id === prev.id) ?? null : null
        );
      } else {
        setCloudError({
          reason: result.reason,
          message: result.message,
          hint: result.errorDetails?.hint,
        });
      }
      hasLoadedOnceRef.current = true;
      setLoadingCloud(false);
    },
    []
  );

  useEffect(() => {
    const syncTickChanged = lastSyncTickRef.current !== cloudSyncTick;
    lastSyncTickRef.current = cloudSyncTick;

    const loadedUserId = loadedUserIdRef.current;
    const switchedOrSignedOut =
      hasLoadedOnceRef.current &&
      loadedUserId !== null &&
      authUserId !== loadedUserId;

    if (switchedOrSignedOut) {
      // Prevent any previous user's cloud records from lingering in kept-alive UI state
      activeFetchIdRef.current += 1;
      loadedUserIdRef.current = null;
      invalidateSavedCloudScansCache();
      setCloudRecords([]);
      setSelectedRecord(null);
      setFeedbackModalRecord(null);
      setConfirmDeleteId(null);
      setAuthUserMeta(null);
      setCloudError(null);
      setSignedUrlWarning(null);
      if (authUserId) {
        void loadCloudRecords({ forceRefresh: true });
      } else {
        setLoadingCloud(false);
      }
      return;
    }

    if (!hasLoadedOnceRef.current) {
      void loadCloudRecords({ forceRefresh: false });
      return;
    }
    if (syncTickChanged) {
      void loadCloudRecords({ forceRefresh: true, silent: true });
    }
  }, [loadCloudRecords, cloudSyncTick, authUserId]);

  // Zero-frame cross-session guard: never expose a prior user's records even for one render frame
  const isMismatchedSession =
    authUserMeta !== null && authUserId !== authUserMeta.userId;
  const scopedCloudRecords = isMismatchedSession ? [] : cloudRecords;

  const batchCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const rec of scopedCloudRecords) {
      if (!rec.batchId) continue;
      map.set(rec.batchId, (map.get(rec.batchId) ?? 0) + 1);
    }
    return map;
  }, [scopedCloudRecords]);

  const uniqueBatchOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ batchId: string; count: number; dateLabel: string }> = [];
    for (const rec of scopedCloudRecords) {
      if (!rec.batchId || seen.has(rec.batchId)) continue;
      seen.add(rec.batchId);
      const count = batchCounts.get(rec.batchId) ?? 1;
      if (count > 1) {
        list.push({
          batchId: rec.batchId,
          count,
          dateLabel: formatDisplayDate(rec.scannedAtIso, language),
        });
      }
    }
    return list;
  }, [batchCounts, scopedCloudRecords, language]);

  const filteredCloudRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedCloudRecords.filter((rec) => {
      if (batchFilter !== "All" && rec.batchId !== batchFilter) {
        return false;
      }
      if (
        categoryFilter !== "All" &&
        !rec.categories.includes(categoryFilter)
      ) {
        return false;
      }
      if (!q) return true;

      const haystack = [
        rec.imageLabel,
        rec.filename,
        rec.batchId,
        rec.sceneSummary ?? "",
        ...rec.categories,
        ...rec.detections.flatMap((d) => [
          d.displayLabel,
          d.refinedTitle,
          d.detectedClass,
          d.materialType,
          d.category,
        ]),
      ]
        .join(" ")
        .toLowerCase();
      return q.split(/\s+/).every((term) => haystack.includes(term));
    });
  }, [batchFilter, categoryFilter, scopedCloudRecords, searchQuery]);

  const filteredLocalSessions = useMemo(
    () =>
      filterSavedSessions(localSavedSessions, {
        query: searchQuery,
        category: categoryFilter,
      }),
    [categoryFilter, localSavedSessions, searchQuery]
  );

  const handleRefreshSignedUrl = useCallback(
    async (
      record: SavedCloudScanRecord,
      variant: "original" | "annotated" = "original"
    ) => {
      const targetPath =
        variant === "annotated" ? record.annotatedStoragePath : record.storagePath;
      if (!targetPath) return;

      const opKey = `${record.id}:${variant}`;
      if (refreshingUrlIds[opKey]) return;

      setRefreshingUrlIds((prev) => ({ ...prev, [opKey]: true }));
      setAttemptedRefreshIds((prev) => ({ ...prev, [opKey]: true }));
      try {
        const freshUrl = await refreshCloudScanSignedUrl(targetPath);
        if (freshUrl && isSafeSignedUrl(freshUrl)) {
          setCloudRecords((prev) =>
            prev.map((item) => {
              if (item.id !== record.id) return item;
              return variant === "annotated"
                ? { ...item, annotatedSignedUrl: freshUrl }
                : { ...item, signedUrl: freshUrl };
            })
          );
          setSelectedRecord((prev) => {
            if (!prev || prev.id !== record.id) return prev;
            return variant === "annotated"
              ? { ...prev, annotatedSignedUrl: freshUrl }
              : { ...prev, signedUrl: freshUrl };
          });
        }
      } finally {
        setRefreshingUrlIds((prev) => ({ ...prev, [opKey]: false }));
      }
    },
    [refreshingUrlIds]
  );

  const handleDownloadSignedImage = useCallback(
    async (
      record: SavedCloudScanRecord,
      variant: "original" | "annotated"
    ) => {
      const url = variant === "annotated" ? record.annotatedSignedUrl : record.signedUrl;
      const path =
        variant === "annotated" ? record.annotatedStoragePath : record.storagePath;
      const mimeType =
        variant === "annotated" ? record.annotatedMimeType : record.mimeType;

      if (!url || !isSafeSignedUrl(url) || !path) {
        onNotify?.({
          type: "warning",
          title: isBn ? "ডাউনলোড লিংক প্রস্তুত নয়" : "Signed download link unavailable",
          message: isBn
            ? "ছবির অস্থায়ী লিংক রিফ্রেশ করে আবার চেষ্টা করুন।"
            : "Refresh the temporary signed URL and try downloading again.",
        });
        return;
      }

      const key = `${record.id}:${variant}`;
      const downloadName = buildDownloadFilename(
        record.filename || record.imageLabel,
        variant === "annotated" ? "ai-annotated" : "original",
        mimeType,
        path
      );

      setDownloadingKey(key);
      try {
        const res = await fetch(url);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const blob = await res.blob();
        const objUrl = URL.createObjectURL(blob);
        try {
          const anchor = document.createElement("a");
          anchor.href = objUrl;
          anchor.download = downloadName;
          anchor.rel = "noopener noreferrer";
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
        } finally {
          setTimeout(() => URL.revokeObjectURL(objUrl), 1500);
        }
      } catch {
        // Fallback direct download anchor (never uses window.open)
        const fallbackAnchor = document.createElement("a");
        fallbackAnchor.href = url;
        fallbackAnchor.download = downloadName;
        fallbackAnchor.rel = "noopener noreferrer";
        document.body.appendChild(fallbackAnchor);
        fallbackAnchor.click();
        document.body.removeChild(fallbackAnchor);
      } finally {
        setDownloadingKey(null);
      }
    },
    [isBn, onNotify]
  );

  const handleOpenInspectorModal = useCallback((record: SavedCloudScanRecord) => {
    setSelectedRecord(record);
    setModalViewMode(record.annotatedStoragePath ? "side_by_side" : "original");
  }, []);

  const handleConfirmDeleteCloud = useCallback(
    async (record: SavedCloudScanRecord) => {
      setDeletingId(record.id);
      setDeleteErrorById((prev) => {
        if (!prev[record.id]) return prev;
        const next = { ...prev };
        delete next[record.id];
        return next;
      });
      try {
        const result = await deleteSavedCloudScan(
          record.id,
          record.storagePath,
          record.annotatedStoragePath
        );
        if (!result.ok) {
          const errMessage =
            result.message ||
            (isBn
              ? "স্টোরেজ বা ডেটাবেস থেকে সম্পূর্ণ মুছে ফেলা যায়নি। আবার চেষ্টা করুন।"
              : "Could not finish removing storage files and record. Please retry.");
          setDeleteErrorById((prev) => ({
            ...prev,
            [record.id]: errMessage,
          }));
          onNotify?.({
            type: result.partialSuccess ? "warning" : "error",
            title: result.partialSuccess
              ? isBn
                ? "আংশিক মুছে ফেলা হয়েছে — পুনরায় চেষ্টা করুন"
                : "Partial cleanup — database record kept"
              : isBn
                ? "স্ক্যান মুছে ফেলা যায়নি"
                : "Could not delete saved scan",
            message: errMessage,
          });
          return;
        }

        setCloudRecords((prev) => prev.filter((item) => item.id !== record.id));
        setSelectedRecord((prev) => (prev?.id === record.id ? null : prev));
        setConfirmDeleteId(null);

        onNotify?.({
          type: "info",
          title: isBn ? "সংরক্ষিত স্ক্যান মুছে ফেলা হয়েছে" : "Saved scan deleted",
          message: record.annotatedStoragePath
            ? isBn
              ? `"${record.imageLabel}"-এর মূল ছবি, এআই চিহ্নিত কপি এবং রেকর্ড স্থায়ীভাবে মুছে ফেলা হয়েছে।`
              : `Removed "${record.imageLabel}" (original photo, AI annotated image, and database record).`
            : isBn
              ? `"${record.imageLabel}" ও এর ছবি স্থায়ীভাবে মুছে ফেলা হয়েছে।`
              : `Removed "${record.imageLabel}" and its private storage image.`,
        });
      } finally {
        setDeletingId(null);
      }
    },
    [isBn, onNotify]
  );

  const handleOpenCloudInScanner = useCallback(
    (record: SavedCloudScanRecord) => {
      const session = cloudRecordToYoloSession(record);
      onOpenSavedSession(session);
    },
    [onOpenSavedSession]
  );

  return (
    <section
      id="saved-scans"
      data-testid="saved-scans-section"
      aria-label={isBn ? "সংরক্ষিত স্ক্যান আর্কাইভ" : "Saved Scans Archive"}
      className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8"
    >
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-[var(--eco-border-subtle)] pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--eco-emerald-text)]">
            {isBn ? "ক্লাউড ও লোকাল ইতিহাস" : "Cloud & Local Scan Archive"}
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-[var(--eco-ink)] sm:text-3xl">
            {isBn ? "সংরক্ষিত স্ক্যানসমূহ" : "Saved Scans"}
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-[var(--eco-ink-muted)]">
            {isBn
              ? "আপনার সম্মতিতে সংরক্ষিত মূল ছবি, শনাক্তকৃত বর্জ্য শ্রেণি এবং প্রতিটি বস্তুর বিস্তারিত ফলাফল দেখুন বা মুছুন।"
              : "Review your consented scan photographs via temporary signed URLs, inspect identified waste categories, and manage saved detection records."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadCloudRecords({ forceRefresh: true })}
            disabled={loadingCloud}
            data-testid="saved-scans-refresh-btn"
            className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3.5 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)] disabled:cursor-not-allowed disabled:opacity-55"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loadingCloud ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>{isBn ? "রিফ্রেশ করুন" : "Refresh Cloud"}</span>
          </button>

          <button
            type="button"
            onClick={onStartScan}
            data-testid="saved-scans-new-scan-btn"
            className="eco-btn inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
          >
            <ScanLine className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isBn ? "নতুন স্ক্যান" : "New Scan"}</span>
          </button>
        </div>
      </div>

      {/* Tab Switcher: Cloud Archive vs Local Session Cache */}
      <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="tablist"
          aria-label={isBn ? "সংরক্ষিত স্ক্যান উৎস" : "Saved scans source"}
          className="inline-flex w-fit rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "cloud"}
            onClick={() => setActiveTab("cloud")}
            data-testid="saved-scans-tab-cloud"
            className={`inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === "cloud"
                ? "bg-[var(--eco-surface)] text-[var(--eco-emerald-text)] shadow-xs"
                : "text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
            }`}
          >
            <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isBn ? "ক্লাউড আর্কাইভ" : "Cloud Archive"}</span>
            <span className="rounded bg-[var(--eco-sage)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--eco-emerald-text)]">
              {cloudRecords.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "local"}
            onClick={() => setActiveTab("local")}
            data-testid="saved-scans-tab-local"
            className={`inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === "local"
                ? "bg-[var(--eco-surface)] text-[var(--eco-emerald-text)] shadow-xs"
                : "text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
            }`}
          >
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isBn ? "স্থানীয় সেশন" : "Local Browser Cache"}</span>
            <span className="rounded bg-[var(--eco-sage)] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[var(--eco-emerald-text)]">
              {localSavedSessions.length}
            </span>
          </button>
        </div>

        {authUserMeta && activeTab === "cloud" && (
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-3 py-1.5 text-[11px] text-[var(--eco-ink-muted)]">
            <ShieldCheck className="h-3.5 w-3.5 text-[var(--eco-emerald-text)]" aria-hidden="true" />
            <span>
              {authUserMeta.isAnonymous
                ? isBn
                  ? "ব্যক্তিগত অতিথি সেশন সক্রিয়"
                  : "Private guest session active"
                : isBn
                  ? "প্রমাণিত ক্লাউড সেশন"
                  : "Authenticated cloud session"}
            </span>
          </div>
        )}
      </div>

      {/* Search & Filter Toolbar */}
      <div className="mt-4 flex flex-wrap items-center gap-2.5 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-3">
        <div className="relative min-w-[220px] flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--eco-ink-muted)]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              isBn
                ? "ছবির নাম, শ্রেণি, বস্তু বা ব্যাচ আইডি লিখুন…"
                : "Search by scan name, detected object, material, or batch…"
            }
            aria-label={isBn ? "সংরক্ষিত স্ক্যান খুঁজুন" : "Filter saved scans"}
            data-testid="saved-scans-page-search"
            className="min-h-[38px] w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] py-1.5 pl-8 pr-3 text-xs text-[var(--eco-ink)] placeholder:text-[var(--eco-ink-subtle)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
          />
        </div>

        <label className="flex items-center gap-2 text-xs">
          <span className="font-medium text-[var(--eco-ink-muted)]">
            {isBn ? "শ্রেণি:" : "Category:"}
          </span>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as WasteCategory | "All")}
            data-testid="saved-scans-page-category-filter"
            className="min-h-[38px] rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-2.5 py-1.5 text-xs font-medium text-[var(--eco-ink)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
          >
            <option value="All">{isBn ? "সব শ্রেণি" : "All Categories"}</option>
            {WASTE_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {isBn ? MATERIAL_DATABASE[cat].nameBn : MATERIAL_DATABASE[cat].name}
              </option>
            ))}
          </select>
        </label>

        {activeTab === "cloud" && uniqueBatchOptions.length > 0 && (
          <label className="flex items-center gap-2 text-xs">
            <span className="font-medium text-[var(--eco-ink-muted)]">
              {isBn ? "ব্যাচ:" : "Batch:"}
            </span>
            <select
              value={batchFilter}
              onChange={(e) => setBatchFilter(e.target.value)}
              data-testid="saved-scans-page-batch-filter"
              className="min-h-[38px] rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-2.5 py-1.5 text-xs font-medium text-[var(--eco-ink)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
            >
              <option value="All">{isBn ? "সব ব্যাচ" : "All Batches"}</option>
              {uniqueBatchOptions.map((b) => (
                <option key={b.batchId} value={b.batchId}>
                  {`${b.count} photos · ${b.batchId.slice(0, 8)}`}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {/* TAB 1: CLOUD ARCHIVE (SUPABASE) */}
      {activeTab === "cloud" && (
        <div className="mt-5">
          {loadingCloud ? (
            <SavedScansSkeleton language={language} />
          ) : cloudError ? (
            <div
              data-testid="saved-scans-cloud-error"
              className="rounded-2xl border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] p-6"
            >
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--eco-warn-border)] bg-[var(--eco-surface)] text-[var(--eco-warn-accent)]">
                    <CloudOff className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div>
                    <h2 className="text-sm font-semibold text-[var(--eco-ink)]">
                      {cloudError.reason === "missing_env" || cloudError.reason === "invalid_url"
                        ? isBn
                          ? "ক্লাউড কনফিগারেশন সমস্যা"
                          : "Cloud Scan Storage Configuration Issue"
                        : cloudError.reason === "db_permission_denied"
                          ? isBn
                            ? "ডেটাবেস অনুমতি প্রত্যাখ্যাত হয়েছে"
                            : "Database Permission Denied (RLS / Grants)"
                          : cloudError.reason === "db_schema_mismatch"
                            ? isBn
                              ? "ডেটাবেস স্কিমা অমিল"
                              : "Database Schema Mismatch"
                            : !isOnline
                              ? isBn
                                ? "অফলাইন: ক্লাউড আর্কাইভ লোড করা যাচ্ছে না"
                                : "Offline: Cloud Archive Temporarily Unavailable"
                              : isBn
                                ? "ক্লাউড স্ক্যান লোড করতে সমস্যা হয়েছে"
                                : "Unable to Reach Cloud Scan Storage"}
                    </h2>
                    <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[var(--eco-ink-muted)]">
                      {cloudError.message}
                    </p>
                    {cloudError.hint && (
                      <p className="mt-1 max-w-2xl text-[11px] font-medium text-[var(--eco-warn-text)]">
                        {cloudError.hint}
                      </p>
                    )}
                    <p className="mt-2 text-xs text-[var(--eco-ink-muted)]">
                      {isBn
                        ? "এআই স্ক্যানার এবং স্থানীয় ব্রাউজার সেশন সম্পূর্ণ স্বাভাবিকভাবে কাজ করছে।"
                        : "The AI Scanner and your Local Browser Cache remain fully operational."}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void loadCloudRecords({ forceRefresh: true })}
                    className="eco-btn inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3.5 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    {isBn ? "আবার চেষ্টা করুন" : "Retry"}
                  </button>
                  {localSavedSessions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveTab("local")}
                      className="eco-btn inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
                    >
                      <History className="h-3.5 w-3.5" aria-hidden="true" />
                      {isBn
                        ? `স্থানীয় স্ক্যান দেখুন (${localSavedSessions.length})`
                        : `View Local Cache (${localSavedSessions.length})`}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : cloudRecords.length === 0 ? (
            <div
              data-testid="saved-scans-cloud-empty"
              className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--eco-border-strong)] bg-[var(--eco-surface-alt)] px-6 py-12 text-center"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-emerald-text)]">
                <Archive className="h-6 w-6" aria-hidden="true" />
              </span>
              <h2 className="mt-4 text-base font-semibold text-[var(--eco-ink)]">
                {isBn
                  ? "ক্লাউডে এখনো কোনো স্ক্যান সংরক্ষিত হয়নি"
                  : "No Cloud Scans Saved Yet"}
              </h2>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[var(--eco-ink-muted)]">
                {isBn
                  ? "এআই স্ক্যানারে ছবি সংরক্ষণের সম্মতি চালু করে বর্জ্য স্ক্যান করলে আপনার মূল ছবি ও শনাক্তকৃত ফলাফল এখানে সংরক্ষিত হবে।"
                  : "Enable photo storage consent in the AI Scanner before scanning waste items to save your original photographs and multi-object detections privately here."}
              </p>
              <button
                type="button"
                onClick={onStartScan}
                className="eco-btn mt-5 inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
              >
                <ScanLine className="h-4 w-4" aria-hidden="true" />
                {isBn ? "স্ক্যানারে যান" : "Go to AI Scanner"}
              </button>
            </div>
          ) : filteredCloudRecords.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--eco-border-strong)] bg-[var(--eco-surface-alt)] px-6 py-10 text-center">
              <Search className="h-6 w-6 text-[var(--eco-emerald-text)]" aria-hidden="true" />
              <p className="mt-3 text-sm font-semibold text-[var(--eco-ink)]">
                {isBn
                  ? "আপনার অনুসন্ধান বা ফিল্টারের সাথে কোনো স্ক্যান মেলেনি"
                  : "No saved scans match your current filters"}
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setCategoryFilter("All");
                  setBatchFilter("All");
                }}
                className="eco-btn mt-3 inline-flex min-h-[34px] cursor-pointer items-center rounded-lg bg-[var(--eco-emerald)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
              >
                {isBn ? "ফিল্টার রিসেট করুন" : "Reset Filters"}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {signedUrlWarning && (
                <div
                  data-testid="saved-scans-signed-url-warning"
                  className="flex items-start gap-2 rounded-xl border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] px-4 py-3 text-xs text-[var(--eco-warn-text)]"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{signedUrlWarning}</span>
                </div>
              )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredCloudRecords.map((record) => {
                const batchSize = batchCounts.get(record.batchId) ?? 1;
                const isConfirming = confirmDeleteId === record.id;
                const isDeleting = deletingId === record.id;
                const isSelected = selectedRecord?.id === record.id;
                const hasAnnotated = Boolean(record.annotatedStoragePath);
                const activeVariant: "annotated" | "original" =
                  hasAnnotated && (cardPreviewVariant[record.id] ?? "annotated") === "annotated"
                    ? "annotated"
                    : "original";
                const activePreviewUrl =
                  activeVariant === "annotated"
                    ? record.annotatedSignedUrl
                    : record.signedUrl;
                const activeRefreshKey = `${record.id}:${activeVariant}`;
                const deleteError = deleteErrorById[record.id];
                const avgConfidence =
                  record.detections.length > 0
                    ? Math.round(
                        (record.detections.reduce((sum, d) => sum + d.confidence, 0) /
                          record.detections.length) *
                          100
                      )
                    : null;

                return (
                  <article
                    key={record.id}
                    data-testid={`cloud-scan-card-${record.id}`}
                    className={`flex flex-col justify-between overflow-hidden rounded-2xl border bg-[var(--eco-surface)] transition-colors ${
                      isSelected
                        ? "border-[var(--eco-emerald-text)] ring-2 ring-[var(--eco-emerald-text)]/25"
                        : "border-[var(--eco-border)] hover:border-[var(--eco-emerald-text)]/60"
                    }`}
                  >
                    {/* Preview Image via Private Signed URL */}
                    <div>
                      <div className="relative aspect-[16/10] w-full overflow-hidden border-b border-[var(--eco-border-subtle)] bg-[#0A1D15]">
                        {activePreviewUrl && isSafeSignedUrl(activePreviewUrl) ? (
                          <img
                            src={activePreviewUrl}
                            alt={
                              activeVariant === "annotated"
                                ? `${record.imageLabel} (AI Annotated)`
                                : record.imageLabel
                            }
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            onError={() => {
                              if (!attemptedRefreshIds[activeRefreshKey]) {
                                void handleRefreshSignedUrl(record, activeVariant);
                              }
                            }}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-4 text-center text-[#A6BEB0]">
                            <ScanLine className="h-6 w-6 opacity-75" aria-hidden="true" />
                            <span className="text-[11px]">
                              {activeVariant === "annotated"
                                ? isBn
                                  ? "এআই চিহ্নিত প্রিভিউ অনুপলব্ধ"
                                  : "AI annotated preview unavailable"
                                : isBn
                                  ? "ছবির প্রিভিউ অনুপলব্ধ"
                                  : "Signed image preview unavailable"}
                            </span>
                            <button
                              type="button"
                              disabled={Boolean(refreshingUrlIds[activeRefreshKey])}
                              onClick={() => void handleRefreshSignedUrl(record, activeVariant)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[#2D5242] bg-[#123125] px-2.5 py-1 text-[10px] font-semibold text-[#D3E2DA] hover:border-[#34D399]"
                            >
                              {refreshingUrlIds[activeRefreshKey] ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <RefreshCw className="h-3 w-3" />
                              )}
                              {isBn ? "লিংক রিফ্রেশ" : "Refresh URL"}
                            </button>
                          </div>
                        )}

                        <div className="absolute left-2.5 top-2.5 flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-[#040E0A]/80 px-2 py-0.5 font-mono text-[10px] font-semibold text-white backdrop-blur-xs">
                            <Layers className="h-3 w-3 text-[#34D399]" aria-hidden="true" />
                            {record.totalObjects}{" "}
                            {isBn
                              ? "টি বস্তু"
                              : record.totalObjects === 1
                                ? "object"
                                : "objects"}
                          </span>

                          {batchSize > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setBatchFilter((prev) =>
                                  prev === record.batchId ? "All" : record.batchId
                                )
                              }
                              title="Filter by this batch"
                              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[#34D399]/40 bg-[#072318]/85 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#6EE7B7] backdrop-blur-xs hover:bg-[#0B3524]"
                            >
                              {isBn
                                ? `ব্যাচ · ${batchSize} ছবি`
                                : `Batch · ${batchSize} photos`}
                            </button>
                          )}
                        </div>

                        {/* Interactive Original / Annotated switcher when dual images exist */}
                        {hasAnnotated && (
                          <div
                            role="group"
                            aria-label="Preview image version"
                            className="absolute bottom-2 right-2 inline-flex rounded-lg border border-white/15 bg-[#040E0A]/85 p-0.5 backdrop-blur-xs"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setCardPreviewVariant((prev) => ({
                                  ...prev,
                                  [record.id]: "annotated",
                                }))
                              }
                              className={`cursor-pointer rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
                                activeVariant === "annotated"
                                  ? "bg-[#10B981] text-white"
                                  : "text-[#B8CEC1] hover:text-white"
                              }`}
                            >
                              {isBn ? "এআই বক্স" : "Annotated"}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setCardPreviewVariant((prev) => ({
                                  ...prev,
                                  [record.id]: "original",
                                }))
                              }
                              className={`cursor-pointer rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
                                activeVariant === "original"
                                  ? "bg-[#10B981] text-white"
                                  : "text-[#B8CEC1] hover:text-white"
                              }`}
                            >
                              {isBn ? "মূল" : "Original"}
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Metadata & Categories */}
                      <div className="p-4">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="truncate text-sm font-semibold text-[var(--eco-ink)]">
                            {record.imageLabel}
                          </h3>
                          <span className="shrink-0 font-mono text-[10px] tabular-nums text-[var(--eco-ink-subtle)]">
                            {formatFileSize(record.fileSizeBytes)}
                          </span>
                        </div>

                        <p className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[var(--eco-ink-muted)]">
                          <span className="inline-flex items-center gap-1.5">
                            <Calendar className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>{formatDisplayDate(record.scannedAtIso, language)}</span>
                          </span>
                          {avgConfidence !== null && (
                            <span className="font-mono text-[10.5px] font-semibold tabular-nums text-[var(--eco-emerald-text)]">
                              {avgConfidence}% conf
                            </span>
                          )}
                        </p>

                        <p className="mt-1 font-mono text-[10.5px] text-[var(--eco-ink-subtle)]">
                          {hasAnnotated ? (
                            <span>
                              {isBn
                                ? `মূল + এআই কপি (${formatFileSize(record.annotatedFileSizeBytes)})`
                                : `Original + AI Annotated (${formatFileSize(record.annotatedFileSizeBytes)})`}
                            </span>
                          ) : (
                            <span>
                              {isBn
                                ? "কেবল মূল ছবি · ঐতিহাসিক স্ক্যান"
                                : "Original only · Historical scan"}
                            </span>
                          )}
                        </p>

                        {record.sceneSummary && (
                          <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[var(--eco-ink-muted)]">
                            {record.sceneSummary}
                          </p>
                        )}

                        {record.categories.length > 0 && (
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {record.categories.map((cat) => (
                              <span
                                key={cat}
                                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-2 py-0.5 text-[11px] font-medium text-[var(--eco-ink)]"
                              >
                                <span
                                  className="h-2 w-2 rounded-full"
                                  style={{ backgroundColor: MATERIAL_DATABASE[cat].color }}
                                  aria-hidden="true"
                                />
                                {isBn ? MATERIAL_DATABASE[cat].nameBn : MATERIAL_DATABASE[cat].name}
                                {record.categoryCounts[cat] > 0 && (
                                  <span className="font-mono text-[10px] tabular-nums text-[var(--eco-ink-muted)]">
                                    ×{record.categoryCounts[cat]}
                                  </span>
                                )}
                              </span>
                            ))}
                          </div>
                        )}

                        {deleteError && (
                          <p
                            data-testid={`cloud-delete-error-${record.id}`}
                            className="mt-2.5 flex items-start gap-1.5 rounded-lg border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-2.5 py-1.5 text-[11px] leading-snug text-[var(--eco-danger-text)]"
                          >
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>{deleteError}</span>
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Actions Footer */}
                    <div className="border-t border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)]/55 px-4 py-3">
                      {isConfirming ? (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-[var(--eco-danger-text)]">
                            {deleteError
                              ? isBn
                                ? "পুনরায় মুছবেন?"
                                : "Retry delete?"
                              : isBn
                                ? "স্থায়ীভাবে মুছবেন?"
                                : "Delete permanently?"}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => setConfirmDeleteId(null)}
                              className="eco-btn min-h-[30px] cursor-pointer rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2.5 text-[11px] font-medium text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                            >
                              {isBn ? "না" : "Cancel"}
                            </button>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => void handleConfirmDeleteCloud(record)}
                              data-testid={`confirm-delete-cloud-${record.id}`}
                              className="eco-btn inline-flex min-h-[30px] cursor-pointer items-center gap-1 rounded-md bg-[#DC2626] px-2.5 text-[11px] font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-55"
                            >
                              {isDeleting && (
                                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                              )}
                              {deleteError
                                ? isBn
                                  ? "পুনরায় চেষ্টা"
                                  : "Retry Cleanup"
                                : isBn
                                  ? "হ্যাঁ, মুছুন"
                                  : "Confirm"}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenInspectorModal(record)}
                              data-testid={`inspect-cloud-scan-${record.id}`}
                              className="eco-btn inline-flex min-h-[32px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3 py-1 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
                            >
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                              {isBn ? "ছবি ও ফলাফল" : "Inspect"}
                            </button>

                            <button
                              type="button"
                              onClick={() => handleOpenCloudInScanner(record)}
                              data-testid={`open-cloud-scanner-${record.id}`}
                              className="eco-btn inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2.5 py-1 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
                            >
                              <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                              {isBn ? "স্ক্যানারে খুলুন" : "Scanner"}
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(record.id)}
                            data-testid={`delete-cloud-scan-${record.id}`}
                            aria-label={`Delete ${record.imageLabel}`}
                            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-transparent text-[var(--eco-ink-muted)] hover:border-[var(--eco-danger-border)] hover:bg-[var(--eco-danger-bg)] hover:text-[var(--eco-danger-text)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: LOCAL BROWSER SESSION CACHE */}
      {activeTab === "local" && (
        <div className="mt-5">
          {filteredLocalSessions.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--eco-border-strong)] bg-[var(--eco-surface-alt)] px-6 py-12 text-center">
              <History className="h-7 w-7 text-[var(--eco-emerald-text)]" aria-hidden="true" />
              <p className="mt-3 text-sm font-semibold text-[var(--eco-ink)]">
                {isBn
                  ? "স্থানীয় ব্রাউজারে কোনো স্ক্যান সেশন নেই"
                  : "No local browser scan sessions found"}
              </p>
              <button
                type="button"
                onClick={onStartScan}
                className="eco-btn mt-4 inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
              >
                <ScanLine className="h-3.5 w-3.5" aria-hidden="true" />
                {isBn ? "নতুন স্ক্যান করুন" : "Start a New Scan"}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredLocalSessions.map((session) => {
                const counts = getSessionCategoryCounts(session);
                const activeCats = WASTE_CATEGORIES.filter((c) => counts[c] > 0);
                return (
                  <article
                    key={session.id}
                    className="flex flex-col justify-between rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-4"
                  >
                    <div>
                      <div className="flex items-start gap-3">
                        <div className="h-14 w-16 shrink-0 overflow-hidden rounded-lg border border-[var(--eco-border)] bg-[#0A1D15]">
                          {session.imageThumbnailDataUrl ? (
                            <img
                              src={session.imageThumbnailDataUrl}
                              alt={session.imageLabel}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-[#A6BEB0]">
                              <ScanLine className="h-4 w-4" aria-hidden="true" />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <h3 className="truncate text-sm font-semibold text-[var(--eco-ink)]">
                            {session.imageLabel}
                          </h3>
                          <p className="mt-0.5 text-[11px] text-[var(--eco-ink-muted)]">
                            {session.scannedAtLabel}
                          </p>
                          <p className="mt-1 font-mono text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                            {session.totalObjects}{" "}
                            {isBn
                              ? "টি বস্তু"
                              : session.totalObjects === 1
                                ? "object"
                                : "objects"}
                          </p>
                        </div>
                      </div>

                      {activeCats.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-1">
                          {activeCats.map((cat) => (
                            <span
                              key={cat}
                              className="inline-flex items-center gap-1 rounded border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--eco-ink)]"
                            >
                              <span
                                className="h-1.5 w-1.5 rounded-full"
                                style={{ backgroundColor: MATERIAL_DATABASE[cat].color }}
                                aria-hidden="true"
                              />
                              {isBn ? MATERIAL_DATABASE[cat].nameBn : MATERIAL_DATABASE[cat].name} ×{counts[cat]}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="mt-4 flex items-center justify-between gap-2 border-t border-[var(--eco-border-subtle)] pt-3">
                      <button
                        type="button"
                        onClick={() => onOpenSavedSession(session)}
                        className="eco-btn inline-flex min-h-[32px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3 py-1 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
                      >
                        <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                        {isBn ? "স্ক্যানারে খুলুন" : "Open in Scanner"}
                      </button>

                      <button
                        type="button"
                        onClick={() => onDeleteLocalSession(session.id)}
                        aria-label={`Remove local scan ${session.imageLabel}`}
                        className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--eco-ink-muted)] hover:bg-[var(--eco-danger-bg)] hover:text-[var(--eco-danger-text)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Detailed Dual-Image Cloud Scan Inspector Modal */}
      {selectedRecord && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={selectedRecord.imageLabel}
          data-testid="saved-scan-detail-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#040E0A]/75 p-4 backdrop-blur-xs"
          onClick={() => setSelectedRecord(null)}
        >
          <div
            className="max-h-[92vh] w-full max-w-5xl overflow-y-auto rounded-2xl border border-[var(--eco-border-strong)] bg-[var(--eco-surface)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Top Bar */}
            <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] px-5 py-3.5">
              <div className="min-w-0">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--eco-emerald-text)]">
                  {selectedRecord.annotatedStoragePath
                    ? isBn
                      ? "দ্বৈত চিত্র সংরক্ষণাগার রেকর্ড"
                      : "Dual-Image Scan Record"
                    : isBn
                      ? "ঐতিহাসিক স্ক্যান রেকর্ড"
                      : "Historical Scan Record"}
                </p>
                <h2 className="truncate text-base font-semibold text-[var(--eco-ink)]">
                  {selectedRecord.imageLabel}
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFeedbackModalRecord(selectedRecord)}
                  data-testid="saved-scan-report-feedback-btn"
                  className="eco-btn inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-1 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)]"
                >
                  <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                  {isBn ? "ত্রুটি রিপোর্ট করুন" : "Report AI Correction"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleOpenCloudInScanner(selectedRecord);
                    setSelectedRecord(null);
                  }}
                  className="eco-btn inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3 py-1 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
                >
                  <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  {isBn ? "স্ক্যানারে খুলুন" : "Open in Scanner"}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedRecord(null)}
                  aria-label="Close scan details"
                  className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-[var(--eco-border)] text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Modal Content */}
            <div className="space-y-5 p-5">
              {/* Dual Image Toolbar: View Mode Toggle + Independent Downloads */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3.5 py-2.5">
                {selectedRecord.annotatedStoragePath ? (
                  <div
                    role="tablist"
                    aria-label={isBn ? "ছবির সংস্করণ দেখুন" : "Inspect image versions"}
                    className="inline-flex flex-wrap rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] p-0.5"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={modalViewMode === "side_by_side"}
                      onClick={() => setModalViewMode("side_by_side")}
                      data-testid="modal-view-side-by-side"
                      className={`inline-flex min-h-[30px] cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                        modalViewMode === "side_by_side"
                          ? "bg-[var(--eco-emerald)] text-white"
                          : "text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                      }`}
                    >
                      <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
                      {isBn ? "পাশাপাশি" : "Side-by-Side"}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={modalViewMode === "annotated"}
                      onClick={() => setModalViewMode("annotated")}
                      data-testid="modal-view-annotated"
                      className={`inline-flex min-h-[30px] cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                        modalViewMode === "annotated"
                          ? "bg-[var(--eco-emerald)] text-white"
                          : "text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                      }`}
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      {isBn ? "এআই চিহ্নিত" : "AI Annotated"}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={modalViewMode === "original"}
                      onClick={() => setModalViewMode("original")}
                      data-testid="modal-view-original"
                      className={`inline-flex min-h-[30px] cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                        modalViewMode === "original"
                          ? "bg-[var(--eco-emerald)] text-white"
                          : "text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                      }`}
                    >
                      <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                      {isBn ? "মূল ছবি" : "Original"}
                    </button>
                  </div>
                ) : (
                  <p
                    data-testid="modal-legacy-fallback-notice"
                    className="flex items-center gap-1.5 text-xs text-[var(--eco-ink-muted)]"
                  >
                    <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                    <span>
                      {isBn
                        ? "এই ঐতিহাসিক স্ক্যানের এআই চিহ্নিত কপি নেই — মূল ছবি দেখানো হচ্ছে।"
                        : "Annotated copy unavailable for this historical scan — showing untouched original photograph."}
                    </span>
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={
                      !selectedRecord.signedUrl ||
                      downloadingKey === `${selectedRecord.id}:original`
                    }
                    onClick={() => void handleDownloadSignedImage(selectedRecord, "original")}
                    data-testid="download-original-scan-btn"
                    className="eco-btn inline-flex min-h-[32px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3 py-1 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {downloadingKey === `${selectedRecord.id}:original` ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {isBn ? "মূল ছবি ডাউনলোড" : "Download Original"}
                  </button>

                  {selectedRecord.annotatedStoragePath && (
                    <button
                      type="button"
                      disabled={
                        !selectedRecord.annotatedSignedUrl ||
                        downloadingKey === `${selectedRecord.id}:annotated`
                      }
                      onClick={() => void handleDownloadSignedImage(selectedRecord, "annotated")}
                      data-testid="download-annotated-scan-btn"
                      className="eco-btn inline-flex min-h-[32px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3 py-1 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {downloadingKey === `${selectedRecord.id}:annotated` ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {isBn ? "এআই চিহ্নিত ডাউনলোড" : "Download Annotated"}
                    </button>
                  )}
                </div>
              </div>

              {/* Dual Image Viewport */}
              <div
                className={`grid grid-cols-1 gap-4 ${
                  selectedRecord.annotatedStoragePath && modalViewMode === "side_by_side"
                    ? "md:grid-cols-2"
                    : ""
                }`}
              >
                {(modalViewMode === "side_by_side" || modalViewMode === "original" || !selectedRecord.annotatedStoragePath) && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[var(--eco-ink)]">
                        {isBn ? "মূল আপলোড করা ছবি (অপরিবর্তিত)" : "Untouched Original Photograph"}
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-[var(--eco-ink-muted)]">
                        {formatFileSize(selectedRecord.fileSizeBytes)} · {selectedRecord.mimeType}
                      </span>
                    </div>
                    <div className="overflow-hidden rounded-xl border border-[var(--eco-border)] bg-[#0A1D15]">
                      {selectedRecord.signedUrl && isSafeSignedUrl(selectedRecord.signedUrl) ? (
                        <img
                          src={selectedRecord.signedUrl}
                          alt={`${selectedRecord.imageLabel} — Original`}
                          referrerPolicy="no-referrer"
                          onError={() => {
                            const key = `${selectedRecord.id}:original`;
                            if (!attemptedRefreshIds[key]) {
                              void handleRefreshSignedUrl(selectedRecord, "original");
                            }
                          }}
                          className="max-h-[340px] w-full object-contain"
                        />
                      ) : (
                        <div className="flex h-52 flex-col items-center justify-center gap-2 text-xs text-[#A6BEB0]">
                          <ScanLine className="h-6 w-6 opacity-75" aria-hidden="true" />
                          <span>{isBn ? "মূল প্রিভিউ লোড হয়নি" : "Original signed preview unavailable"}</span>
                          <button
                            type="button"
                            disabled={Boolean(refreshingUrlIds[`${selectedRecord.id}:original`])}
                            onClick={() => void handleRefreshSignedUrl(selectedRecord, "original")}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[#2D5242] bg-[#123125] px-2.5 py-1 text-[11px] font-semibold text-[#D3E2DA] hover:border-[#34D399]"
                          >
                            {refreshingUrlIds[`${selectedRecord.id}:original`] ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <RefreshCw className="h-3 w-3" />
                            )}
                            {isBn ? "লিংক রিফ্রেশ" : "Refresh URL"}
                          </button>
                        </div>
                      )}
                    </div>
                    {selectedRecord.signedUrl && isSafeSignedUrl(selectedRecord.signedUrl) && (
                      <a
                        href={selectedRecord.signedUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--eco-emerald-text)] hover:underline"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        {isBn ? "নতুন ট্যাবে মূল ছবি খুলুন" : "Open temporary original image"}
                      </a>
                    )}
                  </div>
                )}

                {selectedRecord.annotatedStoragePath &&
                  (modalViewMode === "side_by_side" || modalViewMode === "annotated") && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[var(--eco-emerald-text)]">
                          {isBn ? "এআই বক্স ও আত্মবিশ্বাস চিহ্নিত কপি" : "AI Annotated Copy (Boxes & Confidence)"}
                        </span>
                        <span className="font-mono text-[11px] tabular-nums text-[var(--eco-ink-muted)]">
                          {formatFileSize(selectedRecord.annotatedFileSizeBytes)} ·{" "}
                          {selectedRecord.annotatedMimeType || "image/webp"}
                        </span>
                      </div>
                      <div className="overflow-hidden rounded-xl border border-[var(--eco-emerald-text)]/40 bg-[#0A1D15]">
                        {selectedRecord.annotatedSignedUrl &&
                        isSafeSignedUrl(selectedRecord.annotatedSignedUrl) ? (
                          <img
                            src={selectedRecord.annotatedSignedUrl}
                            alt={`${selectedRecord.imageLabel} — AI Annotated`}
                            referrerPolicy="no-referrer"
                            onError={() => {
                              const key = `${selectedRecord.id}:annotated`;
                              if (!attemptedRefreshIds[key]) {
                                void handleRefreshSignedUrl(selectedRecord, "annotated");
                              }
                            }}
                            className="max-h-[340px] w-full object-contain"
                          />
                        ) : (
                          <div className="flex h-52 flex-col items-center justify-center gap-2 text-xs text-[#A6BEB0]">
                            <Sparkles className="h-6 w-6 opacity-75" aria-hidden="true" />
                            <span>
                              {isBn
                                ? "এআই চিহ্নিত প্রিভিউ লোড হয়নি"
                                : "Annotated signed preview unavailable"}
                            </span>
                            <button
                              type="button"
                              disabled={Boolean(refreshingUrlIds[`${selectedRecord.id}:annotated`])}
                              onClick={() =>
                                void handleRefreshSignedUrl(selectedRecord, "annotated")
                              }
                              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[#2D5242] bg-[#123125] px-2.5 py-1 text-[11px] font-semibold text-[#D3E2DA] hover:border-[#34D399]"
                            >
                              {refreshingUrlIds[`${selectedRecord.id}:annotated`] ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <RefreshCw className="h-3 w-3" />
                              )}
                              {isBn ? "লিংক রিফ্রেশ" : "Refresh URL"}
                            </button>
                          </div>
                        )}
                      </div>
                      {selectedRecord.annotatedSignedUrl &&
                        isSafeSignedUrl(selectedRecord.annotatedSignedUrl) && (
                          <a
                            href={selectedRecord.annotatedSignedUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--eco-emerald-text)] hover:underline"
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            {isBn
                              ? "নতুন ট্যাবে এআই চিহ্নিত কপি খুলুন"
                              : "Open temporary annotated image"}
                          </a>
                        )}
                    </div>
                  )}
              </div>

              {/* Metadata + Detections Breakdown */}
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <div className="space-y-3 lg:col-span-4">
                  <dl className="space-y-2 rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-3.5 text-xs">
                    <div className="flex justify-between gap-2">
                      <dt className="text-[var(--eco-ink-muted)]">
                        {isBn ? "তারিখ:" : "Scanned:"}
                      </dt>
                      <dd className="font-medium text-[var(--eco-ink)]">
                        {formatDisplayDate(selectedRecord.scannedAtIso, language)}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-[var(--eco-ink-muted)]">
                        {isBn ? "স্ক্যান মোড:" : "Mode:"}
                      </dt>
                      <dd className="font-mono text-[11px] uppercase text-[var(--eco-ink)]">
                        {selectedRecord.scannerMode === "batch" ? "Batch" : "Single"}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-[var(--eco-ink-muted)]">
                        {isBn ? "ব্যাচ আইডি:" : "Batch ID:"}
                      </dt>
                      <dd className="truncate font-mono text-[11px] text-[var(--eco-ink)]">
                        {selectedRecord.batchId || "—"}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-[var(--eco-ink-muted)]">
                        {isBn ? "মূল ফাইল:" : "Original:"}
                      </dt>
                      <dd className="font-mono text-[11px] tabular-nums text-[var(--eco-ink)]">
                        {formatFileSize(selectedRecord.fileSizeBytes)} · {selectedRecord.mimeType}
                      </dd>
                    </div>
                    {selectedRecord.annotatedStoragePath && (
                      <div className="flex justify-between gap-2">
                        <dt className="text-[var(--eco-ink-muted)]">
                          {isBn ? "এআই চিহ্নিত:" : "Annotated:"}
                        </dt>
                        <dd className="font-mono text-[11px] tabular-nums text-[var(--eco-emerald-text)]">
                          {formatFileSize(selectedRecord.annotatedFileSizeBytes)} ·{" "}
                          {selectedRecord.annotatedMimeType || "image/webp"}
                        </dd>
                      </div>
                    )}
                  </dl>
                </div>

                <div className="space-y-3 lg:col-span-8">
                  {selectedRecord.sceneSummary && (
                    <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-sage)]/45 p-3.5">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--eco-emerald-text)]">
                        {isBn ? "দৃশ্যের সারসংক্ষেপ" : "Scene Summary"}
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--eco-ink)]">
                        {selectedRecord.sceneSummary}
                      </p>
                    </div>
                  )}

                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--eco-ink-muted)]">
                      {isBn
                        ? `শনাক্তকৃত বস্তু (${selectedRecord.detections.length})`
                        : `Identified Objects (${selectedRecord.detections.length})`}
                    </h3>
                  </div>

                  <div className="space-y-2.5">
                    {selectedRecord.detections.map((obj) => {
                      const catMeta = MATERIAL_DATABASE[obj.category];
                      return (
                        <div
                          key={obj.objectId}
                          className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-3.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span
                                className="h-2.5 w-2.5 rounded-full"
                                style={{ backgroundColor: catMeta.color }}
                                aria-hidden="true"
                              />
                              <span className="text-sm font-semibold text-[var(--eco-ink)]">
                                {obj.refinedTitle || obj.displayLabel}
                              </span>
                              <span className="rounded bg-[var(--eco-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--eco-ink-muted)]">
                                {isBn ? catMeta.nameBn : catMeta.name}
                              </span>
                            </div>
                            <span className="font-mono text-xs font-semibold tabular-nums text-[var(--eco-emerald-text)]">
                              {Math.round(obj.confidence * 100)}%
                            </span>
                          </div>

                          <p className="mt-1.5 text-xs text-[var(--eco-ink-muted)]">
                            <strong className="text-[var(--eco-ink)]">
                              {isBn ? "উপাদান:" : "Material:"}
                            </strong>{" "}
                            {obj.materialType} · {obj.wasteClassification}
                          </p>

                          {obj.disposalInstructions && (
                            <p className="mt-1.5 flex items-start gap-1.5 text-xs leading-relaxed text-[var(--eco-ink)]">
                              <CheckCircle2
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--eco-emerald-text)]"
                                aria-hidden="true"
                              />
                              <span>{obj.disposalInstructions}</span>
                            </p>
                          )}

                          {obj.hazardousWarning && (
                            <p className="mt-1.5 flex items-start gap-1.5 rounded-lg border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] px-2.5 py-1.5 text-[11px] text-[var(--eco-warn-text)]">
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>{obj.hazardousWarning}</span>
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* AI Correction Modal directly for any Saved Cloud Scan */}
      <PredictionFeedbackForm
        open={Boolean(feedbackModalRecord)}
        session={feedbackModalRecord ? cloudRecordToYoloSession(feedbackModalRecord) : null}
        sessionFeedback={[]}
        cloudScanRecordId={feedbackModalRecord?.id ?? null}
        originalImageUrl={feedbackModalRecord?.signedUrl ?? null}
        onClose={() => setFeedbackModalRecord(null)}
        onSubmitFeedback={() => {
          onNotify?.({
            type: "success",
            title: "AI correction submitted",
            message: "Correction submitted for administrator review.",
          });
        }}
      />
    </section>
  );
});
