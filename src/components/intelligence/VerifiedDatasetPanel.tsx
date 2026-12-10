import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileArchive,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import type { AiTrainingExampleRecord } from "../../types/intelligence";
import {
  EVO_YOLO_CLASS_CATALOG,
  buildUltralyticsYoloExportBundle,
  summarizeVerifiedDataset,
} from "../../utils/intelligenceValidation";
import { buildDownloadableYoloZip } from "../../services/evoIntelligence";

interface VerifiedDatasetPanelProps {
  examples: AiTrainingExampleRecord[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}

function triggerBinaryDownload(bytes: Uint8Array, filename: string, mimeType: string): void {
  const blob = new Blob([bytes as unknown as BlobPart], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const VerifiedDatasetPanel: React.FC<VerifiedDatasetPanelProps> = ({
  examples,
  loading,
  error,
  onRefresh,
}) => {
  const [exportVersionTag, setExportVersionTag] = useState<string>("");
  const [exportingMode, setExportingMode] = useState<"labels" | "full" | null>(null);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const summary = useMemo(() => summarizeVerifiedDataset(examples), [examples]);
  const bundle = useMemo(
    () =>
      buildUltralyticsYoloExportBundle(
        examples,
        exportVersionTag.trim() || summary.latestDatasetVersion || "evo-verified-v1"
      ),
    [examples, exportVersionTag, summary.latestDatasetVersion]
  );

  const maxClassCount = useMemo(
    () => Math.max(1, ...Object.values(summary.categoryCounts)),
    [summary.categoryCounts]
  );

  const handleExportZip = async (includeOriginalImages: boolean) => {
    setExportingMode(includeOriginalImages ? "full" : "labels");
    setExportError(null);
    setExportStatus(null);
    try {
      const res = await buildDownloadableYoloZip(bundle, { includeOriginalImages });
      if (!res.ok || !res.data) {
        setExportError(res.message || "Failed to build Ultralytics YOLO export archive.");
        return;
      }
      triggerBinaryDownload(res.data.zipBytes, res.data.filename, "application/zip");
      setExportStatus(
        includeOriginalImages
          ? `Exported ${res.data.filename} (${bundle.exportedExampleCount} label files, ${res.data.downloadedImages} original images downloaded via temporary signed URLs${
              res.data.failedImages > 0 ? `, ${res.data.failedImages} failed` : ""
            }).`
          : `Exported ${res.data.filename} (${bundle.exportedExampleCount} YOLO label files, data.yaml, class_mapping.json, train.txt, val.txt, and original image manifest).`
      );
    } finally {
      setExportingMode(null);
    }
  };

  return (
    <div className="space-y-5" data-testid="intelligence-verified-dataset-panel">
      {/* Dataset KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "Verified Images", value: summary.uniqueScanRecords },
          { label: "Train Split", value: summary.splitCounts.train },
          { label: "Validation Split", value: summary.splitCounts.val },
          { label: "Locked Test Split", value: summary.splitCounts.test },
          { label: "Total Object Boxes", value: summary.totalAnnotations },
          { label: "Awaiting Labels", value: summary.awaitingAnnotationCount },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3.5 py-3"
          >
            <p className="text-[11px] font-medium text-[var(--eco-ink-muted)]">{kpi.label}</p>
            <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[var(--eco-ink)]">
              {kpi.value}
            </p>
          </div>
        ))}
      </div>

      {/* Integrity & Leakage Guard Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-1.5">
            <Database className="h-4 w-4 text-[var(--eco-emerald-text)]" aria-hidden="true" />
            <span className="text-[var(--eco-ink-muted)]">Latest Version:</span>
            <strong className="font-mono text-[var(--eco-ink)]">
              {summary.latestDatasetVersion || "—"}
            </strong>
          </div>
          <div className="text-[var(--eco-ink-muted)]">
            Last Updated:{" "}
            <strong className="font-mono text-[var(--eco-ink)]">
              {summary.latestUpdatedAt
                ? new Date(summary.latestUpdatedAt).toLocaleString()
                : "No examples yet"}
            </strong>
          </div>
          <div className="text-[var(--eco-ink-muted)]">
            Duplicates Deduplicated:{" "}
            <strong className="font-mono tabular-nums text-[var(--eco-ink)]">
              {summary.duplicateScanRecordIds.length}
            </strong>
          </div>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          className="inline-flex min-h-[30px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-1 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          Refresh Dataset
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-4 py-3 text-xs text-[var(--eco-danger-text)]"
        >
          {error}
        </div>
      )}

      {summary.splitLeakageDetected && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-4 py-3 text-xs text-[var(--eco-danger-text)]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Cross-split leakage detected across {summary.leakedScanRecordIds.length} scan record(s).
            The Ultralytics exporter automatically deduplicates by <code>scan_record_id</code> and
            excludes <code>test</code> split rows so duplicate images never leak across train/val.
          </span>
        </div>
      )}

      {/* Class Distribution & Export Section */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Per-Class Distribution */}
        <div className="space-y-3 rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5 lg:col-span-6">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[var(--eco-ink)]">
              Verified Class Distribution (Active 9-Class YOLO Schema)
            </h3>
            {summary.imbalanceRatio !== null && (
              <span className="font-mono text-[11px] tabular-nums text-[var(--eco-ink-muted)]">
                Imbalance ratio: {summary.imbalanceRatio}:1
              </span>
            )}
          </div>

          <div className="space-y-2.5">
            {EVO_YOLO_CLASS_CATALOG.map((cls) => {
              const count = summary.categoryCounts[cls.class_name] ?? 0;
              const widthPct = Math.round((count / maxClassCount) * 100);
              const isLow = summary.underrepresentedClasses.includes(cls.class_name);
              return (
                <div key={cls.class_id} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[var(--eco-ink)]">
                      <span className="mr-1.5 font-mono text-[11px] text-[var(--eco-ink-muted)]">
                        [{cls.class_id}]
                      </span>
                      {cls.class_name}
                      {isLow && (
                        <span className="ml-2 font-mono text-[10px] text-[#D97706]">
                          underrepresented
                        </span>
                      )}
                    </span>
                    <span className="font-mono text-xs font-semibold tabular-nums text-[var(--eco-ink)]">
                      {count}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--eco-surface-alt)]">
                    <div
                      className="h-full rounded-full bg-[var(--eco-emerald)] transition-all"
                      style={{ width: `${count > 0 ? Math.max(4, widthPct) : 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Ultralytics YOLO Dataset Exporter */}
        <div className="space-y-4 rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5 lg:col-span-6">
          <div>
            <h3 className="text-sm font-semibold text-[var(--eco-ink)]">
              Ultralytics YOLO Dataset Export
            </h3>
            <p className="mt-1 text-xs text-[var(--eco-ink-muted)]">
              Exports <code>data.yaml</code>, <code>labels/train/*.txt</code>,{" "}
              <code>labels/val/*.txt</code>, class mapping, manifests, and untouched original images
              from <code>EVO-Scans/storage_path</code> (never annotated previews). Locked{" "}
              <code>test</code> split samples are excluded automatically.
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--eco-ink)]">
              Export Dataset Version Tag
            </label>
            <input
              type="text"
              value={exportVersionTag}
              onChange={(e) => setExportVersionTag(e.target.value)}
              placeholder={summary.latestDatasetVersion || "evo-verified-v1"}
              className="mt-1 w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-1.5 font-mono text-xs text-[var(--eco-ink)]"
            />
          </div>

          <div className="grid grid-cols-3 gap-2 rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-3 text-center text-xs">
            <div>
              <p className="text-[10px] text-[var(--eco-ink-muted)]">Exportable</p>
              <p className="font-mono text-sm font-bold tabular-nums text-[var(--eco-ink)]">
                {bundle.exportedExampleCount}
              </p>
            </div>
            <div>
              <p className="text-[10px] text-[var(--eco-ink-muted)]">Train / Val</p>
              <p className="font-mono text-sm font-bold tabular-nums text-[var(--eco-emerald-text)]">
                {bundle.trainCount} / {bundle.valCount}
              </p>
            </div>
            <div>
              <p className="text-[10px] text-[var(--eco-ink-muted)]">Skipped</p>
              <p className="font-mono text-sm font-bold tabular-nums text-[var(--eco-ink-muted)]">
                {bundle.skippedDuplicateCount +
                  bundle.skippedTestSplitCount +
                  bundle.skippedInvalidCount}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={exportingMode !== null || bundle.exportedExampleCount === 0}
              onClick={() => void handleExportZip(false)}
              className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3.5 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] disabled:opacity-50"
            >
              {exportingMode === "labels" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Export Labels + data.yaml (.zip)
            </button>

            <button
              type="button"
              disabled={exportingMode !== null || bundle.exportedExampleCount === 0}
              onClick={() => void handleExportZip(true)}
              className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] disabled:opacity-50"
            >
              {exportingMode === "full" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <FileArchive className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Export Full Bundle with Original Images (.zip)
            </button>
          </div>

          {exportStatus && (
            <div className="flex items-start gap-2 rounded-lg border border-[var(--eco-emerald-text)]/35 bg-[var(--eco-sage)] px-3 py-2 text-xs text-[var(--eco-ink)]">
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--eco-emerald-text)]"
                aria-hidden="true"
              />
              <span>{exportStatus}</span>
            </div>
          )}

          {exportError && (
            <div className="rounded-lg border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-3 py-2 text-xs text-[var(--eco-danger-text)]">
              {exportError}
            </div>
          )}

          {/* data.yaml preview */}
          <div>
            <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--eco-ink-muted)]">
              <span>Generated data.yaml preview</span>
              <span className="inline-flex items-center gap-1 text-[var(--eco-emerald-text)]">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Original images only
              </span>
            </div>
            <pre className="mt-1.5 max-h-44 overflow-auto rounded-lg border border-[var(--eco-border-subtle)] bg-[#0A1D15] p-3 font-mono text-[11px] leading-relaxed text-[#D3E2DA]">
              {bundle.dataYaml}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
