import React, { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Loader2, ShieldAlert } from "lucide-react";
import { PublicGeminiKeySlot, useGeminiSession } from "../context/GeminiSessionContext";

interface GeminiKeySwitcherProps {
  variant: "scanner" | "chat";
}

function formatResetHint(quotaResetAt: string | null): string {
  if (!quotaResetAt) return "Quota paused";
  const ms = Date.parse(quotaResetAt) - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return "Quota paused";
  const mins = Math.ceil(ms / 60_000);
  if (mins < 60) return `Paused · ${mins}m`;
  const hrs = Math.ceil(mins / 60);
  return `Paused · ${hrs}h`;
}

export const GeminiKeySwitcher: React.FC<GeminiKeySwitcherProps> = ({ variant }) => {
  const {
    activeSlot,
    availableSlots,
    isSwitchingKey,
    switchError,
    selectApiKey,
    refreshSessionSlots,
    clearSwitchError,
  } = useGeminiSession();

  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        clearSwitchError();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        clearSwitchError();
      }
    };

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, clearSwitchError]);

  const slotsToRender: PublicGeminiKeySlot[] =
    availableSlots.length > 0
      ? availableSlots
      : activeSlot !== null
        ? [{ slot: activeSlot, status: "ready", isActive: true, quotaResetAt: null }]
        : [];

  if (activeSlot === null && slotsToRender.length === 0) {
    return null;
  }

  const handleToggle = () => {
    const nextOpen = !open;
    setOpen(nextOpen);
    clearSwitchError();
    if (nextOpen) {
      void refreshSessionSlots();
    }
  };

  const handleSelect = async (slotItem: PublicGeminiKeySlot) => {
    if (isSwitchingKey || slotItem.status !== "ready") return;
    if (slotItem.slot === activeSlot) {
      setOpen(false);
      return;
    }
    const result = await selectApiKey(slotItem.slot);
    if (result.ok) {
      setOpen(false);
    }
  };

  const isChat = variant === "chat";
  const labelText = activeSlot !== null ? `API Key ${activeSlot}` : "Select Key";

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      <button
        type="button"
        onClick={handleToggle}
        disabled={isSwitchingKey}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Switch Gemini API key (currently ${labelText})`}
        data-testid={
          isChat ? "gemini-key-switcher-chat" : "gemini-key-switcher-scanner"
        }
        className={
          isChat
            ? "inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[#D9F99D] transition-colors duration-150 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#84CC16] whitespace-nowrap shrink-0"
            : "inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--eco-emerald-text)] transition-colors duration-150 hover:bg-[var(--eco-emerald-tint)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--eco-emerald)] whitespace-nowrap shrink-0"
        }
      >
        {isSwitchingKey ? (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
        ) : null}
        <span data-testid={isChat ? "gemini-active-api-key-chat" : "gemini-active-api-key"}>
          {labelText}
        </span>
        <ChevronDown
          className={`h-3 w-3 shrink-0 opacity-75 transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Choose Gemini API key"
          data-testid={
            isChat ? "gemini-key-menu-chat" : "gemini-key-menu-scanner"
          }
          className={`absolute top-full z-50 mt-1.5 w-60 rounded-xl border border-[var(--eco-border-strong)] bg-[var(--eco-surface)] p-1.5 text-[var(--eco-ink)] shadow-[0_12px_32px_rgba(12,35,26,0.18)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.55)] ${
            isChat ? "left-0" : "left-0 sm:left-auto sm:right-0"
          }`}
        >
          <div className="flex items-center justify-between px-2 py-1 text-[11px] font-medium text-[var(--eco-ink-muted)]">
            <span>Switch Gemini Key</span>
            <span className="font-mono text-[10px] tabular-nums opacity-80">
              {slotsToRender.length} configured
            </span>
          </div>

          <div className="my-1 h-px bg-[var(--eco-border)]" />

          <div className="space-y-0.5">
            {slotsToRender.map((item) => {
              const isSelected = item.slot === activeSlot;
              const isDisabled = item.status !== "ready" || isSwitchingKey;
              const statusText =
                item.status === "ready"
                  ? isSelected
                    ? "Active"
                    : "Ready"
                  : item.status === "quota_paused"
                    ? formatResetHint(item.quotaResetAt)
                    : "Unavailable";

              return (
                <button
                  key={item.slot}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={isDisabled}
                  data-testid={`gemini-key-option-${item.slot}`}
                  onClick={() => void handleSelect(item)}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors duration-150 ${
                    isSelected
                      ? "bg-[var(--eco-emerald-tint)] font-semibold text-[var(--eco-emerald-text)]"
                      : isDisabled
                        ? "cursor-not-allowed opacity-55 text-[var(--eco-ink-muted)]"
                        : "cursor-pointer text-[var(--eco-ink)] hover:bg-[var(--eco-surface-alt)]"
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 font-mono font-semibold tabular-nums whitespace-nowrap">
                    {isSelected ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-[var(--eco-emerald-text)]" aria-hidden="true" />
                    ) : (
                      <span className="inline-block h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    )}
                    API Key {item.slot}
                  </span>

                  <span
                    className={`text-[11px] font-medium whitespace-nowrap ${
                      item.status === "ready"
                        ? isSelected
                          ? "text-[var(--eco-emerald-text)]"
                          : "text-[var(--eco-ink-muted)]"
                        : item.status === "quota_paused"
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-red-600 dark:text-red-400"
                    }`}
                  >
                    {statusText}
                  </span>
                </button>
              );
            })}
          </div>

          {switchError && (
            <div
              role="alert"
              className="mt-1.5 flex items-start gap-1.5 rounded-lg border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] px-2 py-1.5 text-[11px] text-[var(--eco-danger-text)]"
            >
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{switchError}</span>
            </div>
          )}

          <div className="mt-1.5 border-t border-[var(--eco-border)] px-2 pt-1.5 text-[10px] leading-snug text-[var(--eco-ink-muted)]">
            {slotsToRender.length > 1
              ? "Auto-failover stays active if your selected key hits a daily quota limit."
              : "Only 1 key is configured on this server. Auto-failover activates when multiple keys are configured."}
          </div>
        </div>
      )}
    </div>
  );
};
