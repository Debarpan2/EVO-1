import React, { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  LogOut,
  ShieldCheck,
  UserCheck,
  X,
} from "lucide-react";
import {
  signInSupabaseWithPassword,
  signOutSupabaseSession,
  signUpSupabaseWithPassword,
  type SupabaseUserIdentity,
} from "../../lib/supabase";

interface SupabaseAccountModalProps {
  open: boolean;
  configured: boolean;
  user: SupabaseUserIdentity | null;
  isEvoAdmin: boolean;
  onClose: () => void;
  onAuthChanged: () => void;
  onOpenIntelligence: () => void;
}

export const SupabaseAccountModal: React.FC<SupabaseAccountModalProps> = ({
  open,
  configured,
  user,
  isEvoAdmin,
  onClose,
  onAuthChanged,
  onOpenIntelligence,
}) => {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);

    if (mode === "signin") {
      const res = await signInSupabaseWithPassword(email, password);
      setBusy(false);
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setPassword("");
      setNotice("Signed in successfully.");
      onAuthChanged();
    } else {
      const res = await signUpSupabaseWithPassword(email, password);
      setBusy(false);
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setPassword("");
      setNotice(
        res.needsEmailConfirmation
          ? "Account created. Check your inbox to confirm your email before signing in."
          : "Account created and signed in."
      );
      onAuthChanged();
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    setError(null);
    const res = await signOutSupabaseSession();
    setBusy(false);
    if (!res.ok) {
      setError(res.message || "Sign-out failed.");
      return;
    }
    setNotice("Signed out.");
    onAuthChanged();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="evo-account-modal-title"
      data-testid="supabase-account-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#06150E]/75 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-[var(--eco-border-strong)] bg-[var(--eco-surface)] p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--eco-border-subtle)] pb-3.5">
          <div>
            <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--eco-emerald-text)]">
              EVO Cloud Account
            </p>
            <h2
              id="evo-account-modal-title"
              className="mt-0.5 font-display text-lg font-semibold text-[var(--eco-ink)]"
            >
              Supabase Authentication
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close account modal"
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-[var(--eco-border)] text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {!configured && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] px-3 py-2.5 text-xs text-[var(--eco-warn-text)]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Supabase environment variables (<code>VITE_SUPABASE_URL</code> and{" "}
                <code>VITE_SUPABASE_PUBLISHABLE_KEY</code>) are not configured yet.
              </span>
            </div>
          )}

          {user && (
            <div className="rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] p-3.5 text-xs">
              <div className="flex items-center gap-2 font-semibold text-[var(--eco-ink)]">
                <UserCheck className="h-4 w-4 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                <span>
                  {user.isAnonymous ? "Guest Session (Anonymous)" : user.email || "Signed-in User"}
                </span>
              </div>
              <p className="mt-1 font-mono text-[10px] text-[var(--eco-ink-muted)]">
                UID: {user.userId}
              </p>

              {isEvoAdmin && (
                <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-[var(--eco-emerald-text)]/35 bg-[var(--eco-sage)] px-3 py-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--eco-emerald-text)]">
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    EVO Admin Verified
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenIntelligence();
                    }}
                    className="cursor-pointer rounded-md bg-[var(--eco-emerald)] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[var(--eco-emerald-hover)]"
                  >
                    Open Intelligence
                  </button>
                </div>
              )}

              <div className="mt-3 flex justify-end">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSignOut()}
                  className="inline-flex min-h-[30px] cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3 py-1 text-xs font-semibold text-[var(--eco-ink-muted)] hover:text-[var(--eco-ink)]"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  Sign Out
                </button>
              </div>
            </div>
          )}

          {(!user || user.isAnonymous) && (
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
              <div className="grid grid-cols-2 gap-1 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setMode("signin")}
                  className={`min-h-[30px] cursor-pointer rounded-md font-semibold ${
                    mode === "signin"
                      ? "bg-[var(--eco-emerald)] text-white"
                      : "text-[var(--eco-ink-muted)]"
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => setMode("signup")}
                  className={`min-h-[30px] cursor-pointer rounded-md font-semibold ${
                    mode === "signup"
                      ? "bg-[var(--eco-emerald)] text-white"
                      : "text-[var(--eco-ink-muted)]"
                  }`}
                >
                  Create Account
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--eco-ink)]">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="mt-1 w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-2 text-xs text-[var(--eco-ink)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--eco-ink)]">
                  Password
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 py-2 text-xs text-[var(--eco-ink)] focus:border-[var(--eco-emerald-text)] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={busy || !configured}
                className="inline-flex min-h-[36px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[var(--eco-emerald)] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[var(--eco-emerald-hover)] disabled:opacity-55"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {mode === "signin" ? "Sign In" : "Create Account"}
              </button>
            </form>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-3 py-2 text-xs text-[var(--eco-danger-text)]"
            >
              {error}
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-[var(--eco-emerald-text)]/35 bg-[var(--eco-sage)] px-3 py-2 text-xs text-[var(--eco-ink)]"
            >
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--eco-emerald-text)]"
                aria-hidden="true"
              />
              <span>{notice}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
