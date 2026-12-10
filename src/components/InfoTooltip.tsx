import { useEffect, useId, useRef, useState } from "react";
import { HelpCircle } from "lucide-react";

interface InfoTooltipProps {
  label: string;
  title?: string;
  body: string;
  align?: "left" | "center" | "right";
  testId?: string;
}

export function InfoTooltip({
  label,
  title,
  body,
  align = "center",
  testId,
}: InfoTooltipProps) {
  const [open, setOpen] = useState(false);
  const tooltipId = useId();
  const rootRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const alignClass =
    align === "left"
      ? "left-0"
      : align === "right"
        ? "right-0"
        : "left-1/2 -translate-x-1/2";

  return (
    <span
      ref={rootRef}
      className="relative inline-flex items-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        onFocus={() => setOpen(true)}
        onBlur={(e) => {
          if (!rootRef.current?.contains(e.relatedTarget as Node)) {
            setOpen(false);
          }
        }}
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? tooltipId : undefined}
        data-testid={testId}
        className="inline-flex h-8 w-8 sm:h-5 sm:w-5 cursor-pointer items-center justify-center rounded-full text-[var(--eco-ink-subtle)] transition-colors hover:bg-[var(--eco-sage)] hover:text-[var(--eco-emerald-text)] focus-visible:text-[var(--eco-emerald-text)]"
      >
        <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
      </button>

      {open && (
        <span
          id={tooltipId}
          role="tooltip"
          className={`pointer-events-auto absolute top-full z-50 mt-2 w-60 rounded-xl border border-[var(--eco-focus-card-border)] bg-[var(--eco-focus-card)] p-3 text-left text-[11.5px] leading-relaxed text-[#E6F0EA] shadow-xl sm:w-64 ${alignClass}`}
        >
          {title && (
            <span className="mb-1 block font-semibold text-white">
              {title}
            </span>
          )}
          <span className="block text-[#B8CBC0]">{body}</span>
        </span>
      )}
    </span>
  );
}
