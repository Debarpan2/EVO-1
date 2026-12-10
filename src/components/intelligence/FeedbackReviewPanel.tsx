import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  Filter,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import type {
  AdminFeedbackQueueItem,
  AdminReviewDecision,
  FeedbackReviewStatus,
  TrainingDatasetSplit,
  YoloTrainingAnnotation,
} from "../../types/intelligence";
import {
  EVO_YOLO_CLASS_CATALOG,
  buildInitialAdminAnnotations,
  getEvoYoloClassById,
  isEligibleForYoloTrainingExample,
} from "../../utils/intelligenceValidation";
import { submitAdminFeedbackReviewRpc } from "../../services/evoIntelligence";
import { BoundingBoxEditorCanvas } from "../BoundingBoxEditorCanvas";

interface FeedbackReviewPanelProps {
  items: AdminFeedbackQueueItem[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onReviewCompleted: (message: string) => void;
}

const STATUS_FILTERS: Array<{ value: FeedbackReviewStatus | "all"; label: string }> = [
  { value: "all", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "needs_review", label: "Needs Review" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "withdrawn", label: "Withdrawn" },
];

export const FeedbackReviewPanel: React.FC<FeedbackReviewPanelProps> = ({
  items,
  loading,
  error,
  onRefresh,
  onReviewCompleted,
}) => {
  const [statusFilter, setStatusFilter] = useState<FeedbackReviewStatus | "all">("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Admin full-image annotation editor state
  const [annotations, setAnnotations] = useState<YoloTrainingAnnotation[]>([]);
  const [selectedBoxIdx, setSelectedBoxIdx] = useState<number | null>(null);
  const [datasetSplit, setDatasetSplit] = useState<Exclude<TrainingDatasetSplit, "test">>("train");
  const [datasetVersion, setDatasetVersion] = useState<string>("evo-verified-v1");
  const [reviewerNote, setReviewerNote] = useState<string>("");
  const [naturalDims, setNaturalDims] = useState<{ width: number; height: number } | null>(null);

  const [submittingDecision, setSubmittingDecision] = useState<AdminReviewDecision | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const kpis = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    let needsReview = 0;
    let consentedYolo = 0;
    for (const row of items) {
      const st = row.feedback.status;
      if (st === "pending") pending += 1;
      else if (st === "approved") approved += 1;
      else if (st === "rejected") rejected += 1;
      else if (st === "needs_review") needsReview += 1;
      if (
        row.feedback.training_consent &&
        row.feedback.source_component === "yolo_detector" &&
        st !== "withdrawn"
      ) {
        consentedYolo += 1;
      }
    }
    return {
      total: items.length,
      pending,
      approved,
      rejected,
      needsReview,
      consentedYolo,
    };
  }, [items]);

  const filteredItems = useMemo(() => {
    if (statusFilter === "all") return items;
    return items.filter((item) => item.feedback.status === statusFilter);
  }, [items, statusFilter]);

  const selectedItem = useMemo(() => {
    if (filteredItems.length === 0) return null;
    return filteredItems.find((i) => i.feedback.id === selectedId) ?? filteredItems[0];
  }, [filteredItems, selectedId]);

  // Initialize full-image annotations whenever selected feedback changes
  useEffect(() => {
    if (!selectedItem) {
      setAnnotations([]);
      setSelectedBoxIdx(null);
      setReviewerNote("");
      setNaturalDims(null);
      return;
    }
    const initialAnns = selectedItem.scan
      ? buildInitialAdminAnnotations({
          scanDetections: selectedItem.scan.detections,
          feedback: {
            feedback_type: selectedItem.feedback.feedback_type,
            detection_index: selectedItem.feedback.detection_index,
            suggested_category: selectedItem.feedback.suggested_category,
            suggested_bbox: selectedItem.feedback.suggested_bbox,
          },
        })
      : [];
    setAnnotations(initialAnns);
    setSelectedBoxIdx(initialAnns.length > 0 ? 0 : null);
    setDatasetSplit("train");
    setReviewerNote(selectedItem.feedback.reviewer_note || "");
    setNaturalDims(
      selectedItem.scan && selectedItem.scan.image_width > 0 && selectedItem.scan.image_height > 0
        ? { width: selectedItem.scan.image_width, height: selectedItem.scan.image_height }
        : null
    );
    setActionError(null);
    setActionSuccess(null);
  }, [selectedItem]);

