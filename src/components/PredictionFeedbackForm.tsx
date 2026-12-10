import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  CloudUpload,
  Flag,
  Loader2,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { MATERIAL_DATABASE, WASTE_CATEGORIES } from "../data/wasteDatabase";
import type { WasteCategory } from "../types/eco";
import type { YoloScanSession } from "../types/yolo";
import type {
  PredictionFeedbackReport,
  PredictionIssueType,
} from "../utils/scannerExperience";
import {
  TRAINING_CONSENT_TEXT,
  TRAINING_CONSENT_VERSION,
  type FeedbackSourceComponent,
  type NormalizedXywhBox,
  type ScanFeedbackRecord,
  type ScanFeedbackType,
} from "../types/intelligence";
import {
  ACTIVE_YOLO_MODEL_VERSION,
  box2dToNormalizedXywh,
  resolveFeedbackSourceComponent,
} from "../utils/intelligenceValidation";
import {
  fetchUserScanFeedback,
  submitScanFeedbackToSupabase,
  withdrawUserScanFeedback,
} from "../services/evoIntelligence";
import { BoundingBoxEditorCanvas } from "./BoundingBoxEditorCanvas";

interface PredictionFeedbackFormProps {
  open: boolean;
  session: YoloScanSession | null;
  initialObjectId?: string | null;
  sessionFeedback: PredictionFeedbackReport[];
  /** Existing Supabase public.scan_records.id if this scan has been archived to cloud */
  cloudScanRecordId?: string | null;
  /** Optional untouched original image URL (data URL or signed URL) for bounding-box editing */
  originalImageUrl?: string | null;
  /** Optional callback to archive an unsaved scan to public.scan_records on demand */
  onArchiveScanForFeedback?: () => Promise<string | null>;
  onClose: () => void;
  /** Preserved local report callback (never mutates original scan detections!) */
  onSubmitFeedback: (input: {
    objectId: string;
    originalLabel: string;
    predictedCategory: WasteCategory;
    issueType: PredictionIssueType;
    correctedCategory: WasteCategory | null;
    note: string;
    applyToSession: boolean;
  }) => void;
  onDeleteFeedback?: (reportId: string) => void;
  onCloudFeedbackChange?: () => void;
}

const FEEDBACK_TYPE_OPTIONS: Array<{
  value: ScanFeedbackType;
  label: string;
  description: string;
}> = [
  {
    value: "wrong_category",
    label: "Incorrect waste category",
    description: "The object was detected, but classified into the wrong waste stream.",
  },
  {
    value: "wrong_bbox",
    label: "Incorrect bounding-box position",
    description: "The detection box is misaligned, too loose, or cuts off the object.",
  },
  {
    value: "missed_object",
    label: "Missing detected object",
    description: "A real waste object in the photograph was not detected. Draw its box below.",
  },
  {
    value: "false_positive",
    label: "False-positive detection",
    description: "The detector flagged background, shadow, or a non-waste region as an object.",
  },
  {
    value: "wrong_disposal_guidance",
    label: "Incorrect AI disposal guidance",
    description: "The preparation, recyclability, or disposal instructions were inaccurate.",
  },
];

const SOURCE_COMPONENT_OPTIONS: Array<{
  value: FeedbackSourceComponent;
  label: string;
}> = [
  { value: "yolo_detector", label: "YOLO Object Detector (bbox / class)" },
  { value: "gemini_analysis", label: "Gemini Vision Analysis" },
  { value: "disposal_guide", label: "AI Disposal Guidance" },
  { value: "other", label: "Other Component" },
];

function mapFeedbackTypeToLegacyIssue(type: ScanFeedbackType): PredictionIssueType {
  if (type === "wrong_category") return "wrong_category";
  if (type === "missed_object") return "missed_object";
  if (type === "false_positive") return "false_positive";
  return "wrong_label";
}

