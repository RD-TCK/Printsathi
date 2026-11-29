"use client";

import Link from "next/link";
import { Menu, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { Logo } from "@/components/ui/logo";
import { cn } from "@/lib/utils";

export function SiteHeader({ heroSurface = false }: { heroSurface?: boolean }) {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    let rafId = 0;
    const updateScrollState = () => {
      rafId = 0;
      const y = window.scrollY;
      setScrolled((prev) => (prev ? y > 10 : y > 24));
    };

    const handleScroll = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(updateScrollState);
      }
    };

    updateScrollState();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <>
      {/* Spacer matching navbar height; inherits hero surface tint on / so top corners never expose white */}
      <div
        className={cn(
          "h-16 w-full shrink-0",
          heroSurface && "bg-[#e8f6ee] dark:bg-[#17232e]"
        )}
        aria-hidden="true"
      />

      {/* Fixed header wrapper: flex-col items-center so mobile dropdown stacks cleanly below navbar */}
      <header className="fixed top-0 inset-x-0 z-50 pointer-events-none flex flex-col items-center">
        <div
          className={cn(
            "mx-auto w-full flex items-center justify-between pointer-events-auto select-none backdrop-blur-md border transition-[transform,max-width,height,padding,border-radius,background-color,border-color,box-shadow] duration-[550ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[transform,max-width]",
            scrolled
              ? "translate-y-3 sm:translate-y-4 max-w-[min(1120px,calc(100vw-24px))] h-14 px-4 sm:px-6 rounded-[28px] bg-white/92 border-slate-200/80 shadow-[0_12px_36px_rgba(15,26,18,0.1)] dark:bg-[#1a2232]/94 dark:border-white/[0.1] dark:shadow-[0_14px_38px_rgba(0,0,0,0.45)]"
              : heroSurface
                ? "translate-y-0 max-w-[100vw] h-16 px-6 lg:px-10 xl:px-12 rounded-[0px] border-transparent bg-[#e8f6ee]/95 shadow-none dark:bg-[#17232e]/92"
                : "translate-y-0 max-w-[100vw] h-16 px-6 lg:px-10 xl:px-12 rounded-[0px] border-transparent bg-[#fafaf8]/95 shadow-none dark:bg-[#121722]/92"
          )}
        >
          {/* ━━━ Left: Brand / Logo ━━━ */}
          <Link href="/" className="group flex items-center gap-2.5 outline-none shrink-0">
            <div className="relative flex items-center justify-center transition-transform duration-300 group-hover:scale-105 group-active:scale-95">
              <Logo size={28} className="shrink-0" />
            </div>
            <span className="text-lg font-bold tracking-tight text-brand-950 dark:text-white">
              Print<span className="text-brand-600 dark:text-emerald-400">iva</span>
            </span>
          </Link>

          {/* ━━━ Right: Nav Links + Theme Toggle + Divider + Login + CTA ━━━ */}
          <div className="hidden items-center gap-3 lg:gap-4 md:flex">
            {/* Navigation Links */}
            <nav className="flex items-center gap-0.5 lg:gap-1">
              {[
                { label: "Features", href: "/features" },
                { label: "How it works", href: "/how-it-works" },
                { label: "Pricing", href: "/pricing" },
              ].map((item) => (
                <Link
                  key={item.label}
                  className="group relative rounded-lg px-3 py-1.5 text-[13px] font-medium text-slate-600 transition-all duration-200 hover:-translate-y-0.5 hover:bg-black/[0.05] hover:text-brand-950 active:scale-[0.97] dark:text-slate-300 dark:hover:bg-white/[0.08] dark:hover:text-white"
                  href={item.href}
                  prefetch={true}
                >
                  <span>{item.label}</span>
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-3 bottom-0.5 h-[2px] origin-center scale-x-0 rounded-full bg-emerald-600 transition-transform duration-200 group-hover:scale-x-100 dark:bg-emerald-400"
                  />
                </Link>
              ))}

              {/* Windows Agent */}
              <Link
                className="group relative rounded-lg px-3 py-1.5 text-[13px] font-medium text-slate-600 transition-all duration-200 hover:-translate-y-0.5 hover:bg-black/[0.05] hover:text-brand-950 active:scale-[0.97] dark:text-slate-300 dark:hover:bg-white/[0.08] dark:hover:text-white"
                href="/download"
                prefetch={true}
              >
                <span>Windows Agent</span>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-3 bottom-0.5 h-[2px] origin-center scale-x-0 rounded-full bg-emerald-600 transition-transform duration-200 group-hover:scale-x-100 dark:bg-emerald-400"
                />
              </Link>
            </nav>

            {/* Clean Vertical Divider */}
            <div className="h-4 w-px bg-slate-300/70 dark:bg-slate-800" />

            <ThemeToggle />

            {/* Shop Login */}
            <Link
              className="group relative rounded-lg px-3 py-1.5 text-[13px] font-medium text-slate-600 transition-all duration-200 hover:-translate-y-0.5 hover:bg-black/[0.05] hover:text-brand-950 active:scale-[0.97] dark:text-slate-300 dark:hover:bg-white/[0.08] dark:hover:text-white"
              href="/login"
              prefetch={true}
            >
              <span>Shop login</span>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-3 bottom-0.5 h-[2px] origin-center scale-x-0 rounded-full bg-emerald-600 transition-transform duration-200 group-hover:scale-x-100 dark:bg-emerald-400"
              />
            </Link>

            {/* ━━━ Right-Most: Try 7 days for ₹100 CTA Button ━━━ */}
            <Link
              href="/register"
              prefetch={true}
              className="btn-dir btn-dir-dark group relative inline-flex items-center justify-center overflow-hidden rounded-full bg-brand-950 px-3.5 py-1.5 text-xs font-semibold text-brand-50 shadow-xs hover:-translate-y-0.5 hover:scale-[1.03] hover:shadow-md hover:shadow-emerald-950/20 active:scale-[0.97] border border-brand-800/80 dark:bg-emerald-500 dark:text-slate-950 dark:border-emerald-400 shrink-0"
            >
              <span>Try 7 days for ₹100</span>
            </Link>
          </div>

          {/* ━━━ Mobile Controls (Theme Toggle + Menu Toggle) ━━━ */}
          <div className="flex items-center gap-2 md:hidden pointer-events-auto">
            <ThemeToggle />
            <button
              className="flex size-9 items-center justify-center rounded-lg border border-[#e7e3dc] bg-white/90 text-brand-900 transition-all duration-200 hover:-translate-y-0.5 hover:scale-105 hover:bg-[#f2eee6] hover:shadow-sm active:scale-95 dark:border-white/[0.12] dark:bg-[#1b2233] dark:text-slate-200 dark:hover:bg-[#232c41]"
              aria-label={open ? "Close menu" : "Open menu"}
              onClick={() => setOpen(!open)}
            >
              {open ? <X className="size-4" /> : <Menu className="size-4" />}
            </button>
          </div>
        </div>

        {/* ━━━ Mobile Menu Dropdown ━━━ */}
        {open ? (
          <div
            className={cn(
              "md:hidden transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] pointer-events-auto",
              scrolled
                ? "mt-5 w-[calc(100vw-24px)] max-w-[1120px] rounded-2xl border border-slate-200/80 bg-white/95 backdrop-blur-md p-5 shadow-2xl dark:border-white/[0.1] dark:bg-[#1a2232]/96"
                : "w-full border-b border-[#e7e3dc] bg-[#fafaf8]/98 backdrop-blur-md px-6 py-5 shadow-lg dark:border-white/[0.1] dark:bg-[#121722]/98"
            )}
          >
            <nav className="flex flex-col gap-1">
              {[
                ["Features", "/features"],
                ["How it works", "/how-it-works"],
                ["Pricing", "/pricing"],
                ["Download Windows Agent", "/download"],
                ["Shopkeeper Login", "/login"],
              ].map(([label, href]) => (
                <Link
                  key={label}
                  href={href}
                  prefetch={true}
                  onClick={() => setOpen(false)}
                  className="rounded-lg p-3 text-sm font-medium text-brand-950 hover:bg-[#f2eee6] transition-colors dark:text-slate-100 dark:hover:bg-white/[0.06]"
                >
                  {label}
                </Link>
              ))}
              <div className="pt-3">
                <Link
                  href="/register"
                  prefetch={true}
                  onClick={() => setOpen(false)}
                  className="btn-dir btn-dir-dark flex items-center justify-center rounded-full bg-brand-950 px-4 py-3 text-sm font-semibold text-brand-50 shadow-xs active:scale-[0.98] dark:bg-emerald-500 dark:text-slate-950"
                >
                  <span>Try 7 days for ₹100</span>
                </Link>
              </div>
            </nav>
          </div>
        ) : null}
      </header>
    </>
  );
}