  const willCreateTrainingExample = selectedItem
    ? isEligibleForYoloTrainingExample({
        decision: "approved",
        trainingConsent: selectedItem.feedback.training_consent,
        sourceComponent: selectedItem.feedback.source_component,
      })
    : false;

  const handleReviewAction = async (decision: AdminReviewDecision) => {
    if (!selectedItem) return;
    setSubmittingDecision(decision);
    setActionError(null);
    setActionSuccess(null);

    const imageWidth = naturalDims?.width || selectedItem.scan?.image_width || null;
    const imageHeight = naturalDims?.height || selectedItem.scan?.image_height || null;

    const res = await submitAdminFeedbackReviewRpc({
      feedbackId: selectedItem.feedback.id,
      decision,
      reviewerNote,
      trainingConsent: selectedItem.feedback.training_consent,
      sourceComponent: selectedItem.feedback.source_component,
      annotations,
      datasetSplit,
      datasetVersion,
      imageWidth,
      imageHeight,
    });

    setSubmittingDecision(null);

    if (!res.ok) {
      setActionError(res.message || "Admin review RPC failed.");
      return;
    }

    const msg =
      decision === "approved"
        ? res.data?.createsTrainingExample
          ? `Approved via admin_review_scan_feedback() and queued ${annotations.length} verified image-level annotation(s) into ai_training_examples (${datasetSplit}).`
          : "Approved via admin_review_scan_feedback(). Recorded as reviewed feedback without entering ai_training_examples."
        : decision === "rejected"
          ? "Feedback marked as rejected via admin_review_scan_feedback()."
          : "Feedback flagged for further review via admin_review_scan_feedback().";

    setActionSuccess(msg);
    onReviewCompleted(msg);
  };

  const selectedAnnotation =
    selectedBoxIdx !== null ? annotations[selectedBoxIdx] ?? null : null;

