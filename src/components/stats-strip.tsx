"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

const STATS = [
  { stat: "Under 2s", label: "Prints automatically" },
  { stat: "USB & LAN", label: "Any Windows printer" },
  { stat: "UPI & Cash", label: "Razorpay verified" },
  { stat: "0% Cut", label: "Zero commission" },
] as const;

export function StatsStrip() {
  const containerRef = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
    if (reduced || typeof IntersectionObserver === "undefined") {
      const id = window.requestAnimationFrame(() => setVisible(true));
      return () => window.cancelAnimationFrame(id);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      {
        threshold: 0.35,
        rootMargin: "0px 0px -80px 0px",
      },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <section
      id="stats-strip"
      ref={containerRef}
      className="border-b border-line dark:border-white/[0.09] dark:bg-[#161c2a]"
    >
      <div className="mx-auto max-w-7xl">
        <div className="grid grid-cols-2 md:grid-cols-4 divide-x divide-y md:divide-y-0 divide-line dark:divide-white/[0.08]">
          {STATS.map(({ stat, label }, idx) => (
            <div
              key={label}
              className="px-4 py-7 sm:px-6 sm:py-9 text-center font-sans"
            >
              <div className="overflow-hidden">
                <p
                  style={{ transitionDelay: visible ? `${idx * 100}ms` : "0ms" }}
                  className={cn(
                    "font-sans text-2xl sm:text-3xl font-bold tracking-[-0.03em] text-brand-950 dark:text-white tabular-nums transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]",
                    visible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-full",
                  )}
                >
                  {stat}
                </p>
              </div>
              <div className="overflow-hidden mt-1.5">
                <p
                  style={{ transitionDelay: visible ? `${idx * 100 + 70}ms` : "0ms" }}
                  className={cn(
                    "font-sans text-xs sm:text-sm font-medium tracking-[-0.01em] text-slate-600 dark:text-slate-300 transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]",
                    visible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-full",
                  )}
                >
                  {label}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
