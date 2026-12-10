import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Info,
  Loader2,
  Play,
  RefreshCw,
  Terminal,
  XOctagon,
} from "lucide-react";
import type {
  AiModelVersionRecord,
  AiTrainingExampleRecord,
  AiTrainingRunRecord,
} from "../../types/intelligence";
import {
  ACTIVE_YOLO_MODEL_VERSION,
  summarizeVerifiedDataset,
} from "../../utils/intelligenceValidation";
import {
  cancelQueuedTrainingRun,
  prepareBatchTrainingRun,
  type ExternalRunnerStatus,
} from "../../services/evoIntelligence";

interface TrainingWorkflowPanelProps {
  examples: AiTrainingExampleRecord[];
  runs: AiTrainingRunRecord[];
  models: AiModelVersionRecord[];
  runnerStatus: ExternalRunnerStatus | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}

export const TrainingWorkflowPanel: React.FC<TrainingWorkflowPanelProps> = ({
  examples,
  runs,
  models,
  runnerStatus,
  loading,
  error,
  onRefresh,
}) => {
  const summary = useMemo(() => summarizeVerifiedDataset(examples), [examples]);
  const [targetVersion, setTargetVersion] = useState<string>(
    `waste_yolo_v2_ft_${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`
  );
  const [epochs, setEpochs] = useState<number>(30);
  const [imgSize, setImgSize] = useState<number>(256);
  const [preparing, setPreparing] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);

  const productionModel = useMemo(
    () => models.find((m) => m.status === "production") ?? null,
    [models]
  );
  const latestCandidate = useMemo(
    () => models.find((m) => m.status === "candidate") ?? null,
    [models]
  );

  const examplesSinceLastRun = useMemo(() => {
    const lastCompleted = runs.find(
      (r) => r.status === "completed" || r.status === "running" || r.status === "queued"
    );
    if (!lastCompleted) return summary.uniqueScanRecords;
    const cutoff = lastCompleted.created_at;
    return examples.filter((ex) => ex.is_active && ex.created_at > cutoff).length;
  }, [examples, runs, summary.uniqueScanRecords]);

  const handlePrepareBatch = async () => {
    setPreparing(true);
    setActionErr(null);
    setActionMsg(null);
    const res = await prepareBatchTrainingRun({
      datasetVersion: summary.latestDatasetVersion || "evo-verified-v1",
      baseModelVersion: productionModel?.version_tag || ACTIVE_YOLO_MODEL_VERSION,
      targetModelVersion: targetVersion.trim() || "waste_yolo_v2_candidate",
      trainExampleCount: summary.splitCounts.train,
      valExampleCount: summary.splitCounts.val,
      hyperparameters: {
        imgsz: imgSize,
        epochs,
        batch: 16,
        freeze: 10,
        lr0: 0.001,
        export_format: "onnx",
      },
    });
    setPreparing(false);
    if (!res.ok) {
      setActionErr(res.message || "Failed to prepare dataset training batch.");
      return;
    }
    setActionMsg(
      `Prepared batch training run (${res.data?.id.slice(0, 8)}…) for dataset ${
        summary.latestDatasetVersion || "evo-verified-v1"
      }. Export the dataset ZIP and run training/train_evo_yolo.py on your GPU runner.`
    );
    onRefresh();
  };

  const handleCancelJob = async (runId: string) => {
    setCancellingId(runId);
    setActionErr(null);
    setActionMsg(null);
    const res = await cancelQueuedTrainingRun(runId);
    setCancellingId(null);
    if (!res.ok) {
      setActionErr(res.message || "Could not cancel training run.");
      return;
    }
    setActionMsg(`Cancelled training job ${runId.slice(0, 8)}….`);
    onRefresh();
  };

  return (
    <div className="space-y-5" data-testid="intelligence-training-workflow-panel">
      {/* Honest Model Weights & Runner Feasibility Card */}
      <div className="rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <Cpu className="mt-0.5 h-5 w-5 shrink-0 text-[var(--eco-emerald-text)]" aria-hidden="true" />
            <div>
              <h3 className="text-sm font-semibold text-[var(--eco-ink)]">
                YOLO Batch Fine-Tuning Readiness & Weights Inspection
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-[var(--eco-ink-muted)]">
                {runnerStatus?.message ||
                  "Checking active inference weights and external training runner configuration..."}
              </p>
            </div>
          </div>

          <span
            className={`font-mono text-[11px] font-semibold uppercase ${
              runnerStatus?.configured
                ? "text-[var(--eco-emerald-text)]"
                : "text-[#D97706]"
            }`}
          >
            Runner: {runnerStatus?.configured ? "CONFIGURED" : "EXTERNAL GPU REQUIRED"}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 border-t border-[var(--eco-border-subtle)] pt-3 text-xs sm:grid-cols-3">
          <div>
            <p className="text-[11px] text-[var(--eco-ink-muted)]">Active Browser Model</p>
            <p className="mt-0.5 font-mono font-semibold text-[var(--eco-ink)]">
              {runnerStatus?.activeInferenceArtifact || "/public/waste_yolo_v2_best.onnx"}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-[var(--eco-ink-muted)]">Trainable .pt Base Weights</p>
            <p className="mt-0.5 font-mono font-semibold text-[var(--eco-ink)]">
              {runnerStatus?.baseWeightsAvailableInRepo
                ? "Present in repo"
                : "Not in repo (ONNX export only)"}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-[var(--eco-ink-muted)]">Gemini Vision / Disposal Guide</p>
            <p className="mt-0.5 font-mono font-semibold text-[var(--eco-ink)]">
              Prompt/knowledge only (never YOLO-trained)
            </p>
          </div>
        </div>
      </div>

      {/* Readiness Metrics */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3.5 py-3">
          <p className="text-[11px] text-[var(--eco-ink-muted)]">New Examples Since Last Run</p>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[var(--eco-emerald-text)]">
            {examplesSinceLastRun}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3.5 py-3">
          <p className="text-[11px] text-[var(--eco-ink-muted)]">Available Train / Val</p>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[var(--eco-ink)]">
            {summary.splitCounts.train} / {summary.splitCounts.val}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3.5 py-3">
          <p className="text-[11px] text-[var(--eco-ink-muted)]">Production Model</p>
          <p className="mt-1 truncate font-mono text-sm font-bold text-[var(--eco-ink)]">
            {productionModel?.version_tag || ACTIVE_YOLO_MODEL_VERSION}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3.5 py-3">
          <p className="text-[11px] text-[var(--eco-ink-muted)]">Latest Candidate</p>
          <p className="mt-1 truncate font-mono text-sm font-bold text-[var(--eco-ink)]">
            {latestCandidate?.version_tag || "None registered"}
          </p>
        </div>
      </div>

      {/* Prepare Dataset & Start Training Controls */}
      <div className="space-y-4 rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--eco-ink)]">
              Batch Training Job Preparation
            </h3>
            <p className="mt-0.5 text-xs text-[var(--eco-ink-muted)]">
              Model fine-tuning runs strictly in verified batches (never per single user click) to
              prevent catastrophic forgetting.
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            className="inline-flex min-h-[30px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-1 text-xs font-semibold text-[var(--eco-ink)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            Refresh Runs
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-semibold text-[var(--eco-ink)]">
              Target Candidate Version Tag
            </label>
            <input
              type="text"
              value={targetVersion}
              onChange={(e) => setTargetVersion(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-1.5 font-mono text-xs text-[var(--eco-ink)]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[var(--eco-ink)]">Epochs</label>
            <input
              type="number"
              min={5}
              max={200}
              value={epochs}
              onChange={(e) => setEpochs(Math.max(5, Number(e.target.value) || 30))}
              className="mt-1 w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-1.5 font-mono text-xs text-[var(--eco-ink)]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[var(--eco-ink)]">
              Input Resolution (px)
            </label>
            <select
              value={imgSize}
              onChange={(e) => setImgSize(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-1.5 font-mono text-xs text-[var(--eco-ink)]"
            >
              <option value={256}>256×256 (current Waste YOLO v2 parity)</option>
              <option value={640}>640×640 (high-resolution YOLOv8)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={preparing || summary.splitCounts.train === 0}
            onClick={() => void handlePrepareBatch()}
            className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] disabled:opacity-50"
          >
            {preparing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Prepare Dataset Batch
          </button>

          <button
            type="button"
            disabled={!runnerStatus?.configured}
            title={
              runnerStatus?.configured
                ? "Dispatch to configured external GPU training runner"
                : "Disabled until an external Ultralytics GPU runner (EVO_TRAINING_RUNNER_URL) and base .pt weights are configured"
            }
            className="inline-flex min-h-[36px] cursor-not-allowed items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-4 py-1.5 text-xs font-semibold text-[var(--eco-ink-muted)] opacity-60"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            Start External Training Run
          </button>

          {!runnerStatus?.configured && (
            <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--eco-ink-muted)]">
              <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Use <code>training/train_evo_yolo.py</code> with exported ZIP on a GPU machine.
            </span>
          )}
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
        {(actionErr || error) && (
          <div className="flex items-start gap-2 rounded-lg border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-3 py-2 text-xs text-[var(--eco-danger-text)]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{actionErr || error}</span>
          </div>
        )}
      </div>

      {/* Training Run History Table */}
      <div className="rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] p-5">
        <h3 className="text-sm font-semibold text-[var(--eco-ink)]">
          Training Run History (<code>public.ai_training_runs</code>)
        </h3>
        {runs.length === 0 ? (
          <p className="mt-3 text-xs text-[var(--eco-ink-muted)]">
            No training runs recorded yet. Prepare a dataset batch above once verified examples are
            available.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--eco-border)] text-[11px] text-[var(--eco-ink-muted)]">
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 pr-3 font-semibold">Dataset</th>
                  <th className="py-2 pr-3 font-semibold">Base → Target</th>
                  <th className="py-2 pr-3 font-semibold">Train / Val</th>
                  <th className="py-2 pr-3 font-semibold">Created</th>
                  <th className="py-2 pr-3 font-semibold">Logs / Notes</th>
                  <th className="py-2 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--eco-border-subtle)]">
                {runs.map((run) => (
                  <tr key={run.id}>
                    <td className="py-2.5 pr-3 font-mono text-[11px] font-semibold uppercase text-[var(--eco-emerald-text)]">
                      {run.status}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-[var(--eco-ink)]">
                      {run.dataset_version}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-[var(--eco-ink)]">
                      {run.base_model_version || "—"} → {run.target_model_version || "—"}
                    </td>
                    <td className="py-2.5 pr-3 font-mono tabular-nums text-[var(--eco-ink)]">
                      {run.train_example_count} / {run.val_example_count}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-[var(--eco-ink-muted)]">
                      {new Date(run.created_at).toLocaleDateString()}
                    </td>
                    <td className="max-w-xs truncate py-2.5 pr-3 text-[11px] text-[var(--eco-ink-muted)]">
                      {run.error_message || run.logs || "—"}
                    </td>
                    <td className="py-2.5 text-right">
                      {(run.status === "prepared" || run.status === "queued") && (
                        <button
                          type="button"
                          disabled={cancellingId === run.id}
                          onClick={() => void handleCancelJob(run.id)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-2 py-1 text-[11px] font-semibold text-[var(--eco-danger-text)]"
                        >
                          {cancellingId === run.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                          ) : (
                            <XOctagon className="h-3 w-3" aria-hidden="true" />
                          )}
                          Cancel
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
