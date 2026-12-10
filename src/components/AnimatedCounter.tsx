import { useEffect, useRef, useState } from "react";

interface AnimatedCounterProps {
  value: number;
  className?: string;
  suffix?: string;
}

export function AnimatedCounter({ value, className = "", suffix = "" }: AnimatedCounterProps) {
  const [display, setDisplay] = useState(value);
  const [hasEnteredView, setHasEnteredView] = useState(false);
  const spanRef = useRef<HTMLSpanElement | null>(null);
  const prevValueRef = useRef<number | null>(null);

  useEffect(() => {
    const el = spanRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setHasEnteredView(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setHasEnteredView(true);
          observer.disconnect();
        }
      },
      { threshold: 0.05 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!hasEnteredView) {
      setDisplay(value);
      return;
    }

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const isInitialReveal = prevValueRef.current === null;
    const start = isInitialReveal ? 0 : prevValueRef.current ?? value;
    const end = value;
    prevValueRef.current = value;

    if (prefersReduced || start === end) {
      setDisplay(end);
      return;
    }

    const duration = isInitialReveal ? 720 : 580;
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const progress = Math.min((now - startTime) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 4);
      setDisplay(Math.round(start + (end - start) * eased));
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value, hasEnteredView]);

  return (
    <span ref={spanRef} className={`tabular-nums ${className}`}>
      {display}
      {suffix}
    </span>
  );
}
