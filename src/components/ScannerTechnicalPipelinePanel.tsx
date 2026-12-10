import { ChevronDown, ChevronUp, Cpu, Layers, ScanLine, Sparkles } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import type { Language } from "../types/eco";
import type { LocalModelStatus, YoloLocalizationResult } from "../services/yolo";
import type { SobelGradientMap } from "../utils/sobelEdgeDetector";

interface ScannerTechnicalPipelinePanelProps {
  language: Language;
  expanded: boolean;
  onToggle: () => void;
  localModelStatus: LocalModelStatus;
  yoloStatus: "idle" | "loading" | "ready" | "error";
  yoloResult: YoloLocalizationResult | null;
  sobelMap: SobelGradientMap | null;
  modelUsed?: string;
}

export function ScannerTechnicalPipelinePanel({
  language,
  expanded,
  onToggle,
  localModelStatus,
  yoloStatus,
  yoloResult,
  sobelMap,
  modelUsed,
}: ScannerTechnicalPipelinePanelProps) {
  const isBn = language === "bn";

  const localSummary =
    yoloResult
      ? `${yoloResult.proposals.length} region proposals (${Math.round(yoloResult.inferenceTimeMs)} ms · ${
          yoloResult.executionMode === "worker-wasm" ? "Worker WASM" : "Main WASM"
        })`
      : localModelStatus === "ready"
        ? isBn
          ? "/waste_yolo_v2_best.onnx ওয়ার্কার প্রস্তুত"
          : "YOLO Worker (/waste_yolo_v2_best.onnx) ready"
        : localModelStatus === "error"
          ? isBn
            ? "স্থানীয় YOLO মডেল লোড ত্রুটি"
            : "Local YOLO worker error"
          : isBn
            ? "স্থানীয় YOLO মডেল লোড হচ্ছে…"
            : "Warming up YOLO worker…";

  return (
    <section
      aria-label={isBn ? "প্রযুক্তিগত পাইপলাইন বিবরণ" : "Technical Pipeline Details"}
      data-testid="technical-pipeline-panel"
      data-tour="technical-pipeline"
      className="rounded-xl border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)]"
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        data-testid="technical-pipeline-toggle"
        className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--eco-surface-hover)]/60"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <Cpu className="h-4 w-4 shrink-0 text-[var(--eco-emerald-text)]" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[var(--eco-ink)]">
              {isBn
                ? "প্রযুক্তিগত বিবরণ · ৩-স্তরের ওয়ার্কার CV পাইপলাইন"
                : "Technical Details · 3-Layer Worker CV Pipeline"}
            </p>
            <p className="truncate font-mono text-[11px] text-[var(--eco-ink-muted)]">
              {localSummary}
              {sobelMap ? ` · Sobel ${sobelMap.width}×${sobelMap.height}` : ""}
              {modelUsed ? ` · ${modelUsed}` : ""}
            </p>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--eco-ink-muted)]">
          {expanded
            ? isBn
              ? "লুকান"
              : "Hide"
            : isBn
              ? "বিস্তারিত"
              : "Inspect"}
          {expanded ? (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </span>
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden border-t border-[var(--eco-border-subtle)]"
          >
            <div className="space-y-4 p-4">
              {/* Visual 3-Layer Architecture Flow */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--eco-emerald-text)]">
                      <Layers className="h-3 w-3" aria-hidden="true" />
                      Layer A · Local YOLO
                    </span>
                    <span className="font-mono text-[10px] text-[var(--eco-ink-subtle)]">
                      {yoloStatus === "ready" && yoloResult
                        ? `${Math.round(yoloResult.inferenceTimeMs)} ms`
                        : localModelStatus}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs font-semibold text-[var(--eco-ink)]">
                    {isBn
                      ? "ওয়েব ওয়ার্কারে YOLO লোকালাইজেশন"
                      : "Off-Main-Thread YOLO Localization"}
                  </p>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--eco-ink-muted)]">
                    {isBn ? (
                      <>
                        ব্যাকগ্রাউন্ড ওয়েব ওয়ার্কারে{" "}
                        <span className="font-mono text-[11px] text-[var(--eco-ink)]">
                          /waste_yolo_v2_best.onnx
                        </span>{" "}
                        (`1×3×256×256 → 1×13×1344`) চালিয়ে অবজেক্টের অবস্থান প্রস্তাব করে; চূড়ান্ত শ্রেণি নির্ধারণ করে না।
                      </>
                    ) : (
                      <>
                        Runs{" "}
                        <span className="font-mono text-[11px] text-[var(--eco-ink)]">
                          /waste_yolo_v2_best.onnx
                        </span>{" "}
                        in a dedicated Web Worker (`1×3×256×256 → 1×13×1344`) with class-agnostic NMS (conf 0.25, IoU 0.45) to propose candidate bounding boxes without assigning final waste categories.
                      </>
                    )}
                  </p>
                </div>

                <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#0284C7]">
                      <ScanLine className="h-3 w-3" aria-hidden="true" />
                      Layer B · Worker Sobel
                    </span>
                    <span className="font-mono text-[10px] text-[var(--eco-ink-subtle)]">
                      {sobelMap ? `${sobelMap.width}×${sobelMap.height}` : "Non-blocking"}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs font-semibold text-[var(--eco-ink)]">
                    {isBn ? "ব্যাকগ্রাউন্ড Sobel এজ কনট্যুর" : "Non-Blocking Sobel Edge Contours"}
                  </p>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--eco-ink-muted)]">
                    {isBn
                      ? "আলাদা ওয়েব ওয়ার্কারে Sobel গ্র্যাডিয়েন্ট (Gx, Gy) হিসাব করে যাতে মূল স্ক্যানিং বা UI কখনোই আটকে না যায়।"
                      : "Computes Sobel gradient magnitudes (Gx, Gy) inside a separate Web Worker with zero-copy ArrayBuffer transfer so interactive edge thresholding never delays scanning."}
                  </p>
                </div>

                <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--eco-emerald-text)]">
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                      Layer C · Gemini Vision
                    </span>
                    <span className="font-mono text-[10px] text-[var(--eco-ink-subtle)]">
                      {modelUsed || "15s deadline"}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs font-semibold text-[var(--eco-ink)]">
                    {isBn
                      ? "চূড়ান্ত ৮-শ্রেণির ভিশন শ্রেণিবিন্যাস"
                      : "Authoritative 8-Category Vision Classification"}
                  </p>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--eco-ink-muted)]">
                    {isBn
                      ? "সম্পূর্ণ ছবি ও YOLO অবস্থান প্রস্তাব বিশ্লেষণ করে বাদ পড়া বস্তু শনাক্ত করে এবং চূড়ান্ত ৮টি বর্জ্য শ্রেণি ও নিষ্পত্তি নির্দেশিকা দেয়।"
                      : "Inspects the complete 1024px image plus YOLO location proposals, independently detects missed items, and assigns final 8-category labels and disposal guidance under a strict 15-second deadline."}
                  </p>
                </div>
              </div>

              {/* YOLO Localization Diagnostics */}
              {yoloResult && (
                <div className="rounded-lg border border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[var(--eco-ink-muted)]">
                      {isBn
                        ? "YOLO লোকালাইজেশন প্রোপোজাল টেলিমেট্রি"
                        : "YOLO Localization Proposal Telemetry"}
                    </p>
                    <span className="font-mono text-[10.5px] tabular-nums text-[var(--eco-ink-subtle)]">
                      {yoloResult.proposals.length} kept / {yoloResult.rawCount} raw ·{" "}
                      {yoloResult.naturalWidth}×{yoloResult.naturalHeight}px ·{" "}
                      {yoloResult.executionMode}
                    </span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {yoloResult.proposals.length === 0 ? (
                      <span className="text-[11px] text-[var(--eco-ink-muted)]">
                        {isBn
                          ? "কোনো স্থানীয় প্রোপোজাল পাওয়া যায়নি — Gemini সম্পূর্ণ ছবি স্বাধীনভাবে বিশ্লেষণ করেছে।"
                          : "No local YOLO proposals above 0.25 — Gemini Vision inspected the full image independently."}
                      </span>
                    ) : (
                      yoloResult.proposals.map((prop) => (
                        <span
                          key={prop.proposalId}
                          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--eco-border-subtle)] bg-[var(--eco-surface-alt)] px-2 py-1 font-mono text-[11px] tabular-nums text-[var(--eco-ink)]"
                        >
                          <span className="font-semibold text-[var(--eco-emerald-text)]">
                            {prop.proposalId}
                          </span>
                          <span>{Math.round(prop.confidence * 100)}% loc</span>
                          <span className="text-[10px] text-[var(--eco-ink-subtle)]">
                            [{prop.box2d.join(",")}]
                          </span>
                        </span>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
