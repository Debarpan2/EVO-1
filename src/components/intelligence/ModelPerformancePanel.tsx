import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import type {
  AiEvaluationRunRecord,
  AiModelVersionRecord,
} from "../../types/intelligence";
import { evaluateModelPromotionEligibility } from "../../utils/intelligenceValidation";
import { promoteAiModelVersionRpc } from "../../services/evoIntelligence";

interface ModelPerformancePanelProps {
  models: AiModelVersionRecord[];
  evaluations: AiEvaluationRunRecord[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onPromoted: (message: string) => void;
}

function fmtPct(v: number | null | undefined): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "—";
  return `${(v * 100).toFixed(2)}%`;
}

function fmtDeltaPct(v: number | null): string {
  if (v === null) return "—";
  const sign = v >= 0 ? "+" : "";
  return `${sign}${(v * 100).toFixed(2)}%`;
}

export const ModelPerformancePanel: React.FC<ModelPerformancePanelProps> = ({
  models,
  evaluations,
  loading,
  error,
  onRefresh,
  onPromoted,
}) => {
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null);
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [confirmPromoteId, setConfirmPromoteId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);

  const productionModel = useMemo(
    () => models.find((m) => m.status === "production") ?? null,
    [models]
  );

  const selectedModel = useMemo(() => {
    if (models.length === 0) return null;
    return (
      models.find((m) => m.id === selectedModelId) ??
      models.find((m) => m.status === "candidate") ??
      models[0]
    );
  }, [models, selectedModelId]);

  const evalsByModelId = useMemo(() => {
    const map = new Map<string, AiEvaluationRunRecord[]>();
    for (const ev of evaluations) {
      const list = map.get(ev.model_version_id) ?? [];
      list.push(ev);
      map.set(ev.model_version_id, list);
    }
    return map;
  }, [evaluations]);

  const productionTestEval = useMemo(() => {
    if (!productionModel) return null;
    const list = evalsByModelId.get(productionModel.id) ?? [];
    return (
      list.find((ev) => ev.status === "completed" && ev.dataset_split === "test") ?? null
    );
  }, [evalsByModelId, productionModel]);

  const selectedModelEvals = useMemo(
    () => (selectedModel ? evalsByModelId.get(selectedModel.id) ?? [] : []),
    [evalsByModelId, selectedModel]
  );

  const selectedTestEval = useMemo(
    () =>
      selectedModelEvals.find(
        (ev) => ev.status === "completed" && ev.dataset_split === "test"
      ) ??
      selectedModelEvals[0] ??
      null,
    [selectedModelEvals]
  );

  const eligibility = useMemo(() => {
    if (!selectedModel) return null;
    return evaluateModelPromotionEligibility({
      candidate: selectedModel,
      candidateEvaluations: selectedModelEvals,
      productionModel,
      productionEvaluation: productionTestEval,
    });
  }, [productionModel, productionTestEval, selectedModel, selectedModelEvals]);

  const handleConfirmPromote = async (model: AiModelVersionRecord) => {
    if (!eligibility) return;
    setPromotingId(model.id);
    setActionErr(null);
    setActionMsg(null);

    const res = await promoteAiModelVersionRpc(model.id, eligibility);
    setPromotingId(null);
    setConfirmPromoteId(null);

    if (!res.ok) {
      setActionErr(res.message || "Model promotion failed.");
      return;
    }

    const msg = `Promoted ${model.version_tag} to production via public.promote_ai_model_version(). Previous production version archived for rollback.`;
    setActionMsg(msg);
    onPromoted(msg);
  };

  return (
    <div className="space-y-5" data-testid="intelligence-model-performance-panel">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] px-4 py-3 text-xs">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-[var(--eco-emerald-text)]" aria-hidden="true" />
          <span className="font-semibold text-[var(--eco-ink)]">
            Independent Frozen Test Benchmark & Model Registry
          </span>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          className="inline-flex min-h-[30px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-1 text-xs font-semibold text-[var(--eco-ink)]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          Refresh Registry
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

      {models.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--eco-border-strong)] bg-[var(--eco-surface-alt)] px-6 py-14 text-center">
          <BarChart3 className="mx-auto h-7 w-7 text-[var(--eco-ink-muted)]" aria-hidden="true" />
          <p className="mt-2.5 text-sm font-semibold text-[var(--eco-ink)]">
            No model versions registered in <code>public.ai_model_versions</code> yet
          </p>
          <p className="mt-1 text-xs text-[var(--eco-ink-muted)]">
            After running <code>training/train_evo_yolo.py</code> and{" "}
            <code>training/evaluate_evo_yolo.py</code> on your frozen test benchmark, register the
            candidate model and evaluation metrics to compare against production and promote safely.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left: Model Registry List */}
          <div className="space-y-2 lg:col-span-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--eco-ink-muted)]">
              Registered Model Versions ({models.length})
            </h3>
            <div className="space-y-2">
              {models.map((m) => {
                const isSelected = selectedModel?.id === m.id;
                const evalList = evalsByModelId.get(m.id) ?? [];
                const testEv = evalList.find(
                  (e) => e.status === "completed" && e.dataset_split === "test"
                );
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setSelectedModelId(m.id);
                      setConfirmPromoteId(null);
                      setActionErr(null);
                    }}
                    className={`w-full cursor-pointer rounded-xl border p-3.5 text-left transition-colors ${
                      isSelected
                        ? "border-[var(--eco-emerald-text)] bg-[var(--eco-sage)]/45"
                        : "border-[var(--eco-border)] bg-[var(--eco-surface)] hover:border-[var(--eco-border-strong)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-xs font-bold text-[var(--eco-ink)]">
                        {m.version_tag}
                      </span>
                      <span
                        className={`font-mono text-[10px] font-semibold uppercase ${
                          m.status === "production"
                            ? "text-[var(--eco-emerald-text)]"
                            : m.status === "rejected"
                              ? "text-[var(--eco-danger-text)]"
                              : "text-[var(--eco-ink-muted)]"
                        }`}
                      >
                        {m.status}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-[var(--eco-ink-muted)]">
                      {m.architecture} · Dataset: {m.dataset_version || "base"}
                    </p>
                    <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] tabular-nums text-[var(--eco-ink-subtle)]">
                      <span>
                        mAP50: {testEv ? fmtPct(testEv.map50) : "unevaluated"}
                      </span>
                      <span>
                        {testEv ? (testEv.passed ? "TEST PASSED" : "TEST FAILED") : "NO TEST"}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: Benchmark Comparison, Confusion Matrix & Promotion Safeguards */}
          {selectedModel && eligibility && (
            <div className="space-y-5 rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5 lg:col-span-8">
              {/* Model Header */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--eco-border-subtle)] pb-3.5">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--eco-emerald-text)]">
                    {selectedModel.architecture} · Status: {selectedModel.status.toUpperCase()}
                  </p>
                  <h3 className="mt-0.5 font-mono text-base font-bold text-[var(--eco-ink)]">
                    {selectedModel.version_tag}
                  </h3>
                  <p className="mt-0.5 text-xs text-[var(--eco-ink-muted)]">
                    Private Artifact Location:{" "}
                    <code className="font-mono">
                      {selectedModel.artifact_storage_path || "Missing"}
                    </code>
                  </p>
                </div>

                {/* Promotion / Rollback CTA */}
                {selectedModel.status !== "production" && (
                  <div>
                    {confirmPromoteId === selectedModel.id ? (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmPromoteId(null)}
                          className="min-h-[32px] cursor-pointer rounded-lg border border-[var(--eco-border)] px-3 py-1 text-xs font-semibold text-[var(--eco-ink-muted)]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={promotingId !== null}
                          onClick={() => void handleConfirmPromote(selectedModel)}
                          className="inline-flex min-h-[32px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3.5 py-1 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
                        >
                          {promotingId === selectedModel.id && (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          )}
                          Confirm Promotion via RPC
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={!eligibility.eligible}
                        onClick={() => setConfirmPromoteId(selectedModel.id)}
                        className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {selectedModel.status === "archived" ? (
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {selectedModel.status === "archived"
                          ? "Rollback to This Version"
                          : "Promote to Production"}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Candidate vs Production Frozen Test Benchmark Comparison */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  {
                    label: "Precision",
                    val: fmtPct(selectedTestEval?.precision),
                    delta: fmtDeltaPct(eligibility.deltas.precision),
                    neg: (eligibility.deltas.precision ?? 0) < -0.005,
                  },
                  {
                    label: "Recall",
                    val: fmtPct(selectedTestEval?.recall),
                    delta: fmtDeltaPct(eligibility.deltas.recall),
                    neg: (eligibility.deltas.recall ?? 0) < -0.01,
                  },
                  {
                    label: "mAP50",
                    val: fmtPct(selectedTestEval?.map50),
                    delta: fmtDeltaPct(eligibility.deltas.map50),
                    neg: (eligibility.deltas.map50 ?? 0) < -0.005,
                  },
                  {
                    label: "mAP50-95",
                    val: fmtPct(selectedTestEval?.map50_95),
                    delta: fmtDeltaPct(eligibility.deltas.map50_95),
                    neg: (eligibility.deltas.map50_95 ?? 0) < -0.005,
                  },
                  {
                    label: "Latency",
                    val:
                      selectedTestEval?.inference_latency_ms != null
                        ? `${selectedTestEval.inference_latency_ms.toFixed(1)} ms`
                        : "—",
                    delta:
                      eligibility.deltas.latencyMs !== null
                        ? `${eligibility.deltas.latencyMs >= 0 ? "+" : ""}${eligibility.deltas.latencyMs.toFixed(1)} ms`
                        : "—",
                    neg: (eligibility.deltas.latencyMs ?? 0) > 25,
                  },
                  {
                    label: "Model Size",
                    val:
                      selectedTestEval?.model_size_mb != null
                        ? `${selectedTestEval.model_size_mb.toFixed(1)} MB`
                        : "—",
                    delta: selectedTestEval?.sample_count
                      ? `n=${selectedTestEval.sample_count}`
                      : "—",
                    neg: false,
                  },
                ].map((m) => (
                  <div
                    key={m.label}
                    className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-3 py-2.5"
                  >
                    <p className="text-[10px] font-medium text-[var(--eco-ink-muted)]">{m.label}</p>
                    <p className="mt-1 font-mono text-sm font-bold tabular-nums text-[var(--eco-ink)]">
                      {m.val}
                    </p>
                    <p
                      className={`mt-0.5 font-mono text-[10px] tabular-nums ${
                        m.neg ? "text-[var(--eco-danger-text)]" : "text-[var(--eco-ink-muted)]"
                      }`}
                    >
                      vs prod: {m.delta}
                    </p>
                  </div>
                ))}
              </div>

              {/* Promotion Safety Gates & Regression Alerts */}
              <div className="space-y-2 rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)]/60 p-3.5 text-xs">
                <div className="flex items-center gap-2 font-semibold text-[var(--eco-ink)]">
                  <ShieldCheck
                    className={`h-4 w-4 ${
                      eligibility.eligible
                        ? "text-[var(--eco-emerald-text)]"
                        : "text-[var(--eco-danger-text)]"
                    }`}
                    aria-hidden="true"
                  />
                  <span>
                    Promotion Safeguards:{" "}
                    {eligibility.eligible ? "ALL GATES PASSED" : "BLOCKED"}
                  </span>
                </div>
                {eligibility.reasons.map((r) => (
                  <p key={r} className="flex items-start gap-1.5 text-[var(--eco-danger-text)]">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{r}</span>
                  </p>
                ))}
                {eligibility.warnings.map((w) => (
                  <p key={w} className="flex items-start gap-1.5 text-[#D97706]">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{w}</span>
                  </p>
                ))}
              </div>

              {actionMsg && (
                <div className="flex items-start gap-2 rounded-lg border border-[var(--eco-emerald-text)]/35 bg-[var(--eco-sage)] px-3 py-2 text-xs text-[var(--eco-ink)]">
                  <CheckCircle2
                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--eco-emerald-text)]"
                    aria-hidden="true"
                  />
                  <span>{actionMsg}</span>
                </div>
              )}
              {actionErr && (
                <div className="rounded-lg border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-3 py-2 text-xs text-[var(--eco-danger-text)]">
                  {actionErr}
                </div>
              )}

              {/* Per-Category Metrics Table */}
              {selectedTestEval && selectedTestEval.per_class_metrics.length > 0 && (
                <div>
                  <h4 className="text-xs font-semibold text-[var(--eco-ink)]">
                    Per-Category Benchmark Metrics ({selectedTestEval.dataset_split} split)
                  </h4>
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-[var(--eco-border)] text-[11px] text-[var(--eco-ink-muted)]">
                          <th className="py-1.5 pr-3 font-semibold">Class</th>
                          <th className="py-1.5 pr-3 font-semibold">Precision</th>
                          <th className="py-1.5 pr-3 font-semibold">Recall</th>
                          <th className="py-1.5 pr-3 font-semibold">mAP50</th>
                          <th className="py-1.5 font-semibold">Support</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--eco-border-subtle)] font-mono tabular-nums">
                        {selectedTestEval.per_class_metrics.map((row) => (
                          <tr key={row.class_name}>
                            <td className="py-1.5 pr-3 font-sans font-medium text-[var(--eco-ink)]">
                              {row.class_name}
                            </td>
                            <td className="py-1.5 pr-3">{fmtPct(row.precision)}</td>
                            <td className="py-1.5 pr-3">{fmtPct(row.recall)}</td>
                            <td className="py-1.5 pr-3">{fmtPct(row.map50)}</td>
                            <td className="py-1.5 text-[var(--eco-ink-muted)]">
                              {row.support ?? "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Confusion Matrix */}
              {selectedTestEval?.confusion_matrix &&
                selectedTestEval.confusion_matrix.labels.length > 0 && (
                  <div>
                    <h4 className="text-xs font-semibold text-[var(--eco-ink)]">
                      Confusion Matrix (Rows = Actual, Columns = Predicted)
                    </h4>
                    <div className="mt-2 overflow-x-auto">
                      <table className="border-collapse font-mono text-[11px] tabular-nums">
                        <thead>
                          <tr>
                            <th className="border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-2 py-1 text-left">
                              Actual \ Pred
                            </th>
                            {selectedTestEval.confusion_matrix.labels.map((label) => (
                              <th
                                key={label}
                                className="border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-2 py-1 font-semibold"
                              >
                                {label.slice(0, 8)}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {selectedTestEval.confusion_matrix.matrix.map((row, rIdx) => (
                            <tr key={rIdx}>
                              <td className="border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-2 py-1 font-semibold">
                                {selectedTestEval.confusion_matrix!.labels[rIdx]?.slice(0, 10) ||
                                  rIdx}
                              </td>
                              {row.map((val, cIdx) => (
                                <td
                                  key={cIdx}
                                  className={`border border-[var(--eco-border-subtle)] px-2 py-1 text-center ${
                                    rIdx === cIdx && val > 0
                                      ? "bg-[var(--eco-sage)] font-bold text-[var(--eco-emerald-text)]"
                                      : val > 0
                                        ? "bg-[var(--eco-danger-bg)]/60 text-[var(--eco-danger-text)]"
                                        : "text-[var(--eco-ink-subtle)]"
                                  }`}
                                >
                                  {val}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