export const PredictionFeedbackForm: React.FC<PredictionFeedbackFormProps> = ({
  open,
  session,
  initialObjectId,
  sessionFeedback,
  cloudScanRecordId,
  originalImageUrl,
  onArchiveScanForFeedback,
  onClose,
  onSubmitFeedback,
  onDeleteFeedback,
  onCloudFeedbackChange,
}) => {
  const [selectedObjectId, setSelectedObjectId] = useState<string>("");
  const [feedbackType, setFeedbackType] = useState<ScanFeedbackType>("wrong_category");
  const [sourceComponent, setSourceComponent] =
    useState<FeedbackSourceComponent>("yolo_detector");
  const [suggestedCategory, setSuggestedCategory] = useState<WasteCategory>("Plastic");
  const [suggestedBbox, setSuggestedBbox] = useState<NormalizedXywhBox | null>(null);
  const [notes, setNotes] = useState<string>("");
  // Mandatory Phase 4 rule: explicit training consent MUST default to unchecked (false)
  const [trainingConsent, setTrainingConsent] = useState<boolean>(false);

  const [submitting, setSubmitting] = useState(false);
  const [archivingScan, setArchivingScan] = useState(false);
  const [localCloudScanId, setLocalCloudScanId] = useState<string | null>(
    cloudScanRecordId ?? null
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [cloudFeedbackItems, setCloudFeedbackItems] = useState<ScanFeedbackRecord[]>([]);
  const [loadingCloudFeedback, setLoadingCloudFeedback] = useState(false);
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);

  const effectiveCloudScanId = cloudScanRecordId || localCloudScanId;
  const effectiveImageUrl = originalImageUrl || session?.imageThumbnailDataUrl || null;

  const selectedObjIndex = useMemo(() => {
    if (!session || session.objects.length === 0) return -1;
    const idx = session.objects.findIndex((o) => o.objectId === selectedObjectId);
    return idx >= 0 ? idx : 0;
  }, [selectedObjectId, session]);

  const selectedObj = useMemo(() => {
    if (!session || selectedObjIndex < 0) return null;
    return session.objects[selectedObjIndex] ?? null;
  }, [selectedObjIndex, session]);

  const predictedCategory: WasteCategory =
    selectedObj?.category ?? selectedObj?.analysis?.dashboardCategory ?? "Other";

  const predictedXywh = useMemo(
    () => (selectedObj ? box2dToNormalizedXywh(selectedObj.box2d) : null),
    [selectedObj]
  );

  // Reset form cleanly whenever opened
  useEffect(() => {
    if (!open || !session) return;
    const fallbackObj =
      session.objects.find((o) => o.objectId === initialObjectId) ??
      session.objects[0] ??
      null;
    setSelectedObjectId(fallbackObj?.objectId ?? "");
    setFeedbackType("wrong_category");
    setSourceComponent(
      resolveFeedbackSourceComponent("wrong_category", fallbackObj?.detectionSource)
    );
    const currentCat: WasteCategory =
      fallbackObj?.category ?? fallbackObj?.analysis?.dashboardCategory ?? "Other";
    const altCategory = WASTE_CATEGORIES.find((c) => c !== currentCat) ?? "Plastic";
    setSuggestedCategory(altCategory);
    setSuggestedBbox(fallbackObj ? box2dToNormalizedXywh(fallbackObj.box2d) : null);
    setNotes("");
    setTrainingConsent(false); // Always default unchecked
    setErrorMessage(null);
    setSuccessMessage(null);
    setLocalCloudScanId(cloudScanRecordId ?? null);
  }, [open, session, initialObjectId, cloudScanRecordId]);

  // Update default source component and suggested box when feedbackType or object changes
  useEffect(() => {
    if (!open) return;
    setSourceComponent(
      resolveFeedbackSourceComponent(feedbackType, selectedObj?.detectionSource)
    );
    if (feedbackType === "wrong_bbox") {
      setSuggestedBbox(predictedXywh);
    } else if (feedbackType === "missed_object") {
      setSuggestedBbox(null);
    }
  }, [feedbackType, open, predictedXywh, selectedObj?.detectionSource]);

  // Load user's existing cloud feedback for this scan record
  useEffect(() => {
    if (!open || !effectiveCloudScanId) {
      setCloudFeedbackItems([]);
      return;
    }
    let active = true;
    setLoadingCloudFeedback(true);
    void fetchUserScanFeedback(effectiveCloudScanId).then((res) => {
      if (!active) return;
      setLoadingCloudFeedback(false);
      if (res.ok && res.data) {
        setCloudFeedbackItems(res.data);
      }
    });
    return () => {
      active = false;
    };
  }, [effectiveCloudScanId, open]);

  if (!open || !session) return null;

  const isObjectLevel =
    feedbackType === "wrong_category" ||
    feedbackType === "wrong_bbox" ||
    feedbackType === "false_positive";

  const showCategoryPicker =
    feedbackType === "wrong_category" || feedbackType === "missed_object";

  const showBboxEditor =
    feedbackType === "wrong_bbox" || feedbackType === "missed_object";

  const referenceBoxes = session.objects
    .map((obj, idx) => {
      const xywh = box2dToNormalizedXywh(obj.box2d);
      if (!xywh) return null;
      return {
        id: obj.objectId,
        label: `#${idx + 1} ${obj.category ?? obj.detectedClass} (${Math.round(
          obj.confidence * 100
        )}%)`,
        bbox: xywh,
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  const handleArchiveNow = async () => {
    if (!onArchiveScanForFeedback || archivingScan) return;
    setArchivingScan(true);
    setErrorMessage(null);
    try {
      const recordId = await onArchiveScanForFeedback();
      if (recordId) {
        setLocalCloudScanId(recordId);
        setSuccessMessage(
          "Scan archived to your private cloud history. You can now submit your AI correction."
        );
      } else {
        setErrorMessage(
          "Could not archive this scan to Supabase. Check your network connection or Supabase configuration."
        );
      }
    } finally {
      setArchivingScan(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    if (feedbackType === "wrong_category" && suggestedCategory === predictedCategory) {
      setErrorMessage(
        "Please select a different waste category than the original AI prediction."
      );
      return;
    }
    if ((feedbackType === "wrong_bbox" || feedbackType === "missed_object") && !suggestedBbox) {
      setErrorMessage(
        "Please draw or adjust the bounding box on the image before submitting."
      );
      return;
    }
    if (feedbackType === "wrong_disposal_guidance" && notes.trim().length < 6) {
      setErrorMessage(
        "Please describe what was wrong with the AI disposal guidance (at least 6 characters)."
      );
      return;
    }

    setSubmitting(true);
    try {
      let targetScanId = effectiveCloudScanId;
      if (!targetScanId && onArchiveScanForFeedback) {
        targetScanId = await onArchiveScanForFeedback();
        if (targetScanId) {
          setLocalCloudScanId(targetScanId);
        }
      }

      if (!targetScanId) {
        setErrorMessage(
          "This scan is not yet saved to your Supabase cloud history (public.scan_records). Save the scan to cloud first so your correction can be securely linked and reviewed."
        );
        setSubmitting(false);
        return;
      }

      const modelVersion =
        sourceComponent === "yolo_detector"
          ? ACTIVE_YOLO_MODEL_VERSION
          : session.modelUsed || "gemini-vision";

      const result = await submitScanFeedbackToSupabase({
        scanRecordId: targetScanId,
        detectionIndex: isObjectLevel ? selectedObjIndex : null,
        feedbackType,
        sourceComponent,
        modelVersion,
        predictedCategory: isObjectLevel ? predictedCategory : null,
        suggestedCategory: showCategoryPicker ? suggestedCategory : null,
        predictedConfidence: isObjectLevel && selectedObj ? selectedObj.confidence : null,
        predictedBbox: isObjectLevel ? predictedXywh : null,
        suggestedBbox: showBboxEditor ? suggestedBbox : null,
        notes,
        trainingConsent,
      });

      if (!result.ok || !result.data) {
        setErrorMessage(result.message || "Could not submit correction to Supabase.");
        setSubmitting(false);
        return;
      }

      setCloudFeedbackItems((prev) => [result.data!, ...prev]);
      onCloudFeedbackChange?.();

      // Keep local scan report history synchronized WITHOUT modifying original detections!
      onSubmitFeedback({
        objectId: isObjectLevel && selectedObj ? selectedObj.objectId : "SCENE",
        originalLabel:
          selectedObj?.analysis?.refinedTitle ||
          selectedObj?.displayLabel ||
          session.imageLabel,
        predictedCategory,
        issueType: mapFeedbackTypeToLegacyIssue(feedbackType),
        correctedCategory: showCategoryPicker ? suggestedCategory : null,
        note: notes.trim(),
        applyToSession: false, // Phase 3: NEVER alter original detection result
      });

      setNotes("");
      setTrainingConsent(false);
      setSuccessMessage(
        result.data.training_consent
          ? "Correction submitted for administrator review with optional training-dataset consent recorded. Your original scan detection remains unchanged."
          : "Correction submitted for quality review without training-dataset consent. Your original scan detection remains unchanged."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleWithdrawCloudFeedback = async (feedbackId: string) => {
    setWithdrawingId(feedbackId);
    setErrorMessage(null);
    const res = await withdrawUserScanFeedback(feedbackId);
    setWithdrawingId(null);
    if (!res.ok) {
      setErrorMessage(res.message || "Could not withdraw feedback.");
      return;
    }
    setCloudFeedbackItems((prev) =>
      res.data?.deleted
        ? prev.filter((item) => item.id !== feedbackId)
        : prev.map((item) =>
            item.id === feedbackId
              ? {
                  ...item,
                  status: "withdrawn",
                  training_consent: false,
                  training_consent_at: null,
                }
              : item
          )
    );
    setSuccessMessage(
      "Feedback withdrawn and training-data consent revoked for future datasets. Note: withdrawing cannot automatically remove influence from models that were already trained."
    );
    onCloudFeedbackChange?.();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#06150E]/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="prediction-feedback-title"
      data-testid="prediction-feedback-modal"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[var(--eco-border-strong)] bg-[var(--eco-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--eco-border-subtle)] px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--eco-emerald-text)]">
              <Flag className="h-3.5 w-3.5" aria-hidden="true" />
              <span>EVO Intelligence · Human-Verified AI Correction</span>
            </div>
            <h2
              id="prediction-feedback-title"
              className="mt-1 font-display text-lg font-semibold text-[var(--eco-ink)]"
            >
              Report Incorrect AI Prediction
            </h2>
            <p className="mt-0.5 text-xs text-[var(--eco-ink-muted)]">
              Submit a structured correction for human admin review. Your original scan result stays
              untouched.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close prediction feedback dialog"
            className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[var(--eco-border)] text-[var(--eco-ink-muted)] hover:bg-[var(--eco-surface-alt)] hover:text-[var(--eco-ink)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="flex-1 space-y-4 overflow-y-auto px-5 py-4"
        >
          {/* Cloud Record Link Banner */}
          {!effectiveCloudScanId && (
            <div
              data-testid="feedback-cloud-archive-notice"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] px-3.5 py-2.5 text-xs text-[var(--eco-warn-text)]"
            >
              <div className="flex items-start gap-2">
                <CloudUpload className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  This scan is currently local only. Archiving it to your private Supabase scan
                  record is required before submitting feedback to <code>public.scan_feedback</code>.
                </span>
              </div>
              {onArchiveScanForFeedback && (
                <button
                  type="button"
                  disabled={archivingScan}
                  onClick={() => void handleArchiveNow()}
                  data-testid="archive-scan-for-feedback-btn"
                  className="inline-flex min-h-[30px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3 py-1 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] disabled:opacity-55"
                >
                  {archivingScan && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  Archive Scan Now
                </button>
              )}
            </div>
          )}

          {/* Feedback Type Selection */}
          <div>
            <label
              htmlFor="feedback-type-select"
              className="block text-xs font-semibold text-[var(--eco-ink)]"
            >
              1. What needs correction?
            </label>
            <select
              id="feedback-type-select"
              data-testid="feedback-type-select"
              value={feedbackType}
              onChange={(e) => setFeedbackType(e.target.value as ScanFeedbackType)}
              className="mt-1.5 w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-2 text-xs font-medium text-[var(--eco-ink)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
            >
              {FEEDBACK_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-[var(--eco-ink-muted)]">
              {FEEDBACK_TYPE_OPTIONS.find((o) => o.value === feedbackType)?.description}
            </p>
          </div>

          {/* Object Selector + Original Prediction Readout */}
          {isObjectLevel && session.objects.length > 0 && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="feedback-object-select"
                  className="block text-xs font-semibold text-[var(--eco-ink)]"
                >
                  2. Select detected object
                </label>
                <select
                  id="feedback-object-select"
                  data-testid="feedback-object-select"
                  value={selectedObj?.objectId ?? ""}
                  onChange={(e) => setSelectedObjectId(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-2 text-xs text-[var(--eco-ink)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
                >
                  {session.objects.map((obj, idx) => (
                    <option key={obj.objectId} value={obj.objectId}>
                      #{idx + 1} · {obj.objectId} — {obj.analysis?.refinedTitle || obj.displayLabel}{" "}
                      ({obj.category ?? obj.detectedClass}, {Math.round(obj.confidence * 100)}%)
                    </option>
                  ))}
                </select>
              </div>

              <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-3 py-2 text-xs">
                <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--eco-ink-muted)]">
                  Original Immutable Prediction
                </p>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--eco-ink)]">
                    {MATERIAL_DATABASE[predictedCategory]?.name ?? predictedCategory}
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-[var(--eco-emerald-text)]">
                    Confidence:{" "}
                    {selectedObj ? `${(selectedObj.confidence * 100).toFixed(1)}%` : "—"} (
                    {selectedObj ? selectedObj.confidence.toFixed(3) : "—"})
                  </span>
                </div>
                <p className="mt-0.5 font-mono text-[10px] text-[var(--eco-ink-muted)]">
                  Index #{selectedObjIndex} · Source: {selectedObj?.detectionSource || "yolo-v2"}
                </p>
              </div>
            </div>
          )}

          {/* Suggested Category & Source Component */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {showCategoryPicker && (
              <div>
                <label
                  htmlFor="feedback-suggested-category"
                  className="block text-xs font-semibold text-[var(--eco-ink)]"
                >
                  Correct waste category
                </label>
                <select
                  id="feedback-suggested-category"
                  data-testid="feedback-suggested-category"
                  value={suggestedCategory}
                  onChange={(e) => setSuggestedCategory(e.target.value as WasteCategory)}
                  className="mt-1.5 w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-2 text-xs text-[var(--eco-ink)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
                >
                  {WASTE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {MATERIAL_DATABASE[cat].name} ({MATERIAL_DATABASE[cat].code})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label
                htmlFor="feedback-source-component"
                className="block text-xs font-semibold text-[var(--eco-ink)]"
              >
                AI component responsible
              </label>
              <select
                id="feedback-source-component"
                data-testid="feedback-source-component"
                value={sourceComponent}
                onChange={(e) => setSourceComponent(e.target.value as FeedbackSourceComponent)}
                className="mt-1.5 w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-2 text-xs text-[var(--eco-ink)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
              >
                {SOURCE_COMPONENT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Interactive Bounding-Box Drawing / Adjustment Stage */}
          {showBboxEditor && (
            <div className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)]/50 p-3.5">
              <p className="mb-2 text-xs font-semibold text-[var(--eco-ink)]">
                {feedbackType === "missed_object"
                  ? "Draw a bounding box around the missed waste object"
                  : "Draw the corrected bounding box on the original photo"}
              </p>
              <BoundingBoxEditorCanvas
                mode="single"
                imageUrl={effectiveImageUrl}
                imageAlt={session.imageLabel}
                value={suggestedBbox}
                onChange={setSuggestedBbox}
                referenceBoxes={referenceBoxes}
                activeLabel={
                  feedbackType === "missed_object"
                    ? `Missed: ${suggestedCategory}`
                    : `Corrected #${selectedObjIndex + 1}`
                }
              />
            </div>
          )}

          {/* Notes */}
          <div>
            <label
              htmlFor="feedback-notes-input"
              className="block text-xs font-semibold text-[var(--eco-ink)]"
            >
              Notes for reviewer{" "}
              {feedbackType === "wrong_disposal_guidance" ? "(required)" : "(optional)"}
            </label>
            <textarea
              id="feedback-notes-input"
              data-testid="feedback-notes-input"
              rows={2}
              maxLength={1500}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={
                feedbackType === "wrong_disposal_guidance"
                  ? "Explain what was incorrect in the recycling or disposal instructions..."
                  : "Example: Aluminum beverage can was partially occluded and classified as Plastic..."
              }
              className="mt-1.5 w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-2 text-xs text-[var(--eco-ink)] placeholder:text-[var(--eco-ink-subtle)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
            />
          </div>

          {/* Mandatory Phase 4: Separate Explicit Optional Training-Data Consent */}
          <div className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-sage)]/35 p-3.5">
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={trainingConsent}
                onChange={(e) => setTrainingConsent(e.target.checked)}
                data-testid="training-consent-checkbox"
                className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[var(--eco-emerald)]"
              />
              <span className="text-xs leading-relaxed text-[var(--eco-ink)]">
                <strong className="font-semibold">Optional AI Training Consent: </strong>
                {TRAINING_CONSENT_TEXT}
              </span>
            </label>
            <p className="mt-2 pl-6 text-[11px] leading-relaxed text-[var(--eco-ink-muted)]">
              Separate from private cloud scan archiving. Policy version:{" "}
              <code className="font-mono text-[10px]">{TRAINING_CONSENT_VERSION}</code>. If left
              unchecked, your correction is still logged for quality review, but this image will
              never be added to <code>ai_training_examples</code>. You may withdraw consent later
              for future datasets (already-trained models cannot automatically erase prior
              training influence).
            </p>
          </div>

          {/* Error / Success Alerts */}
          {errorMessage && (
            <div
              role="alert"
              data-testid="feedback-error-banner"
              className="flex items-start gap-2 rounded-lg border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-3.5 py-2.5 text-xs text-[var(--eco-danger-text)]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          {successMessage && (
            <div
              role="status"
              data-testid="feedback-success-banner"
              className="flex items-start gap-2 rounded-lg border border-[var(--eco-emerald-text)]/35 bg-[var(--eco-sage)] px-3.5 py-2.5 text-xs text-[var(--eco-ink)]"
            >
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--eco-emerald-text)]"
                aria-hidden="true"
              />
              <span>{successMessage}</span>
            </div>
          )}

          {/* Actions */}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--eco-border-subtle)] pt-3">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[36px] cursor-pointer rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3.5 py-1.5 text-xs font-semibold text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={submitting}
              data-testid="submit-prediction-feedback-btn"
              className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] disabled:cursor-not-allowed disabled:opacity-55"
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Submit AI Correction
            </button>
          </div>

          {/* Cloud Submitted Feedback & Consent Withdrawal List */}
          {(loadingCloudFeedback || cloudFeedbackItems.length > 0) && (
            <div className="border-t border-[var(--eco-border-subtle)] pt-3.5">
              <div className="flex items-center justify-between">
                <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--eco-ink-muted)]">
                  Your Submitted Corrections ({cloudFeedbackItems.length})
                </p>
                {loadingCloudFeedback && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--eco-ink-muted)]" />
                )}
              </div>

              <div className="mt-2 space-y-2">
                {cloudFeedbackItems.map((item) => (
                  <div
                    key={item.id}
                    data-testid={`user-feedback-row-${item.id}`}
                    className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[var(--eco-ink)]">
                          {item.feedback_type.replace(/_/g, " ")}
                        </span>
                        <span className="font-mono text-[10px] uppercase text-[var(--eco-emerald-text)]">
                          [{item.status}]
                        </span>
                        <span className="font-mono text-[10px] text-[var(--eco-ink-muted)]">
                          {item.training_consent ? "Training consent: YES" : "Training consent: NO"}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--eco-ink-muted)]">
                        {item.predicted_category ? `Predicted: ${item.predicted_category}` : "Scene-level"}
                        {item.suggested_category ? ` → Suggested: ${item.suggested_category}` : ""}
                        {item.notes ? ` · “${item.notes}”` : ""}
                      </p>
                    </div>

                    {item.status !== "withdrawn" && (
                      <button
                        type="button"
                        disabled={withdrawingId === item.id}
                        onClick={() => void handleWithdrawCloudFeedback(item.id)}
                        data-testid={`withdraw-feedback-${item.id}`}
                        className="inline-flex min-h-[28px] cursor-pointer items-center gap-1 rounded-md border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--eco-danger-text)] hover:opacity-90 disabled:opacity-50"
                      >
                        {withdrawingId === item.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        ) : (
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                        )}
                        Withdraw & Revoke Consent
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Local report notes fallback if present */}
          {sessionFeedback.length > 0 && cloudFeedbackItems.length === 0 && (
            <div className="border-t border-[var(--eco-border-subtle)] pt-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--eco-ink-muted)]">
                Local Session Notes ({sessionFeedback.length})
              </p>
              <div className="mt-2 space-y-1.5">
                {sessionFeedback.map((fb) => (
                  <div
                    key={fb.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-[var(--eco-ink)]">
                        {fb.objectId} · {fb.issueType}
                      </span>
                      {fb.correctedCategory && (
                        <span className="text-[var(--eco-emerald-text)]">
                          {" "}
                          → {fb.correctedCategory}
                        </span>
                      )}
                      {fb.note && (
                        <p className="mt-0.5 text-[11px] text-[var(--eco-ink-muted)]">{fb.note}</p>
                      )}
                    </div>
                    {onDeleteFeedback && (
                      <button
                        type="button"
                        onClick={() => onDeleteFeedback(fb.id)}
                        aria-label={`Remove local note ${fb.id}`}
                        className="cursor-pointer rounded p-1 text-[var(--eco-ink-muted)] hover:text-[var(--eco-danger-text)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </form>
      </div>
    </div>
  );
};