  return (
    <div className="space-y-5" data-testid="intelligence-feedback-review-panel">
      {/* KPI Overview Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "Total Submissions", value: kpis.total, accent: "text-[var(--eco-ink)]" },
          { label: "Pending Review", value: kpis.pending, accent: "text-[#D97706]" },
          { label: "Needs Review", value: kpis.needsReview, accent: "text-[#2563EB]" },
          { label: "Approved", value: kpis.approved, accent: "text-[var(--eco-emerald-text)]" },
          { label: "Rejected", value: kpis.rejected, accent: "text-[var(--eco-danger-text)]" },
          {
            label: "Consented YOLO",
            value: kpis.consentedYolo,
            accent: "text-[var(--eco-emerald-text)]",
          },
        ].map((metric) => (
          <div
            key={metric.label}
            className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3.5 py-3"
          >
            <p className="text-[11px] font-medium text-[var(--eco-ink-muted)]">{metric.label}</p>
            <p className={`mt-1 font-mono text-xl font-bold tabular-nums ${metric.accent}`}>
              {metric.value}
            </p>
          </div>
        ))}
      </div>

      {/* Filter & Refresh Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Filter className="mr-1 h-3.5 w-3.5 text-[var(--eco-ink-muted)]" aria-hidden="true" />
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setStatusFilter(f.value)}
              className={`min-h-[30px] cursor-pointer rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                statusFilter === f.value
                  ? "bg-[var(--eco-emerald)] text-white"
                  : "text-[var(--eco-ink-muted)] hover:bg-[var(--eco-surface-alt)] hover:text-[var(--eco-ink)]"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          className="inline-flex min-h-[30px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-1 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          Refresh Queue
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-4 py-3 text-xs text-[var(--eco-danger-text)]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Split Master-Detail Workbench */}
      {loading && items.length === 0 ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] py-16 text-xs text-[var(--eco-ink-muted)]">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Loading user AI correction submissions and temporary signed previews…
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--eco-border-strong)] bg-[var(--eco-surface-alt)] px-6 py-14 text-center">
          <Eye className="mx-auto h-7 w-7 text-[var(--eco-ink-muted)]" aria-hidden="true" />
          <p className="mt-2.5 text-sm font-semibold text-[var(--eco-ink)]">
            No feedback submissions match this filter
          </p>
          <p className="mt-1 text-xs text-[var(--eco-ink-muted)]">
            User corrections submitted from EVO Scanner or Saved Scans will appear here for
            administrator verification.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left Queue List */}
          <div className="space-y-2 lg:col-span-4">
            <div className="max-h-[760px] space-y-2 overflow-y-auto pr-1">
              {filteredItems.map((item) => {
                const isSelected = selectedItem?.feedback.id === item.feedback.id;
                const fb = item.feedback;
                return (
                  <button
                    key={fb.id}
                    type="button"
                    onClick={() => setSelectedId(fb.id)}
                    className={`w-full cursor-pointer rounded-xl border p-3 text-left transition-colors ${
                      isSelected
                        ? "border-[var(--eco-emerald-text)] bg-[var(--eco-sage)]/45"
                        : "border-[var(--eco-border)] bg-[var(--eco-surface)] hover:border-[var(--eco-border-strong)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--eco-ink)]">
                        {fb.feedback_type.replace(/_/g, " ")}
                      </span>
                      <span className="font-mono text-[10px] font-semibold uppercase text-[var(--eco-emerald-text)]">
                        {fb.status}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-[11px] text-[var(--eco-ink-muted)]">
                      {fb.predicted_category || "Scene"} →{" "}
                      {fb.suggested_category || fb.feedback_type}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1 font-mono text-[10px] text-[var(--eco-ink-subtle)]">
                      <span>{fb.source_component}</span>
                      <span>
                        {fb.training_consent ? "Consent: YES" : "Consent: NO"} ·{" "}
                        {new Date(fb.created_at).toLocaleDateString()}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Review & Full-Image Annotation Editor */}
          {selectedItem && (
            <div className="space-y-4 rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5 lg:col-span-8">
              {/* Top Metadata Summary */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--eco-border-subtle)] pb-3.5">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--eco-emerald-text)]">
                    Feedback ID: {selectedItem.feedback.id.slice(0, 12)}… · Scan:{" "}
                    {selectedItem.feedback.scan_record_id.slice(0, 12)}…
                  </p>
                  <h3 className="mt-0.5 text-base font-semibold text-[var(--eco-ink)]">
                    {selectedItem.scan?.original_file_name || "Scan Record"} —{" "}
                    {selectedItem.feedback.feedback_type.replace(/_/g, " ")}
                  </h3>
                </div>
                <div className="text-right font-mono text-[11px] text-[var(--eco-ink-muted)]">
                  <div>
                    Source:{" "}
                    <strong className="text-[var(--eco-ink)]">
                      {selectedItem.feedback.source_component}
                    </strong>
                  </div>
                  <div>Model: {selectedItem.feedback.model_version || "unknown"}</div>
                </div>
              </div>

              {/* Prediction vs User Suggestion Details */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-3 text-xs">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--eco-ink-muted)]">
                    Original AI Prediction
                  </p>
                  <dl className="mt-1.5 space-y-1">
                    <div className="flex justify-between gap-2">
                      <dt className="text-[var(--eco-ink-muted)]">Detection Index:</dt>
                      <dd className="font-mono text-[var(--eco-ink)]">
                        {selectedItem.feedback.detection_index ?? "Scene-level"}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-[var(--eco-ink-muted)]">Category:</dt>
                      <dd className="font-semibold text-[var(--eco-ink)]">
                        {selectedItem.feedback.predicted_category || "—"}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-[var(--eco-ink-muted)]">Confidence:</dt>
                      <dd className="font-mono tabular-nums text-[var(--eco-ink)]">
                        {selectedItem.feedback.predicted_confidence !== null
                          ? `${(selectedItem.feedback.predicted_confidence * 100).toFixed(1)}% (${selectedItem.feedback.predicted_confidence.toFixed(3)})`
                          : "—"}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] p-3 text-xs">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--eco-emerald-text)]">
                    User Correction & Consent
                  </p>
                  <dl className="mt-1.5 space-y-1">
                    <div className="flex justify-between gap-2">
                      <dt className="text-[var(--eco-ink-muted)]">Suggested Category:</dt>
                      <dd className="font-semibold text-[var(--eco-emerald-text)]">
                        {selectedItem.feedback.suggested_category || "—"}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-[var(--eco-ink-muted)]">Training Consent:</dt>
                      <dd
                        className={`font-mono font-semibold ${
                          selectedItem.feedback.training_consent
                            ? "text-[var(--eco-emerald-text)]"
                            : "text-[var(--eco-danger-text)]"
                        }`}
                      >
                        {selectedItem.feedback.training_consent
                          ? `GRANTED (${selectedItem.feedback.training_consent_version || "v1"})`
                          : "NOT GRANTED"}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-[var(--eco-ink-muted)]">Submitted:</dt>
                      <dd className="font-mono text-[var(--eco-ink)]">
                        {new Date(selectedItem.feedback.created_at).toLocaleString()}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>

              {selectedItem.feedback.notes && (
                <div className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-3.5 py-2.5 text-xs">
                  <span className="font-semibold text-[var(--eco-ink)]">User Notes: </span>
                  <span className="text-[var(--eco-ink-muted)]">{selectedItem.feedback.notes}</span>
                </div>
              )}

              {/* Separate Private Signed Previews: Untouched Original vs AI Annotated */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-[var(--eco-ink)]">
                    Untouched Original Image (Private Signed URL)
                  </p>
                  <div className="overflow-hidden rounded-xl border border-[var(--eco-border)] bg-[#0A1D15]">
                    {selectedItem.scan?.originalSignedUrl ? (
                      <img
                        src={selectedItem.scan.originalSignedUrl}
                        alt="Original scan"
                        referrerPolicy="no-referrer"
                        className="max-h-[240px] w-full object-contain"
                      />
                    ) : (
                      <div className="flex h-40 items-center justify-center text-xs text-[#A6BEB0]">
                        Original signed preview unavailable
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-[var(--eco-emerald-text)]">
                    AI-Annotated Preview (Reference Only — Never Exported for Training)
                  </p>
                  <div className="overflow-hidden rounded-xl border border-[var(--eco-emerald-text)]/35 bg-[#0A1D15]">
                    {selectedItem.scan?.annotatedSignedUrl ? (
                      <img
                        src={selectedItem.scan.annotatedSignedUrl}
                        alt="AI Annotated scan"
                        referrerPolicy="no-referrer"
                        className="max-h-[240px] w-full object-contain"
                      />
                    ) : (
                      <div className="flex h-40 items-center justify-center text-xs text-[#A6BEB0]">
                        Annotated copy unavailable for this scan
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Consent / Component Gate Notice */}
              {!willCreateTrainingExample ? (
                <div className="flex items-start gap-2 rounded-xl border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] px-3.5 py-2.5 text-xs text-[var(--eco-warn-text)]">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {!selectedItem.feedback.training_consent
                      ? "User did NOT grant AI training consent. Approving records quality feedback only — this scan will NEVER enter ai_training_examples."
                      : `Source component is "${selectedItem.feedback.source_component}" (not yolo_detector). Gemini and disposal-guide feedback are tracked separately and will NOT create a YOLO training example.`}
                  </span>
                </div>
              ) : (
                /* Full-Image Annotation Editor (Phase 5 & 6) */
                <div className="space-y-3 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)]/45 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-semibold text-[var(--eco-ink)]">
                        Image-Level Annotation Editor (<code>evo-normalized-xywh-v1</code>)
                      </h4>
                      <p className="text-[11px] text-[var(--eco-ink-muted)]">
                        Verify ALL valid waste objects in this image — unaffected detections are
                        preserved automatically so YOLO is never trained on partial labels.
                      </p>
                    </div>
                    <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--eco-emerald-text)]">
                      {annotations.length} box{annotations.length === 1 ? "" : "es"}
                    </span>
                  </div>

                  <BoundingBoxEditorCanvas
                    mode="multi"
                    imageUrl={selectedItem.scan?.originalSignedUrl ?? null}
                    imageAlt={selectedItem.scan?.original_file_name || "Original scan"}
                    annotations={annotations}
                    selectedIndex={selectedBoxIdx}
                    onSelectIndex={setSelectedBoxIdx}
                    onChangeAnnotations={setAnnotations}
                    onImageDimensions={setNaturalDims}
                  />

                  {/* Per-Annotation List & Class Editor */}
                  {annotations.length > 0 && (
                    <div className="space-y-1.5">
                      {annotations.map((ann, idx) => (
                        <div
                          key={`${ann.class_id}-${idx}`}
                          onClick={() => setSelectedBoxIdx(idx)}
                          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                            selectedBoxIdx === idx
                              ? "border-[var(--eco-emerald-text)] bg-[var(--eco-surface)]"
                              : "border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)]"
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[11px] font-semibold text-[var(--eco-ink-muted)]">
                              #{idx + 1}
                            </span>
                            <select
                              aria-label={`Class for annotation ${idx + 1}`}
                              value={ann.class_id}
                              onChange={(e) => {
                                const nextId = Number(e.target.value);
                                const cls = getEvoYoloClassById(nextId);
                                if (!cls) return;
                                setAnnotations((prev) =>
                                  prev.map((row, i) =>
                                    i === idx
                                      ? { ...row, class_id: cls.class_id, class_name: cls.class_name }
                                      : row
                                  )
                                );
                              }}
                              className="rounded border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2 py-1 text-xs font-medium text-[var(--eco-ink)]"
                            >
                              {EVO_YOLO_CLASS_CATALOG.map((cls) => (
                                <option key={cls.class_id} value={cls.class_id}>
                                  [{cls.class_id}] {cls.class_name} ({cls.dashboardCategory})
                                </option>
                              ))}
                            </select>
                          </div>

                          <span className="font-mono text-[10px] tabular-nums text-[var(--eco-ink-muted)]">
                            cx={ann.bbox.x_center.toFixed(3)} cy={ann.bbox.y_center.toFixed(3)} w=
                            {ann.bbox.width.toFixed(3)} h={ann.bbox.height.toFixed(3)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {selectedAnnotation && (
                    <p className="font-mono text-[10px] text-[var(--eco-ink-muted)]">
                      Selected: #{(selectedBoxIdx ?? 0) + 1} {selectedAnnotation.class_name} (ID{" "}
                      {selectedAnnotation.class_id})
                    </p>
                  )}

                  {/* Dataset Split & Version */}
                  <div className="grid grid-cols-1 gap-3 border-t border-[var(--eco-border-subtle)] pt-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-[var(--eco-ink)]">
                        Dataset Split (locked test benchmark disallowed)
                      </label>
                      <select
                        value={datasetSplit}
                        onChange={(e) =>
                          setDatasetSplit(e.target.value as Exclude<TrainingDatasetSplit, "test">)
                        }
                        className="mt-1 w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2.5 py-1.5 text-xs text-[var(--eco-ink)]"
                      >
                        <option value="train">train (default)</option>
                        <option value="val">val (deliberate validation split)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[var(--eco-ink)]">
                        Dataset Version
                      </label>
                      <input
                        type="text"
                        value={datasetVersion}
                        onChange={(e) => setDatasetVersion(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2.5 py-1.5 font-mono text-xs text-[var(--eco-ink)]"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Reviewer Note & RPC Decision Buttons */}
              <div className="space-y-3 border-t border-[var(--eco-border-subtle)] pt-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[var(--eco-ink)]">
                    Administrator Reviewer Note
                  </label>
                  <textarea
                    rows={2}
                    value={reviewerNote}
                    onChange={(e) => setReviewerNote(e.target.value)}
                    placeholder="Record verification rationale, edge-case notes, or rejection reason..."
                    className="mt-1 w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-2 text-xs text-[var(--eco-ink)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
                  />
                </div>

                {actionError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-3 py-2 text-xs text-[var(--eco-danger-text)]"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{actionError}</span>
                  </div>
                )}

                {actionSuccess && (
                  <div
                    role="status"
                    className="flex items-start gap-2 rounded-lg border border-[var(--eco-emerald-text)]/35 bg-[var(--eco-sage)] px-3 py-2 text-xs text-[var(--eco-ink)]"
                  >
                    <CheckCircle2
                      className="mt-0.5 h-4 w-4 shrink-0 text-[var(--eco-emerald-text)]"
                      aria-hidden="true"
                    />
                    <span>{actionSuccess}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={submittingDecision !== null}
                    onClick={() => void handleReviewAction("rejected")}
                    className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-3.5 py-1.5 text-xs font-semibold text-[var(--eco-danger-text)] hover:opacity-90 disabled:opacity-50"
                  >
                    {submittingDecision === "rejected" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Reject
                  </button>

                  <button
                    type="button"
                    disabled={submittingDecision !== null}
                    onClick={() => void handleReviewAction("needs_review")}
                    className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3.5 py-1.5 text-xs font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] disabled:opacity-50"
                  >
                    {submittingDecision === "needs_review" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Request Further Review
                  </button>

                  <button
                    type="button"
                    disabled={submittingDecision !== null}
                    onClick={() => void handleReviewAction("approved")}
                    className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] disabled:opacity-50"
                  >
                    {submittingDecision === "approved" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {willCreateTrainingExample
                      ? "Approve & Add to Verified Dataset"
                      : "Approve Feedback Only"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
