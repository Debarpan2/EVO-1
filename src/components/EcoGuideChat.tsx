import { useEffect, useRef, useState } from "react";
import { ArrowUp, MessageSquare, Recycle, RotateCcw, WifiOff, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import type { ChatMessage, Language } from "../types/eco";
import { ECO_EASE, ECO_SPRING } from "../utils/motionPresets";
import { useGeminiSession } from "../context/GeminiSessionContext";
import { GeminiKeySwitcher } from "./GeminiKeySwitcher";

interface EcoGuideChatProps {
  language?: Language;
  recentItemLabel: string | null;
  externalRequest?: { id: number; prompt: string } | null;
  isOnline?: boolean;
}

function stripMarkdownBold(text: string): string {
  return text.replace(/\*{1,2}([^*\n]+)\*{1,2}/g, "$1");
}

export function EcoGuideChat({
  language = "en",
  recentItemLabel,
  externalRequest,
  isOnline = true,
}: EcoGuideChatProps) {
  const isBn = language === "bn";
  const geminiSession = useGeminiSession();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "model",
      text: "Hello! I'm EvoGuide. Ask me about waste sorting, multi-item segregation, resin codes, composting, battery disposal, or local recycling practices.",
      timestamp: "",
    },
  ]);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const lastHandledReqIdRef = useRef<number>(0);

  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
      if (isOnline) {
        void geminiSession.ensurePreflight();
      }
    }
  }, [open, isOnline, geminiSession.ensurePreflight]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  const suggestions = recentItemLabel
    ? isBn
      ? [
          `${recentItemLabel.slice(0, 32)} কীভাবে প্রস্তুত করব?`,
          "প্লাস্টিক রেজিন কোড কীভাবে কাজ করে?",
          "ব্যাটারি নিরাপদে কোথায় ফেলব?",
        ]
      : [
          `How should I prep ${recentItemLabel.slice(0, 42)}?`,
          "How do plastic resin codes work?",
          "How do I dispose of batteries safely?",
        ]
    : isBn
      ? [
          "প্লাস্টিকের বোতল সঠিকভাবে কীভাবে রিসাইকেল করব?",
          "ঘরে কম্পোস্টিংয়ে কী কী দেওয়া যায়?",
          "পুরোনো ব্যাটারি নিরাপদে কীভাবে ফেলব?",
        ]
      : [
          "How do I recycle plastic bottles properly?",
          "What can go into home composting?",
          "How do I dispose of old batteries?",
        ];

  const sendQuestion = async (rawText: string) => {
    const cleaned = rawText.trim();
    if (!cleaned || loading) return;

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      text: cleaned,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    if (!isOnline) {
      setLastFailedPrompt(cleaned);
      setInput("");
      setMessages((prev) => [
        ...prev,
        userMsg,
        {
          id: `err-${Date.now() + 1}`,
          role: "model",
          text: isBn
            ? "EvoGuide ব্যবহার করতে সক্রিয় ইন্টারনেট সংযোগ প্রয়োজন। সংযোগ ফিরে এলে পুনরায় চেষ্টা করুন।"
            : "EvoGuide requires an active internet connection. Reconnect and tap Retry to send your question.",
          timestamp: "",
        },
      ]);
      return;
    }

    const historyPayload = messages
      .filter((m) => m.id !== "welcome" && !m.id.startsWith("err-"))
      .slice(-10)
      .map((m) => ({ role: m.role, text: m.text }));

    setLastFailedPrompt(null);
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setLoading(true);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 35_000);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "EVO-Client",
        },
        signal: controller.signal,
        body: JSON.stringify({
          message: cleaned,
          history: historyPayload,
          recentItem: recentItemLabel ?? undefined,
        }),
      });

      let data: {
        success?: boolean;
        answer?: string;
        activeSlot?: number | null;
        error?: string;
      } = {};
      try {
        data = (await response.json()) as typeof data;
      } catch {
        throw new Error(
          isBn
            ? "EvoGuide অপ্রত্যাশিত সার্ভার উত্তর পেয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।"
            : "EvoGuide received an unexpected server response. Please try again."
        );
      }

      if (!response.ok || !data.answer) {
        throw new Error(
          data.error ||
            (isBn
              ? "EvoGuide সাময়িকভাবে অনুপলব্ধ রয়েছে।"
              : "EvoGuide is temporarily unavailable.")
        );
      }

      if (typeof data.activeSlot === "number") {
        geminiSession.reportActiveSlot(data.activeSlot);
      }

      setLastFailedPrompt(null);
      setMessages((prev) => [
        ...prev,
        {
          id: `bot-${Date.now()}`,
          role: "model",
          text: stripMarkdownBold(data.answer as string),
          timestamp: new Date().toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          }),
        },
      ]);
    } catch (err) {
      setLastFailedPrompt(cleaned);
      const msg =
        err instanceof DOMException && err.name === "AbortError"
          ? isBn
            ? "EvoGuide উত্তর দিতে বেশি সময় নিচ্ছে। অনুগ্রহ করে আবার চেষ্টা করুন।"
            : "EvoGuide took too long to respond. Please try asking again."
          : err instanceof Error
            ? err.message
            : isBn
              ? "EvoGuide এই মুহূর্তে উত্তর দিতে পারেনি। একটু পরে আবার চেষ্টা করুন।"
              : "EvoGuide could not respond right now. Please try again shortly.";

      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "model",
          text: msg,
          timestamp: "",
        },
      ]);
    } finally {
      window.clearTimeout(timeoutId);
      setLoading(false);
    }
  };

  const sendQuestionRef = useRef(sendQuestion);
  sendQuestionRef.current = sendQuestion;

  useEffect(() => {
    if (!externalRequest || externalRequest.id === lastHandledReqIdRef.current) return;
    lastHandledReqIdRef.current = externalRequest.id;
    setOpen(true);
    void sendQuestionRef.current(externalRequest.prompt);
  }, [externalRequest]);

  return (
    <div className="fixed bottom-3 right-3 z-50 sm:bottom-6 sm:right-6">
      <AnimatePresence>
        {open && (
          <motion.section
            initial={{ opacity: 0, y: 18, scale: 0.93 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 14, scale: 0.94 }}
            transition={ECO_SPRING}
            style={{ transformOrigin: "bottom right" }}
            aria-label="EvoGuide AI Assistant"
            className="mb-3 flex h-[min(480px,72dvh)] max-h-[80dvh] w-[calc(100vw-1.5rem)] max-w-[380px] flex-col overflow-hidden rounded-2xl border border-[var(--eco-focus-card-border)] bg-[var(--eco-surface)] shadow-[0_24px_60px_rgba(12,35,26,0.28)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.5)]"
          >
            {/* Deep Forest Header */}
            <div className="flex items-center justify-between border-b border-[var(--eco-focus-card-border)] bg-[var(--eco-focus-card)] px-4 py-3.5 text-white">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#84CC16] text-[#0C231A]">
                  <Recycle className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold leading-tight">EvoGuide</h3>
                  <div className="flex flex-wrap items-center gap-1 text-[11px] text-[#A6BEB0]">
                    <span>
                      {isBn ? "বর্জ্য পৃথকীকরণ ও রিসাইক্লিং সহায়ক" : "Waste sorting & recycling assistant"}
                    </span>
                    {(geminiSession.activeSlot !== null || geminiSession.availableSlots.length > 0) && (
                      <>
                        <span aria-hidden="true" className="opacity-60">·</span>
                        <GeminiKeySwitcher variant="chat" />
                      </>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={isBn ? "EvoGuide বন্ধ করুন" : "Close EvoGuide assistant"}
                className="eco-btn flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg text-[#A6BEB0] hover:bg-[var(--eco-focus-card-hover)] hover:text-white sm:h-8 sm:w-8"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Messages */}
            <div className="flex-1 space-y-3 overflow-y-auto bg-[var(--eco-surface-alt)] p-4">
              {messages.map((msg, idx) => {
                const isError = msg.id.startsWith("err-");
                const isLatestError = isError && idx === messages.length - 1 && Boolean(lastFailedPrompt);
                const renderedText =
                  msg.id === "welcome"
                    ? isBn
                      ? "হ্যালো! আমি EvoGuide। বর্জ্য পৃথকীকরণ, প্লাস্টিক রেজিন কোড, কম্পোস্টিং, ব্যাটারি নিষ্পত্তি বা রিসাইক্লিং নিয়ম সম্পর্কে আমাকে প্রশ্ন করুন।"
                      : msg.text
                    : msg.text;
                return (
                  <motion.div
                    key={msg.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.16, ease: ECO_EASE }}
                    className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
                  >
                    <div
                      className={`max-w-[85%] whitespace-pre-line rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                        msg.role === "user"
                          ? "bg-[var(--eco-emerald)] font-medium text-white"
                          : isError
                            ? "border border-[var(--eco-danger-border)] bg-[var(--eco-danger-bg)] text-[var(--eco-danger-text)]"
                            : "border border-[var(--eco-border)] bg-[var(--eco-surface)] text-[var(--eco-ink)]"
                      }`}
                    >
                      <p>{renderedText}</p>
                      {isLatestError && lastFailedPrompt && (
                        <button
                          type="button"
                          disabled={loading || !isOnline}
                          data-testid="ecoguide-retry-btn"
                          onClick={() => void sendQuestion(lastFailedPrompt)}
                          className="eco-btn mt-2 inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--eco-danger-border)] bg-[var(--eco-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] disabled:cursor-not-allowed disabled:opacity-55"
                        >
                          <RotateCcw className="h-3 w-3" aria-hidden="true" />
                          <span>{isBn ? "পুনরায় চেষ্টা" : "Retry"}</span>
                        </button>
                      )}
                    </div>
                  </motion.div>
                );
              })}

              {loading && (
                <motion.div
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="flex justify-start"
                >
                  <div className="inline-flex items-center gap-2 rounded-xl border border-[var(--eco-border)] bg-[var(--eco-surface)] px-3.5 py-2.5 text-xs text-[var(--eco-ink-muted)]">
                    <span>{isBn ? "EvoGuide ভাবছে" : "EvoGuide is thinking"}</span>
                    <span className="inline-flex items-center gap-1" aria-hidden="true">
                      {[0, 1, 2].map((dot) => (
                        <motion.span
                          key={dot}
                          animate={{ opacity: [0.3, 1, 0.3], y: [0, -2, 0] }}
                          transition={{
                            duration: 0.9,
                            repeat: Infinity,
                            delay: dot * 0.15,
                          }}
                          className="h-1.5 w-1.5 rounded-full bg-[var(--eco-emerald-text)]"
                        />
                      ))}
                    </span>
                  </div>
                </motion.div>
              )}
              <div ref={scrollEndRef} />
            </div>

            {/* Quick Suggestion Prompts */}
            <div className="flex gap-1.5 overflow-x-auto border-t border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] px-3 py-2">
              {suggestions.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={loading}
                  onClick={() => void sendQuestion(prompt)}
                  className="eco-btn inline-flex min-h-[36px] shrink-0 cursor-pointer items-center rounded-md border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-2.5 py-1 text-[11px] font-medium text-[var(--eco-ink)] hover:border-[var(--eco-emerald-text)] hover:text-[var(--eco-emerald-text)] disabled:opacity-50 sm:min-h-0"
                >
                  {prompt.length > 34 ? `${prompt.slice(0, 34)}…` : prompt}
                </button>
              ))}
            </div>

            {!isOnline && (
              <div
                role="alert"
                data-testid="ecoguide-offline-notice"
                className="flex items-center gap-2 border-t border-[var(--eco-warn-border)] bg-[var(--eco-warn-bg)] px-3 py-1.5 text-[11px] font-medium text-[var(--eco-warn-text)]"
              >
                <WifiOff className="h-3 w-3 shrink-0 text-[var(--eco-warn-accent)]" aria-hidden="true" />
                <span>
                  {isBn
                    ? "অফলাইন — EvoGuide প্রশ্ন পাঠাতে পুনরায় সংযোগ দিন।"
                    : "Offline — reconnect to send EvoGuide questions."}
                </span>
              </div>
            )}

            {/* Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendQuestion(input);
              }}
              className="flex items-center gap-2 border-t border-[var(--eco-border-subtle)] bg-[var(--eco-surface)] p-3"
            >
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  isBn
                    ? "বর্জ্য পৃথকীকরণ বা বিন সম্পর্কে জিজ্ঞাসা করুন…"
                    : "Ask about sorting, bins, or disposal…"
                }
                maxLength={500}
                disabled={loading}
                aria-label={isBn ? "EvoGuide-কে একটি প্রশ্ন করুন" : "Ask EvoGuide a question"}
                className="min-h-[40px] flex-1 rounded-lg border border-[var(--eco-border)] bg-[var(--eco-surface-alt)] px-3 text-xs text-[var(--eco-ink)] transition-colors placeholder:text-[var(--eco-ink-subtle)] focus:border-[var(--eco-emerald-text)] focus:bg-[var(--eco-surface)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={loading || !input.trim()}
                aria-label={isBn ? "EvoGuide-এ বার্তা পাঠান" : "Send message to EvoGuide"}
                className="group eco-btn flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-[var(--eco-emerald)] text-white hover:bg-[var(--eco-emerald-hover)] disabled:cursor-not-allowed disabled:bg-[var(--eco-sage-strong)] disabled:text-[var(--eco-ink-subtle)]"
              >
                <ArrowUp className="eco-icon-hover h-4 w-4" />
              </button>
            </form>
          </motion.section>
        )}
      </AnimatePresence>

      {/* Deep Forest Floating Launcher */}
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-label={
          open
            ? isBn
              ? "EvoGuide সহায়ক বন্ধ করুন"
              : "Close EvoGuide assistant"
            : isBn
              ? "EvoGuide সহায়ক খুলুন"
              : "Open EvoGuide assistant"
        }
        className="group eco-btn ml-auto flex h-12 cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--eco-focus-card-border)] bg-[var(--eco-focus-card)] px-4 text-xs font-semibold text-white shadow-[0_12px_30px_rgba(12,35,26,0.28)] hover:bg-[var(--eco-focus-card-hover)] dark:shadow-[0_12px_30px_rgba(0,0,0,0.45)]"
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={open ? "close" : "chat"}
            initial={{ opacity: 0, rotate: -20, scale: 0.8 }}
            animate={{ opacity: 1, rotate: 0, scale: 1 }}
            exit={{ opacity: 0, rotate: 20, scale: 0.8 }}
            transition={{ duration: 0.14 }}
            className="flex items-center justify-center"
          >
            {open ? (
              <X className="eco-icon-hover h-4 w-4 text-[#A3E635]" aria-hidden="true" />
            ) : (
              <MessageSquare className="eco-icon-hover h-4 w-4 text-[#A3E635]" aria-hidden="true" />
            )}
          </motion.span>
        </AnimatePresence>
        <span>{isBn ? "EvoGuide-কে জিজ্ঞাসা করুন" : "Ask EvoGuide"}</span>
      </button>
    </div>
  );
}
