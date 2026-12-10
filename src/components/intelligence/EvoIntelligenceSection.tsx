import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  BarChart3,
  Cpu,
  Database,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import {
  signInSupabaseWithPassword,
  signOutSupabaseSession,
} from "../../lib/supabase";
import {
  checkIsEvoAdmin,
  fetchAdminFeedbackQueue,
  fetchAiEvaluationRuns,
  fetchAiModelVersions,
  fetchAiTrainingRuns,
  fetchExternalTrainingRunnerStatus,
  fetchVerifiedTrainingExamples,
  type ExternalRunnerStatus,
} from "../../services/evoIntelligence";
import type {
  AdminFeedbackQueueItem,
  AiEvaluationRunRecord,
  AiModelVersionRecord,
  AiTrainingExampleRecord,
  AiTrainingRunRecord,
} from "../../types/intelligence";
import type { ToastInput } from "../ToastBanner";
import { FeedbackReviewPanel } from "./FeedbackReviewPanel";
import { VerifiedDatasetPanel } from "./VerifiedDatasetPanel";
import { TrainingWorkflowPanel } from "./TrainingWorkflowPanel";
import { ModelPerformancePanel } from "./ModelPerformancePanel";

type IntelligenceTab = "review" | "dataset" | "training" | "performance";

interface EvoIntelligenceSectionProps {
  onAdminStateChange?: (isAdmin: boolean) => void;
  onNotify?: (notice: ToastInput) => void;
}

export const EvoIntelligenceSection: React.FC<EvoIntelligenceSectionProps> = ({
  onAdminStateChange,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<IntelligenceTab>("review");

  // Strict server-side RPC admin verification state
  const [checkingAdmin, setCheckingAdmin] = useState(true);
  const [adminState, setAdminState] = useState<{
    configured: boolean;
    authenticated: boolean;
    isAdmin: boolean;
    userId: string | null;
    email: string | null;
    error?: string;
  }>({
    configured: false,
    authenticated: false,
    isAdmin: false,
    userId: null,
    email: null,
  });

  // Email/Password sign-in form for Supabase Auth
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Admin data states
  const [feedbackQueue, setFeedbackQueue] = useState<AdminFeedbackQueueItem[]>([]);
  const [loadingFeedback, setLoadingFeedback] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  const [trainingExamples, setTrainingExamples] = useState<AiTrainingExampleRecord[]>([]);
  const [loadingDataset, setLoadingDataset] = useState(false);
  const [datasetError, setDatasetError] = useState<string | null>(null);

  const [trainingRuns, setTrainingRuns] = useState<AiTrainingRunRecord[]>([]);
  const [loadingRuns, setLoadingRuns] = useState(false);
  const [runsError, setRunsError] = useState<string | null>(null);

  const [models, setModels] = useState<AiModelVersionRecord[]>([]);
  const [evaluations, setEvaluations] = useState<AiEvaluationRunRecord[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);

  const [runnerStatus, setRunnerStatus] = useState<ExternalRunnerStatus | null>(null);

  const loadAllAdminData = useCallback(async () => {
    setLoadingFeedback(true);
    setLoadingDataset(true);
    setLoadingRuns(true);
    setLoadingModels(true);

    const [fbRes, dsRes, runsRes, modelsRes, evalsRes, runner] = await Promise.all([
      fetchAdminFeedbackQueue({ status: "all", limit: 150 }),
      fetchVerifiedTrainingExamples(),
      fetchAiTrainingRuns(),
      fetchAiModelVersions(),
      fetchAiEvaluationRuns(),
      fetchExternalTrainingRunnerStatus(),
    ]);

    setFeedbackQueue(fbRes.ok && fbRes.data ? fbRes.data : []);
    setFeedbackError(fbRes.ok ? null : fbRes.message || "Failed to load feedback queue.");
    setLoadingFeedback(false);

    setTrainingExamples(dsRes.ok && dsRes.data ? dsRes.data : []);
    setDatasetError(dsRes.ok ? null : dsRes.message || "Failed to load verified dataset.");
    setLoadingDataset(false);

    setTrainingRuns(runsRes.ok && runsRes.data ? runsRes.data : []);
    setRunsError(runsRes.ok ? null : runsRes.message || "Failed to load training runs.");
    setLoadingRuns(false);

    setModels(modelsRes.ok && modelsRes.data ? modelsRes.data : []);
    setEvaluations(evalsRes.ok && evalsRes.data ? evalsRes.data : []);
    setModelsError(
      !modelsRes.ok
        ? modelsRes.message || "Failed to load model registry."
        : !evalsRes.ok
          ? evalsRes.message || "Failed to load evaluation runs."
          : null
    );
    setLoadingModels(false);

    setRunnerStatus(runner);
  }, []);

  const verifyAdminAccess = useCallback(async () => {
    setCheckingAdmin(true);
    const result = await checkIsEvoAdmin();
    setAdminState(result);
    onAdminStateChange?.(result.isAdmin);
    setCheckingAdmin(false);
    if (result.isAdmin) {
      await loadAllAdminData();
    }
  }, [loadAllAdminData, onAdminStateChange]);

  useEffect(() => {
    void verifyAdminAccess();
  }, [verifyAdminAccess]);

  const handleAdminSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setSigningIn(true);
    setAuthError(null);
    const res = await signInSupabaseWithPassword(email, password);
    setSigningIn(false);
    if (!res.ok) {
      setAuthError(res.message);
      return;
    }
    setPassword("");
    await verifyAdminAccess();
  };

  const handleSignOut = async () => {
    await signOutSupabaseSession();
    setFeedbackQueue([]);
    setTrainingExamples([]);
    setTrainingRuns([]);
    setModels([]);
    setEvaluations([]);
    await verifyAdminAccess();
  };

  return (
    <section
      id="intelligence"
      data-testid="evo-intelligence-section"
      className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--eco-border-subtle)] pb-5">
        <div>
          <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--eco-emerald-text)]">
            EVO INTELLIGENCE · HUMAN-VERIFIED AI LEARNING SYSTEM
          </p>
          <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-[var(--eco-ink)] sm:text-3xl">
            Administrator Review & Model Lifecycle Centre
          </h1>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[var(--eco-ink-muted)]">
            Review user AI corrections, verify image-level YOLO annotations, manage consented
            training datasets, track batch fine-tuning, and gate model promotions via independent
            benchmarks.
          </p>
        </div>

        {adminState.authenticated && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3.5 py-2 text-xs">
            <div>
              <p className="font-medium text-[var(--eco-ink)]">
                {adminState.email || `User ${adminState.userId?.slice(0, 8)}…`}
              </p>
              <p className="font-mono text-[10px] text-[var(--eco-emerald-text)]">
                {adminState.isAdmin
                  ? "Verified via public.is_evo_admin()"
                  : "Standard User (Non-Admin)"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="inline-flex min-h-[30px] cursor-pointer items-center gap-1 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-2.5 py-1 text-[11px] font-semibold text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Sign Out
            </button>
          </div>
        )}
      </div>

      {/* Loading Gate */}
      {checkingAdmin ? (
        <div className="mt-8 flex items-center justify-center gap-2 rounded-2xl border border-[var(--eco-border)] bg-[var(--eco-surface)] py-16 text-xs text-[var(--eco-ink-muted)]">
          <Loader2 className="h-4 w-4 animate-spin text-[var(--eco-emerald-text)]" aria-hidden="true" />
          Verifying administrator privileges via <code>public.is_evo_admin()</code>…
        </div>
      ) : !adminState.isAdmin ? (
        /* Strict Non-Admin / Sign-In Access Gate */
        <div
          data-testid="intelligence-access-gate"
          className="mx-auto mt-8 max-w-lg rounded-2xl border border-[var(--eco-border-strong)] bg-[var(--eco-surface)] p-6"
        >
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] text-[var(--eco-emerald-text)]">
              <Lock className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[var(--eco-ink)]">
                Administrator Access Required
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[var(--eco-ink-muted)]">
                EVO Intelligence is restricted to accounts verified by{" "}
                <code>public.is_evo_admin()</code> in <code>public.evo_admins</code>. Users cannot
                self-promote from the browser.
              </p>
            </div>
          </div>

          {!adminState.configured && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-xl border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] px-3.5 py-2.5 text-xs text-[var(--eco-warn-text)]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {adminState.error ||
                  "Supabase public configuration (VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY) is not configured in this environment."}
              </span>
            </div>
          )}

          {adminState.authenticated && !adminState.isAdmin && (
            <div
              role="alert"
              data-testid="intelligence-denied-banner"
              className="mt-4 flex items-start gap-2 rounded-xl border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-3.5 py-2.5 text-xs text-[var(--eco-danger-text)]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Signed in as <strong>{adminState.email || adminState.userId}</strong>, which is not
                authorized in <code>public.evo_admins</code>. Sign in with an administrator account
                below.
              </span>
            </div>
          )}

          <form onSubmit={(e) => void handleAdminSignIn(e)} className="mt-5 space-y-3">
            <div>
              <label
                htmlFor="evo-admin-email"
                className="block text-xs font-semibold text-[var(--eco-ink)]"
              >
                Supabase Admin Email
              </label>
              <input
                id="evo-admin-email"
                type="email"
                required
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@evo.org"
                className="mt-1 w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-2 text-xs text-[var(--eco-ink)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="evo-admin-password"
                className="block text-xs font-semibold text-[var(--eco-ink)]"
              >
                Password
              </label>
              <input
                id="evo-admin-password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-2 text-xs text-[var(--eco-ink)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
              />
            </div>

            {authError && (
              <div
                role="alert"
                className="rounded-lg border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-3 py-2 text-xs text-[var(--eco-danger-text)]"
              >
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={signingIn || !adminState.configured}
              data-testid="admin-signin-submit-btn"
              className="inline-flex min-h-[38px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] disabled:cursor-not-allowed disabled:opacity-55"
            >
              {signingIn ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Sign In & Verify Admin Access
            </button>
          </form>
        </div>
      ) : (
        /* Verified Admin Workspace */
        <div className="mt-5 space-y-5">
          {/* Sub-navigation Tabs */}
          <div
            role="tablist"
            aria-label="EVO Intelligence Modules"
            className="flex flex-wrap items-center gap-2 border-b border-[var(--eco-border)] pb-3"
          >
            {[
              {
                id: "review" as const,
                label: "FEEDBACK REVIEW",
                icon: SlidersHorizontal,
                count: feedbackQueue.filter((f) => f.feedback.status === "pending").length,
              },
              {
                id: "dataset" as const,
                label: "VERIFIED DATASET",
                icon: Database,
                count: trainingExamples.filter((e) => e.is_active).length,
              },
              {
                id: "training" as const,
                label: "TRAINING WORKFLOW",
                icon: Cpu,
                count: trainingRuns.length,
              },
              {
                id: "performance" as const,
                label: "MODEL PERFORMANCE",
                icon: BarChart3,
                count: models.length,
              },
            ].map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveTab(tab.id)}
                  data-testid={`intelligence-tab-${tab.id}`}
                  className={`inline-flex min-h-[36px] cursor-pointer items-center gap-2 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    isActive
                      ? "border-[var(--eco-emerald)] bg-[var(--eco-emerald)] text-white"
                      : "border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink-muted)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-ink)]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{tab.label}</span>
                  <span
                    className={`font-mono text-[10px] tabular-nums ${
                      isActive ? "text-white/90" : "text-[var(--eco-ink-subtle)]"
                    }`}
                  >
                    ({tab.count})
                  </span>
                </button>
              );
            })}

            <div className="ml-auto hidden items-center gap-1.5 font-mono text-[11px] text-[var(--eco-emerald-text)] sm:inline-flex">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>RLS & RPC Protected</span>
            </div>
          </div>

          {activeTab === "review" && (
            <FeedbackReviewPanel
              items={feedbackQueue}
              loading={loadingFeedback}
              error={feedbackError}
              onRefresh={() => void loadAllAdminData()}
              onReviewCompleted={(msg) => {
                onNotify?.({
                  type: "success",
                  title: "Review recorded",
                  message: msg,
                });
                void loadAllAdminData();
              }}
            />
          )}

          {activeTab === "dataset" && (
            <VerifiedDatasetPanel
              examples={trainingExamples}
              loading={loadingDataset}
              error={datasetError}
              onRefresh={() => void loadAllAdminData()}
            />
          )}

          {activeTab === "training" && (
            <TrainingWorkflowPanel
              examples={trainingExamples}
              runs={trainingRuns}
              models={models}
              runnerStatus={runnerStatus}
              loading={loadingRuns}
              error={runsError}
              onRefresh={() => void loadAllAdminData()}
            />
          )}

          {activeTab === "performance" && (
            <ModelPerformancePanel
              models={models}
              evaluations={evaluations}
              loading={loadingModels}
              error={modelsError}
              onRefresh={() => void loadAllAdminData()}
              onPromoted={(msg) => {
                onNotify?.({
                  type: "success",
                  title: "Model version promoted",
                  message: msg,
                });
                void loadAllAdminData();
              }}
            />
          )}
        </div>
      )}
    </section>
  );
};
